import { useEffect, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtDate, useApp } from '../lib/app'
import type { Person } from '../lib/types'
import { Modal } from '../components/Modal'

interface Access { person_id: string; user_id: string; role: string }

export function FamilyPage() {
  const { people, household, isAdmin, reload, setPersonId, person } = useApp()
  const [edit, setEdit] = useState<Person | 'new' | null>(null)
  const [share, setShare] = useState<Person | null>(null)
  const [access, setAccess] = useState<Access[]>([])
  const loadAccess = () => supabase.from('person_access').select('*').then(({ data }) => setAccess((data ?? []) as Access[]))
  useEffect(() => { void loadAccess() }, [])

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Family</h1>
          <div className="muted">{household?.name}. Each person has their own timeline, results, and targets.</div>
        </div>
        {isAdmin && <button type="button" className="primary" onClick={() => setEdit('new')}><UserPlus size={15} /> Add a person</button>}
      </div>
      <div className="card">
        <div className="scroll">
          <table>
            <thead><tr><th>Name</th><th>Born</th><th>Shared with</th><th /></tr></thead>
            <tbody>
              {people.map((p) => {
                const n = access.filter((a) => a.person_id === p.id).length
                return (
                  <tr key={p.id}>
                    <td><b>{p.display_name}</b>{person?.id === p.id ? <span className="badge badge-accent" style={{ marginLeft: 8 }}>Viewing</span> : null}</td>
                    <td className="muted small num">{fmtDate(p.birth_date) || '–'}</td>
                    <td className="muted small">{n ? `${n} other login${n > 1 ? 's' : ''}` : 'Only family admins'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="row actions">
                        <button type="button" className="link small" onClick={() => setPersonId(p.id)}>View</button>
                        {isAdmin && <button type="button" className="link small" onClick={() => setShare(p)}>Share</button>}
                        {isAdmin && <button type="button" className="link small" onClick={() => setEdit(p)}>Edit</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted xs">Family admins can see and edit everyone. Sharing gives another login access to one person only.</p>
      {edit && <PersonForm p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
      {share && <ShareForm p={share} access={access.filter((a) => a.person_id === share.id)} onClose={() => setShare(null)} onChanged={loadAccess} />}
    </div>
  )
}

function PersonForm({ p, onClose, onSaved }: { p: Person | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { household } = useApp()
  const [name, setName] = useState(p?.display_name ?? '')
  const [birth, setBirth] = useState(p?.birth_date ?? '')
  const [sex, setSex] = useState(p?.sex ?? '')
  const [notes, setNotes] = useState(p?.notes ?? '')
  const [err, setErr] = useState('')
  const save = async () => {
    if (!name.trim() || !household) return setErr('Enter a name.')
    const row = { household_id: household.id, display_name: name.trim(), birth_date: birth || null, sex: sex || null, notes: notes || null }
    const { error } = p ? await supabase.from('people').update(row).eq('id', p.id) : await supabase.from('people').insert(row)
    if (error) return setErr(error.message)
    await onSaved(); onClose()
  }
  const remove = async () => {
    if (!p || !confirm(`Delete ${p.display_name} and ALL of their health data? This cannot be undone.`)) return
    const { error } = await supabase.from('people').delete().eq('id', p.id)
    if (error) return setErr(error.message)
    await onSaved(); onClose()
  }
  return (
    <Modal title={p ? 'Edit person' : 'Add a person'} onClose={onClose}>
      <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      <div className="grid2">
        <div className="field"><label>Birth date</label><input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} /></div>
        <div className="field"><label>Sex</label><select value={sex} onChange={(e) => setSex(e.target.value)}><option value="">Not set</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></div>
      </div>
      <div className="field"><label>Notes (allergies, conditions, blood type…)</label><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {err && <div className="err">{err}</div>}
      <div className="row between" style={{ marginTop: 10 }}>
        <div>{p && <button type="button" className="danger" onClick={remove}>Delete person</button>}</div>
        <div className="row"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" onClick={save}>Save</button></div>
      </div>
    </Modal>
  )
}

function ShareForm({ p, access, onClose, onChanged }: { p: Person; access: Access[]; onClose: () => void; onChanged: () => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('viewer')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const go = async () => {
    setErr(''); setMsg('')
    const { error } = await supabase.rpc('share_person', { p_person: p.id, p_email: email.trim(), p_role: role })
    if (error) return setErr(error.message)
    setMsg(`Shared with ${email.trim()}.`); setEmail(''); onChanged()
  }
  const revoke = async (a: Access) => { await supabase.from('person_access').delete().eq('person_id', a.person_id).eq('user_id', a.user_id); onChanged() }
  return (
    <Modal title={`Share ${p.display_name}'s data`} onClose={onClose}>
      <p className="muted small">The other person needs to create their own account on this site first. They will see only {p.display_name}'s data.</p>
      <div className="grid2">
        <div className="field"><label>Their email</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="field"><label>Access</label><select value={role} onChange={(e) => setRole(e.target.value)}><option value="viewer">Can view</option><option value="editor">Can view and edit</option></select></div>
      </div>
      {err && <div className="err">{err}</div>}{msg && <div className="ok">{msg}</div>}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}><button type="button" className="primary" disabled={!email.trim()} onClick={go}>Share</button></div>
      {access.length > 0 && <div style={{ marginTop: 14 }}><h3>Current access</h3>
        {access.map((a) => <div key={a.user_id} className="row between small" style={{ padding: '6px 0', borderTop: '1px solid var(--grid)' }}><span>Login ending {a.user_id.slice(-6)} · {a.role}</span><button type="button" className="link danger" onClick={() => revoke(a)}>Remove</button></div>)}</div>}
    </Modal>
  )
}
