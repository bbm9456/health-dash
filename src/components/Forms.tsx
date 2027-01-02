import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { invalidatePerson } from '../lib/cache'
import { useReview } from '../lib/reviewContext'
import { today, useApp } from '../lib/app'
import { CATALOG_KINDS, EVENT_LABELS, KIND_LABELS, type EventType, type HealthEvent, type Intervention, type InterventionKind } from '../lib/types'
import { correctPeriod, isMed } from '../lib/interventions'
import { redose } from '../lib/formula'
import { DailyCount, IngredientList } from './Formula'
import { Modal } from './Modal'

/** Pick an existing doctor/facility or type a new name; new names are created on save. */
function NamedPicker({ label, options, value, onChange }: {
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

async function resolveNamed(table: 'practitioners' | 'facilities', householdId: string, v: { id: string | null; newName: string }) {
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
  const { refresh: refreshReview } = useReview()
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
      const addedNamed = (prac.id === '__new' && !!prac.newName.trim()) || (fac.id === '__new' && !!fac.newName.trim())
      const [practitioner_id, facility_id] = await Promise.all([
        resolveNamed('practitioners', household.id, prac),
        resolveNamed('facilities', household.id, fac),
      ])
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
      invalidatePerson(person.id, 'events')
      if (addedNamed) await reload()
      void refreshReview()
      onSaved(); onClose()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!event || !person || !confirm('Delete this event and any results attached to it?')) return
    const { error } = await supabase.from('events').delete().eq('id', event.id)
    if (error) return setErr(error.message)
    invalidatePerson(person.id, 'events', 'measurements')
    void refreshReview()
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

export function InterventionForm({ item, defaultKind = 'exercise', onClose, onSaved }: {
  item?: Intervention | null; defaultKind?: InterventionKind; onClose: () => void; onSaved: () => void
}) {
  const { person, household, practitioners, reload } = useApp()
  const { refresh: refreshReview } = useReview()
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
  const [stopUnknown, setStopUnknown] = useState(item?.stop_date_unknown ?? false)
  const [stopReason, setStopReason] = useState(item?.stop_reason ?? '')
  const [perDay, setPerDay] = useState(item?.units_per_day == null ? null : Number(item.units_per_day))
  const med = !!item && isMed(item)
  const recount = (n: number | null) => {
    setPerDay(n)
    if (!item?.formula || !n) return
    const next = redose(item.formula, perDay, n, { dose, frequency })
    setDose(next.dose); setFrequency(next.frequency)
  }

  const save = async () => {
    if (!person || !household) return
    if (!name.trim()) return setErr('Give it a name.')
    if (!started) return setErr('Pick a start date.')
    const end = stopUnknown ? null : stopped || null
    if (end && end < started) return setErr('The stop date is before the start date.')
    try {
      const addedNamed = prac.id === '__new' && !!prac.newName.trim()
      const practitioner_id = await resolveNamed('practitioners', household.id, prac)
      const row = {
        person_id: person.id, kind, name: name.trim(), dose: dose || null, frequency: frequency || null,
        details: details || null, reason: reason || null, started_on: started, stopped_on: end,
        stop_date_unknown: stopUnknown, stop_reason: stopReason || null, practitioner_id,
        ...(item?.formula && { units_per_day: perDay }),
      }
      if (item?.catalog_id) {
        const problem = await correctPeriod(item, row)
        if (problem) return setErr(problem)
        invalidatePerson(person.id, 'interventions')
        if (addedNamed) await reload()
        void refreshReview()
        onSaved(); return onClose()
      }
      const { error } = item ? await supabase.from('interventions').update(row).eq('id', item.id) : await supabase.from('interventions').insert(row)
      if (error) throw error
      invalidatePerson(person.id, 'interventions')
      if (addedNamed) await reload()
      void refreshReview()
      onSaved(); onClose()
    } catch (e) { setErr((e as Error).message) }
  }
  const remove = async () => {
    if (!item || !person || !confirm('Delete this entry?')) return
    const { error } = await supabase.from('interventions').delete().eq('id', item.id)
    if (error) return setErr(error.message)
    invalidatePerson(person.id, 'interventions')
    void refreshReview()
    onSaved(); onClose()
  }
  return (
    <Modal title={med ? `Edit ${item.name}` : item ? 'Edit entry' : 'Add routine'} onClose={onClose}>
      {!med && <div className="grid2">
        <div className="field"><label>Kind</label>
          <select value={kind} onChange={(e) => setKind(e.target.value as InterventionKind)}>
            {Object.entries(KIND_LABELS).filter(([k]) => !(CATALOG_KINDS as string[]).includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Zone 2 cardio, strength 3x/week…" /></div>
      </div>}
      {item?.formula && <><IngredientList formula={item.formula} perDay={perDay} /><DailyCount formula={item.formula} value={perDay} onChange={recount} /></>}
      <div className="grid2">
        <div className="field"><label>{med ? 'Dose' : 'Amount'}</label><input value={dose} onChange={(e) => setDose(e.target.value)} placeholder={med ? '5000 IU' : '45 min'} /></div>
        <div className="field"><label>How often</label><input value={frequency} onChange={(e) => setFrequency(e.target.value)} placeholder="Daily, 3x per week…" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label>Started</label><input type="date" value={started} onChange={(e) => setStarted(e.target.value)} /></div>
        <div className="field"><label>Stopped (leave blank if ongoing)</label><input type="date" value={stopUnknown ? '' : stopped} disabled={stopUnknown} onChange={(e) => setStopped(e.target.value)} />
          <label className="row" style={{ gap: 6, margin: '6px 0 0' }}><input type="checkbox" checked={stopUnknown} onChange={(e) => setStopUnknown(e.target.checked)} /> Stopped, but I don't know when</label></div>
      </div>
      <NamedPicker label="Recommended by" options={practitioners} value={prac} onChange={setPrac} />
      <div className="field"><label>Why</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Low vitamin D on March labs…" /></div>
      <div className="field"><label>Details</label><textarea value={details} onChange={(e) => setDetails(e.target.value)} /></div>
      {(stopped || stopUnknown) && <div className="field"><label>Why stopped</label><input value={stopReason} onChange={(e) => setStopReason(e.target.value)} /></div>}
      {med && <p className="muted small">This corrects one period. To record a new dose, use Change dose on the Supplements page.</p>}
      {err && <div className="err">{err}</div>}
      <div className="row between">
        <div>{item && <button className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
      </div>
    </Modal>
  )
}
