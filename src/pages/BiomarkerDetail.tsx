import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import type { Intervention, Measurement, Note, Target } from '../lib/types'
import { SeriesChart, outOfRange } from '../components/SeriesChart'
import { Modal } from '../components/Modal'
import { currentTarget, rangeText, statusOf, STATUS_LABEL, toSeries } from '../lib/series'

export function BiomarkerDetailPage() {
  const { id } = useParams()
  const { person, biomarkerById, conversions } = useApp()
  const b = biomarkerById.get(id ?? '')
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [ints, setInts] = useState<Intervention[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showMarkers, setShowMarkers] = useState(true)
  const [targetOpen, setTargetOpen] = useState(false)
  const [noteBody, setNoteBody] = useState('')
  const [noteFor, setNoteFor] = useState<'series' | 'point'>('series')
  const [addOpen, setAddOpen] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    if (!person || !id) return
    const [m, t, n, i] = await Promise.all([
      supabase.from('measurements').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('measured_on'),
      supabase.from('targets').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('effective_from'),
      supabase.from('notes').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('noted_on', { ascending: false }),
      supabase.from('interventions').select('*').eq('person_id', person.id),
    ])
    setMeas((m.data ?? []) as Measurement[]); setTargets((t.data ?? []) as Target[])
    setNotes((n.data ?? []) as Note[]); setInts((i.data ?? []) as Intervention[])
  }, [person, id])
  useEffect(() => { void load() }, [load])

  const series = useMemo(() => toSeries(meas, b, conversions), [meas, b, conversions])
  const noteCount = useMemo(() => {
    const c = new Map<string, number>()
    for (const n of notes) if (n.measurement_id) c.set(n.measurement_id, (c.get(n.measurement_id) ?? 0) + 1)
    return c
  }, [notes])
  const markers = useMemo(() => showMarkers ? ints.flatMap((i) => [
    { date: i.started_on, label: `Started ${i.name}${i.dose ? ` ${i.dose}` : ''}` },
    ...(i.stopped_on ? [{ date: i.stopped_on, label: `Stopped ${i.name}` }] : []),
  ]) : [], [ints, showMarkers])

  if (!person) return null
  if (!b) return <div className="card">Marker not found. <Link to="/biomarkers">Back to biomarkers</Link></div>
  const last = series.at(-1)
  const target = currentTarget(targets, b.id)
  const st = last ? STATUS_LABEL[statusOf(last, target)] : null
  const selPt = series.find((p) => p.m.id === selected) ?? null
  const labs = [...new Set(meas.map((m) => m.lab_provider).filter(Boolean))]

  const addNote = async () => {
    if (!noteBody.trim()) return
    const onPoint = noteFor === 'point' && selPt
    const { error } = await supabase.from('notes').insert({
      person_id: person.id, biomarker_id: b.id, measurement_id: onPoint ? selPt.m.id : null,
      noted_on: onPoint ? selPt.m.measured_on : today(), body: noteBody.trim(),
    })
    if (error) return setErr(error.message)
    setNoteBody(''); void load()
  }
  const delNote = async (n: Note) => { await supabase.from('notes').delete().eq('id', n.id); void load() }
  const delMeas = async (m: Measurement) => {
    if (!confirm('Delete this result?')) return
    await supabase.from('measurements').delete().eq('id', m.id); setSelected(null); void load()
  }

  return (
    <div>
      <div className="small"><Link to="/biomarkers">Biomarkers</Link></div>
      <div className="row between" style={{ margin: '4px 0 14px' }}>
        <div>
          <h1>{b.name}</h1>
          <div className="muted">{person.display_name}{b.canonical_unit ? ` · ${b.canonical_unit}` : ''}{labs.length ? ` · from ${labs.join(', ')}` : ''}</div>
        </div>
        <div className="row">
          <button onClick={() => setAddOpen(true)}>Add a result</button>
          <button className="primary" onClick={() => setTargetOpen(true)}>{target ? 'Change target' : 'Set a target'}</button>
        </div>
      </div>

      <div className="grid3" style={{ marginBottom: 16 }}>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted small">Latest</div>
          <div style={{ fontSize: 28, fontWeight: 600 }}>{last ? fmtNum(last.value) : '–'} <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>{b.canonical_unit}</span></div>
          <div className="muted small">{last ? fmtDate(last.m.measured_on) : 'No results'}</div>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted small">Your target</div>
          <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>{target ? rangeText(target.target_low, target.target_high, fmtNum) : 'Not set'}</div>
          <div className="muted small">{target ? `${target.note ? `${target.note} · ` : ''}since ${fmtDate(target.effective_from)}` : 'Set one to track a goal'}</div>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted small">Status</div>
          <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>{st ? <><span style={{ color: st.color }}>{st.icon}</span> {st.text}</> : '–'}</div>
          <div className="muted small">{last && (last.refLow != null || last.refHigh != null) ? `Lab range ${rangeText(last.refLow, last.refHigh, fmtNum)}${last.m.lab_provider ? ` (${last.m.lab_provider})` : ''}` : 'No lab range on the latest result'}</div>
        </div>
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Over time</h2>
          <label className="row small" style={{ margin: 0, gap: 6 }}><input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} /> Show supplement and routine changes</label>
        </div>
        <SeriesChart unit={b.canonical_unit} selectedId={selected} onSelect={(pid) => { setSelected(pid); setNoteFor('point') }}
          targets={targets.map((t) => ({ from: t.effective_from, low: t.target_low, high: t.target_high }))}
          markers={markers}
          points={series.map((p) => ({
            id: p.m.id, date: p.m.measured_on, value: p.value, refLow: p.refLow, refHigh: p.refHigh, lab: p.m.lab_provider,
            original: p.converted ? `${fmtNum(p.m.value)} ${p.m.unit}` : undefined, noteCount: noteCount.get(p.m.id) ?? 0,
          }))} />
        <div className="muted small" style={{ marginTop: 6 }}>Click a point to select it and add a note to that result.</div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Notes</h2>
          <div className="row" style={{ marginBottom: 8 }}>
            <button className={`chip ${noteFor === 'series' ? 'on' : ''}`} onClick={() => setNoteFor('series')}>About this marker</button>
            <button className={`chip ${noteFor === 'point' ? 'on' : ''}`} disabled={!selPt} onClick={() => setNoteFor('point')}>
              {selPt ? `About the ${fmtDate(selPt.m.measured_on)} result` : 'Select a result to note it'}</button>
          </div>
          <textarea value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Dr. Patel wants this under 80. Fasting not confirmed for this draw…" />
          <div className="row" style={{ marginTop: 8 }}><button className="primary" onClick={addNote} disabled={!noteBody.trim()}>Add note</button></div>
          {err && <div className="err">{err}</div>}
          <div style={{ marginTop: 10 }}>
            {notes.length === 0 && <div className="muted small">No notes yet.</div>}
            {notes.map((n) => {
              const mp = series.find((p) => p.m.id === n.measurement_id)
              return (
                <div key={n.id} style={{ padding: '8px 0', borderTop: '1px solid var(--grid)' }}>
                  <div className="row between">
                    <span className="muted small">{mp ? <>On the <button className="link" onClick={() => setSelected(mp.m.id)}>{fmtDate(mp.m.measured_on)} result ({fmtNum(mp.value)})</button></> : `General · ${fmtDate(n.noted_on)}`}</span>
                    <button className="link small" onClick={() => delNote(n)}>Delete</button>
                  </div>
                  <div className="pre">{n.body}</div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="card">
          <h2>All results</h2>
          <table>
            <thead><tr><th>Date</th><th>Value</th><th>Lab range</th><th>Lab</th><th /></tr></thead>
            <tbody>
              {[...series].reverse().map((p) => (
                <tr key={p.m.id} className="click" onClick={() => { setSelected(p.m.id); setNoteFor('point') }} style={p.m.id === selected ? { background: 'var(--wash)' } : undefined}>
                  <td className="num small">{fmtDate(p.m.measured_on)}</td>
                  <td className="num"><b>{fmtNum(p.value)}</b>{outOfRange(p) ? <span className="badge" style={{ marginLeft: 6 }}><b style={{ color: 'var(--critical)' }}>▲</b>{p.refHigh != null && p.value > p.refHigh ? 'High' : 'Low'}</span> : null}
                    {p.converted && <div className="muted small">{fmtNum(p.m.value)} {p.m.unit}</div>}</td>
                  <td className="num small muted">{rangeText(p.refLow, p.refHigh, fmtNum) || p.m.ref_text || ''}</td>
                  <td className="small muted">{p.m.lab_provider}<div>{p.m.raw_name}</div></td>
                  <td><button className="link small danger" onClick={(e) => { e.stopPropagation(); void delMeas(p.m) }}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {meas.length > series.length && <p className="muted small">{meas.length - series.length} result(s) are not charted because they are not numeric or use a unit that can't be converted.</p>}
        </div>
      </div>

      {targetOpen && <TargetForm biomarkerId={b.id} unit={b.canonical_unit} current={target} history={targets} onClose={() => setTargetOpen(false)} onSaved={load} />}
      {addOpen && <ResultForm biomarkerId={b.id} name={b.name} unit={b.canonical_unit} onClose={() => setAddOpen(false)} onSaved={load} />}
    </div>
  )
}

function TargetForm({ biomarkerId, unit, current, history, onClose, onSaved }: {
  biomarkerId: string; unit: string | null; current: Target | null; history: Target[]; onClose: () => void; onSaved: () => void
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
    const { error } = await supabase.from('targets').insert({
      person_id: person.id, biomarker_id: biomarkerId, target_low: low === '' ? null : Number(low),
      target_high: high === '' ? null : Number(high), effective_from: from, note: note || null,
    })
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }
  const remove = async (t: Target) => { await supabase.from('targets').delete().eq('id', t.id); onSaved() }
  return (
    <Modal title="Your target range" onClose={onClose}>
      <p className="muted small">This is your own goal, separate from the lab's reference range. Leave one side blank for "under" or "over" targets.</p>
      <div className="grid3">
        <div className="field"><label>At least {unit ? `(${unit})` : ''}</label><input type="number" step="any" value={low} onChange={(e) => setLow(e.target.value)} /></div>
        <div className="field"><label>At most {unit ? `(${unit})` : ''}</label><input type="number" step="any" value={high} onChange={(e) => setHigh(e.target.value)} /></div>
        <div className="field"><label>Starting</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
      </div>
      <div className="field"><label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Agreed with Dr. Patel" /></div>
      {err && <div className="err">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save target</button></div>
      {history.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <h3>Target history</h3>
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

function ResultForm({ biomarkerId, name, unit, onClose, onSaved }: { biomarkerId: string; name: string; unit: string | null; onClose: () => void; onSaved: () => void }) {
  const { person } = useApp()
  const [date, setDate] = useState(today())
  const [value, setValue] = useState('')
  const [lab, setLab] = useState('')
  const [low, setLow] = useState('')
  const [high, setHigh] = useState('')
  const [err, setErr] = useState('')
  const save = async () => {
    if (!person || value === '') return setErr('Enter a value.')
    const { error } = await supabase.from('measurements').insert({
      person_id: person.id, biomarker_id: biomarkerId, measured_on: date, raw_name: name, lab_provider: lab || null,
      value: Number(value), unit, value_canonical: Number(value), ref_low: low === '' ? null : Number(low), ref_high: high === '' ? null : Number(high),
    })
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }
  return (
    <Modal title={`Add a ${name} result`} onClose={onClose}>
      <div className="grid3">
        <div className="field"><label>Date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label>Value {unit ? `(${unit})` : ''}</label><input type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} autoFocus /></div>
        <div className="field"><label>Lab or source</label><input value={lab} onChange={(e) => setLab(e.target.value)} placeholder="Labcorp, Quest, home…" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label>Lab range low (optional)</label><input type="number" step="any" value={low} onChange={(e) => setLow(e.target.value)} /></div>
        <div className="field"><label>Lab range high (optional)</label><input type="number" step="any" value={high} onChange={(e) => setHigh(e.target.value)} /></div>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </Modal>
  )
}
