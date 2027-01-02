import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react'
import { useApp } from '../lib/app'
import { completeOuraCallback } from '../lib/wearables'

export function OuraCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { setPersonId } = useApp()
  const ran = useRef(false)

  const errParam = params.get('error')
  const errDesc = params.get('error_description')
  const code = params.get('code')
  const state = params.get('state')
  const initialError = errParam
    ? errDesc || `Oura authorization was declined (${errParam}).`
    : !code || !state
      ? 'Missing OAuth code or state parameter from Oura.'
      : null

  const [status, setStatus] = useState<'working' | 'done' | 'error'>(initialError ? 'error' : 'working')
  const [msg, setMsg] = useState(
    initialError ?? 'Finishing Oura Ring connection and loading your last 90 days…',
  )

  useEffect(() => {
    if (ran.current || initialError || !code || !state) return
    ran.current = true
    let timer: number | undefined
    let mounted = true

    void completeOuraCallback(code, state)
      .then((res) => {
        if (!mounted) return
        if (res.person_id) setPersonId(res.person_id)
        setStatus('done')
        setMsg(`Connected Oura Ring and synced ${res.sync.recordsStored} records from the last 90 days.`)
        timer = window.setTimeout(() => { if (mounted) navigate('/sleep', { replace: true }) }, 1400)
      })
      .catch((e) => {
        if (!mounted) return
        setStatus('error')
        setMsg(e instanceof Error ? e.message : 'Could not complete Oura connection.')
      })

    return () => {
      mounted = false
      window.clearTimeout(timer)
    }
  }, [code, state, initialError, navigate, setPersonId])

  return (
    <div style={{ maxWidth: 520, margin: '48px auto' }}>
      <div className="card" style={{ padding: '28px 26px', textAlign: 'center' }}>
        {status === 'working' && (
          <>
            <div style={{ display: 'inline-flex', marginBottom: 12, color: 'var(--accent)' }}>
              <RefreshCw size={28} className="spin" />
            </div>
            <h2>Connecting your Oura Ring</h2>
            <p className="muted small">{msg}</p>
          </>
        )}
        {status === 'done' && (
          <>
            <div style={{ display: 'inline-flex', marginBottom: 12, color: 'var(--good)' }}>
              <CheckCircle2 size={28} />
            </div>
            <h2>Oura Ring connected</h2>
            <p className="muted small">{msg}</p>
            <div style={{ marginTop: 14 }}>
              <Link to="/sleep"><button type="button" className="primary">Open Sleep & recovery</button></Link>
            </div>
          </>
        )}
        {status === 'error' && (
          <>
            <div style={{ display: 'inline-flex', marginBottom: 12, color: 'var(--critical)' }}>
              <AlertCircle size={28} />
            </div>
            <h2>Connection did not finish</h2>
            <p className="err" style={{ textAlign: 'left', marginTop: 10 }}>{msg}</p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
              <Link to="/settings"><button type="button" className="primary">Back to Settings</button></Link>
              <Link to="/sleep"><button type="button">Sleep & recovery</button></Link>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
