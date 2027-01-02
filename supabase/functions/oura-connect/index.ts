// Manages per-person Oura OAuth connection, manual & historical 3-month backfill sync,
// disconnection/data deletion, and admin webhook registration.
// Runs authenticated under the caller's Supabase JWT and checks edit permissions before touching tokens.
import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  corsHeaders,
  ensureWebhookSubscriptions,
  exchangeOAuthCode,
  fetchOuraPersonalInfo,
  getDb,
  getOuraCredentials,
  jsonResponse,
  OURA_AUTHORIZE_URL,
  OURA_SCOPES,
  shiftDaysIso,
  storeTokens,
  syncOuraRange,
  todayUtcIso,
} from '../_shared/oura.ts'

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  try {
    const auth = req.headers.get('Authorization')
    if (!auth) return jsonResponse({ error: 'Not signed in' }, 401)

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabaseAnon = Deno.env.get('SUPABASE_ANON_KEY')!
    const supabase = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: auth } },
    })

    const { data: userData, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userData.user) return jsonResponse({ error: 'Not signed in' }, 401)
    const userId = userData.user.id

    const rawBody = await req.json().catch(() => null)
    if (!rawBody || typeof rawBody !== 'object') return jsonResponse({ error: 'Invalid JSON body.' }, 400)
    const body = rawBody as Record<string, unknown>
    const action = typeof body.action === 'string' ? body.action : ''
    const sql = getDb()

    const requireEditPerson = async (personId: unknown): Promise<string> => {
      if (typeof personId !== 'string' || !personId) throw Object.assign(new Error('person_id is required'), { status: 400 })
      const { data: allowed, error } = await supabase.rpc('can_edit_person', { p_person: personId })
      if (error || !allowed) throw Object.assign(new Error('You do not have edit access to this profile.'), { status: 403 })
      return personId
    }

    const requireAdmin = async () => {
      const allowlist = (Deno.env.get('OURA_ADMIN_USER_IDS') ?? '')
        .split(',').map((s) => s.trim()).filter(Boolean)
      if (allowlist.length > 0) {
        if (!allowlist.includes(userId)) {
          throw Object.assign(new Error('Only designated app admins can manage webhooks.'), { status: 403 })
        }
        return
      }
      const { data: isAdmin, error } = await supabase.rpc('is_household_admin')
      if (error || !isAdmin) throw Object.assign(new Error('Only household admins can manage webhooks.'), { status: 403 })
    }

    // 1. Start OAuth flow: mint server-side CSRF state and return Oura authorize URL
    if (action === 'start') {
      const personId = await requireEditPerson(body.person_id)
      const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : ''
      const allowedUris = (Deno.env.get('OURA_ALLOWED_REDIRECT_URIS') ?? '')
        .split(',').map((s) => s.trim()).filter(Boolean)
      const validFormat = /^https:\/\/[^/\s]+\/oura\/callback$/.test(redirectUri)
        || /^http:\/\/localhost:\d+\/oura\/callback$/.test(redirectUri)
      if (!redirectUri || !validFormat || (allowedUris.length > 0 && !allowedUris.includes(redirectUri))) {
        return jsonResponse({ error: 'A valid redirect_uri is required.' }, 400)
      }

      const { clientId } = getOuraCredentials()
      const state = randomState()

      await sql`delete from private.oura_oauth_states where expires_at < now()`
      await sql`
        insert into private.oura_oauth_states (state, person_id, user_id, redirect_uri)
        values (${state}, ${personId}, ${userId}, ${redirectUri})
      `

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: OURA_SCOPES.join(' '),
        state,
      })
      return jsonResponse({ url: `${OURA_AUTHORIZE_URL}?${params.toString()}` })
    }

    // 2. Complete OAuth callback: validate state, exchange code, save encrypted tokens, load initial 90 days
    if (action === 'callback') {
      const code = typeof body.code === 'string' ? body.code : ''
      const state = typeof body.state === 'string' ? body.state : ''
      if (!code || !state) return jsonResponse({ error: 'Missing OAuth code or state.' }, 400)

      const [pending] = await sql<{ person_id: string; user_id: string; redirect_uri: string }[]>`
        delete from private.oura_oauth_states
        where state = ${state} and user_id = ${userId} and expires_at > now()
        returning person_id, user_id, redirect_uri
      `
      if (!pending) {
        return jsonResponse({ error: 'OAuth session expired or did not match your login. Please try connecting again.' }, 400)
      }

      await requireEditPerson(pending.person_id)
      const tok = await exchangeOAuthCode(code, pending.redirect_uri)
      const personal = await fetchOuraPersonalInfo(tok.access_token)
      const ouraUserId = typeof personal?.id === 'string' ? personal.id : null

      if (ouraUserId) {
        const [conflict] = await sql<{ person_id: string }[]>`
          select person_id from public.oura_connections
          where oura_user_id = ${ouraUserId} and person_id <> ${pending.person_id}
        `
        if (conflict) {
          return jsonResponse({
            error: 'This Oura account is already connected to another person in Health Dash. Disconnect it there first.',
          }, 409)
        }
      }

      const scopes = tok.scope ? tok.scope.split(/\s+/).filter(Boolean) : [...OURA_SCOPES]
      await storeTokens(sql, pending.person_id, tok)

      const today = todayUtcIso()
      const initialStart = shiftDaysIso(today, -90)

      await sql`
        insert into public.oura_connections (
          person_id, oura_user_id, status, scopes, personal_info, connected_by, connected_at, backfill_oldest_day, last_error
        )
        values (
          ${pending.person_id},
          ${ouraUserId},
          'syncing',
          ${scopes},
          ${sql.json((personal ?? {}) as Record<string, unknown>)},
          ${userId},
          now(),
          ${initialStart},
          null
        )
        on conflict (person_id) do update set
          oura_user_id = coalesce(excluded.oura_user_id, public.oura_connections.oura_user_id),
          status = 'syncing',
          scopes = excluded.scopes,
          personal_info = excluded.personal_info,
          connected_by = excluded.connected_by,
          connected_at = now(),
          backfill_oldest_day = least(coalesce(public.oura_connections.backfill_oldest_day, excluded.backfill_oldest_day), excluded.backfill_oldest_day),
          last_error = null
      `

      const sync = await syncOuraRange(sql, pending.person_id, initialStart, today, true)
      return jsonResponse({
        ok: true,
        person_id: pending.person_id,
        oura_user_id: ouraUserId,
        scopes,
        sync,
      })
    }

    // 3. Sync recent days or pull the next 3-month historical backfill window
    if (action === 'sync') {
      const personId = await requireEditPerson(body.person_id)
      const mode = body.mode === 'backfill' ? 'backfill' : 'recent'
      const today = todayUtcIso()

      if (mode === 'backfill') {
        const [conn] = await sql<{ backfill_oldest_day: string | null }[]>`
          select backfill_oldest_day::text from public.oura_connections where person_id = ${personId}
        `
        if (!conn) return jsonResponse({ error: 'Oura is not connected for this profile.' }, 404)

        const endDate = conn.backfill_oldest_day ?? shiftDaysIso(today, -90)
        const startDate = shiftDaysIso(endDate, -90)
        const sync = await syncOuraRange(sql, personId, startDate, endDate, false)

        if (sync.transientFailures > 0) {
          return jsonResponse({
            error: 'Some Oura endpoints temporarily failed during backfill. Please retry to avoid skipping history.',
            sync,
          }, 502)
        }

        const completed = startDate <= '2018-01-01'
        await sql`
          update public.oura_connections
          set backfill_oldest_day = ${startDate},
              backfill_completed_at = case when ${completed} then now() else backfill_completed_at end
          where person_id = ${personId}
        `
        return jsonResponse({
          ok: true,
          mode: 'backfill',
          sync,
          oldest_day: startDate,
          has_more: !completed,
        })
      }

      const days = typeof body.days === 'number' && body.days >= 1 && body.days <= 95 ? Math.round(body.days) : 14
      const startDate = shiftDaysIso(today, -days)
      const sync = await syncOuraRange(sql, personId, startDate, today, true)
      return jsonResponse({ ok: true, mode: 'recent', sync })
    }

    // 4. Disconnect Oura and optionally delete all synced Oura data (satisfies 72-hour deletion requirement)
    if (action === 'disconnect') {
      const personId = await requireEditPerson(body.person_id)
      const deleteData = body.delete_data === true

      await sql.begin(async (tx) => {
        await tx`delete from private.oura_tokens where person_id = ${personId}`
        if (deleteData) {
          await tx`delete from public.wearable_daily where person_id = ${personId} and source = 'oura'`
          await tx`delete from public.wearable_records where person_id = ${personId} and source = 'oura'`
          await tx`delete from public.oura_connections where person_id = ${personId}`
        } else {
          await tx`
            update public.oura_connections
            set status = 'disconnected', last_error = null
            where person_id = ${personId}
          `
        }
      })

      return jsonResponse({ ok: true, deleted_data: deleteData })
    }

    // 5. Admin: register or renew all 48 app-level Oura webhook subscriptions
    if (action === 'setup_webhooks') {
      await requireAdmin()
      const callbackUrl = `${supabaseUrl}/functions/v1/oura-webhook`
      const result = await ensureWebhookSubscriptions(sql, callbackUrl)
      return jsonResponse({ ok: true, callback_url: callbackUrl, ...result })
    }

    // 6. Admin: inspect webhook subscription and queue health
    if (action === 'webhook_status') {
      await requireAdmin()
      const [subs] = await sql<{ total: number; soonest_expiry: string | null }[]>`
        select count(*)::int as total, min(expiration_time)::text as soonest_expiry
        from private.oura_webhook_subscriptions
      `
      const [queue] = await sql<{ pending: number; failed: number; done: number }[]>`
        select
          count(*) filter (where status in ('pending', 'processing'))::int as pending,
          count(*) filter (where status = 'failed')::int as failed,
          count(*) filter (where status = 'done')::int as done
        from private.oura_events
      `
      return jsonResponse({
        ok: true,
        callback_url: `${supabaseUrl}/functions/v1/oura-webhook`,
        subscriptions: subs,
        queue,
      })
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400)
  } catch (err) {
    const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 500
    const msg = status < 500 && err instanceof Error ? err.message : 'Could not complete Oura request.'
    console.error('oura-connect error:', err)
    return jsonResponse({ error: msg }, status)
  }
})
