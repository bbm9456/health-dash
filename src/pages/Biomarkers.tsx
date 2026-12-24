import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { fetchMeasurements, supabase } from '../lib/supabase'
import { fmtDate, fmtNum, useApp } from '../lib/app'
import { CATEGORY_LABELS, type Biomarker, type Measurement, type Target } from '../lib/types'
import { Sparkline } from '../components/SeriesChart'
import { StatusBadge } from '../components/StatusBadge'
import { TargetForm } from '../components/TargetForm'
import { currentTarget, latestRows, needsAttention, rangeText, type Row } from '../lib/series'
import { AREAS, inArea } from '../lib/areas'

type SortKey = 'change' | 'status' | 'date'
const SORT_KEYS: SortKey[] = ['change', 'status', 'date']
const SORT_LABEL: Record<SortKey, [desc: string, asc: string]> = {
  change: ['Biggest change', 'Smallest change'],
  status: ['Furthest outside range', 'In range first'],
  date: ['Newest test', 'Oldest test'],
}

/** Null means "nothing to compare", and always sorts last whichever way the list runs. */
const sortValue: Record<SortKey, (r: Row) => number | string | null> = {
  change: (r) => (r.delta === 0 ? 0 : r.pct == null ? null : Math.abs(r.pct)),
  status: (r) => (r.status.status === 'none' ? null : r.status.side ? 1 + r.status.level * 1000 + Math.min(r.status.excess, 999) : 0),
  date: (r) => r.last.m.measured_on,
}
function sortRows(rows: Row[], key: SortKey, asc: boolean) {
  const val = sortValue[key]
  return [...rows].sort((x, y) => {
    const a = val(x), c = val(y)
    if (a == null || c == null) return a === c ? 0 : a == null ? 1 : -1
    return (a < c ? -1 : a > c ? 1 : 0) * (asc ? 1 : -1)
  })
}
const catOf = (b: Biomarker) => (b.household_id ? 'custom' : b.category)

export function BiomarkersPage() {
  const { person, biomarkers, conversions } = useApp()
  const nav = useNavigate()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [q, setQ] = useState('')
  const [only, setOnly] = useState<'all' | 'attention'>('all')
  const [loaded, setLoaded] = useState(false)

  const [rangeFor, setRangeFor] = useState<Biomarker | null>(null)
  // Kept in the address so going into a marker and back doesn't lose the order.
  const [params, setParams] = useSearchParams()
  const sortKey = SORT_KEYS.find((k) => k === params.get('sort')) ?? null
  const asc = params.get('dir') === 'asc'
  const setSort = (key: SortKey | null, up = false) => setParams((p) => {
    p.delete('sort'); p.delete('dir')
    if (key) { p.set('sort', key); if (up) p.set('dir', 'asc') }
    return p
  }, { replace: true })

  useEffect(() => {
    if (!person) return
    setLoaded(false)
    void Promise.all([
      fetchMeasurements(person.id),
      supabase.from('targets').select('*').eq('person_id', person.id),
    ]).then(([m, t]) => { setMeas(m); setTargets((t.data ?? []) as Target[]); setLoaded(true) })
  }, [person])
  const reloadTargets = useCallback(async () => {
    if (!person) return
    const { data } = await supabase.from('targets').select('*').eq('person_id', person.id)
    if (data) setTargets(data as Target[])
  }, [person])

  const allRows = useMemo(() => latestRows(meas, targets, biomarkers, conversions), [meas, targets, biomarkers, conversions])
  const area = AREAS.find((x) => x.key === params.get('area')) ?? null
  const rows = useMemo(() => (area ? allRows.filter((r) => inArea(area, r.b)) : allRows), [allRows, area])

  const unmatched = useMemo(() => {
    const names = new Map<string, number>()
    for (const m of meas) if (!m.biomarker_id) names.set(m.raw_name, (names.get(m.raw_name) ?? 0) + 1)
    return [...names.entries()]
  }, [meas])

  const shown = rows.filter((r) => (!q || `${r.b.name} ${r.b.short_name}`.toLowerCase().includes(q.toLowerCase()))
    && (only === 'all' || needsAttention(r.status)))
  const groups: { key: string; title: string; rows: Row[] }[] = sortKey
    ? [{ key: 'sorted', title: SORT_LABEL[sortKey][asc ? 1 : 0], rows: sortRows(shown, sortKey, asc) }]
    : [...new Set(shown.map((r) => catOf(r.b)))].map((c) => ({ key: c, title: CATEGORY_LABELS[c] ?? c, rows: shown.filter((r) => catOf(r.b) === c) }))
  const sortHead = (key: SortKey, label: string) => (
    <th aria-sort={sortKey === key ? (asc ? 'ascending' : 'descending') : undefined}>
      <button className="sorthead" onClick={() => setSort(key, sortKey === key && !asc)}>
        {label} <span aria-hidden="true">{sortKey === key ? (asc ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  )
  const attention = rows.filter((r) => needsAttention(r.status)).length

  if (!person) return null
  return (
    <div>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h1>Biomarkers</h1><div className="muted">Labs, DEXA and vitals for {person.display_name}, latest value and trend.</div></div>
        <Link to="/import"><button className="primary">Import results</button></Link>
      </div>
      {loaded && allRows.length === 0 ? (
        <div className="card"><h2>No results yet</h2><p className="muted"><Link to="/import">Import a lab report, DEXA report or spreadsheet</Link> to see trends here.</p></div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <input style={{ maxWidth: 260 }} placeholder="Search markers" value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Health area" style={{ width: 'auto' }} value={area?.key ?? ''}
              onChange={(e) => { const v = e.target.value; setParams((p) => { if (v) p.set('area', v); else p.delete('area'); return p }, { replace: true }) }}>
              <option value="">All areas</option>
              {AREAS.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
            </select>
            <button className={`chip ${only === 'all' ? 'on' : ''}`} onClick={() => setOnly('all')}>All {rows.length}</button>
            <button className={`chip ${only === 'attention' ? 'on' : ''}`} onClick={() => setOnly('attention')}>Needs attention {attention}</button>
            <select aria-label="Sort markers" style={{ width: 'auto', marginLeft: 'auto' }} value={sortKey ? `${sortKey}:${asc ? 'asc' : 'desc'}` : ''}
              onChange={(e) => { const [k, d] = e.target.value.split(':'); setSort((k || null) as SortKey | null, d === 'asc') }}>
              <option value="">Grouped by type</option>
              {SORT_KEYS.flatMap((k) => (['desc', 'asc'] as const).map((d, i) => <option key={k + d} value={`${k}:${d}`}>{SORT_LABEL[k][i]}</option>))}
            </select>
          </div>
          {loaded && shown.length === 0 && <div className="card muted">No markers match.</div>}
          {groups.map((g) => (
            <div className="card" key={g.key}>
              <h2>{g.title}</h2>
              <div className="scroll"><table className="stack">
                <thead><tr><th>Marker</th><th>Latest</th>{sortHead('change', 'Change')}<th>Trend</th><th>Range</th>{sortHead('status', 'Status')}{sortHead('date', 'Last tested')}</tr></thead>
                <tbody>
                  {g.rows.map(({ b, series, last, delta, pct, target, status }) => {
                    const labRange = rangeText(last.refLow, last.refHigh, fmtNum)
                    const sub = [b.short_name && b.short_name !== b.name ? b.name : '', sortKey ? CATEGORY_LABELS[catOf(b)] ?? catOf(b) : ''].filter(Boolean).join(' · ')
                    return (
                      <tr key={b.id} className="click" onClick={() => nav(`/biomarkers/${b.id}`)}>
                        <td><Link to={`/biomarkers/${b.id}`} onClick={(e) => e.stopPropagation()}><b>{b.short_name ?? b.name}</b></Link>{sub && <div className="muted small">{sub}</div>}</td>
                        <td className="num"><b>{fmtNum(last.value)}</b> <span className="muted small">{b.canonical_unit}</span></td>
                        <td className="num muted small">{delta == null ? '' : delta === 0 ? 'No change' : <>
                          {delta > 0 ? '+' : ''}{fmtNum(delta)}{pct != null && <div>{pct > 0 ? '+' : ''}{Math.abs(pct) < 10 ? +pct.toFixed(1) : pct.toFixed(0)}%</div>}</>}</td>
                        <td><Sparkline values={series.map((p) => p.value)} lab={{ low: last.refLow, high: last.refHigh }}
                          own={target && { low: target.target_low, high: target.target_high }} /></td>
                        <td className="num small">
                          {target && <div>Yours {rangeText(target.target_low, target.target_high, fmtNum)}</div>}
                          <div className="muted">{labRange ? `Lab ${labRange}` : 'No lab range'}</div>
                          <button className="link small" aria-label={`${target ? 'Edit' : 'Set'} your range for ${b.short_name ?? b.name}`}
                            onClick={(e) => { e.stopPropagation(); setRangeFor(b) }}>{target ? 'Edit your range' : 'Set your range'}</button>
                        </td>
                        <td><StatusBadge a={status} /></td>
                        <td className="muted small num">{fmtDate(last.m.measured_on)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></div>
            </div>
          ))}
          <p className="muted small">In the trend charts, grey shading is the lab range from the latest result and green is your own range.</p>
          <p className="muted small">Slightly, moderately and far describe distance outside the range: under 15%, 15 to 50%, and over 50% of the limit or of the range's width, whichever shows the bigger gap. They are not a medical judgement.</p>
          {!area && unmatched.length > 0 && (
            <div className="card">
              <h2>Not matched to a marker yet</h2>
              <p className="muted small">These results were saved under the lab's own name. Match them on the <Link to="/import">import page</Link> the next time they appear, or re-import the file.</p>
              <div className="row">{unmatched.map(([n, c]) => <span key={n} className="badge">{n} · {c}</span>)}</div>
            </div>
          )}
        </>
      )}
      {rangeFor && <TargetForm biomarkerId={rangeFor.id} name={rangeFor.short_name ?? rangeFor.name} unit={rangeFor.canonical_unit} current={currentTarget(targets, rangeFor.id)}
        history={targets.filter((t) => t.biomarker_id === rangeFor.id)} onClose={() => setRangeFor(null)} onSaved={reloadTargets} />}
    </div>
  )
}
