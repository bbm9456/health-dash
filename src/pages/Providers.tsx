import { useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import type { Facility, Practitioner } from '../lib/types'
import { Modal } from '../components/Modal'

export function ProvidersPage() {
  const { practitioners, facilities, household, reload } = useApp()
  const [edit, setEdit] = useState<{ kind: 'p' | 'f'; row: Practitioner | Facility | null } | null>(null)
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Doctors and facilities</h1>
          <div className="muted">Shared across the family. Tag events with these to filter the timeline by who you saw.</div>
        </div>
      </div>
      <div className="grid2">
        <div className="card">
          <div className="row between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Doctors</h2>
            <button type="button" onClick={() => setEdit({ kind: 'p', row: null })}><Plus size={14} /> Add</button>
          </div>
          {practitioners.length === 0 && <div className="muted small">None yet.</div>}
          <table><tbody>{practitioners.map((p) => (
            <tr key={p.id} className="click" onClick={() => setEdit({ kind: 'p', row: p })}>
              <td><b>{p.name}</b><div className="muted xs">{[p.specialty, facilities.find((f) => f.id === p.facility_id)?.name].filter(Boolean).join(' · ')}</div></td>
            </tr>))}</tbody></table>
        </div>
        <div className="card">
          <div className="row between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Facilities and labs</h2>
            <button type="button" onClick={() => setEdit({ kind: 'f', row: null })}><Plus size={14} /> Add</button>
          </div>
          {facilities.length === 0 && <div className="muted small">None yet.</div>}
          <table><tbody>{facilities.map((f) => (
            <tr key={f.id} className="click" onClick={() => setEdit({ kind: 'f', row: f })}>
              <td><b>{f.name}</b><div className="muted xs">{[f.kind, f.address].filter(Boolean).join(' · ')}</div></td>
            </tr>))}</tbody></table>
        </div>
      </div>
      {edit && household && <ProviderForm kind={edit.kind} row={edit.row} householdId={household.id} facilities={facilities} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  )
}

function ProviderForm({ kind, row, householdId, facilities, onClose, onSaved }: {
  kind: 'p' | 'f'; row: Practitioner | Facility | null; householdId: string; facilities: Facility[]; onClose: () => void; onSaved: () => Promise<void>
}) {
  const r = row as (Practitioner & Facility) | null
  const [name, setName] = useState(r?.name ?? '')
  const [a, setA] = useState((kind === 'p' ? r?.specialty : r?.kind) ?? '')
  const [b, setB] = useState((kind === 'p' ? r?.facility_id : r?.address) ?? '')
  const [err, setErr] = useState('')
  const table = kind === 'p' ? 'practitioners' : 'facilities'
  const save = async () => {
    if (!name.trim()) return setErr('Enter a name.')
    const data: { household_id: string; name: string; [k: string]: string | null } = kind === 'p'
      ? { household_id: householdId, name: name.trim(), specialty: a || null, facility_id: b || null }
      : { household_id: householdId, name: name.trim(), kind: a || null, address: b || null }
    const { error } = row ? await supabase.from(table).update(data).eq('id', row.id) : await supabase.from(table).insert(data)
    if (error) return setErr(error.message)
    await onSaved(); onClose()
  }
  const remove = async () => {
    if (!row || !confirm('Delete? Events keep their other details.')) return
    await supabase.from(table).delete().eq('id', row.id); await onSaved(); onClose()
  }
  return (
    <Modal title={kind === 'p' ? 'Doctor' : 'Facility'} onClose={onClose}>
      <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      {kind === 'p' ? (
        <div className="grid2">
          <div className="field"><label>Specialty</label><input value={a} onChange={(e) => setA(e.target.value)} placeholder="Cardiology" /></div>
          <div className="field"><label>Facility</label><select value={b} onChange={(e) => setB(e.target.value)}><option value="">None</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
        </div>
      ) : (
        <div className="grid2">
          <div className="field"><label>Kind</label><input value={a} onChange={(e) => setA(e.target.value)} placeholder="Clinic, lab, imaging center…" /></div>
          <div className="field"><label>Address</label><input value={b} onChange={(e) => setB(e.target.value)} /></div>
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div className="row between" style={{ marginTop: 10 }}><div>{row && <button type="button" className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" onClick={save}>Save</button></div></div>
    </Modal>
  )
}
