// Shared Oura Ring v2 API client, AES-256-GCM token vault helpers, single-use refresh token rotation,
// lossless record ingestion, daily metric normalization, and webhook subscription/event processing.
import postgres from 'npm:postgres@3'

export const OURA_AUTHORIZE_URL = 'https://cloud.ouraring.com/oauth/authorize'
export const OURA_TOKEN_URL = 'https://api.ouraring.com/oauth/token'
export const OURA_API_BASE = 'https://api.ouraring.com/v2'

export const OURA_SCOPES = [
  'personal',
  'daily',
  'heartrate',
  'workout',
  'tag',
  'session',
  'spo2',
  'stress',
  'heart_health',
  'ring_configuration',
] as const

export const OURA_WEBHOOK_DATA_TYPES = [
  'daily_activity',
  'daily_readiness',
  'daily_sleep',
  'daily_spo2',
  'daily_stress',
  'daily_resilience',
  'daily_cardiovascular_age',
  'vO2_max',
  'sleep',
  'sleep_time',
  'session',
  'workout',
  'tag',
  'enhanced_tag',
  'rest_mode_period',
  'ring_configuration',
] as const

export const OURA_WEBHOOK_EVENT_TYPES = ['create', 'update', 'delete'] as const

/** Endpoints synced over a date range (start_date / end_date). */
export const OURA_DATE_ENDPOINTS = [
  'sleep',
  'daily_sleep',
  'daily_readiness',
  'daily_activity',
  'daily_spo2',
  'daily_stress',
  'daily_resilience',
  'daily_cardiovascular_age',
  'vO2_max',
  'workout',
  'session',
  'enhanced_tag',
  'rest_mode_period',
  'sleep_time',
] as const

const ALLOWED_ORIGIN = Deno.env.get('APP_ORIGIN') || '*'

export const corsHeaders = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// ---------- Postgres pool (accesses both public & private schemas directly) ----------
let _sql: postgres.Sql | null = null
export function getDb(): postgres.Sql {
  if (!_sql) {
    const dbUrl = Deno.env.get('SUPABASE_DB_URL')
    if (!dbUrl) throw new Error('SUPABASE_DB_URL is not configured')
    _sql = postgres(dbUrl, { max: 3, idle_timeout: 20, prepare: false })
  }
  return _sql
}

// ---------- AES-256-GCM encryption for Oura OAuth tokens ----------
let _aesKey: Promise<CryptoKey> | null = null
function getAesKey(): Promise<CryptoKey> {
  if (!_aesKey) {
    const dedicated = Deno.env.get('OURA_TOKEN_ENCRYPTION_KEY')
    const rawSecret = dedicated || Deno.env.get('OURA_CLIENT_SECRET')
    if (!rawSecret) throw new Error('Missing OURA_TOKEN_ENCRYPTION_KEY secret')
    if (!dedicated) console.warn('OURA_TOKEN_ENCRYPTION_KEY is unset; falling back to OURA_CLIENT_SECRET. Set a dedicated encryption key so client secret rotation does not invalidate stored tokens.')
    _aesKey = (async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`health-dash-oura:${rawSecret}`))
      return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
    })().catch((err) => {
      _aesKey = null
      throw err
    })
  }
  return _aesKey
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function encryptSecret(plaintext: string): Promise<string> {
  const key = await getAesKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext))
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(ct))}`
}

async function decryptSecret(encoded: string): Promise<string> {
  const parts = encoded.split(':')
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) throw new Error('Invalid encrypted token format')
  const key = await getAesKey()
  const iv = fromBase64(parts[1])
  if (iv.length !== 12) throw new Error('Invalid encrypted token IV length')
  const ct = fromBase64(parts[2])
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return new TextDecoder().decode(pt)
}

// ---------- Constant-time comparison & Oura webhook HMAC-SHA256 verification ----------
/** Compares SHA-256 digests in constant time so input byte length is never leaked. */
export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  const ab = new Uint8Array(ha)
  const bb = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i]
  return diff === 0
}

const WEBHOOK_MAX_SKEW_SECONDS = 300

export async function verifyOuraWebhookSignature(
  rawBody: string,
  signature: string | null,
  timestamp: string | null,
  clientSecret: string,
): Promise<boolean> {
  if (!signature || !timestamp || !clientSecret) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > WEBHOOK_MAX_SKEW_SECONDS) {
    return false
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(clientSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + rawBody))
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return await timingSafeEqualStr(expected, signature.toUpperCase())
}

// ---------- OAuth token exchange & serialized single-use refresh ----------
export interface OuraTokenResponse {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  scope?: string
}

export function getOuraCredentials() {
  const clientId = Deno.env.get('OURA_CLIENT_ID')
  const clientSecret = Deno.env.get('OURA_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    throw new Error('OURA_CLIENT_ID and OURA_CLIENT_SECRET secrets must be configured in Supabase Edge Functions.')
  }
  return { clientId, clientSecret }
}

export async function exchangeOAuthCode(code: string, redirectUri: string): Promise<OuraTokenResponse> {
  const { clientId, clientSecret } = getOuraCredentials()
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  })
  const res = await fetch(OURA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Oura token exchange failed (${res.status}): ${text}`)
  return JSON.parse(text) as OuraTokenResponse
}

export async function storeTokens(sql: postgres.Sql, personId: string, tok: OuraTokenResponse) {
  const accessEnc = await encryptSecret(tok.access_token)
  const refreshEnc = await encryptSecret(tok.refresh_token)
  const expiresAt = new Date(Date.now() + Math.max(60, tok.expires_in - 60) * 1000)
  await sql`
    insert into private.oura_tokens (person_id, access_token_enc, refresh_token_enc, expires_at, token_version)
    values (${personId}, ${accessEnc}, ${refreshEnc}, ${expiresAt}, 1)
    on conflict (person_id) do update set
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = excluded.refresh_token_enc,
      expires_at = excluded.expires_at,
      token_version = private.oura_tokens.token_version + 1
  `
}

/**
 * Returns a valid Oura access token for `personId`, refreshing it if it expires within `minTtlSeconds`.
 * Uses a row-level `FOR UPDATE` lock inside a transaction so Oura's single-use refresh token is never
 * consumed twice by concurrent webhook / cron / user sync calls.
 */
export async function getValidAccessToken(
  sql: postgres.Sql,
  personId: string,
  minTtlSeconds = 300,
): Promise<string> {
  const [row] = await sql<{ access_token_enc: string; expires_at: Date }[]>`
    select access_token_enc, expires_at from private.oura_tokens where person_id = ${personId}
  `
  if (!row) throw new Error('Oura is not connected for this person')
  if (row.expires_at.getTime() > Date.now() + minTtlSeconds * 1000) {
    return await decryptSecret(row.access_token_enc)
  }

  // Serialize single-use refresh token rotation per person
  const result = await sql.begin(async (tx) => {
    const [locked] = await tx<{ access_token_enc: string; refresh_token_enc: string; expires_at: Date }[]>`
      select access_token_enc, refresh_token_enc, expires_at
      from private.oura_tokens
      where person_id = ${personId}
      for update
    `
    if (!locked) throw new Error('Oura is not connected for this person')
    // Another worker may have already refreshed while we waited for the lock.
    if (locked.expires_at.getTime() > Date.now() + minTtlSeconds * 1000) {
      return { ok: true as const, token: await decryptSecret(locked.access_token_enc) }
    }

    const { clientId, clientSecret } = getOuraCredentials()
    const refreshToken = await decryptSecret(locked.refresh_token_enc)
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    })
    const res = await fetch(OURA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15_000),
    })
    const text = await res.text()
    if (!res.ok) {
      return { ok: false as const, status: res.status, text }
    }
    const fresh = JSON.parse(text) as OuraTokenResponse
    const accessEnc = await encryptSecret(fresh.access_token)
    const refreshEnc = await encryptSecret(fresh.refresh_token)
    const expiresAt = new Date(Date.now() + Math.max(60, fresh.expires_in - 60) * 1000)
    await tx`
      update private.oura_tokens
      set access_token_enc = ${accessEnc},
          refresh_token_enc = ${refreshEnc},
          expires_at = ${expiresAt},
          token_version = token_version + 1
      where person_id = ${personId}
    `
    return { ok: true as const, token: fresh.access_token }
  })

  if (!result.ok) {
    // Commit reconnect_needed outside the rolled-back/completed refresh transaction so it persists.
    if (result.status === 400 || result.status === 401) {
      await sql`
        update public.oura_connections
        set status = 'reconnect_needed', last_error = ${`Token refresh rejected (${result.status}). Please reconnect Oura.`}
        where person_id = ${personId}
      `
    }
    throw new Error(`Oura token refresh failed (${result.status}): ${result.text}`)
  }

  return result.token
}

// ---------- Oura v2 HTTP helpers ----------
export interface OuraFetchResult<T = Record<string, unknown>> {
  ok: boolean
  status: number
  data: T[]
  error?: string
}

async function fetchWithRetry(url: string, headers: Record<string, string>, maxAttempts = 3): Promise<Response> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
      if (res.status !== 429 && res.status < 500) return res
      if (attempt === maxAttempts) return res
      const retryAfter = Number(res.headers.get('retry-after'))
      await res.body?.cancel().catch(() => {})
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 8000) : attempt * 1200
      await new Promise((r) => setTimeout(r, delayMs))
    } catch (err) {
      lastErr = err
      if (attempt === maxAttempts) throw err
      await new Promise((r) => setTimeout(r, attempt * 1200))
    }
  }
  throw lastErr ?? new Error('Unreachable')
}

async function mapPool<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

export async function fetchOuraPersonalInfo(accessToken: string): Promise<Record<string, unknown> | null> {
  const res = await fetchWithRetry(`${OURA_API_BASE}/usercollection/personal_info`, {
    Authorization: `Bearer ${accessToken}`,
  })
  if (!res.ok) return null
  return (await res.json()) as Record<string, unknown>
}

export async function fetchOuraCollection(
  accessToken: string,
  endpoint: string,
  params: Record<string, string> = {},
): Promise<OuraFetchResult> {
  const all: Record<string, unknown>[] = []
  let nextToken: string | null = null
  let pages = 0

  do {
    const qs = new URLSearchParams(params)
    if (nextToken) qs.set('next_token', nextToken)
    const url = `${OURA_API_BASE}/usercollection/${endpoint}${qs.toString() ? `?${qs.toString()}` : ''}`
    const res = await fetchWithRetry(url, { Authorization: `Bearer ${accessToken}` })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      return { ok: false, status: res.status, data: all, error: txt.slice(0, 300) }
    }
    const body = (await res.json()) as { data?: Record<string, unknown>[]; next_token?: string | null }
    if (Array.isArray(body.data)) all.push(...body.data)
    nextToken = body.next_token ?? null
    pages++
  } while (nextToken && pages < 20)

  return { ok: true, status: 200, data: all }
}

export async function fetchOuraDocument(
  accessToken: string,
  endpoint: string,
  documentId: string,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error?: string }> {
  const url = `${OURA_API_BASE}/usercollection/${endpoint}/${encodeURIComponent(documentId)}`
  const res = await fetchWithRetry(url, { Authorization: `Bearer ${accessToken}` })
  if (!res.ok) {
    const txt = await res.text().catch(() => '')
    return { ok: false, status: res.status, data: null, error: txt.slice(0, 300) }
  }
  const data = (await res.json()) as Record<string, unknown>
  return { ok: true, status: 200, data }
}

// ---------- Normalization helpers ----------
const RESILIENCE_RANK: Record<string, number> = {
  limited: 1,
  adequate: 2,
  solid: 3,
  strong: 4,
  exceptional: 5,
}

/** Parses an ISO timestamp with offset (e.g. 2026-06-06T23:15:00-07:00) into local HH:MM and decimal hours. */
function parseLocalClock(iso: unknown): { hhmm: string; hours: number } | null {
  if (typeof iso !== 'string') return null
  const m = iso.match(/T(\d{2}):(\d{2})/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return { hhmm: `${m[1]}:${m[2]}`, hours: +(h + min / 60).toFixed(3) }
}

/** Converts bedtime local clock to hours relative to midnight (-6..+6 range: 23:00 -> -1.0, 00:30 -> +0.5). */
function bedtimeOffsetHours(iso: unknown): { value: number; text: string } | null {
  const c = parseLocalClock(iso)
  if (!c) return null
  const offset = c.hours >= 12 ? +(c.hours - 24).toFixed(3) : c.hours
  return { value: offset, text: c.hhmm }
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const roundTo = (v: number, digits = 2) => Number(v.toFixed(digits))

function dayFromRecord(dataType: string, rec: Record<string, unknown>): string | null {
  if (typeof rec.day === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rec.day)) return rec.day.slice(0, 10)
  for (const key of ['start_day', 'start_datetime', 'bedtime_end', 'timestamp', 'start_time']) {
    const v = rec[key]
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
  }
  if (dataType === 'ring_configuration') return new Date().toISOString().slice(0, 10)
  return null
}

function recordedAtFromRecord(rec: Record<string, unknown>): string | null {
  for (const key of ['timestamp', 'bedtime_start', 'start_datetime', 'start_time']) {
    const v = rec[key]
    if (typeof v === 'string' && v.includes('T')) return v
  }
  return null
}

interface DailyMetricPoint {
  day: string
  slug: string
  value: number | null
  valueText?: string | null
  unit: string
  recordId: string
}

/**
 * Extracts normalized daily metrics from a single Oura record.
 * Note: For `sleep`, only pass the primary sleep period for a given day (filtered before calling).
 */
function extractDailyMetrics(dataType: string, rec: Record<string, unknown>, recordId: string): DailyMetricPoint[] {
  const day = dayFromRecord(dataType, rec)
  if (!day) return []
  const out: DailyMetricPoint[] = []
  const push = (slug: string, value: number | null, unit: string, valueText: string | null = null) => {
    if (value == null && valueText == null) return
    out.push({ day, slug, value, valueText, unit, recordId })
  }

  switch (dataType) {
    case 'sleep': {
      // Real physiological HRV, lowest HR, avg HR, breathing rate, sleep stages & bedtimes come from sleep periods.
      const hrv = numOrNull(rec.average_hrv)
      const lowHr = numOrNull(rec.lowest_heart_rate)
      const avgHr = numOrNull(rec.average_heart_rate)
      const breath = numOrNull(rec.average_breath)
      const totalSec = numOrNull(rec.total_sleep_duration)
      const deepSec = numOrNull(rec.deep_sleep_duration)
      const remSec = numOrNull(rec.rem_sleep_duration)
      const lightSec = numOrNull(rec.light_sleep_duration)
      const awakeSec = numOrNull(rec.awake_time)
      const latencySec = numOrNull(rec.latency)
      const efficiency = numOrNull(rec.efficiency)

      if (hrv != null) push('oura_hrv', roundTo(hrv, 1), 'ms')
      if (lowHr != null) push('oura_lowest_hr', roundTo(lowHr, 1), 'bpm')
      if (avgHr != null) push('oura_avg_hr', roundTo(avgHr, 1), 'bpm')
      if (breath != null) push('oura_breathing_rate', roundTo(breath, 2), 'br/min')
      if (totalSec != null) push('oura_sleep_duration', roundTo(totalSec / 3600, 2), 'hr')
      if (deepSec != null) push('oura_deep_sleep', roundTo(deepSec / 60, 1), 'min')
      if (remSec != null) push('oura_rem_sleep', roundTo(remSec / 60, 1), 'min')
      if (lightSec != null) push('oura_light_sleep', roundTo(lightSec / 60, 1), 'min')
      if (awakeSec != null) push('oura_awake_time', roundTo(awakeSec / 60, 1), 'min')
      if (latencySec != null) push('oura_sleep_latency', roundTo(latencySec / 60, 1), 'min')
      if (efficiency != null) push('oura_sleep_efficiency', roundTo(efficiency, 1), '%')

      const bedStart = bedtimeOffsetHours(rec.bedtime_start)
      if (bedStart) push('oura_bedtime_start', bedStart.value, 'hr', bedStart.text)
      const bedEnd = parseLocalClock(rec.bedtime_end)
      if (bedEnd) push('oura_bedtime_end', bedEnd.hours, 'hr', bedEnd.hhmm)
      break
    }

    case 'daily_sleep': {
      const score = numOrNull(rec.score)
      if (score != null) push('oura_sleep_score', score, 'score')
      break
    }

    case 'daily_readiness': {
      // Do NOT pull contributors.resting_heart_rate or contributors.hrv_balance (those are 0-100 scores, not bpm/ms).
      const score = numOrNull(rec.score)
      const tempDev = numOrNull(rec.temperature_deviation)
      const tempTrend = numOrNull(rec.temperature_trend_deviation)
      if (score != null) push('oura_readiness_score', score, 'score')
      if (tempDev != null) push('oura_temp_deviation', roundTo(tempDev, 2), '°C')
      if (tempTrend != null) push('oura_temp_trend', roundTo(tempTrend, 2), '°C')
      break
    }

    case 'daily_spo2': {
      const spo2Obj = rec.spo2_percentage as Record<string, unknown> | null | undefined
      const avg = numOrNull(spo2Obj?.average)
      const bdi = numOrNull(rec.breathing_disturbance_index)
      if (avg != null) push('oura_spo2', roundTo(avg, 2), '%')
      if (bdi != null) push('oura_bdi', roundTo(bdi, 2), 'events/hr')
      break
    }

    case 'daily_stress': {
      const highSec = numOrNull(rec.stress_high)
      const recSec = numOrNull(rec.recovery_high)
      const summary = typeof rec.day_summary === 'string' ? rec.day_summary : null
      if (highSec != null) push('oura_stress_high', roundTo(highSec / 60, 1), 'min', summary)
      if (recSec != null) push('oura_recovery_high', roundTo(recSec / 60, 1), 'min', summary)
      break
    }

    case 'daily_resilience': {
      const level = typeof rec.level === 'string' ? rec.level.toLowerCase() : null
      if (level) push('oura_resilience_level', RESILIENCE_RANK[level] ?? null, 'level', level)
      break
    }

    case 'daily_activity': {
      const score = numOrNull(rec.score)
      const steps = numOrNull(rec.steps)
      const activeCal = numOrNull(rec.active_calories)
      const totalCal = numOrNull(rec.total_calories)
      const highSec = numOrNull(rec.high_activity_time) ?? 0
      const medSec = numOrNull(rec.medium_activity_time) ?? 0
      const sedSec = numOrNull(rec.sedentary_time)
      const nonWearSec = numOrNull(rec.non_wear_time)
      if (score != null) push('oura_activity_score', score, 'score')
      if (steps != null) push('oura_steps', Math.round(steps), 'steps')
      if (activeCal != null) push('oura_active_calories', Math.round(activeCal), 'kcal')
      if (totalCal != null) push('oura_total_calories', Math.round(totalCal), 'kcal')
      if (rec.high_activity_time != null || rec.medium_activity_time != null) {
        push('oura_active_time', roundTo((highSec + medSec) / 60, 1), 'min')
      }
      if (sedSec != null) push('oura_inactive_time', roundTo(sedSec / 60, 1), 'min')
      if (nonWearSec != null) push('oura_non_wear_time', roundTo(nonWearSec / 60, 1), 'min')
      break
    }

    case 'vO2_max':
    case 'vo2_max': {
      const vo2 = numOrNull(rec.vo2_max)
      if (vo2 != null) push('oura_vo2_max', roundTo(vo2, 1), 'mL/kg/min')
      break
    }

    case 'daily_cardiovascular_age': {
      const vAge = numOrNull(rec.vascular_age)
      const pwv = numOrNull(rec.pulse_wave_velocity)
      if (vAge != null) push('oura_vascular_age', roundTo(vAge, 1), 'yrs')
      if (pwv != null) push('oura_pwv', roundTo(pwv, 2), 'm/s')
      break
    }
  }
  return out
}

/** Pick the primary sleep period per day so short naps never overwrite nightly HRV or lowest HR. */
function selectPrimarySleepByDay(
  records: { id: string; payload: Record<string, unknown> }[],
): Map<string, { id: string; payload: Record<string, unknown> }> {
  const byDay = new Map<string, { id: string; payload: Record<string, unknown> }[]>()
  for (const r of records) {
    if (r.payload.type === 'deleted' || r.payload.type === 'rest') continue
    const day = dayFromRecord('sleep', r.payload)
    if (!day) continue
    const list = byDay.get(day) ?? []
    list.push(r)
    byDay.set(day, list)
  }
  const primary = new Map<string, { id: string; payload: Record<string, unknown> }>()
  for (const [day, list] of byDay) {
    list.sort((a, b) => {
      const aLong = a.payload.type === 'long_sleep' ? 1 : 0
      const bLong = b.payload.type === 'long_sleep' ? 1 : 0
      if (aLong !== bLong) return bLong - aLong
      return (numOrNull(b.payload.total_sleep_duration) ?? 0) - (numOrNull(a.payload.total_sleep_duration) ?? 0)
    })
    primary.set(day, list[0])
  }
  return primary
}

let _biomarkerMapCache: { at: number; map: Map<string, string> } | null = null
async function getWearableBiomarkerMap(sql: postgres.Sql): Promise<Map<string, string>> {
  if (_biomarkerMapCache && Date.now() - _biomarkerMapCache.at < 300_000) {
    return _biomarkerMapCache.map
  }
  const rows = await sql<{ id: string; slug: string }[]>`
    select id, slug from public.biomarkers where slug like 'oura_%'
  `
  const map = new Map(rows.map((r) => [r.slug, r.id]))
  _biomarkerMapCache = { at: Date.now(), map }
  return map
}

const SLEEP_DAILY_SLUGS = [
  'oura_hrv', 'oura_lowest_hr', 'oura_avg_sleep_hr', 'oura_sleep_duration', 'oura_deep_sleep',
  'oura_rem_sleep', 'oura_light_sleep', 'oura_awake_time', 'oura_sleep_efficiency',
  'oura_sleep_latency', 'oura_respiratory_rate', 'oura_bedtime_start', 'oura_bedtime_end',
]

async function bulkUpsertDailyMetrics(sql: postgres.Sql, personId: string, metrics: DailyMetricPoint[]): Promise<number> {
  if (!metrics.length) return 0
  const bmMap = await getWearableBiomarkerMap(sql)
  // Deduplicate by (day, slug) keeping last write so Postgres ON CONFLICT never hits the same row twice.
  const dedup = new Map<string, DailyMetricPoint>()
  for (const m of metrics) dedup.set(`${m.day}|${m.slug}`, m)

  const rows: {
    person_id: string; day: string; biomarker_id: string; metric_slug: string; source: string
    value: number | null; value_text: string | null; unit: string | null; record_id: string
  }[] = []
  for (const m of dedup.values()) {
    const bmId = bmMap.get(m.slug)
    if (!bmId) continue
    rows.push({
      person_id: personId, day: m.day, biomarker_id: bmId, metric_slug: m.slug, source: 'oura',
      value: m.value, value_text: m.valueText ?? null, unit: m.unit, record_id: m.recordId,
    })
  }
  const CHUNK = 250
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    await sql`
      insert into public.wearable_daily ${sql(chunk, 'person_id', 'day', 'biomarker_id', 'metric_slug', 'source', 'value', 'value_text', 'unit', 'record_id')}
      on conflict (person_id, day, metric_slug, source) do update set
        biomarker_id = excluded.biomarker_id,
        value = excluded.value,
        value_text = excluded.value_text,
        unit = excluded.unit,
        record_id = excluded.record_id
    `
  }
  return rows.length
}

export async function upsertOuraRecords(
  sql: postgres.Sql,
  personId: string,
  dataType: string,
  records: Record<string, unknown>[],
): Promise<{ stored: number; dailyMetrics: number }> {
  if (!records.length) return { stored: 0, dailyMetrics: 0 }

  // Deduplicate by external_id so bulk ON CONFLICT DO UPDATE never targets the same row twice in one statement.
  const dedupRecs = new Map<string, { extId: string; day: string | null; recordedAt: string | null; payload: Record<string, unknown> }>()
  for (const rec of records) {
    const day = dayFromRecord(dataType, rec)
    const extId = typeof rec.id === 'string' && rec.id ? rec.id : `${dataType}:${day ?? recordedAtFromRecord(rec) ?? crypto.randomUUID()}`
    dedupRecs.set(extId, { extId, day, recordedAt: recordedAtFromRecord(rec), payload: rec })
  }

  const storedRows: { id: string; payload: Record<string, unknown>; day: string | null }[] = []
  const entries = [...dedupRecs.values()]
  const CHUNK = 200
  for (let i = 0; i < entries.length; i += CHUNK) {
    const slice = entries.slice(i, i + CHUNK)
    const toInsert = slice.map((e) => ({
      person_id: personId,
      source: 'oura',
      data_type: dataType,
      external_id: e.extId,
      day: e.day,
      recorded_at: e.recordedAt,
      payload: sql.json(e.payload as postgres.JSONValue),
    }))
    const saved = await sql<{ id: string; external_id: string }[]>`
      insert into public.wearable_records ${sql(toInsert, 'person_id', 'source', 'data_type', 'external_id', 'day', 'recorded_at', 'payload')}
      on conflict (person_id, source, data_type, external_id) do update set
        day = excluded.day,
        recorded_at = excluded.recorded_at,
        payload = excluded.payload,
        synced_at = now()
      returning id, external_id
    `
    const idByExt = new Map(saved.map((r) => [r.external_id, r.id]))
    for (const e of slice) {
      const id = idByExt.get(e.extId)
      if (id) storedRows.push({ id, payload: e.payload, day: e.day })
    }
  }

  // Update latest ring hardware info on the connection row when ring_configuration arrives
  if (dataType === 'ring_configuration' && storedRows.length > 0) {
    const latest = storedRows[storedRows.length - 1].payload
    await sql`
      update public.oura_connections
      set ring_info = ${sql.json(latest as postgres.JSONValue)}
      where person_id = ${personId}
    `
  }

  const metricsToUpsert: DailyMetricPoint[] = []
  if (dataType === 'sleep') {
    // Re-evaluate all stored sleep rows for the affected days so a nap webhook doesn't override a long_sleep
    const days = [...new Set(storedRows.map((r) => r.day).filter((d): d is string => !!d))]
    if (days.length > 0) {
      const dayRecords = await sql<{ id: string; payload: Record<string, unknown> }[]>`
        select id, payload from public.wearable_records
        where person_id = ${personId} and source = 'oura' and data_type = 'sleep' and day = any(${days})
      `
      const primaryByDay = selectPrimarySleepByDay(dayRecords)
      const emptyDays = days.filter((d) => !primaryByDay.has(d))
      if (emptyDays.length > 0) {
        await sql`
          delete from public.wearable_daily
          where person_id = ${personId} and source = 'oura' and day = any(${emptyDays}) and metric_slug = any(${SLEEP_DAILY_SLUGS})
        `
      }
      for (const [, best] of primaryByDay) {
        metricsToUpsert.push(...extractDailyMetrics('sleep', best.payload, best.id))
      }
    }
  } else {
    for (const r of storedRows) {
      metricsToUpsert.push(...extractDailyMetrics(dataType, r.payload, r.id))
    }
  }

  const dailyCount = await bulkUpsertDailyMetrics(sql, personId, metricsToUpsert)
  return { stored: storedRows.length, dailyMetrics: dailyCount }
}

export async function deleteOuraRecord(
  sql: postgres.Sql,
  personId: string,
  dataType: string,
  externalId: string,
) {
  const [deleted] = await sql<{ id: string; day: string | null }[]>`
    delete from public.wearable_records
    where person_id = ${personId} and source = 'oura' and data_type = ${dataType} and external_id = ${externalId}
    returning id, day
  `
  if (!deleted) return

  // Remove daily metrics directly produced by this record
  await sql`delete from public.wearable_daily where record_id = ${deleted.id}`

  // If a sleep record was deleted, recompute that day's primary sleep in case another sleep period exists
  if (dataType === 'sleep' && deleted.day) {
    const remaining = await sql<{ id: string; payload: Record<string, unknown> }[]>`
      select id, payload from public.wearable_records
      where person_id = ${personId} and source = 'oura' and data_type = 'sleep' and day = ${deleted.day}
    `
    const primary = selectPrimarySleepByDay(remaining).get(deleted.day)
    if (primary) {
      await bulkUpsertDailyMetrics(sql, personId, extractDailyMetrics('sleep', primary.payload, primary.id))
    }
  }
}

// ---------- Range sync (used for initial 90-day load, 3-month historical backfill chunks, and daily check) ----------
export interface SyncSummary {
  startDate: string
  endDate: string
  recordsStored: number
  dailyMetricsUpdated: number
  transientFailures: number
  endpointAccess: Record<string, { ok: boolean; status: number; count: number }>
}

export async function syncOuraRange(
  sql: postgres.Sql,
  personId: string,
  startDate: string,
  endDate: string,
  includeMeta = false,
  minTtlSeconds = 300,
): Promise<SyncSummary> {
  const accessToken = await getValidAccessToken(sql, personId, minTtlSeconds)
  const endpointAccess: Record<string, { ok: boolean; status: number; count: number }> = {}
  let recordsStored = 0
  let dailyMetricsUpdated = 0
  let transientFailures = 0

  const fetched = await mapPool(OURA_DATE_ENDPOINTS, 4, async (endpoint) => {
    try {
      const res = await fetchOuraCollection(accessToken, endpoint, { start_date: startDate, end_date: endDate })
      return { endpoint, res }
    } catch (err) {
      return { endpoint, res: { ok: false, status: 0, data: [] as Record<string, unknown>[], error: String(err) } }
    }
  })

  for (const { endpoint, res } of fetched) {
    endpointAccess[endpoint] = { ok: res.ok, status: res.status, count: res.data.length }
    if (!res.ok && res.status !== 403 && res.status !== 404) {
      transientFailures++
    }
    if (res.ok && res.data.length > 0) {
      const counts = await upsertOuraRecords(sql, personId, endpoint, res.data)
      recordsStored += counts.stored
      dailyMetricsUpdated += counts.dailyMetrics
    }
  }

  if (includeMeta) {
    const [ringRes, personal] = await Promise.all([
      fetchOuraCollection(accessToken, 'ring_configuration').catch(() => ({ ok: false, status: 0, data: [] as Record<string, unknown>[] })),
      fetchOuraPersonalInfo(accessToken).catch(() => null),
    ])
    endpointAccess.ring_configuration = { ok: ringRes.ok, status: ringRes.status, count: ringRes.data.length }
    if (ringRes.ok && ringRes.data.length > 0) {
      const counts = await upsertOuraRecords(sql, personId, 'ring_configuration', ringRes.data)
      recordsStored += counts.stored
    }

    if (personal) {
      const ouraUserId = typeof personal.id === 'string' ? personal.id : null
      await sql`
        update public.oura_connections
        set personal_info = ${sql.json(personal as postgres.JSONValue)},
            oura_user_id = coalesce(${ouraUserId}, oura_user_id)
        where person_id = ${personId}
      `
    }
  }

  const lastError = transientFailures > 0 ? `${transientFailures} Oura endpoint(s) had temporary errors during last sync.` : null
  await sql`
    update public.oura_connections
    set status = 'connected',
        last_synced_at = now(),
        last_error = ${lastError},
        endpoint_access = coalesce(endpoint_access, '{}'::jsonb) || ${sql.json(endpointAccess as postgres.JSONValue)}
    where person_id = ${personId}
  `

  return { startDate, endDate, recordsStored, dailyMetricsUpdated, transientFailures, endpointAccess }
}

// ---------- Webhook event queue worker ----------
export async function processPendingOuraEvents(sql: postgres.Sql, limit = 25): Promise<{ processed: number; failed: number; ignored: number }> {
  const events = await sql<{
    id: number
    event_type: 'create' | 'update' | 'delete'
    data_type: string
    object_id: string
    oura_user_id: string
  }[]>`
    update private.oura_events
    set status = 'processing', attempts = attempts + 1
    where id in (
      select id from private.oura_events
      where (
        status in ('pending', 'failed')
        or (status = 'processing' and received_at < now() - interval '5 minutes')
      ) and attempts < 5
      order by received_at asc
      limit ${limit}
      for update skip locked
    )
    returning id, event_type, data_type, object_id, oura_user_id
  `

  let processed = 0
  let failed = 0
  let ignored = 0

  for (const ev of events) {
    try {
      const [conn] = await sql<{ person_id: string; status: string }[]>`
        select person_id, status from public.oura_connections where oura_user_id = ${ev.oura_user_id}
      `
      if (!conn || conn.status === 'disconnected') {
        await sql`update private.oura_events set status = 'ignored', processed_at = now(), last_error = 'No active connection for oura_user_id' where id = ${ev.id}`
        ignored++
        continue
      }

      if (ev.event_type === 'delete') {
        await deleteOuraRecord(sql, conn.person_id, ev.data_type, ev.object_id)
      } else {
        const accessToken = await getValidAccessToken(sql, conn.person_id)
        const doc = await fetchOuraDocument(accessToken, ev.data_type, ev.object_id)
        if (doc.status === 404) {
          await deleteOuraRecord(sql, conn.person_id, ev.data_type, ev.object_id)
        } else if (!doc.ok || !doc.data) {
          throw new Error(`Fetch ${ev.data_type}/${ev.object_id} failed (${doc.status}): ${doc.error ?? ''}`)
        } else {
          await upsertOuraRecords(sql, conn.person_id, ev.data_type, [doc.data])
        }
      }

      await sql`
        update public.oura_connections set last_synced_at = now(), last_error = null where person_id = ${conn.person_id}
      `
      await sql`update private.oura_events set status = 'done', processed_at = now(), last_error = null where id = ${ev.id}`
      processed++
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await sql`update private.oura_events set status = 'failed', last_error = ${msg.slice(0, 500)} where id = ${ev.id}`
      failed++
    }
  }

  return { processed, failed, ignored }
}

// ---------- App-level webhook subscription management ----------
export interface OuraSubscription {
  id: string
  callback_url: string
  event_type: 'create' | 'update' | 'delete'
  data_type: string
  expiration_time: string
}

export async function ensureWebhookSubscriptions(
  sql: postgres.Sql,
  callbackUrl: string,
): Promise<{ existing: number; created: number; renewed: number; errors: string[] }> {
  const { clientId, clientSecret } = getOuraCredentials()
  const verificationToken = Deno.env.get('OURA_WEBHOOK_VERIFICATION_TOKEN')
  if (!verificationToken) {
    throw new Error('OURA_WEBHOOK_VERIFICATION_TOKEN secret must be configured before registering webhooks.')
  }

  const headers = {
    'x-client-id': clientId,
    'x-client-secret': clientSecret,
    'Content-Type': 'application/json',
  }

  // 1. Fetch existing subscriptions from Oura
  const listRes = await fetchWithRetry(`${OURA_API_BASE}/webhook/subscription`, headers)
  if (!listRes.ok) {
    throw new Error(`Failed to list Oura webhook subscriptions (${listRes.status}): ${await listRes.text()}`)
  }
  const current = (await listRes.json()) as OuraSubscription[]
  const byKey = new Map<string, OuraSubscription>()
  for (const s of current) {
    if (s.callback_url === callbackUrl) {
      byKey.set(`${s.data_type}:${s.event_type}`, s)
    }
  }

  let created = 0
  let renewed = 0
  const errors: string[] = []
  const renewThreshold = Date.now() + 7 * 86400 * 1000
  const pairs = OURA_WEBHOOK_DATA_TYPES.flatMap((dataType) =>
    OURA_WEBHOOK_EVENT_TYPES.map((eventType) => ({ dataType, eventType, key: `${dataType}:${eventType}` })),
  )

  await mapPool(pairs, 4, async ({ dataType, eventType, key }) => {
    const existing = byKey.get(key)
    try {
      if (!existing) {
        const postRes = await fetch(`${OURA_API_BASE}/webhook/subscription`, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            callback_url: callbackUrl,
            verification_token: verificationToken,
            event_type: eventType,
            data_type: dataType,
          }),
        })
        if (postRes.ok) {
          const sub = (await postRes.json()) as OuraSubscription
          byKey.set(key, sub)
          created++
        } else {
          errors.push(`create ${key}: ${postRes.status} ${(await postRes.text()).slice(0, 140)}`)
        }
      } else if (existing.expiration_time && new Date(existing.expiration_time).getTime() < renewThreshold) {
        const renewRes = await fetch(`${OURA_API_BASE}/webhook/subscription/renew/${encodeURIComponent(existing.id)}`, {
          method: 'PUT',
          headers,
          signal: AbortSignal.timeout(15_000),
        })
        if (renewRes.ok) {
          const sub = (await renewRes.json()) as OuraSubscription
          byKey.set(key, sub)
          renewed++
        } else {
          errors.push(`renew ${key}: ${renewRes.status} ${(await renewRes.text()).slice(0, 140)}`)
        }
      }
    } catch (err) {
      errors.push(`${key}: ${err instanceof Error ? err.message : String(err)}`)
    }
  })

  // Bulk-persist current subscription state in private.oura_webhook_subscriptions
  const subRows = [...byKey.values()].map((sub) => ({
    subscription_id: sub.id,
    data_type: sub.data_type,
    event_type: sub.event_type,
    callback_url: sub.callback_url,
    expiration_time: sub.expiration_time ?? null,
  }))
  if (subRows.length > 0) {
    await sql`
      insert into private.oura_webhook_subscriptions ${sql(subRows, 'subscription_id', 'data_type', 'event_type', 'callback_url', 'expiration_time')}
      on conflict (data_type, event_type) do update set
        subscription_id = excluded.subscription_id,
        callback_url = excluded.callback_url,
        expiration_time = excluded.expiration_time
    `
  }

  return { existing: current.length, created, renewed, errors }
}

// ---------- Date arithmetic helpers ----------
export function shiftDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

export function todayUtcIso(): string {
  return new Date().toISOString().slice(0, 10)
}
