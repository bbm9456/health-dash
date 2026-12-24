import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtDate, today, useApp } from '../lib/app'
import { checkOverlap, doseText } from '../lib/interventions'
import { KIND_LABELS, type CatalogItem, type Intervention } from '../lib/types'
import { Modal } from './Modal'

const FREQUENCIES = ['daily', 'twice daily', 'every other day', '5 days a week', '3 days a week', 'twice a week', 'once a week', 'as needed']
const message = (e: unknown) => {
  const m = (e as Error).message
  if (m.includes('intervention_catalog_name_key')) return 'That name and brand are already on your pick list.'
  if (m.includes('interventions_one_open_period')) return 'You are already taking this. Use Change dose instead.'
  return m
}

function FrequencyInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <><input aria-label="How often" list="frequencies" value={value} onChange={(e) => onChange(e.target.value)} placeholder="daily, 3 days a week…" />
    <datalist id="frequencies">{FREQUENCIES.map((f) => <option key={f} value={f} />)}</datalist></>
}

function Footer({ err, busy, label, onClose, onSave, left }: {
  err: string; busy: boolean; label: string; onClose: () => void; onSave: () => void; left?: React.ReactNode
}) {
  return (
    <>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row between" style={{ marginTop: 8 }}>
        <div className="row">{left}</div>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={onSave}>{label}</button></div>
      </div>
    </>
  )
}

/** Runs a save, showing the error if it fails and closing if it works. An action can return a message to stop. */
function useSave(onClose: () => void, onSaved: () => void) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<string | null | void>) => {
    setBusy(true); setErr('')
    try {
      const problem = await action()
      if (problem) setErr(problem)
      else { onSaved(); onClose() }
    } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return { err, busy, run }
}

/** Pick from the list (or type a new name to add it) and record when it was started. */
export function StartForm({ item, onClose, onSaved }: { item?: CatalogItem; onClose: () => void; onSaved: () => void }) {
  const { person } = useApp()
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [picked, setPicked] = useState<CatalogItem | null>(item ?? null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<CatalogItem['kind']>('supplement')
  const [brand, setBrand] = useState('')
  const [dose, setDose] = useState(item?.default_dose ?? '')
  const [frequency, setFrequency] = useState(item?.default_frequency ?? '')
  const [started, setStarted] = useState(today())
  const [ended, setEnded] = useState<'no' | 'date' | 'unknown'>('no')
  const [stopped, setStopped] = useState('')
  const [reason, setReason] = useState('')
  const { err, busy, run } = useSave(onClose, onSaved)

  useEffect(() => {
    if (!person || item) return
    void supabase.from('intervention_catalog').select('*').eq('person_id', person.id).order('name')
      .then(({ data }) => setCatalog((data ?? []) as CatalogItem[]))
  }, [person, item])

  const q = name.trim().toLowerCase()
  const matches = useMemo(() => catalog.filter((c) => q ? `${c.name} ${c.brand ?? ''}`.toLowerCase().includes(q) : !c.hidden), [catalog, q])
  const pick = (c: CatalogItem) => { setPicked(c); setDose(c.default_dose ?? ''); setFrequency(c.default_frequency ?? '') }
  const chosen = picked || adding

  const save = () => run(async () => {
    if (!person) return
    if (!started || started > today()) return 'Pick a start date that is not in the future.'
    const stopped_on = ended === 'date' ? stopped : null
    if (ended === 'date' && (!stopped || stopped < started || stopped > today())) return 'Pick a stop date between the start date and today.'
    const period = { started_on: started, stopped_on, stop_date_unknown: ended === 'unknown' }
    let target = picked
    if (target) {
      const clash = await checkOverlap(target.id, period)
      if (clash) return clash
    } else {
      const { data, error } = await supabase.from('intervention_catalog').insert({
        person_id: person.id, kind, name: name.trim(), brand: brand.trim() || null,
        default_dose: dose.trim() || null, default_frequency: frequency.trim() || null,
      }).select('*').single()
      if (error) throw error
      target = data as CatalogItem
      setPicked(target) // so a retry after a failed second step doesn't add it twice
    }
    if (target.hidden) {
      const { error } = await supabase.from('intervention_catalog').update({ hidden: false }).eq('id', target.id)
      if (error) throw error
    }
    const { error } = await supabase.from('interventions').insert({
      person_id: person.id, kind: target.kind, name: target.name, catalog_id: target.id,
      dose: dose.trim() || null, frequency: frequency.trim() || null, reason: reason.trim() || null, ...period,
    })
    if (error) throw error
  })

  return (
    <Modal title={item ? `Start ${item.name}` : 'Add supplement'} onClose={onClose}>
      {!chosen && (
        <div className="field">
          <label htmlFor="supp-search">Pick from your list, or type a new name</label>
          <input id="supp-search" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Vitamin D, Magnesium…" autoComplete="off" />
          <div className="picklist">
            {matches.map((c) => (
              <button key={c.id} onClick={() => pick(c)}>
                <b>{c.name}</b> <span className="muted small">{[c.brand, doseText({ dose: c.default_dose, frequency: c.default_frequency })].filter(Boolean).join(' · ')}</span>
              </button>
            ))}
            {q && <button onClick={() => { setName(name.trim()); setAdding(true) }}>Add “{name.trim()}” as new</button>}
            {!q && matches.length === 0 && <div className="muted small" style={{ padding: 10 }}>Your list is empty. Type a name to add the first one.</div>}
          </div>
        </div>
      )}
      {chosen && (
        <>
          {!item && (
            <div className="row" style={{ marginBottom: 12 }}>
              <b>{picked?.name ?? name}</b>{picked?.brand && <span className="muted">{picked.brand}</span>}
              {!picked && <span className="badge">New on your list</span>}
              <button className="link small" onClick={() => { setPicked(null); setAdding(false) }}>Pick another</button>
            </div>
          )}
          {!picked && (
            <div className="grid2">
              <div className="field"><label>Brand (optional)</label><input aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} /></div>
              <div className="field"><label>Type</label><select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as CatalogItem['kind'])}>
                <option value="supplement">{KIND_LABELS.supplement}</option><option value="medication">{KIND_LABELS.medication}</option></select></div>
            </div>
          )}
          <div className="grid2">
            <div className="field"><label>Dose</label><input aria-label="Dose" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="5000 IU" /></div>
            <div className="field"><label>How often</label><FrequencyInput value={frequency} onChange={setFrequency} /></div>
          </div>
          <div className="grid2">
            <div className="field"><label>Started</label><input aria-label="Started" type="date" max={today()} value={started} onChange={(e) => setStarted(e.target.value)} /></div>
            <div className="field"><label>Still taking it?</label><select aria-label="Still taking it?" value={ended} onChange={(e) => setEnded(e.target.value as typeof ended)}>
              <option value="no">Yes</option><option value="date">No, I stopped on…</option><option value="unknown">No, I don't know when I stopped</option></select>
              {ended === 'date' && <input aria-label="Stopped" style={{ marginTop: 6 }} type="date" max={today()} value={stopped} onChange={(e) => setStopped(e.target.value)} />}</div>
          </div>
          <div className="field"><label>Why (optional)</label><input aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Low vitamin D on March labs…" /></div>
          <Footer err={err} busy={busy} label="Save" onClose={onClose} onSave={save} />
        </>
      )}
    </Modal>
  )
}

export function ChangeDoseForm({ current, onClose, onSaved }: { current: Intervention; onClose: () => void; onSaved: () => void }) {
  const [dose, setDose] = useState(current.dose ?? '')
  const [frequency, setFrequency] = useState(current.frequency ?? '')
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState('')
  const { err, busy, run } = useSave(onClose, onSaved)
  const save = () => run(async () => {
    if (!date || date > today()) return 'Pick a date that is not in the future.'
    if (dose.trim() === (current.dose ?? '') && frequency.trim() === (current.frequency ?? '')) return 'Enter the new dose or how often you take it.'
    const { error } = await supabase.rpc('change_dose', {
      p_intervention: current.id, p_date: date, p_dose: dose.trim() || null, p_frequency: frequency.trim() || null, p_reason: reason.trim() || null,
    })
    if (error) throw error
  })
  return (
    <Modal title={`Change dose of ${current.name}`} onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>Now: {doseText(current) || 'dose not recorded'}, since {fmtDate(current.started_on)}. The old dose stays in your history.</p>
      <div className="grid2">
        <div className="field"><label>New dose</label><input aria-label="New dose" autoFocus value={dose} onChange={(e) => setDose(e.target.value)} /></div>
        <div className="field"><label>How often</label><FrequencyInput value={frequency} onChange={setFrequency} /></div>
      </div>
      <div className="field"><label>Changed on</label><input aria-label="Changed on" type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <div className="field"><label>Why (optional)</label><input aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <Footer err={err} busy={busy} label="Save change" onClose={onClose} onSave={save} />
    </Modal>
  )
}

/** Stops one supplement, or several at once. */
export function StopForm({ items, onClose, onSaved }: { items: Intervention[]; onClose: () => void; onSaved: () => void }) {
  const [unknown, setUnknown] = useState(false)
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState('')
  const { err, busy, run } = useSave(onClose, onSaved)
  const save = () => run(async () => {
    if (!unknown) {
      if (!date || date > today()) return 'Pick a date that is not in the future.'
      const late = items.find((i) => i.started_on > date)
      if (late) return `${late.name} was started on ${fmtDate(late.started_on)}, after this date.`
    }
    const { error } = await supabase.from('interventions')
      .update({ stopped_on: unknown ? null : date, stop_date_unknown: unknown, stop_reason: reason.trim() || null })
      .in('id', items.map((i) => i.id))
    if (error) throw error
  })
  return (
    <Modal title={items.length === 1 ? `Stop ${items[0].name}` : `Stop ${items.length} supplements`} onClose={onClose}>
      {items.length > 1 && <p className="small" style={{ marginTop: 0 }}>{items.map((i) => i.name).join(', ')}</p>}
      <div className="field"><label>Stopped on</label><input aria-label="Stopped on" type="date" max={today()} disabled={unknown} value={unknown ? '' : date} onChange={(e) => setDate(e.target.value)} />
        <label className="row" style={{ gap: 6, margin: '8px 0 0' }}><input type="checkbox" checked={unknown} onChange={(e) => setUnknown(e.target.checked)} /> I don't know when I stopped</label></div>
      <div className="field"><label>Why (optional)</label><input aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <Footer err={err} busy={busy} label="Stop" onClose={onClose} onSave={save} />
    </Modal>
  )
}

/** Add or edit a pick-list item without recording that you take it. */
export function CatalogForm({ item, used, onClose, onSaved }: { item?: CatalogItem; used: boolean; onClose: () => void; onSaved: () => void }) {
  const { person } = useApp()
  const [kind, setKind] = useState<CatalogItem['kind']>(item?.kind ?? 'supplement')
  const [name, setName] = useState(item?.name ?? '')
  const [brand, setBrand] = useState(item?.brand ?? '')
  const [dose, setDose] = useState(item?.default_dose ?? '')
  const [frequency, setFrequency] = useState(item?.default_frequency ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const { err, busy, run } = useSave(onClose, onSaved)
  const save = () => run(async () => {
    if (!person) return
    if (!name.trim()) return 'Give it a name.'
    const row = {
      person_id: person.id, kind, name: name.trim(), brand: brand.trim() || null, default_dose: dose.trim() || null,
      default_frequency: frequency.trim() || null, notes: notes.trim() || null,
    }
    const { error } = item ? await supabase.from('intervention_catalog').update(row).eq('id', item.id) : await supabase.from('intervention_catalog').insert(row)
    if (error) throw error
  })
  const remove = () => run(async () => {
    const { error } = await supabase.from('intervention_catalog').delete().eq('id', item!.id)
    if (error) throw error
  })
  return (
    <Modal title={item ? `Edit ${item.name}` : 'Add to pick list'} onClose={onClose}>
      <div className="grid2">
        <div className="field"><label>Name</label><input aria-label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label>Brand (optional)</label><input aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} /></div>
      </div>
      <div className="grid3">
        <div className="field"><label>Usual dose</label><input aria-label="Usual dose" value={dose} onChange={(e) => setDose(e.target.value)} /></div>
        <div className="field"><label>How often</label><FrequencyInput value={frequency} onChange={setFrequency} /></div>
        <div className="field"><label>Type</label><select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as CatalogItem['kind'])}>
          <option value="supplement">{KIND_LABELS.supplement}</option><option value="medication">{KIND_LABELS.medication}</option></select></div>
      </div>
      <div className="field"><label>Notes</label><textarea aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {item && used && <p className="muted small">A new name shows throughout its history. Changing the usual dose here does not change what you are recorded as taking.</p>}
      <Footer err={err} busy={busy} label="Save" onClose={onClose} onSave={save}
        left={item && !used && <button className="danger" disabled={busy} onClick={remove}>Delete</button>} />
    </Modal>
  )
}
