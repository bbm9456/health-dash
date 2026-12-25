import { supabase } from './supabase'

export interface OuraConnection {
  id: string
  person_id: string
  oura_user_id: string | null
  status: 'connected' | 'syncing' | 'reconnect_needed' | 'disconnected' | 'error'
  scopes: string[]
  endpoint_access: Record<string, { ok: boolean; status: number; count: number }>
  ring_info: Record<string, unknown>
  personal_info: Record<string, unknown>
  connected_at: string
  last_synced_at: string | null
  backfill_oldest_day: string | null
  backfill_completed_at: string | null
  last_error: string | null
}

export interface WearableDaily {
  id: string
  person_id: string
  day: string
  biomarker_id: string
  metric_slug: string
  source: string
  value: number | null
  value_text: string | null
  unit: string | null
  record_id: string | null
}

export interface WearableRecord {
  id: string
  person_id: string
  source: string
  data_type: string
  external_id: string
  day: string | null
  recorded_at: string | null
  payload: Record<string, unknown>
  synced_at: string
}

export interface WebhookStatus {
  callback_url: string
  subscriptions: { total: number; soonest_expiry: string | null }
  queue: { pending: number; failed: number; done: number }
}

const PAGE = 1000

export async function fetchOuraConnection(personId: string): Promise<OuraConnection | null> {
  const { data, error } = await supabase
    .from('oura_connections')
    .select('*')
    .eq('person_id', personId)
    .maybeSingle()
  if (error) throw error
  return (data as OuraConnection | null) ?? null
}

/** Fetches wearable_daily rows for a person, oldest first, paginating past PostgREST's 1000-row cap. */
export async function fetchWearableDaily(
  personId: string,
  opts?: { slugs?: string[]; sinceDay?: string },
): Promise<WearableDaily[]> {
  const out: WearableDaily[] = []
  for (;;) {
    let q = supabase
      .from('wearable_daily')
      .select('*')
      .eq('person_id', personId)
      .order('day', { ascending: true })
      .order('id', { ascending: true })
      .range(out.length, out.length + PAGE - 1)
    if (opts?.slugs?.length) q = q.in('metric_slug', opts.slugs)
    if (opts?.sinceDay) q = q.gte('day', opts.sinceDay)
    const { data, error } = await q
    if (error) throw error
    out.push(...((data ?? []) as WearableDaily[]))
    if (!data || data.length < PAGE) return out
  }
}

export async function fetchWearableRecords(
  personId: string,
  opts?: { dataTypes?: string[]; sinceDay?: string; limit?: number },
): Promise<WearableRecord[]> {
  let q = supabase
    .from('wearable_records')
    .select('*')
    .eq('person_id', personId)
    .order('day', { ascending: false })
    .order('synced_at', { ascending: false })
  if (opts?.dataTypes?.length) q = q.in('data_type', opts.dataTypes)
  if (opts?.sinceDay) q = q.gte('day', opts.sinceDay)
  q = q.limit(opts?.limit ?? 300)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as WearableRecord[]
}

async function invokeOura<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('oura-connect', { body })
  if (error) {
    // Try to extract JSON error message from Edge Function response
    const ctx = (error as { context?: Response }).context
    if (ctx) {
      try {
        const j = (await ctx.json()) as { error?: string }
        if (j?.error) throw new Error(j.error)
      } catch (inner) {
        if (inner instanceof Error && inner.message !== error.message) throw inner
      }
    }
    throw new Error(error.message || 'Oura request failed')
  }
  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error)
  }
  return data as T
}

export const ouraRedirectUri = () => `${window.location.origin}/oura/callback`

export const startOuraConnect = (personId: string) =>
  invokeOura<{ url: string }>({ action: 'start', person_id: personId, redirect_uri: ouraRedirectUri() })

export const completeOuraCallback = (code: string, state: string) =>
  invokeOura<{
    ok: boolean
    person_id: string
    oura_user_id: string | null
    scopes: string[]
    sync: { startDate: string; endDate: string; recordsStored: number; dailyMetricsUpdated: number }
  }>({ action: 'callback', code, state })

export const syncOura = (personId: string, mode: 'recent' | 'backfill' = 'recent', days = 14) =>
  invokeOura<{
    ok: boolean
    mode: 'recent' | 'backfill'
    oldest_day?: string
    has_more?: boolean
    sync: { startDate: string; endDate: string; recordsStored: number; dailyMetricsUpdated: number }
  }>({ action: 'sync', person_id: personId, mode, days })

export const disconnectOura = (personId: string, deleteData: boolean) =>
  invokeOura<{ ok: boolean; deleted_data: boolean }>({ action: 'disconnect', person_id: personId, delete_data: deleteData })

export const setupOuraWebhooks = () =>
  invokeOura<{ ok: boolean; callback_url: string; existing: number; created: number; renewed: number; errors: string[] }>({
    action: 'setup_webhooks',
  })

export const getOuraWebhookStatus = () =>
  invokeOura<{ ok: boolean } & WebhookStatus>({ action: 'webhook_status' })

// ---------- Rolling averages & personal baseline comparisons ----------
export interface DailyPoint {
  day: string
  value: number
  text?: string | null
  avg7: number | null
}

const dayMs = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function shiftIsoDays(iso: string, delta: number): string {
  const dt = new Date(dayMs(iso) + delta * 86400000)
  return dt.toISOString().slice(0, 10)
}

/** Computes a calendar-window rolling mean (default 7 days) alongside raw daily values. */
export function withRollingAvg(rows: WearableDaily[], windowDays = 7): DailyPoint[] {
  const clean = rows
    .filter((r) => r.value != null && Number.isFinite(r.value))
    .sort((a, b) => a.day.localeCompare(b.day))
  const windowMs = (windowDays - 1) * 86400000
  let left = 0
  let sum = 0
  const out: DailyPoint[] = []

  for (let i = 0; i < clean.length; i++) {
    const curMs = dayMs(clean[i].day)
    sum += clean[i].value!
    while (left < i && curMs - dayMs(clean[left].day) > windowMs) {
      sum -= clean[left].value!
      left++
    }
    const count = i - left + 1
    out.push({
      day: clean[i].day,
      value: clean[i].value!,
      text: clean[i].value_text,
      avg7: count >= 2 ? sum / count : clean[i].value!,
    })
  }
  return out
}

export interface BaselineComparison {
  latestDay: string | null
  latestValue: number | null
  recentAvg: number | null
  baselineAvg: number | null
  delta: number | null
  pct: number | null
  recentCount: number
  baselineCount: number
}

/**
 * Compares the person's last `recentDays` (default 7) against their own preceding `baselineDays` (default 60).
 * Anchored to the latest recorded day so stale syncs still compare the most recent week to its prior 60 days.
 */
export function compareToBaseline(
  rows: WearableDaily[],
  recentDays = 7,
  baselineDays = 60,
): BaselineComparison {
  const clean = rows
    .filter((r) => r.value != null && Number.isFinite(r.value))
    .sort((a, b) => a.day.localeCompare(b.day))
  if (!clean.length) {
    return {
      latestDay: null, latestValue: null, recentAvg: null, baselineAvg: null,
      delta: null, pct: null, recentCount: 0, baselineCount: 0,
    }
  }
  const last = clean[clean.length - 1]
  const recentStart = shiftIsoDays(last.day, -(recentDays - 1))
  const baselineEnd = shiftIsoDays(recentStart, -1)
  const baselineStart = shiftIsoDays(baselineEnd, -(baselineDays - 1))

  const recentVals = clean.filter((r) => r.day >= recentStart && r.day <= last.day).map((r) => r.value!)
  const baseVals = clean.filter((r) => r.day >= baselineStart && r.day <= baselineEnd).map((r) => r.value!)

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  const recentAvg = avg(recentVals)
  const baselineAvg = avg(baseVals)
  const delta = recentAvg != null && baselineAvg != null ? recentAvg - baselineAvg : null
  const pct = delta != null && baselineAvg != null && baselineAvg !== 0 ? (delta / Math.abs(baselineAvg)) * 100 : null

  return {
    latestDay: last.day,
    latestValue: last.value!,
    recentAvg,
    baselineAvg,
    delta,
    pct,
    recentCount: recentVals.length,
    baselineCount: baseVals.length,
  }
}

// ---------- Formatting helpers ----------
export function fmtSleepHours(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '–'
  const totalMin = Math.round(hours * 60)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${h}h ${String(m).padStart(2, '0')}m`
}

export function fmtMinutes(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '–'
  const rounded = Math.round(min)
  if (rounded < 60) return `${rounded}m`
  const h = Math.floor(rounded / 60)
  const m = rounded % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

export function fmtClockHours(hoursFromMidnight: number | null | undefined): string {
  if (hoursFromMidnight == null || !Number.isFinite(hoursFromMidnight)) return '–'
  const wrapped = ((hoursFromMidnight % 24) + 24) % 24
  const h24 = Math.floor(wrapped)
  const m = Math.round((wrapped - h24) * 60)
  const adjH = m === 60 ? (h24 + 1) % 24 : h24
  const adjM = m === 60 ? 0 : m
  const suffix = adjH >= 12 ? 'PM' : 'AM'
  const h12 = adjH % 12 === 0 ? 12 : adjH % 12
  return `${h12}:${String(adjM).padStart(2, '0')} ${suffix}`
}

export function fmtSigned(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return '–'
  const s = n > 0 ? '+' : ''
  return `${s}${Number(n.toFixed(digits))}`
}

export function fmtRelativeSync(iso: string | null | undefined): string {
  if (!iso) return 'Not synced yet'
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin} min ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr} hr${diffHr === 1 ? '' : 's'} ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export const RESILIENCE_LABELS: Record<number, string> = {
  1: 'Limited',
  2: 'Adequate',
  3: 'Solid',
  4: 'Strong',
  5: 'Exceptional',
}
