import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Dna, Plus, SlidersHorizontal, Trash2, TrendingDown, TrendingUp } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getInterventions, getVariants, invalidatePerson } from '../lib/cache'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import { classifySignificance, hasGeneForBiomarker, variantsForBiomarker } from '../lib/genetics'
import type { Intervention, Measurement, Note, Target, Variant } from '../lib/types'
import { changesOf, changeText } from '../lib/interventions'
import { SeriesChart } from '../components/SeriesChart'
import { SeverityBars, StatusBadge } from '../components/StatusBadge'
import { badgeTone } from '../lib/charts'
import { TargetForm } from '../components/TargetForm'
import { useMarkerGroups } from '../lib/markerGroups'
import { Modal } from '../components/Modal'
import { assess, currentTarget, deviation, deviationText, familyOf, pctChange, rangeName, rangeText, toSeries } from '../lib/series'

export function BiomarkerDetailPage() {
  const { id } = useParams()
  return <BiomarkerDetailView key={id ?? ''} id={id} />
}

function BiomarkerDetailView({ id }: { id: string | undefined }) {
  const { person, biomarkers, biomarkerById, conversions } = useApp()
  const b = biomarkerById.get(id ?? '')
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [ints, setInts] = useState<Intervention[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showMarkers, setShowMarkers] = useState(true)
  const [targetOpen, setTargetOpen] = useState(false)
  const [noteBody, setNoteBody] = useState('')
  const [noteFor, setNoteFor] = useState<'series' | 'point'>('series')
  const [addOpen, setAddOpen] = useState(false)
  const [err, setErr] = useState('')
  const { groups } = useMarkerGroups()
  const reqRef = useRef(0)

  const load = useCallback(async () => {
    if (!person || !id) return
    const req = ++reqRef.current
    const needVariants = !!b && hasGeneForBiomarker(familyOf(b))
    try {
      const [m, t, n, i, v] = await Promise.all([
        supabase.from('measurements').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('measured_on'),
        supabase.from('targets').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('effective_from'),
        supabase.from('notes').select('*').eq('person_id', person.id).eq('biomarker_id', id).order('noted_on', { ascending: false }),
        getInterventions(person.id),
        needVariants ? getVariants(person.id).catch(() => []) : Promise.resolve([] as Variant[]),
      ])
      if (req !== reqRef.current) return
      const failed = m.error ?? t.error ?? n.error
      if (failed) { setErr(failed.message); return }
      setMeas((m.data ?? []) as Measurement[]); setTargets((t.data ?? []) as Target[])
      setNotes((n.data ?? []) as Note[]); setInts(i)
      setVariants(v)
      setErr('')
    } catch (e) {
      if (req === reqRef.current) setErr((e as { message?: string }).message ?? 'Could not load marker data.')
    }
  }, [person, id, b])
  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load() }
    void run()
    return () => { active = false }
  }, [load])

  const series = useMemo(() => toSeries(meas, b, conversions), [meas, b, conversions])
  const noteCount = useMemo(() => {
    const c = new Map<string, number>()
    for (const n of notes) if (n.measurement_id) c.set(n.measurement_id, (c.get(n.measurement_id) ?? 0) + 1)
    return c
  }, [notes])
  const markers = useMemo(() => showMarkers ? changesOf(ints).map((c) => ({ date: c.date, label: changeText(c) })) : [], [ints, showMarkers])
  const relatedVariants = useMemo(() => (b ? variantsForBiomarker(familyOf(b), variants) : []), [b, variants])
  const chartTargets = useMemo(() => targets.map((t) => ({ from: t.effective_from, low: t.target_low, high: t.target_high })), [targets])
  const chartPoints = useMemo(() => series.map((p) => ({
    id: p.m.id, date: p.m.measured_on, value: p.value, refLow: p.refLow, refHigh: p.refHigh, lab: p.m.lab_provider,
    printed: p.printed && (rangeText(p.printed.low, p.printed.high, fmtNum) || 'no range'),
    original: p.converted ? `${fmtNum(p.m.value)} ${p.m.unit}` : undefined, noteCount: noteCount.get(p.m.id) ?? 0,
  })), [series, noteCount])

  if (!person) return null
  if (!b) return <div className="card">Marker not found. <Link to="/biomarkers">Back to biomarkers</Link></div>
  const last = series.at(-1)
  const prev = series.at(-2)
  const delta = last && prev ? last.value - prev.value : null
  const pct = last && prev ? pctChange(last.value, prev.value) : null
  const target = currentTarget(targets, b.id)
  const status = last ? assess(last, target) : null
  const selPt = series.find((p) => p.m.id === selected) ?? null
  const otherMethods = biomarkers.filter((x) => x.id !== b.id && familyOf(x) === familyOf(b))
  const inGroups = groups.filter((g) => g.biomarkerIds.includes(b.id))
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
  const delNote = async (n: Note) => {
    const { error } = await supabase.from('notes').delete().eq('id', n.id)
    if (error) return setErr(error.message)
    setNotes((cur) => cur.filter((x) => x.id !== n.id))
  }
  const delMeas = async (m: Measurement) => {
    if (!confirm('Delete this result?')) return
    const { error } = await supabase.from('measurements').delete().eq('id', m.id)
    if (error) return setErr(error.message)
    invalidatePerson(person.id, 'measurements')
    setSelected(null)
    setMeas((cur) => cur.filter((x) => x.id !== m.id))
  }

  return (
    <div>
      <Link className="crumb" to="/biomarkers"><ArrowLeft size={14} /> Biomarkers</Link>
      <div className="page-head">
        <div>
          <h1>{b.name}</h1>
          <div className="muted">
            {person.display_name}{b.canonical_unit ? ` · ${b.canonical_unit}` : ''}{labs.length ? ` · from ${labs.join(', ')}` : ''}
          </div>
          {(b.method || otherMethods.length > 0) && (
            <div className="row small" style={{ marginTop: 6, gap: 10 }}>
              {b.method && <span className="muted">{b.method}</span>}
              {otherMethods.map((x) => <Link key={x.id} to={`/biomarkers/${x.id}`}>See {x.name}</Link>)}
            </div>
          )}
          {inGroups.length > 0 && (
            <div className="row small" style={{ marginTop: 6, gap: 10 }}>
              <span className="muted">See with related markers:</span>
              {inGroups.map((g) => <Link key={g.key} to={`/biomarkers/groups/${g.key}`}>{g.name}</Link>)}
            </div>
          )}
        </div>
        <div className="row">
          <button type="button" onClick={() => setAddOpen(true)}><Plus size={15} /> Add a result</button>
          <button type="button" className="primary" onClick={() => setTargetOpen(true)}>
            <SlidersHorizontal size={15} /> {target ? 'Change your range' : 'Set your range'}
          </button>
        </div>
      </div>

      <div className="grid3" style={{ marginBottom: 18 }}>
        <div className="stat-card">
          <div className="eyebrow">Latest</div>
          <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
            <span className="stat-val num">{last ? fmtNum(last.value) : '–'}</span>
            {b.canonical_unit && <span className="muted small">{b.canonical_unit}</span>}
            {delta != null && delta !== 0 && (
              <span className="badge num" style={{ marginLeft: 'auto' }}>
                {delta > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {delta > 0 ? '+' : ''}{fmtNum(delta)}
                {pct != null ? ` (${pct > 0 ? '+' : ''}${Math.abs(pct) < 10 ? +pct.toFixed(1) : pct.toFixed(0)}%)` : ''}
              </span>
            )}
          </div>
          <div className="muted xs num">{last ? `Tested ${fmtDate(last.m.measured_on)}` : 'No results yet'}</div>
        </div>

        <div className="stat-card">
          <div className="eyebrow">Your range</div>
          <div className="stat-val num" style={{ fontSize: 22 }}>
            {target ? (
              <>{rangeText(target.target_low, target.target_high, fmtNum)} <span className="muted small" style={{ fontWeight: 400 }}>{b.canonical_unit}</span></>
            ) : (
              <span className="muted" style={{ fontWeight: 500 }}>Not set</span>
            )}
          </div>
          <div className="muted xs">
            {target ? `${target.note ? `${target.note} · ` : ''}since ${fmtDate(target.effective_from)}` : 'Set personal limits to track your own goal'}
          </div>
        </div>

        <div className="stat-card">
          <div className="eyebrow">Status</div>
          <div>{status ? <StatusBadge a={status} big /> : <span className="stat-val muted">–</span>}</div>
          <div className="muted xs">
            {last && (last.refLow != null || last.refHigh != null)
              ? `${rangeName(last)} ${rangeText(last.refLow, last.refHigh, fmtNum)}${last.printed ? ' (Quest and LabCorp combined)' : last.m.lab_provider ? ` (${last.m.lab_provider})` : ''}`
              : 'No lab range on the latest result'}
          </div>
        </div>
      </div>

      {relatedVariants.length > 0 && (
        <div className="dna-banner">
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="row" style={{ gap: 7, marginBottom: 6 }}>
              <Dna size={15} style={{ color: 'var(--accent)' }} />
              <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>Genetic context</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {relatedVariants.map((v) => {
                const sig = classifySignificance(v.significance)
                return (
                  <div key={v.id} className="row small" style={{ gap: 8 }}>
                    <b>{v.gene}</b>
                    {v.genotype && <span className="badge badge-accent num">{v.genotype}</span>}
                    {v.significance && <span className={`badge ${sig.badgeClass}`}>{v.significance}</span>}
                    {v.interpretation && <span className="muted">{v.interpretation}</span>}
                  </div>
                )
              })}
            </div>
          </div>
          <Link to="/genetics" className="row small" style={{ gap: 4, fontWeight: 500, whiteSpace: 'nowrap' }}>
            View genetics <ArrowRight size={13} />
          </Link>
        </div>
      )}

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Over time</h2>
          <label className="row small" style={{ margin: 0, gap: 7, cursor: 'pointer' }}>
            <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} />
            Show supplement &amp; routine changes
          </label>
        </div>
        <SeriesChart
          unit={b.canonical_unit}
          selectedId={selected}
          onSelect={(pid) => { setSelected(pid); setNoteFor('point') }}
          targets={chartTargets}
          markers={markers}
          points={chartPoints}
        />
        <div className="muted xs" style={{ marginTop: 8 }}>Click any point on the chart to select it and attach a note to that draw.</div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Notes</h2>
          <div className="row" style={{ marginBottom: 10 }}>
            <button type="button" className={`chip ${noteFor === 'series' ? 'on' : ''}`} onClick={() => setNoteFor('series')}>About this marker</button>
            <button type="button" className={`chip ${noteFor === 'point' ? 'on' : ''}`} disabled={!selPt} onClick={() => setNoteFor('point')}>
              {selPt ? `About the ${fmtDate(selPt.m.measured_on)} result` : 'Select a result to note it'}
            </button>
          </div>
          <textarea value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Dr. Purohit wants this under 80. Fasting not confirmed for this draw…" />
          <div className="row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="primary" onClick={addNote} disabled={!noteBody.trim()}>Add note</button>
          </div>
          {err && <div className="err">{err}</div>}
          <div style={{ marginTop: 14 }}>
            {notes.length === 0 && <div className="muted small">No notes yet.</div>}
            {notes.map((n) => {
              const mp = series.find((p) => p.m.id === n.measurement_id)
              return (
                <div key={n.id} style={{ padding: '10px 0', borderTop: '1px solid var(--grid)' }}>
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <span className="muted xs">
                      {mp ? (
                        <>On the <button type="button" className="link xs" onClick={() => setSelected(mp.m.id)}>{fmtDate(mp.m.measured_on)} result ({fmtNum(mp.value)})</button></>
                      ) : `General · ${fmtDate(n.noted_on)}`}
                    </span>
                    <button type="button" className="link xs danger" onClick={() => delNote(n)}>Delete</button>
                  </div>
                  <div className="pre small">{n.body}</div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="card">
          <div className="row between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>All results</h2>
            <span className="xs muted num">{series.length} {series.length === 1 ? 'draw' : 'draws'}</span>
          </div>
          <div className="scroll">
            <table>
              <thead><tr><th>Date</th><th>Value</th><th>Lab range</th><th>Lab</th><th /></tr></thead>
              <tbody>
                {[...series].reverse().map((p) => {
                  const dev = deviation(p.value, p.refLow, p.refHigh)
                  return (
                    <tr
                      key={p.m.id}
                      className="click"
                      onClick={() => { setSelected(p.m.id); setNoteFor('point') }}
                      style={p.m.id === selected ? { background: 'var(--accent-soft)' } : undefined}
                    >
                      <td className="num small" style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.m.measured_on)}</td>
                      <td className="num">
                        <b>{fmtNum(p.value)}</b>
                        {dev.side && (
                          <span className={`badge ${badgeTone({ ...dev, status: 'out_of_range' })}`} style={{ marginLeft: 7 }}>
                            <SeverityBars level={dev.level} />{deviationText(dev)}
                          </span>
                        )}
                        {p.converted && <div className="muted xs">{fmtNum(p.m.value)} {p.m.unit}</div>}
                      </td>
                      <td className="num xs muted">
                        {rangeText(p.refLow, p.refHigh, fmtNum) || p.m.ref_text || '–'}
                        {p.printed && <div className="quiet">Printed: {rangeText(p.printed.low, p.printed.high, fmtNum) || 'none'}</div>}
                      </td>
                      <td className="xs muted">{p.m.lab_provider}<div className="quiet">{p.m.raw_name}</div></td>
                      <td>
                        <button
                          type="button"
                          className="link xs danger hover-reveal"
                          aria-label={`Delete result from ${fmtDate(p.m.measured_on)}`}
                          onClick={(e) => { e.stopPropagation(); void delMeas(p.m) }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {meas.length > series.length && (
            <p className="muted xs" style={{ marginTop: 10 }}>
              {meas.length - series.length} result(s) are not charted because they are not numeric or use a unit that can't be converted.
            </p>
          )}
        </div>
      </div>

      {targetOpen && <TargetForm biomarkerId={b.id} name={b.short_name ?? b.name} unit={b.canonical_unit} current={target} history={targets} onClose={() => setTargetOpen(false)} onSaved={load} />}
      {addOpen && <ResultForm biomarkerId={b.id} name={b.name} unit={b.canonical_unit} onClose={() => setAddOpen(false)} onSaved={load} />}
    </div>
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
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" className="primary" onClick={save}>Save</button>
      </div>
    </Modal>
  )
}
