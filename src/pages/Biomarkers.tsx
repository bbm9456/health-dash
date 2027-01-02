import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Search, SlidersHorizontal, Upload } from 'lucide-react'
import { getMeasurements, getTargets, invalidatePerson } from '../lib/cache'
import { fmtDate, fmtNum, useApp } from '../lib/app'
import type { Biomarker, Measurement, Target } from '../lib/types'
import { RangeGauge } from '../components/RangeGauge'
import { Sparkline } from '../components/SeriesChart'
import { CardSkeleton } from '../components/Skeleton'
import { StatusBadge } from '../components/StatusBadge'
import { statusColor } from '../lib/charts'
import { TargetForm } from '../components/TargetForm'
import { currentTarget, latestRows, needsAttention, rangeText, type Row } from '../lib/series'
import { AREAS, inArea } from '../lib/areas'
import { GroupLinks } from '../components/GroupLinks'
import { buildSearchIndex, categoryLabel, categoryOf, searchMarkers } from '../lib/markerSearch'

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

export function BiomarkersPage() {
  const { person, biomarkers, aliases, conversions } = useApp()
  const nav = useNavigate()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [q, setQ] = useState('')
  const [only, setOnly] = useState<'all' | 'attention'>('all')
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const loaded = loadedFor === (person?.id ?? null)

  const [rangeFor, setRangeFor] = useState<Biomarker | null>(null)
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
    let active = true
    void Promise.all([getMeasurements(person.id), getTargets(person.id)]).then(([m, t]) => {
      if (!active) return
      setMeas(m); setTargets(t); setErr(''); setLoadedFor(person.id)
    }).catch((e) => {
      if (active) { setErr((e as { message?: string }).message ?? 'Could not load biomarkers.'); setLoadedFor(person.id) }
    })
    return () => { active = false }
  }, [person])
  const reloadTargets = useCallback(async () => {
    if (!person) return
    invalidatePerson(person.id, 'targets')
    try { setTargets(await getTargets(person.id)) } catch { /* ignore */ }
  }, [person])

  const allRows = useMemo(() => latestRows(meas, targets, biomarkers, conversions), [meas, targets, biomarkers, conversions])
  const area = AREAS.find((x) => x.key === params.get('area')) ?? null
  const rows = useMemo(() => (area ? allRows.filter((r) => inArea(area, r.b)) : allRows), [allRows, area])

  const unmatched = useMemo(() => {
    const names = new Map<string, number>()
    for (const m of meas) if (!m.biomarker_id) names.set(m.raw_name, (names.get(m.raw_name) ?? 0) + 1)
    return [...names.entries()]
  }, [meas])

  const index = useMemo(() => buildSearchIndex(allRows.map((r) => r.b), aliases), [allRows, aliases])
  const found = useMemo(() => (q.trim() ? new Set(searchMarkers(index, q).flatMap((s) => s.markers.map((b) => b.id))) : null), [index, q])
  const shown = useMemo(
    () => rows.filter((r) => (!found || found.has(r.b.id)) && (only === 'all' || needsAttention(r.status))),
    [rows, found, only],
  )
  const groups = useMemo<{ key: string; title: string; rows: Row[] }[]>(() => {
    if (sortKey) return [{ key: 'sorted', title: SORT_LABEL[sortKey][asc ? 1 : 0], rows: sortRows(shown, sortKey, asc) }]
    const byCat = new Map<string, Row[]>()
    for (const r of shown) {
      const c = categoryOf(r.b)
      const list = byCat.get(c)
      if (list) list.push(r)
      else byCat.set(c, [r])
    }
    return [...byCat.entries()].map(([c, rs]) => ({ key: c, title: categoryLabel(c), rows: rs }))
  }, [shown, sortKey, asc])
  const sortHead = (key: SortKey, label: string) => (
    <th aria-sort={sortKey === key ? (asc ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="sorthead" onClick={() => setSort(key, sortKey === key && !asc)}>
        {label}
        {sortKey === key ? (asc ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />) : <ArrowUpDown size={12} style={{ opacity: 0.5 }} aria-hidden="true" />}
      </button>
    </th>
  )
  const attention = useMemo(() => rows.filter((r) => needsAttention(r.status)).length, [rows])

  if (!person) return null
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Biomarkers</h1>
          <div className="muted">Labs, DEXA, and vitals for {person.display_name} — latest value, range position, and trend.</div>
        </div>
        <Link to="/import"><button type="button" className="primary"><Upload size={15} /> Import results</button></Link>
      </div>

      {err ? (
        <div className="err">Could not load biomarkers: {err}</div>
      ) : !loaded ? (
        <CardSkeleton rows={7} />
      ) : allRows.length === 0 ? (
        <div className="card" style={{ padding: '32px 24px', textAlign: 'center' }}>
          <h2>No results yet</h2>
          <p className="muted"><Link to="/import">Import a lab report, DEXA report, or spreadsheet</Link> to see trends here.</p>
        </div>
      ) : (
        <>
          <div className="toolbar">
            <div className="input-icon" style={{ flex: '1 1 210px', maxWidth: 280 }}>
              <Search aria-hidden="true" />
              <input placeholder="Filter this list…" aria-label="Filter markers" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select
              aria-label="Health area"
              style={{ width: 'auto' }}
              value={area?.key ?? ''}
              onChange={(e) => { const v = e.target.value; setParams((p) => { if (v) p.set('area', v); else p.delete('area'); return p }, { replace: true }) }}
            >
              <option value="">All areas</option>
              {AREAS.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
            </select>
            <button type="button" className={`chip ${only === 'all' ? 'on' : ''}`} onClick={() => setOnly('all')}>
              All <span className="chip-count">{rows.length}</span>
            </button>
            <button type="button" className={`chip ${only === 'attention' ? 'on' : ''}`} onClick={() => setOnly('attention')}>
              Needs attention <span className="chip-count">{attention}</span>
            </button>
            <select
              aria-label="Sort markers"
              style={{ width: 'auto', marginLeft: 'auto' }}
              value={sortKey ? `${sortKey}:${asc ? 'asc' : 'desc'}` : ''}
              onChange={(e) => { const [k, d] = e.target.value.split(':'); setSort((k || null) as SortKey | null, d === 'asc') }}
            >
              <option value="">Grouped by type</option>
              {SORT_KEYS.flatMap((k) => (['desc', 'asc'] as const).map((d, i) => <option key={k + d} value={`${k}:${d}`}>{SORT_LABEL[k][i]}</option>))}
            </select>
          </div>

          <GroupLinks rows={allRows} />

          {shown.length === 0 && <div className="card muted">No markers match your filter.</div>}

          {groups.map((g) => (
            <div className="card" key={g.key}>
              <div className="row between" style={{ marginBottom: 10 }}>
                <h2 style={{ margin: 0 }}>{g.title}</h2>
                <span className="xs muted num">{g.rows.length} {g.rows.length === 1 ? 'marker' : 'markers'}</span>
              </div>
              <div className="scroll">
                <table className="stack">
                  <thead>
                    <tr>
                      <th>Marker</th>
                      <th>Latest</th>
                      {sortHead('change', 'Change')}
                      <th>Trend</th>
                      <th>Range</th>
                      {sortHead('status', 'Status')}
                      {sortHead('date', 'Last tested')}
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map(({ b, series, last, delta, pct, target, status }) => {
                      const labRange = rangeText(last.refLow, last.refHigh, fmtNum)
                      const own = target && { low: target.target_low, high: target.target_high }
                      const lab = { low: last.refLow, high: last.refHigh }
                      const sub = [b.short_name && b.short_name !== b.name ? b.name : '', sortKey ? categoryLabel(categoryOf(b)) : ''].filter(Boolean).join(' · ')
                      return (
                        <tr key={b.id} className="click" onClick={() => nav(`/biomarkers/${b.id}`)}>
                          <td>
                            <Link to={`/biomarkers/${b.id}`} onClick={(e) => e.stopPropagation()} style={{ color: 'var(--ink)' }}>
                              <b>{b.short_name ?? b.name}</b>
                            </Link>
                            {sub && <div className="muted xs">{sub}</div>}
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>
                            <b style={{ fontSize: 15.5 }}>{fmtNum(last.value)}</b>{' '}
                            <span className="muted xs">{b.canonical_unit}</span>
                          </td>
                          <td className="num muted small" style={{ whiteSpace: 'nowrap' }}>
                            {delta == null ? '–' : delta === 0 ? 'No change' : (
                              <>
                                <span style={{ fontWeight: 500, color: 'var(--ink-2)' }}>{delta > 0 ? '+' : ''}{fmtNum(delta)}</span>
                                {pct != null && <div className="xs muted">{pct > 0 ? '+' : ''}{Math.abs(pct) < 10 ? +pct.toFixed(1) : pct.toFixed(0)}%</div>}
                              </>
                            )}
                          </td>
                          <td>
                            <Sparkline values={series.map((p) => p.value)} lab={lab} own={own} color={statusColor(status)} />
                          </td>
                          <td className="num xs">
                            <div className="gauge-wrap">
                              <RangeGauge value={last.value} lab={lab} own={own} status={status} />
                              <div className="row between" style={{ gap: 6, flexWrap: 'nowrap' }}>
                                <div className="muted" style={{ lineHeight: 1.3 }}>
                                  {target && <div style={{ color: 'var(--good-ink)', fontWeight: 500 }}>Yours {rangeText(target.target_low, target.target_high, fmtNum)}</div>}
                                  <div>{labRange ? `Lab ${labRange}` : 'No lab range'}</div>
                                </div>
                                <button
                                  type="button"
                                  className="link xs hover-reveal"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}
                                  aria-label={`${target ? 'Edit' : 'Set'} your range for ${b.short_name ?? b.name}`}
                                  onClick={(e) => { e.stopPropagation(); setRangeFor(b) }}
                                >
                                  <SlidersHorizontal size={11} aria-hidden="true" />
                                  {target ? 'Edit' : 'Set'}
                                </button>
                              </div>
                            </div>
                          </td>
                          <td><StatusBadge a={status} /></td>
                          <td className="muted small num" style={{ whiteSpace: 'nowrap' }}>{fmtDate(last.m.measured_on)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          <p className="muted xs">In the trend charts and range bars, neutral shading is the lab reference range from the latest result and green is your own range.</p>
          <p className="muted xs">Slightly, moderately, and far describe distance outside the range: under 15%, 15 to 50%, and over 50% of the limit or of the range's width, whichever shows the bigger gap. They are not a medical judgement.</p>

          {!area && unmatched.length > 0 && (
            <div className="card" style={{ marginTop: 14 }}>
              <h2>Not matched to a marker yet</h2>
              <p className="muted small">These results were saved under the lab's own name. Match them on the <Link to="/import">import page</Link> the next time they appear, or re-import the file.</p>
              <div className="row">{unmatched.map(([n, c]) => <span key={n} className="badge">{n} · {c}</span>)}</div>
            </div>
          )}
        </>
      )}

      {rangeFor && (
        <TargetForm
          biomarkerId={rangeFor.id}
          name={rangeFor.short_name ?? rangeFor.name}
          unit={rangeFor.canonical_unit}
          current={currentTarget(targets, rangeFor.id)}
          history={targets.filter((t) => t.biomarker_id === rangeFor.id)}
          onClose={() => setRangeFor(null)}
          onSaved={reloadTargets}
        />
      )}
    </div>
  )
}
