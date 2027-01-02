// Receives Oura API v2 webhook verification challenges (GET) and data change events (POST).
// Deploy with `--no-verify-jwt` because Oura calls this URL directly; authenticity is verified via
// OURA_WEBHOOK_VERIFICATION_TOKEN on GET and HMAC-SHA256 (`x-oura-signature` + `x-oura-timestamp`) on POST.
import {
  getDb,
  getOuraCredentials,
  OURA_WEBHOOK_DATA_TYPES,
  processPendingOuraEvents,
  timingSafeEqualStr,
  verifyOuraWebhookSignature,
} from '../_shared/oura.ts'

const ALLOWED_DATA_TYPES = new Set<string>(OURA_WEBHOOK_DATA_TYPES)

interface EdgeRuntimeLike {
  waitUntil?: (p: Promise<unknown>) => void
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  // 1. Oura subscription verification handshake
  if (req.method === 'GET') {
    const url = new URL(req.url)
    const token = url.searchParams.get('verification_token') ?? ''
    const challenge = url.searchParams.get('challenge') ?? ''
    const expected = Deno.env.get('OURA_WEBHOOK_VERIFICATION_TOKEN') ?? ''

    if (!expected || !challenge || !(await timingSafeEqualStr(token, expected))) {
      return json({ error: 'Invalid verification token' }, 401)
    }
    return json({ challenge }, 200)
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  try {
    const { clientSecret } = getOuraCredentials()
    const rawBody = await req.text()
    const signature = req.headers.get('x-oura-signature')
    const timestamp = req.headers.get('x-oura-timestamp')

    const valid = await verifyOuraWebhookSignature(rawBody, signature, timestamp, clientSecret)
    if (!valid) {
      return json({ error: 'Invalid signature' }, 401)
    }

    const payload = JSON.parse(rawBody) as {
      event_type?: string
      data_type?: string
      object_id?: string
      user_id?: string
      event_time?: string
    }

    if (
      !payload.event_type ||
      !['create', 'update', 'delete'].includes(payload.event_type) ||
      !payload.data_type ||
      !ALLOWED_DATA_TYPES.has(payload.data_type) ||
      !payload.object_id ||
      !payload.user_id
    ) {
      return json({ error: 'Malformed webhook event payload' }, 400)
    }

    const sql = getDb()
    // Deduplicate identical webhook deliveries within the last 10 minutes.
    const [dup] = await sql<{ id: number }[]>`
      select id from private.oura_events
      where event_type = ${payload.event_type}
        and data_type = ${payload.data_type}
        and object_id = ${payload.object_id}
        and oura_user_id = ${payload.user_id}
        and received_at > now() - interval '10 minutes'
        and coalesce(event_time::text, '') = ${payload.event_time ?? ''}
      limit 1
    `
    if (dup) return json({ ok: true, duplicate: true }, 200)

    await sql`
      insert into private.oura_events (event_type, data_type, object_id, oura_user_id, event_time, raw_payload)
      values (
        ${payload.event_type},
        ${payload.data_type},
        ${payload.object_id},
        ${payload.user_id},
        ${payload.event_time ?? null},
        ${sql.json(payload as Record<string, unknown>)}
      )
    `

    // Process immediately in the background so Oura always receives 200 OK well within its 10s limit.
    const runtime = (globalThis as unknown as { EdgeRuntime?: EdgeRuntimeLike }).EdgeRuntime
    const work = processPendingOuraEvents(sql, 10).catch((err) => {
      console.error('oura-webhook background processing error:', err)
    })
    if (runtime?.waitUntil) {
      runtime.waitUntil(work)
    } else {
      await work
    }

    return json({ ok: true }, 200)
  } catch (err) {
    console.error('oura-webhook error:', err)
    return json({ error: 'Webhook handling failed' }, 500)
  }
})
