import { useEffect, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { OuraConnectionCard } from '../components/OuraConnectionCard'

export function SettingsPage() {
  const { session } = useApp()
  const [factors, setFactors] = useState<{ id: string; status: string }[]>([])
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const load = async () => { const { data } = await supabase.auth.mfa.listFactors(); setFactors((data?.all ?? []).filter((f) => f.factor_type === 'totp')) }
  useEffect(() => { void load() }, [])
  const verified = factors.filter((f) => f.status === 'verified')

  const start = async () => {
    setErr('')
    for (const f of factors.filter((x) => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: f.id })
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${Date.now()}` })
    if (error) return setErr(error.message)
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }
  const confirmCode = async () => {
    if (!enroll) return
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.trim() })
    if (error) return setErr(error.message)
    setEnroll(null); setCode(''); void load()
  }
  const disable = async (id: string) => {
    if (!confirm('Turn off two-step verification?')) return
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id })
    if (error) setErr(error.message)
    void load()
  }
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="muted">Signed in as {session.user.email}</div>
        </div>
      </div>
      <OuraConnectionCard />
      <div className="card" style={{ maxWidth: 680 }}>
        <div className="row" style={{ gap: 8, marginBottom: 10 }}>
          <ShieldCheck size={18} style={{ color: 'var(--accent)' }} />
          <h2 style={{ margin: 0 }}>Two-step verification</h2>
        </div>
        {verified.length > 0 ? (
          <>
            <p className="small"><span className="badge badge-good" style={{ marginRight: 8 }}><Check size={12} strokeWidth={2.7} /> On</span>You'll be asked for a code from your authenticator app when you sign in.</p>
            <button type="button" className="danger" onClick={() => disable(verified[0].id)}>Turn off</button>
          </>
        ) : enroll ? (
          <>
            <p className="small">Scan this with an authenticator app (1Password, Authy, Google Authenticator), then enter the 6-digit code.</p>
            <img src={enroll.qr} alt="QR code for authenticator app" width={180} height={180} style={{ background: '#fff', borderRadius: 12, padding: 8, border: '1px solid var(--border)', marginBottom: 8 }} />
            <p className="muted small">Or enter this key by hand: <code>{enroll.secret}</code></p>
            <div className="row" style={{ marginTop: 10 }}>
              <input style={{ maxWidth: 160 }} inputMode="numeric" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />
              <button type="button" className="primary" onClick={confirmCode}>Turn on</button>
              <button type="button" onClick={() => setEnroll(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted small">Recommended for health data. Adds a code from your phone on top of your password.</p>
            <button type="button" className="primary" onClick={start}>Set up</button>
          </>
        )}
        {err && <div className="err">{err}</div>}
      </div>
      <div className="card" style={{ maxWidth: 680 }}>
        <h2>Password</h2>
        <PasswordChange />
      </div>
    </div>
  )
}

function PasswordChange() {
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const go = async () => {
    const { error } = await supabase.auth.updateUser({ password: pw })
    setMsg(error ? error.message : 'Password updated.'); if (!error) setPw('')
  }
  return (
    <div className="row">
      <input style={{ maxWidth: 260 }} type="password" minLength={10} placeholder="New password (10+ chars)" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
      <button type="button" disabled={pw.length < 10} onClick={go}>Update</button>
      {msg && <span className="small muted">{msg}</span>}
    </div>
  )
}
