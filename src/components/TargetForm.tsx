import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { invalidatePerson } from '../lib/cache'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import type { Target } from '../lib/types'
import { rangeText } from '../lib/series'
import { Modal } from './Modal'

/** Set, change or remove a person's own range for one biomarker. */
export function TargetForm({ biomarkerId, name, unit, current, history, onClose, onSaved }: {
  biomarkerId: string; name: string; unit: string | null; current: Target | null; history: Target[]; onClose: () => void; onSaved: () => void
}) {
  const { person } = useApp()
  const [low, setLow] = useState(current?.target_low?.toString() ?? '')
  const [high, setHigh] = useState(current?.target_high?.toString() ?? '')
  const [from, setFrom] = useState(today())
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const save = async () => {
    if (!person) return
    if (low === '' && high === '') return setErr('Enter a minimum, a maximum, or both.')
    if (low !== '' && high !== '' && Number(low) > Number(high)) return setErr('The minimum is above the maximum.')
    if (!from) return setErr('Pick a start date.')
    const row = {
      person_id: person.id, biomarker_id: biomarkerId, target_low: low === '' ? null : Number(low),
      target_high: high === '' ? null : Number(high), effective_from: from, note: note || null,
    }
    // A second range with the same start date is a correction, not a new step in the history.
    const same = history.find((t) => t.effective_from === from)
    const { data, error } = await (same
      ? supabase.from('targets').update({ ...row, note: note || same.note }).eq('id', same.id)
      : supabase.from('targets').insert(row)).select('id')
    if (error) return setErr(error.message)
    if (!data?.length) return setErr('You can view this person but not change their ranges.')
    invalidatePerson(person.id, 'targets')
    onSaved(); onClose()
  }
  const remove = async (t: Target) => {
    if (!person) return
    const { error } = await supabase.from('targets').delete().eq('id', t.id)
    if (error) return setErr(error.message)
    invalidatePerson(person.id, 'targets')
    onSaved()
  }
  return (
    <Modal title={`Your range for ${name}`} onClose={onClose}>
      <p className="muted small">This is your own range, kept separate from the lab's. Once set, it decides the marker's status. Leave one side blank for "under" or "over".</p>
      <div className="grid3">
        <div className="field"><label>At least {unit ? `(${unit})` : ''}</label><input type="number" step="any" value={low} autoFocus onChange={(e) => setLow(e.target.value)} /></div>
        <div className="field"><label>At most {unit ? `(${unit})` : ''}</label><input type="number" step="any" value={high} onChange={(e) => setHigh(e.target.value)} /></div>
        <div className="field"><label>Starting</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
      </div>
      <div className="field"><label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Agreed with Dr. Purohit" /></div>
      {err && <div className="err">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save range</button></div>
      {history.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <h3>Range history</h3>
          {history.map((t) => (
            <div key={t.id} className="row between small" style={{ padding: '4px 0' }}>
              <span>{rangeText(t.target_low, t.target_high, fmtNum)} from {fmtDate(t.effective_from)}{t.note ? ` · ${t.note}` : ''}</span>
              <button className="link danger" onClick={() => remove(t)}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
