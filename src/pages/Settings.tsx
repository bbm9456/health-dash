import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'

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
      <h1>Settings</h1>
      <div className="muted" style={{ marginBottom: 14 }}>Signed in as {session.user.email}</div>
      <div className="card" style={{ maxWidth: 560 }}>
        <h2>Two-step verification</h2>
        {verified.length > 0 ? (
          <><p><span className="badge"><b style={{ color: 'var(--good)' }}>✓</b>On</span> You'll be asked for a code from your authenticator app when you sign in.</p>
            <button className="danger" onClick={() => disable(verified[0].id)}>Turn off</button></>
        ) : enroll ? (
          <>
            <p className="small">Scan this with an authenticator app (1Password, Authy, Google Authenticator), then enter the 6-digit code.</p>
            <img src={enroll.qr} alt="QR code for authenticator app" width={180} height={180} style={{ background: '#fff', borderRadius: 8 }} />
            <p className="muted small">Or enter this key by hand: <code>{enroll.secret}</code></p>
            <div className="row"><input style={{ maxWidth: 160 }} inputMode="numeric" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="primary" onClick={confirmCode}>Turn on</button><button onClick={() => setEnroll(null)}>Cancel</button></div>
          </>
        ) : (
          <><p className="muted">Recommended for health data. Adds a code from your phone on top of your password.</p>
            <button className="primary" onClick={start}>Set up</button></>
        )}
        {err && <div className="err">{err}</div>}
      </div>
      <div className="card" style={{ maxWidth: 560 }}>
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
    <div className="row"><input style={{ maxWidth: 260 }} type="password" minLength={10} placeholder="New password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
      <button disabled={pw.length < 10} onClick={go}>Update</button>{msg && <span className="small muted">{msg}</span>}</div>
  )
}
