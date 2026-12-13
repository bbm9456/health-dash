import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { fmtDate, fmtNum, useApp } from '../lib/app'
import { CATEGORY_LABELS, type Measurement, type Target } from '../lib/types'
import { Sparkline } from '../components/SeriesChart'
import { currentTarget, rangeText, statusOf, STATUS_LABEL, toSeries } from '../lib/series'

export function BiomarkersPage() {
  const { person, biomarkers, conversions } = useApp()
  const nav = useNavigate()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [q, setQ] = useState('')
  const [only, setOnly] = useState<'all' | 'attention'>('all')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!person) return
    setLoaded(false)
    void Promise.all([
      supabase.from('measurements').select('*').eq('person_id', person.id).order('measured_on'),
      supabase.from('targets').select('*').eq('person_id', person.id),
    ]).then(([m, t]) => { setMeas((m.data ?? []) as Measurement[]); setTargets((t.data ?? []) as Target[]); setLoaded(true) })
  }, [person])

  const rows = useMemo(() => {
    const by = new Map<string, Measurement[]>()
    for (const m of meas) if (m.biomarker_id) by.set(m.biomarker_id, [...(by.get(m.biomarker_id) ?? []), m])
    return biomarkers.filter((b) => by.has(b.id)).map((b) => {
      const series = toSeries(by.get(b.id)!, b, conversions)
      const last = series.at(-1), prev = series.at(-2)
      const target = currentTarget(targets, b.id)
      return { b, series, last, prev, target, status: last ? statusOf(last, target) : 'none' as const, count: by.get(b.id)!.length }
    }).filter((r) => r.last)
  }, [meas, targets, biomarkers, conversions])

  const unmatched = useMemo(() => {
    const names = new Map<string, number>()
    for (const m of meas) if (!m.biomarker_id) names.set(m.raw_name, (names.get(m.raw_name) ?? 0) + 1)
    return [...names.entries()]
  }, [meas])

  const shown = rows.filter((r) => (!q || `${r.b.name} ${r.b.short_name}`.toLowerCase().includes(q.toLowerCase()))
    && (only === 'all' || r.status === 'off_target' || r.status === 'out_of_range'))
  const cats = [...new Set(shown.map((r) => r.b.household_id ? 'custom' : r.b.category))]
  const attention = rows.filter((r) => r.status === 'off_target' || r.status === 'out_of_range').length

  if (!person) return null
  return (
    <div>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h1>Biomarkers</h1><div className="muted">Labs, DEXA and vitals for {person.display_name}, latest value and trend.</div></div>
        <Link to="/import"><button className="primary">Import results</button></Link>
      </div>
      {loaded && rows.length === 0 ? (
        <div className="card"><h2>No results yet</h2><p className="muted"><Link to="/import">Import a lab report, DEXA report or spreadsheet</Link> to see trends here.</p></div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <input style={{ maxWidth: 260 }} placeholder="Search markers" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className={`chip ${only === 'all' ? 'on' : ''}`} onClick={() => setOnly('all')}>All {rows.length}</button>
            <button className={`chip ${only === 'attention' ? 'on' : ''}`} onClick={() => setOnly('attention')}>Needs attention {attention}</button>
          </div>
          {cats.map((c) => (
            <div className="card" key={c}>
              <h2>{CATEGORY_LABELS[c] ?? c}</h2>
              <table>
                <thead><tr><th>Marker</th><th>Latest</th><th>Change</th><th>Trend</th><th>Target or lab range</th><th>Status</th><th>Last tested</th></tr></thead>
                <tbody>
                  {shown.filter((r) => (r.b.household_id ? 'custom' : r.b.category) === c).map(({ b, series, last, prev, target, status }) => {
                    const st = STATUS_LABEL[status]
                    const delta = prev ? last!.value - prev.value : null
                    return (
                      <tr key={b.id} className="click" onClick={() => nav(`/biomarkers/${b.id}`)}>
                        <td><Link to={`/biomarkers/${b.id}`} onClick={(e) => e.stopPropagation()}><b>{b.short_name ?? b.name}</b></Link>{b.short_name && b.short_name !== b.name ? <div className="muted small">{b.name}</div> : null}</td>
                        <td className="num"><b>{fmtNum(last!.value)}</b> <span className="muted small">{b.canonical_unit}</span></td>
                        <td className="num muted small">{delta == null ? '' : `${delta > 0 ? '+' : ''}${fmtNum(delta)}`}</td>
                        <td><Sparkline values={series.map((p) => p.value)} low={target?.target_low} high={target?.target_high} /></td>
                        <td className="num small">{target
                          ? <>Target {rangeText(target.target_low, target.target_high, fmtNum)}</>
                          : <span className="muted">{rangeText(last!.refLow, last!.refHigh, fmtNum) || 'No range'}</span>}</td>
                        <td><span className="badge"><b style={{ color: st.color }}>{st.icon}</b>{st.text}</span></td>
                        <td className="muted small num">{fmtDate(last!.m.measured_on)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}
          {unmatched.length > 0 && (
            <div className="card">
              <h2>Not matched to a marker yet</h2>
              <p className="muted small">These results were saved under the lab's own name. Match them on the <Link to="/import">import page</Link> the next time they appear, or re-import the file.</p>
              <div className="row">{unmatched.map(([n, c]) => <span key={n} className="badge">{n} · {c}</span>)}</div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
