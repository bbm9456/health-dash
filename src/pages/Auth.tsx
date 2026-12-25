import { useState } from 'react'
import { Activity, ShieldCheck } from 'lucide-react'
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
    <div className="auth-wrap">
      <div className="auth card">
        <div className="row" style={{ gap: 10, marginBottom: 16 }}>
          <span className="brand-mark" style={{ width: 34, height: 34, borderRadius: 10 }}>
            <Activity size={18} strokeWidth={2.4} />
          </span>
          <div>
            <h1 style={{ fontSize: 21, margin: 0 }}>Health Dash</h1>
            <div className="muted xs">Private family health record</div>
          </div>
        </div>
        <p className="muted small" style={{ marginBottom: 16 }}>
          {mode === 'in' ? 'Sign in to access your household dashboard.' : 'Create your private account.'}
        </p>
        <form onSubmit={submit}>
          <div className="field"><label>Email</label><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" /></div>
          <div className="field"><label>Password</label><input type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder="At least 10 characters" /></div>
          <button className="primary" disabled={busy} style={{ width: '100%', padding: '10px 14px', marginTop: 4 }}>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
        </form>
        {err && <div className="err">{err}</div>}
        {msg && <div className="ok" style={{ marginTop: 10 }}>{msg}</div>}
        <p className="small muted" style={{ marginTop: 16, textAlign: 'center' }}>
          {mode === 'in'
            ? <>New here? <button type="button" className="link" onClick={() => setMode('up')}>Create an account</button></>
            : <>Already have an account? <button type="button" className="link" onClick={() => setMode('in')}>Sign in</button></>}
        </p>
      </div>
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
    <div className="auth-wrap">
      <div className="auth card">
        <div className="row" style={{ gap: 10, marginBottom: 14 }}>
          <span className="brand-mark" style={{ width: 34, height: 34, borderRadius: 10 }}>
            <ShieldCheck size={18} strokeWidth={2.2} />
          </span>
          <div>
            <h1 style={{ fontSize: 20, margin: 0 }}>Two-step verification</h1>
            <div className="muted xs">Authenticator code required</div>
          </div>
        </div>
        <p className="muted small" style={{ marginBottom: 14 }}>Enter the 6-digit code from your authenticator app.</p>
        <form onSubmit={verify}>
          <div className="field"><input inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" style={{ letterSpacing: '0.18em', textAlign: 'center', fontSize: 18, fontWeight: 600 }} /></div>
          <button className="primary" style={{ width: '100%', padding: '10px 14px' }}>Verify</button>
        </form>
        {err && <div className="err">{err}</div>}
        <p className="small" style={{ marginTop: 14, textAlign: 'center' }}><button type="button" className="link" onClick={() => supabase.auth.signOut()}>Sign out</button></p>
      </div>
    </div>
  )
}
