import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { today, useApp } from '../lib/app'
import { EVENT_LABELS, KIND_LABELS, type EventType, type HealthEvent, type Intervention, type InterventionKind } from '../lib/types'
import { Modal } from './Modal'

/** Pick an existing doctor/facility or type a new name; new names are created on save. */
export function NamedPicker({ label, options, value, onChange }: {
  label: string; options: { id: string; name: string }[]
  value: { id: string | null; newName: string }; onChange: (v: { id: string | null; newName: string }) => void
}) {
  const adding = value.id === '__new'
  return (
    <div className="field">
      <label>{label}</label>
      <select value={value.id ?? ''} onChange={(e) => onChange({ id: e.target.value || null, newName: '' })}>
        <option value="">None</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        <option value="__new">Add new…</option>
      </select>
      {adding && <input style={{ marginTop: 6 }} placeholder="Name" value={value.newName} autoFocus
        onChange={(e) => onChange({ id: '__new', newName: e.target.value })} />}
    </div>
  )
}

export async function resolveNamed(table: 'practitioners' | 'facilities', householdId: string, v: { id: string | null; newName: string }) {
  if (v.id !== '__new') return v.id
  const name = v.newName.trim()
  if (!name) return null
  const { data, error } = await supabase.from(table).insert({ household_id: householdId, name }).select('id').single()
  if (error) throw error
  return data.id as string
}

export function EventForm({ event, defaultType = 'visit', onClose, onSaved }: {
  event?: HealthEvent | null; defaultType?: EventType; onClose: () => void; onSaved: () => void
}) {
  const { person, household, practitioners, facilities, reload } = useApp()
  const [type, setType] = useState<EventType>(event?.event_type ?? defaultType)
  const [date, setDate] = useState(event?.occurred_on ?? today())
  const [title, setTitle] = useState(event?.title ?? '')
  const [prac, setPrac] = useState({ id: event?.practitioner_id ?? null, newName: '' })
  const [fac, setFac] = useState({ id: event?.facility_id ?? null, newName: '' })
  const [summary, setSummary] = useState(event?.summary ?? '')
  const [findings, setFindings] = useState(event?.findings ?? '')
  const [impression, setImpression] = useState(event?.impression ?? '')
  const d = (event?.details ?? {}) as Record<string, string>
  const [modality, setModality] = useState(d.modality ?? '')
  const [bodyPart, setBodyPart] = useState(d.body_part ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const imaging = type === 'imaging'

  const save = async () => {
    if (!person || !household) return
    setBusy(true); setErr('')
    try {
      const practitioner_id = await resolveNamed('practitioners', household.id, prac)
      const facility_id = await resolveNamed('facilities', household.id, fac)
      const auto = imaging ? [modality, bodyPart].filter(Boolean).join(' ') : ''
      const row = {
        person_id: person.id, event_type: type, occurred_on: date,
        title: title.trim() || auto || EVENT_LABELS[type], practitioner_id, facility_id,
        summary: summary || null, findings: findings || null, impression: impression || null,
        details: { ...(event?.details ?? {}), ...(imaging ? { modality, body_part: bodyPart } : {}) },
      }
      const q = event ? supabase.from('events').update(row).eq('id', event.id) : supabase.from('events').insert(row)
      const { error } = await q
      if (error) throw error
      await reload(); onSaved(); onClose()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!event || !confirm('Delete this event and any results attached to it?')) return
    const { error } = await supabase.from('events').delete().eq('id', event.id)
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }

  return (
    <Modal title={event ? 'Edit event' : 'Add event'} onClose={onClose}>
      <div className="grid2">
        <div className="field"><label>Type</label>
          <select value={type} onChange={(e) => setType(e.target.value as EventType)}>
            {Object.entries(EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field"><label>Date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      {imaging && (
        <div className="grid2">
          <div className="field"><label>Imaging type</label>
            <input list="modalities" value={modality} onChange={(e) => setModality(e.target.value)} placeholder="MRI, CT, X-ray, Ultrasound…" />
            <datalist id="modalities">{['MRI', 'CT', 'X-ray', 'Ultrasound', 'Echocardiogram', 'Mammogram', 'PET', 'CAC score', 'CT angiogram'].map((x) => <option key={x} value={x} />)}</datalist></div>
          <div className="field"><label>Body part</label><input value={bodyPart} onChange={(e) => setBodyPart(e.target.value)} placeholder="Left knee, chest…" /></div>
        </div>
      )}
      <div className="field"><label>Title</label><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={imaging ? 'Filled from type and body part if left blank' : 'Annual physical, cardiology follow-up…'} /></div>
      <div className="grid2">
        <NamedPicker label={imaging ? 'Ordering doctor' : 'Doctor'} options={practitioners} value={prac} onChange={setPrac} />
        <NamedPicker label={imaging ? 'Where it was done' : 'Facility'} options={facilities} value={fac} onChange={setFac} />
      </div>
      <div className="field"><label>{imaging ? 'Reason and notes' : 'Notes'}</label><textarea value={summary} onChange={(e) => setSummary(e.target.value)} /></div>
      <div className="field"><label>Findings</label><textarea value={findings} onChange={(e) => setFindings(e.target.value)} /></div>
      <div className="field"><label>Impression or diagnosis</label><textarea value={impression} onChange={(e) => setImpression(e.target.value)} /></div>
      {err && <div className="err">{err}</div>}
      <div className="row between" style={{ marginTop: 8 }}>
        <div>{event && <button className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={save}>Save</button></div>
      </div>
    </Modal>
  )
}

export function InterventionForm({ item, defaultKind = 'supplement', onClose, onSaved }: {
  item?: Intervention | null; defaultKind?: InterventionKind; onClose: () => void; onSaved: () => void
}) {
  const { person, household, practitioners, reload } = useApp()
  const [kind, setKind] = useState<InterventionKind>(item?.kind ?? defaultKind)
  const [name, setName] = useState(item?.name ?? '')
  const [dose, setDose] = useState(item?.dose ?? '')
  const [frequency, setFrequency] = useState(item?.frequency ?? '')
  const [details, setDetails] = useState(item?.details ?? '')
  const [reason, setReason] = useState(item?.reason ?? '')
  const [started, setStarted] = useState(item?.started_on ?? today())
  const [stopped, setStopped] = useState(item?.stopped_on ?? '')
  const [prac, setPrac] = useState({ id: item?.practitioner_id ?? null, newName: '' })
  const [err, setErr] = useState('')
  const med = kind === 'supplement' || kind === 'medication'

  const save = async () => {
    if (!person || !household) return
    if (!name.trim()) return setErr('Give it a name.')
    try {
      const practitioner_id = await resolveNamed('practitioners', household.id, prac)
      const row = {
        person_id: person.id, kind, name: name.trim(), dose: dose || null, frequency: frequency || null,
        details: details || null, reason: reason || null, started_on: started, stopped_on: stopped || null, practitioner_id,
      }
      const { error } = item ? await supabase.from('interventions').update(row).eq('id', item.id) : await supabase.from('interventions').insert(row)
      if (error) throw error
      await reload(); onSaved(); onClose()
    } catch (e) { setErr((e as Error).message) }
  }
  const remove = async () => {
    if (!item || !confirm('Delete this entry?')) return
    const { error } = await supabase.from('interventions').delete().eq('id', item.id)
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }
  return (
    <Modal title={item ? 'Edit entry' : 'Add supplement or routine'} onClose={onClose}>
      <div className="grid2">
        <div className="field"><label>Kind</label>
          <select value={kind} onChange={(e) => setKind(e.target.value as InterventionKind)}>
            {Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder={med ? 'Vitamin D3, Rosuvastatin…' : 'Zone 2 cardio, strength 3x/week…'} /></div>
      </div>
      <div className="grid2">
        <div className="field"><label>{med ? 'Dose' : 'Amount'}</label><input value={dose} onChange={(e) => setDose(e.target.value)} placeholder={med ? '5000 IU' : '45 min'} /></div>
        <div className="field"><label>How often</label><input value={frequency} onChange={(e) => setFrequency(e.target.value)} placeholder="Daily, 3x per week…" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label>Started</label><input type="date" value={started} onChange={(e) => setStarted(e.target.value)} /></div>
        <div className="field"><label>Stopped (leave blank if ongoing)</label><input type="date" value={stopped} onChange={(e) => setStopped(e.target.value)} /></div>
      </div>
      <NamedPicker label="Recommended by" options={practitioners} value={prac} onChange={setPrac} />
      <div className="field"><label>Why</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Low vitamin D on March labs…" /></div>
      <div className="field"><label>Details</label><textarea value={details} onChange={(e) => setDetails(e.target.value)} /></div>
      <p className="muted small">To record a dose change, set a stop date on the old entry and add a new one starting that day.</p>
      {err && <div className="err">{err}</div>}
      <div className="row between">
        <div>{item && <button className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
      </div>
    </Modal>
  )
}
