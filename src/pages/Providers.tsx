import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtDate, useApp } from '../lib/app'
import { EVENT_LABELS, type Facility, type HealthEvent, type Intervention, type Practitioner } from '../lib/types'
import { Modal } from '../components/Modal'
import { CardSkeleton } from '../components/Skeleton'

type VisitRow = Pick<HealthEvent, 'id' | 'person_id' | 'event_type' | 'occurred_on' | 'title' | 'practitioner_id' | 'facility_id'>
type TreatmentRow = Pick<Intervention, 'id' | 'person_id' | 'name' | 'practitioner_id'>

const FEW = 3

export function ProvidersPage() {
  const { practitioners, facilities, household, people, person, setPersonId, isAdmin, reload } = useApp()
  const [everyone, setEveryone] = useState(false)
  const [visits, setVisits] = useState<VisitRow[]>([])
  const [treatments, setTreatments] = useState<TreatmentRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [edit, setEdit] = useState<{ kind: 'p' | 'f'; row: Practitioner | Facility | null } | null>(null)

  const load = useCallback(async () => {
    const [e, i] = await Promise.all([
      supabase.from('events').select('id, person_id, event_type, occurred_on, title, practitioner_id, facility_id')
        .or('practitioner_id.not.is.null,facility_id.not.is.null').order('occurred_on', { ascending: false }),
      supabase.from('interventions').select('id, person_id, name, practitioner_id').not('practitioner_id', 'is', null).order('name'),
    ])
    const error = e.error ?? i.error
    if (error) return setErr(error.message)
    setErr(''); setVisits((e.data ?? []) as VisitRow[]); setTreatments((i.data ?? []) as TreatmentRow[]); setLoaded(true)
  }, [])
  useEffect(() => { void load() }, [load])

  if (!person) return null
  if (err) return <div className="err">Couldn't load doctors: {err}</div>
  if (!loaded) return <CardSkeleton rows={6} />

  const shown = <T extends { person_id: string }>(rows: T[]) => everyone ? rows : rows.filter((r) => r.person_id === person.id)
  const doctorRows = practitioners.map((row) => ({
    row,
    visits: shown(visits.filter((v) => v.practitioner_id === row.id)),
    treatments: [...new Set(shown(treatments.filter((t) => t.practitioner_id === row.id)).map((t) => t.name))],
  })).filter((d) => everyone || d.visits.length > 0 || d.treatments.length > 0)
  const facilityRows = facilities.map((row) => ({ row, visits: shown(visits.filter((v) => v.facility_id === row.id)) }))
    .filter((f) => everyone || f.visits.length > 0)
  const nameOf = (id: string) => people.find((p) => p.id === id)?.display_name
  const pick = (id: string | null) => {
    setMsg(''); setEveryone(id === null)
    if (id && id !== person.id) setPersonId(id)
  }
  const onSaved = async (added: string | null) => {
    await Promise.all([reload(), load()])
    setMsg(added && !everyone ? `${added} was added. It will show here once one of ${person.display_name}'s visits is linked to it.` : '')
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Doctors and facilities</h1>
          <div className="muted">
            {everyone ? 'Everyone in the family, with who was seen and when.' : `Who ${person.display_name} has seen, and when.`}
          </div>
        </div>
      </div>
      {(people.length > 1 || isAdmin) && (
        <div className="row" role="group" aria-label="Show doctors for" style={{ gap: 6, marginBottom: 14 }}>
          {people.map((p) => {
            const on = !everyone && p.id === person.id
            return <button type="button" key={p.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => pick(p.id)}>{p.display_name}</button>
          })}
          {isAdmin && <button type="button" className={`chip ${everyone ? 'on' : ''}`} aria-pressed={everyone} onClick={() => pick(null)}>Everyone</button>}
        </div>
      )}
      {msg && <div className="ok" role="status" style={{ marginBottom: 14 }}>{msg}</div>}
      <div className="grid2">
        <div className="card">
          <div className="row between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Doctors</h2>
            <button type="button" onClick={() => setEdit({ kind: 'p', row: null })}><Plus size={14} /> Add</button>
          </div>
          {doctorRows.length === 0 && <div className="muted small">{everyone ? 'None yet.' : `None of ${person.display_name}'s visits have a doctor linked yet.`}</div>}
          {doctorRows.map(({ row, visits: v, treatments: t }) => (
            <ProviderItem key={row.id} name={row.name} sub={[row.specialty, facilities.find((f) => f.id === row.facility_id)?.name]}
              visits={v} treatments={t} whose={everyone ? nameOf : undefined} onEdit={() => setEdit({ kind: 'p', row })} />
          ))}
        </div>
        <div className="card">
          <div className="row between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Facilities and labs</h2>
            <button type="button" onClick={() => setEdit({ kind: 'f', row: null })}><Plus size={14} /> Add</button>
          </div>
          {facilityRows.length === 0 && <div className="muted small">{everyone ? 'None yet.' : `None of ${person.display_name}'s visits have a facility linked yet.`}</div>}
          {facilityRows.map(({ row, visits: v }) => (
            <ProviderItem key={row.id} name={row.name} sub={[row.kind, row.address]} visits={v}
              whose={everyone ? nameOf : undefined} onEdit={() => setEdit({ kind: 'f', row })} />
          ))}
        </div>
      </div>
      {edit && household && <ProviderForm kind={edit.kind} row={edit.row} householdId={household.id} facilities={facilities} onClose={() => setEdit(null)} onSaved={onSaved} />}
    </div>
  )
}

/** One doctor or facility with the visits behind it. `whose` names the person on each visit when several people are shown. */
function ProviderItem({ name, sub, visits, treatments = [], whose, onEdit }: {
  name: string; sub: (string | null | undefined)[]; visits: VisitRow[]; treatments?: string[]
  whose?: (personId: string) => string | undefined; onEdit: () => void
}) {
  const [all, setAll] = useState(false)
  const line = sub.filter(Boolean).join(' · ')
  return (
    <div className="provider">
      <div className="row between" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <div>
          <b>{name}</b>
          {line && <div className="muted xs">{line}</div>}
        </div>
        <button type="button" className="link small" onClick={onEdit} aria-label={`Edit ${name}`}>Edit</button>
      </div>
      {visits.length > 0 && (
        <ul className="provider-visits small">
          {(all ? visits : visits.slice(0, FEW)).map((v) => (
            <li key={v.id}>
              <span className="muted num">{fmtDate(v.occurred_on)}</span>
              <span>{v.title}<span className="muted"> · {[EVENT_LABELS[v.event_type], whose?.(v.person_id)].filter(Boolean).join(' · ')}</span></span>
            </li>
          ))}
        </ul>
      )}
      {visits.length > FEW && <button type="button" className="link small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${visits.length}`}</button>}
      {treatments.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>Prescribed or recommended: {treatments.join(', ')}</div>}
      {visits.length === 0 && treatments.length === 0 && <div className="muted small" style={{ marginTop: 4 }}>Not linked to any visit yet.</div>}
    </div>
  )
}

function ProviderForm({ kind, row, householdId, facilities, onClose, onSaved }: {
  kind: 'p' | 'f'; row: Practitioner | Facility | null; householdId: string; facilities: Facility[]; onClose: () => void; onSaved: (added: string | null) => Promise<void>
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
    await onSaved(row ? null : name.trim()); onClose()
  }
  const remove = async () => {
    if (!row || !confirm('Delete? Events keep their other details.')) return
    await supabase.from(table).delete().eq('id', row.id); await onSaved(null); onClose()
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
