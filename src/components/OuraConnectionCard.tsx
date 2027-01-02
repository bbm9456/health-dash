import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check, History, Link2, RefreshCw, Trash2, Unlink, Webhook } from 'lucide-react'
import { fmtDate, useApp } from '../lib/app'
import { getOuraConnection, invalidatePerson } from '../lib/cache'
import {
  disconnectOura,
  fmtRelativeSync,
  getOuraWebhookStatus,
  ouraRedirectUri,
  setupOuraWebhooks,
  startOuraConnect,
  syncOura,
  type OuraConnection,
  type WebhookStatus,
} from '../lib/wearables'
import { Modal } from './Modal'

export function OuraConnectionCard({
  compact = false,
  initialConnection,
  onSynced,
}: {
  compact?: boolean
  initialConnection?: OuraConnection | null
  onSynced?: () => void
}) {
  const { person, isAdmin } = useApp()
  const hasInitial = initialConnection !== undefined
  const [conn, setConn] = useState<OuraConnection | null>(initialConnection ?? null)
  const [loaded, setLoaded] = useState(hasInitial)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [deleteData, setDeleteData] = useState(false)
  const [whStatus, setWhStatus] = useState<WebhookStatus | null>(null)
  const [whBusy, setWhBusy] = useState(false)

  const load = useCallback(async (force = false) => {
    if (!person) return
    try {
      if (force) invalidatePerson(person.id, 'oura_connection')
      const c = await getOuraConnection(person.id)
      setConn(c)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not check Oura connection')
    }
    setLoaded(true)
  }, [person])

  useEffect(() => {
    if (hasInitial) return
    let active = true
    const run = async () => { if (active) await load(false) }
    void run()
    return () => { active = false }
  }, [hasInitial, load])

  useEffect(() => {
    if (!isAdmin || compact) return
    void getOuraWebhookStatus().then(setWhStatus).catch(() => {})
  }, [isAdmin, compact])

  if (!person || !loaded) return null

  const connected = conn && conn.status !== 'disconnected'
  const needsReconnect = conn?.status === 'reconnect_needed'

  const connect = async () => {
    setErr(''); setNotice(''); setBusy('Redirecting to Oura…')
    try {
      const { url } = await startOuraConnect(person.id)
      window.location.href = url
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start Oura sign-in')
      setBusy('')
    }
  }

  const syncRecent = async () => {
    setErr(''); setNotice(''); setBusy('Syncing recent Oura data…')
    try {
      const res = await syncOura(person.id, 'recent', 14)
      setNotice(`Synced ${res.sync.recordsStored} records (${res.sync.dailyMetricsUpdated} daily metrics updated).`)
      await load(true)
      onSynced?.()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sync failed')
    }
    setBusy('')
  }

  const backfillHistory = async () => {
    setErr(''); setNotice('')
    let emptyChunks = 0
    let totalRecords = 0
    let oldest = conn?.backfill_oldest_day ?? ''
    try {
      for (let i = 0; i < 8; i++) {
        setBusy(`Loading 3-month history chunk ${i + 1}${oldest ? ` (before ${fmtDate(oldest)})` : ''}…`)
        const res = await syncOura(person.id, 'backfill')
        totalRecords += res.sync.recordsStored
        oldest = res.oldest_day ?? oldest
        if (res.sync.recordsStored === 0) emptyChunks++
        else emptyChunks = 0
        if (!res.has_more || emptyChunks >= 2) break
      }
      setNotice(
        totalRecords > 0
          ? `Loaded ${totalRecords} historical records back to ${fmtDate(oldest)}.`
          : `No older Oura records found before ${fmtDate(oldest)}.`,
      )
      await load(true)
      onSynced?.()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'History backfill failed')
    }
    setBusy('')
  }

  const doDisconnect = async () => {
    setErr(''); setNotice(''); setBusy('Disconnecting Oura…')
    try {
      await disconnectOura(person.id, deleteData)
      setDisconnectOpen(false)
      setDeleteData(false)
      setNotice(deleteData ? 'Oura disconnected and all synced Oura data deleted.' : 'Oura disconnected. Previously synced data was kept.')
      await load(true)
      onSynced?.()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not disconnect')
    }
    setBusy('')
  }

  const registerWebhooks = async () => {
    setErr(''); setNotice(''); setWhBusy(true)
    try {
      const res = await setupOuraWebhooks()
      setNotice(`Webhooks synced: ${res.created} created, ${res.renewed} renewed (${res.existing} previously active).${res.errors.length ? ` ${res.errors.length} warnings.` : ''}`)
      if (res.errors.length) setErr(res.errors.slice(0, 3).join(' · '))
      const st = await getOuraWebhookStatus()
      setWhStatus(st)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not configure webhooks')
    }
    setWhBusy(false)
  }

  const ringModel = typeof conn?.ring_info?.hardware_type === 'string'
    ? conn.ring_info.hardware_type.replace(/_/g, ' ')
    : null
  const firmware = typeof conn?.ring_info?.firmware_version === 'string'
    ? conn.ring_info.firmware_version
    : null

  return (
    <div className="card" style={compact ? undefined : { maxWidth: 680 }}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <Link2 size={18} style={{ color: 'var(--accent)' }} />
          <h2 style={{ margin: 0 }}>Oura Ring · {person.display_name}</h2>
        </div>
        {connected ? (
          needsReconnect ? (
            <span className="badge badge-warning"><AlertTriangle size={12} /> Reconnect needed</span>
          ) : (
            <span className="badge badge-good"><Check size={12} strokeWidth={2.7} /> Connected</span>
          )
        ) : (
          <span className="badge">Not connected</span>
        )}
      </div>

      {connected ? (
        <>
          <p className="muted small" style={{ marginBottom: 12 }}>
            Last synced <b>{fmtRelativeSync(conn.last_synced_at)}</b>
            {conn.backfill_oldest_day ? <> · History loaded back to <span className="num">{fmtDate(conn.backfill_oldest_day)}</span></> : null}
            {ringModel ? <> · {ringModel}{firmware ? ` (fw ${firmware})` : ''}</> : null}
          </p>

          {conn.last_error && (
            <div className="err" style={{ marginBottom: 12 }}>{conn.last_error}</div>
          )}

          <div className="row" style={{ gap: 8 }}>
            {needsReconnect ? (
              <button type="button" className="primary" disabled={!!busy} onClick={connect}>
                <Link2 size={14} /> Reconnect Oura
              </button>
            ) : (
              <button type="button" className="primary" disabled={!!busy} onClick={syncRecent}>
                <RefreshCw size={14} className={busy ? 'spin' : undefined} /> Sync now
              </button>
            )}
            <button type="button" disabled={!!busy} onClick={backfillHistory}>
              <History size={14} /> Load older history
            </button>
            <button type="button" className="danger" disabled={!!busy} onClick={() => setDisconnectOpen(true)}>
              <Unlink size={14} /> Disconnect
            </button>
          </div>

          {!compact && conn.scopes.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div className="eyebrow" style={{ marginBottom: 6 }}>Approved scopes</div>
              <div className="row" style={{ gap: 6 }}>
                {conn.scopes.map((s) => <span key={s} className="badge">{s}</span>)}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="muted small" style={{ marginBottom: 12 }}>
            Connect {person.display_name}'s Oura account via OAuth to sync sleep periods, nightly HRV, lowest heart rate, temperature deviation, SpO2, stress, resilience, and activity. Requires a Gen 3 or newer ring with an active Oura Membership.
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="primary" disabled={!!busy} onClick={connect}>
              <Link2 size={14} /> Connect Oura Ring
            </button>
            <Link to="/privacy" className="small muted">Privacy policy</Link>
          </div>
          {!compact && (
            <p className="muted xs" style={{ marginTop: 12 }}>
              OAuth redirect URI for your Oura Developer Portal app: <code>{ouraRedirectUri()}</code>
            </p>
          )}
        </>
      )}

      {busy && <p className="small muted" style={{ marginTop: 10 }}>{busy}</p>}
      {notice && <div className="ok" style={{ marginTop: 10 }}>{notice}</div>}
      {err && <div className="err">{err}</div>}

      {isAdmin && !compact && (
        <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--grid)' }}>
          <div className="row between" style={{ marginBottom: 6 }}>
            <div className="row" style={{ gap: 6 }}>
              <Webhook size={15} style={{ color: 'var(--ink-2)' }} />
              <h3 style={{ margin: 0 }}>Automatic webhooks (household admin)</h3>
            </div>
            <button type="button" disabled={whBusy} onClick={registerWebhooks}>
              <RefreshCw size={13} className={whBusy ? 'spin' : undefined} /> {whStatus?.subscriptions.total ? 'Renew / sync webhooks' : 'Register webhooks'}
            </button>
          </div>
          <p className="muted xs">
            Registers all 48 Oura v2 event subscriptions (16 data types × create/update/delete) once for the whole app so new sleep and readiness data arrives about 30 seconds after the Oura app syncs.
          </p>
          {whStatus && (
            <p className="muted xs num" style={{ marginTop: 6 }}>
              Active subscriptions: <b>{whStatus.subscriptions.total}</b>
              {whStatus.subscriptions.soonest_expiry ? <> · Soonest expiry: {fmtDate(whStatus.subscriptions.soonest_expiry)}</> : null}
              {' · '}Queue: {whStatus.queue.done} processed, {whStatus.queue.pending} pending
              {whStatus.queue.failed > 0 ? <>, <span style={{ color: 'var(--warning-ink)' }}>{whStatus.queue.failed} failed</span></> : null}
            </p>
          )}
        </div>
      )}

      {disconnectOpen && (
        <Modal title={`Disconnect ${person.display_name}'s Oura Ring`} onClose={() => setDisconnectOpen(false)}>
          <p className="small">
            Disconnecting immediately deletes your Oura login tokens and stops syncing new data.
          </p>
          <label className="row" style={{ gap: 9, margin: '14px 0', cursor: 'pointer', color: 'var(--ink)' }}>
            <input type="checkbox" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />
            <span>Also permanently delete all synced Oura records and daily metrics for {person.display_name}</span>
          </label>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" onClick={() => setDisconnectOpen(false)}>Cancel</button>
            <button type="button" className="danger" disabled={!!busy} onClick={doDisconnect}>
              <Trash2 size={14} /> {deleteData ? 'Disconnect & delete data' : 'Disconnect only'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
