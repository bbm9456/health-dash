import { useState } from 'react'
import { supabase } from '../lib/supabase'

export function AuthPage() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    if (mode === 'in') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setErr(error.message)
    } else {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
      if (error) setErr(error.message)
      else if (!data.session) setMsg('Check your email for a confirmation link, then sign in.')
    }
    setBusy(false)
  }
  return (
    <div className="auth card">
      <h1>Health Dash</h1>
      <p className="muted">{mode === 'in' ? 'Sign in to continue.' : 'Create your account.'}</p>
      <form onSubmit={submit}>
        <div className="field"><label>Email</label><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div>
        <div className="field"><label>Password</label><input type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></div>
        <button className="primary" disabled={busy} style={{ width: '100%' }}>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      {err && <div className="err">{err}</div>}
      {msg && <div className="ok" style={{ marginTop: 8 }}>{msg}</div>}
      <p className="small" style={{ marginTop: 14 }}>
        {mode === 'in'
          ? <>New here? <button className="link" onClick={() => setMode('up')}>Create an account</button></>
          : <>Already have an account? <button className="link" onClick={() => setMode('in')}>Sign in</button></>}
      </p>
    </div>
  )
}

/** Shown after password sign-in when the account has an authenticator app enrolled. */
export function MfaChallenge({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const verify = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    const { data: f } = await supabase.auth.mfa.listFactors()
    const factor = f?.totp?.[0]
    if (!factor) return onDone()
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() })
    if (error) setErr(error.message); else onDone()
  }
  return (
    <div className="auth card">
      <h1>Two-step verification</h1>
      <p className="muted">Enter the 6-digit code from your authenticator app.</p>
      <form onSubmit={verify}>
        <div className="field"><input inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" /></div>
        <button className="primary" style={{ width: '100%' }}>Verify</button>
      </form>
      {err && <div className="err">{err}</div>}
      <p className="small" style={{ marginTop: 14 }}><button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button></p>
    </div>
  )
}
