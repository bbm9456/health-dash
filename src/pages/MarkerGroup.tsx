import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { fetchMeasurements, supabase } from '../lib/supabase'
import { fmtDate, fmtNum, useApp } from '../lib/app'
import type { Intervention, Measurement, Target } from '../lib/types'
import { changesOf, changeText } from '../lib/interventions'
import { groupsWithResults, panelsOf, useMarkerGroups, type Panel } from '../lib/markerGroups'
import { familyOf } from '../lib/series'
import { outOfRange } from '../components/SeriesChart'
import { GroupChart } from '../components/GroupChart'
import { GroupForm } from '../components/GroupForm'
import { CardSkeleton } from '../components/Skeleton'

export function MarkerGroupPage() {
  const { key } = useParams()
  const nav = useNavigate()
  const { person, biomarkers, biomarkerById, conversions } = useApp()
  const { groups, loaded: groupsLoaded, failed: groupsFailed, reload } = useMarkerGroups()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [ints, setInts] = useState<Intervention[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [showChanges, setShowChanges] = useState(true)
  const [form, setForm] = useState<'new' | 'edit' | null>(null)

  useEffect(() => {
    if (!person) return
    void Promise.all([
      fetchMeasurements(person.id),
      supabase.from('targets').select('*').eq('person_id', person.id),
      supabase.from('interventions').select('*').eq('person_id', person.id),
    ]).then(([m, tg, i]) => {
      setMeas(m); setTargets((tg.data ?? []) as Target[]); setInts((i.data ?? []) as Intervention[])
      setState('ready')
    }).catch(() => setState('failed'))
  }, [person])

  const has = useMemo(() => new Set(meas.flatMap((m) => m.biomarker_id ?? [])), [meas])
  const group = groups.find((g) => g.key === key)
  const ids = group?.biomarkerIds.join()
  const panels = useMemo(() => panelsOf(ids ? ids.split(',') : [], biomarkerById, meas, conversions), [ids, biomarkerById, meas, conversions])
  const changes = useMemo(() => (showChanges ? changesOf(ints).map((c) => ({ date: c.date, label: changeText(c) })) : []), [ints, showChanges])

  if (!person) return null
  const back = <Link className="crumb" to="/biomarkers"><ArrowLeft size={14} /> Biomarkers</Link>
  if (state === 'failed') return <div>{back}<div className="card">The results couldn't be loaded. Check your connection and reload the page.</div></div>
  if (state === 'loading' || (!group && !groupsLoaded)) return <div>{back}<CardSkeleton rows={6} /></div>
  if (!group) {
    return <div>{back}<div className="card">{groupsFailed ? "Your saved groups couldn't be loaded." : `${person.display_name} has no group here.`} <Link to="/biomarkers">Back to biomarkers</Link></div></div>
  }

  const charted = panels.filter((p) => p.series.length)
  const tested = panels.filter((p) => p.results.length)
  const missing = panels.filter((p) => !p.results.length && !tested.some((q) => familyOf(q.b) === familyOf(p.b)))
  const split = panels.filter((p) => p.b.method_of && p.results.length)

  return (
    <div>
      {back}
      <div className="page-head">
        <div>
          <h1>{group.name}</h1>
          <div className="muted">Related markers for {person.display_name}, on one timeline. Each keeps its own scale.</div>
        </div>
        <div className="row">
          <button type="button" onClick={() => setForm('edit')}><Pencil size={14} /> {group.custom ? 'Edit group' : 'Customize a copy'}</button>
          <button type="button" onClick={() => setForm('new')}><Plus size={15} /> New group</button>
        </div>
      </div>

      <div className="group-links" role="group" aria-label="Marker groups">
        {groupsWithResults(groups, has).map((g) => (
          <button key={g.key} type="button" className={`chip ${g.key === group.key ? 'on' : ''}`} aria-pressed={g.key === group.key} onClick={() => nav(`/biomarkers/groups/${g.key}`)}>{g.name}</button>
        ))}
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Over time</h2>
          <label className="row small" style={{ margin: 0, gap: 7, cursor: 'pointer' }}>
            <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} />
            Show supplement &amp; routine changes
          </label>
        </div>
        {charted.length ? <GroupChart panels={charted} targets={targets} markers={changes} /> : <div className="muted small">No numeric results yet.</div>}
        {split.length > 0 && (
          <p className="muted xs" style={{ marginTop: 10 }}>Some markers have a chart for each test method, because the methods give different numbers.</p>
        )}
        {missing.length > 0 && <p className="muted xs" style={{ marginTop: 10 }}>No results yet: {missing.map((p) => p.b.name).join(', ')}.</p>}
      </div>

      {tested.length > 0 && <DrawTable panels={tested} />}

      {form && (
        <GroupForm
          markers={biomarkers.filter((b) => has.has(b.id))}
          start={form === 'edit' ? group : undefined}
          onClose={() => setForm(null)}
          onSaved={(id) => { void reload(); nav(`/biomarkers/groups/${id}`) }}
          onDeleted={() => nav('/biomarkers')}
        />
      )}
    </div>
  )
}

/** Markers down the side, test dates across the top, newest first. */
function DrawTable({ panels }: { panels: Panel[] }) {
  const all = panels.flatMap((p) => p.results)
  const dates = [...new Set(all.map((m) => m.measured_on))].sort().reverse()
  const labsOn = (d: string) => [...new Set(all.filter((m) => m.measured_on === d).flatMap((m) => m.lab_provider ?? []))].join(', ')
  const cell = (p: Panel, m: Measurement) => {
    const pt = p.series.find((s) => s.m.id === m.id)
    // Results in words, or in a unit that can't be converted, are shown as the lab printed them.
    if (!pt) return m.value_text ?? (m.value == null ? 'No value' : `${fmtNum(m.value)} ${m.unit ?? ''}`)
    if (!outOfRange(pt)) return fmtNum(pt.value)
    return <b style={{ color: 'var(--critical-ink)' }}>{fmtNum(pt.value)} {pt.refHigh != null && pt.value > pt.refHigh ? 'H' : 'L'}</b>
  }
  return (
    <div className="card">
      <h2>By blood draw</h2>
      <div className="scroll">
        <table className="group-table">
          <thead>
            <tr>
              <th>Marker</th>
              {dates.map((d) => <th key={d} className="num">{fmtDate(d)}<div className="muted xs" style={{ fontWeight: 400 }}>{labsOn(d)}</div></th>)}
            </tr>
          </thead>
          <tbody>
            {panels.map((p) => (
              <tr key={p.key}>
                <td>
                  <Link to={`/biomarkers/${p.b.id}`} style={{ color: 'var(--ink)' }}><b>{p.b.name}</b></Link>
                  <div className="muted xs">{p.b.canonical_unit}</div>
                </td>
                {dates.map((d) => {
                  const on = p.results.filter((m) => m.measured_on === d)
                  return <td key={d} className="num">{on.length ? on.map((m) => <div key={m.id}>{cell(p, m)}</div>) : <span className="quiet" title="Not tested">–</span>}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted xs" style={{ marginTop: 10 }}>H and L mark results above or below the lab range. Where Quest and LabCorp differ, that is the stricter of the two. A dash means no result that day.</p>
    </div>
  )
}
