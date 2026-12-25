import { useState } from 'react'
import { Activity } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'

export function Onboarding() {
  const { household, reload } = useApp()
  const [family, setFamily] = useState('My family')
  const [name, setName] = useState('')
  const [birth, setBirth] = useState('')
  const [sex, setSex] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('')
    try {
      let hid = household?.id
      if (!hid) {
        const { data, error } = await supabase.rpc('create_household', { p_name: family.trim() || 'My family' })
        if (error) throw error
        hid = data as string
      }
      const { error } = await supabase.from('people').insert({ household_id: hid, display_name: name.trim(), birth_date: birth || null, sex: sex || null })
      if (error) throw error
      await reload()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="auth-wrap">
      <div className="auth card" style={{ maxWidth: 460 }}>
        <div className="row" style={{ gap: 10, marginBottom: 14 }}>
          <span className="brand-mark" style={{ width: 34, height: 34, borderRadius: 10 }}>
            <Activity size={18} strokeWidth={2.4} />
          </span>
          <div>
            <h1 style={{ fontSize: 21, margin: 0 }}>Welcome to Health Dash</h1>
            <div className="muted xs">Quick household setup</div>
          </div>
        </div>
        <p className="muted small" style={{ marginBottom: 16 }}>Set up your family and the first person to track. You can add more people later.</p>
        <form onSubmit={go}>
          {!household && <div className="field"><label>Family name</label><input value={family} onChange={(e) => setFamily(e.target.value)} /></div>}
          <div className="field"><label>First person's name</label><input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" /></div>
          <div className="grid2">
            <div className="field"><label>Birth date (optional)</label><input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} /></div>
            <div className="field"><label>Sex (optional, for lab ranges)</label>
              <select value={sex} onChange={(e) => setSex(e.target.value)}><option value="">Not set</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></div>
          </div>
          <button className="primary" disabled={busy} style={{ width: '100%', padding: '10px 14px', marginTop: 4 }}>Get started</button>
        </form>
        {err && <div className="err">{err}</div>}
        <p className="small" style={{ marginTop: 14, textAlign: 'center' }}><button type="button" className="link" onClick={() => supabase.auth.signOut()}>Sign out</button></p>
      </div>
    </div>
  )
}
