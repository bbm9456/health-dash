// Daily safety-net sync job for Oura Ring data.
// Deploy with `--no-verify-jwt` and invoke once a day via Supabase pg_cron + pg_net (or external cron)
// passing `Authorization: Bearer <OURA_CRON_SECRET>`.
//
// Responsibilities:
//   1. Drain any pending or failed webhook events in private.oura_events.
//   2. Proactively refresh tokens expiring within 5 days and re-sync the last 7 days per connected person
//      to fill any gaps caused by outages or missed webhooks.
//   3. Renew any Oura webhook subscriptions expiring within 7 days.
import {
  ensureWebhookSubscriptions,
  getDb,
  getValidAccessToken,
  processPendingOuraEvents,
  shiftDaysIso,
  syncOuraRange,
  timingSafeEqualStr,
  todayUtcIso,
} from '../_shared/oura.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const cronSecret = Deno.env.get('OURA_CRON_SECRET')
  if (!cronSecret) return json({ error: 'OURA_CRON_SECRET is not configured' }, 503)

  const auth = req.headers.get('Authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token || !timingSafeEqualStr(token, cronSecret)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  try {
    const sql = getDb()
    const today = todayUtcIso()
    const startDate = shiftDaysIso(today, -7)

    // 1. Drain any pending/failed webhook queue items first
    const queueResult = await processPendingOuraEvents(sql, 50)

    // 2. Refresh expiring tokens & backfill recent 7 days for every active Oura connection
    const connections = await sql<{ person_id: string }[]>`
      select person_id from public.oura_connections
      where status in ('connected', 'error', 'syncing')
    `

    const synced: { person_id: string; ok: boolean; records?: number; error?: string }[] = []
    for (const c of connections) {
      try {
        // Proactively rotate tokens expiring within 5 days so single-use refresh tokens stay healthy
        await getValidAccessToken(sql, c.person_id, 5 * 86400)
        const summary = await syncOuraRange(sql, c.person_id, startDate, today, true)
        synced.push({ person_id: c.person_id, ok: true, records: summary.recordsStored })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        await sql`
          update public.oura_connections
          set last_error = ${msg.slice(0, 500)}
          where person_id = ${c.person_id}
        `
        synced.push({ person_id: c.person_id, ok: false, error: msg })
      }
    }

    // 3. Renew webhook subscriptions if verification token is configured
    let webhooks: unknown = null
    if (Deno.env.get('OURA_WEBHOOK_VERIFICATION_TOKEN')) {
      const supabaseUrl = Deno.env.get('SUPABASE_URL')!
      webhooks = await ensureWebhookSubscriptions(sql, `${supabaseUrl}/functions/v1/oura-webhook`)
    }

    return json({ ok: true, date: today, queue: queueResult, synced, webhooks })
  } catch (err) {
    console.error('oura-daily-sync error:', err)
    return json({ error: err instanceof Error ? err.message : 'Daily sync failed' }, 500)
  }
})
