import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtDate, fmtNum } from '../lib/app'
import type { Panel } from '../lib/markerGroups'
import { rangeName, rangeText } from '../lib/series'
import type { Target } from '../lib/types'
import { labChanges, LabChangeKey, niceTicks, outOfRange, t, timeTicks, type ChartMarker } from './SeriesChart'

const H = 104, TOP = 14, BOTTOM = 14, LEFT = 44, RIGHT = 16
const DAY = 86400000

/** One small chart per marker, stacked on a single date axis. Pointing at a date reads every marker on that date. */
export function GroupChart({ panels, targets, markers }: { panels: Panel[]; targets: Target[]; markers: ChartMarker[] }) {
  const plot = useRef<HTMLDivElement>(null)
  /** After a tap there is no pointer left to follow, so the reading stays until the next tap. */
  const touch = useRef(false)
  const [w, setW] = useState(700)
  const [date, setDate] = useState<string | null>(null)
  const [change, setChange] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!plot.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)))
    ro.observe(plot.current)
    return () => ro.disconnect()
  }, [])

  const dates = useMemo(() => [...new Set(panels.flatMap((p) => p.series.map((s) => s.m.measured_on)))].sort(), [panels])
  if (!dates.length) return null
  const first = t(dates[0]), last = t(dates[dates.length - 1])
  const pad = Math.max((last - first) * 0.04, 15 * DAY)
  // Changes since the last test stay in view, since the next results will reflect them.
  const x0 = first - pad, x1 = Math.max(last, ...markers.map((k) => t(k.date))) + pad
  const X = (ms: number) => LEFT + ((ms - x0) / (x1 - x0)) * (w - LEFT - RIGHT)
  const changes = [...new Set(markers.map((k) => k.date))].filter((d) => t(d) >= x0 && t(d) <= x1).sort()

  const onChange = markers.filter((k) => k.date === change)

  const nearest = (list: string[], e: React.MouseEvent) => {
    const mx = e.clientX - e.currentTarget.getBoundingClientRect().left
    const off = (d: string) => Math.abs(X(t(d)) - mx)
    const best = list.reduce<string | null>((a, d) => (a == null || off(d) < off(a) ? d : a), null)
    return best == null ? null : { date: best, off: off(best) }
  }
  const pickChange = (e: React.MouseEvent) => {
    const n = nearest(changes, e)
    setDate(null); setChange(n && n.off < 14 ? n.date : null)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Escape') return setDate(null)
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const at = date ? dates.indexOf(date) : dates.length
    setDate(dates[Math.max(0, Math.min(dates.length - 1, at + (e.key === 'ArrowLeft' ? -1 : 1)))])
  }
  const lines = (h: number) => (
    <>
      {changes.map((d) => (
        <line key={d} x1={X(t(d))} x2={X(t(d))} y1={0} y2={h} stroke={d === change ? 'var(--s7)' : 'var(--axis)'} strokeWidth={d === change ? 1.5 : 1} strokeDasharray="3 3" />
      ))}
      {date && <line x1={X(t(date))} x2={X(t(date))} y1={0} y2={h} stroke="var(--ink-3)" />}
    </>
  )

  return (
    <div
      className="group-chart"
      tabIndex={0}
      role="group"
      aria-label="Results over time, one chart per marker. Use the left and right arrow keys to step through test dates."
      onKeyDown={onKey}
      onPointerDown={(e) => { touch.current = e.pointerType !== 'mouse' }}
      onMouseLeave={() => { if (!touch.current) { setDate(null); setChange(null) } }}
    >
      <div className="group-row">
        <div className="small" style={{ minHeight: 20 }} aria-live="polite">
          {date ? <b>{fmtDate(date)}</b> : <span className="muted">Latest results</span>}
        </div>
        <div ref={plot} style={{ position: 'relative' }}>
          <svg
            width={w}
            height={20}
            style={{ display: 'block' }}
            aria-hidden="true"
            onMouseMove={pickChange}
            onClick={pickChange}
            onMouseLeave={() => { if (!touch.current) setChange(null) }}
          >
            <rect width={w} height={20} fill="transparent" />
            {changes.map((d) => <path key={d} d={`M${X(t(d)) - 4.5},6h9l-4.5,7.5z`} fill="var(--s7)" />)}
          </svg>
          {change && (
            <div className="tooltip" style={{ left: Math.max(0, Math.min(X(t(change)) + 10, w - 250)), top: 20 }}>
              <div className="muted xs">{fmtDate(change)} · Supplement or routine change</div>
              {onChange.slice(0, 6).map((k, i) => <div key={i} style={{ fontWeight: 600, marginTop: 2 }}>{k.label}</div>)}
              {onChange.length > 6 && <div className="muted" style={{ marginTop: 2 }}>and {onChange.length - 6} more that day</div>}
            </div>
          )}
        </div>
      </div>

      {panels.map((p) => (
        <PanelRow
          key={p.key} p={p} w={w} X={X} x0={x0} x1={x1} date={date} lines={lines(H)}
          targets={targets.filter((k) => k.biomarker_id === p.b.id)}
          onMove={(e) => { const n = nearest(dates, e); setChange(null); setDate(n ? n.date : null) }}
        />
      ))}

      <div className="group-row panel">
        <div />
        <svg width={w} height={24} style={{ display: 'block' }} aria-hidden="true">
          {timeTicks(x0, x1, w < 480 ? 5 : 8).map((k) => <text key={k.ms} x={X(k.ms)} y={16} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{k.label}</text>)}
        </svg>
      </div>

      <div className="legend">
        <span><i className="dot" style={{ background: 'var(--s1)' }} /> Result</span>
        <span><i className="dot" style={{ background: 'var(--critical)' }} /> Outside lab range (H/L)</span>
        <span><i className="sw" style={{ background: 'var(--ref-band)', border: '1px solid var(--grid)' }} /> {panels.some((p) => p.series.some((k) => k.printed)) ? 'Lab range (the stricter one where Quest and LabCorp differ)' : 'Lab reference range'}</span>
        {panels.some((p) => labChanges(p.series.map((k) => k.m.lab_provider)).size > 0) && <span><LabChangeKey /> Lab changed</span>}
        {targets.some((k) => panels.some((p) => p.b.id === k.biomarker_id)) && (
          <span><i className="sw" style={{ background: 'var(--target-band)', borderTop: '1.5px dashed var(--good)' }} /> Your range</span>
        )}
        {changes.length > 0 && <span><i style={{ color: 'var(--s7)', fontStyle: 'normal' }}>▼</i> Supplement or routine change</span>}
      </div>
    </div>
  )
}

function PanelRow({ p, w, X, x0, x1, date, lines, targets, onMove }: {
  p: Panel; w: number; X: (ms: number) => number; x0: number; x1: number; date: string | null
  lines: React.ReactNode; targets: Target[]; onMove: (e: React.MouseEvent) => void
}) {
  const pts = p.series
  const shown = date ? pts.filter((k) => k.m.measured_on === date).at(-1) : pts.at(-1)
  const steps = [...targets].sort((a, b) => a.effective_from.localeCompare(b.effective_from))

  const vals = pts.map((k) => k.value)
  const min = Math.min(...vals), max = Math.max(...vals)
  const span = max - min || Math.abs(max) || 1
  // A limit far from every result would flatten the line, so it doesn't stretch the scale.
  const limits = [...pts.flatMap((k) => [k.refLow, k.refHigh]), ...steps.flatMap((k) => [k.target_low, k.target_high])]
    .filter((v): v is number => v != null && v > min - span * 3 && v < max + span * 3)
  const ticks = niceTicks(Math.min(min, ...limits), Math.max(max, ...limits), 3)
  const y0 = ticks[0], y1 = ticks[ticks.length - 1]
  const Y = (v: number) => TOP + (1 - (Math.min(y1, Math.max(y0, v)) - y0) / (y1 - y0 || 1)) * (H - TOP - BOTTOM)

  const xs = pts.map((k) => t(k.m.measured_on))
  const switches = labChanges(pts.map((k) => k.m.lab_provider))
  const band = (from: number, to: number, low: number | null, high: number | null) => {
    const left = Math.max(from, x0), right = Math.min(to, x1)
    if (right <= left || (low == null && high == null)) return null
    const top = Y(high ?? y1), bottom = Y(low ?? y0)
    return { x: X(left), width: X(right) - X(left), y: top, height: Math.max(0, bottom - top) }
  }

  return (
    <div className="group-row panel">
      <div className="group-label">
        <Link to={`/biomarkers/${p.b.id}`} title={p.b.name}>{(p.b.method && p.b.short_name) || p.b.name}</Link>
        <div className="num">
          {shown ? (
            <>
              <b style={{ fontSize: 17, color: outOfRange(shown) ? 'var(--critical-ink)' : undefined }}>{fmtNum(shown.value)}</b>{' '}
              <span className="muted xs">{p.b.canonical_unit}</span>
            </>
          ) : <span className="muted small">No result</span>}
        </div>
        {shown && (
          <div className="muted xs group-sub">
            <span>{[date ? null : fmtDate(shown.m.measured_on), shown.m.lab_provider].filter(Boolean).join(' · ')}</span>
            {(shown.refLow != null || shown.refHigh != null) && <span>{rangeName(shown)} {rangeText(shown.refLow, shown.refHigh, fmtNum)}</span>}
          </div>
        )}
      </div>
      <svg width={w} height={H} style={{ display: 'block' }} role="img" aria-label={`${p.b.name} over time`} onMouseMove={onMove} onClick={onMove}>
        <rect width={w} height={H} fill="transparent" />
        {ticks.map((v) => (
          <g key={v}>
            <line x1={LEFT} x2={w - RIGHT} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" strokeDasharray="2 3" />
            <text x={LEFT - 8} y={Y(v) + 4} textAnchor="end" fontSize="10.5" fill="var(--ink-3)" className="num">{fmtNum(v)}</text>
          </g>
        ))}
        {pts.map((k, i) => {
          const r = band(i ? (xs[i - 1] + xs[i]) / 2 : x0, i < xs.length - 1 ? (xs[i] + xs[i + 1]) / 2 : x1, k.refLow, k.refHigh)
          return r && <rect key={k.m.id} {...r} fill="var(--ref-band)" />
        })}
        {steps.map((k, i) => {
          const r = band(i ? t(k.effective_from) : x0, i < steps.length - 1 ? t(steps[i + 1].effective_from) : x1, k.target_low, k.target_high)
          return r && (
            <g key={k.id} stroke="var(--good)" strokeWidth="1.4" strokeDasharray="5 4">
              <rect {...r} fill="var(--target-band)" stroke="none" />
              {k.target_high != null && <line x1={r.x} x2={r.x + r.width} y1={r.y} y2={r.y} />}
              {k.target_low != null && <line x1={r.x} x2={r.x + r.width} y1={r.y + r.height} y2={r.y + r.height} />}
            </g>
          )
        })}
        {lines}
        {pts.slice(1).map((k, i) => (
          <line key={k.m.id} x1={X(xs[i])} y1={Y(pts[i].value)} x2={X(xs[i + 1])} y2={Y(k.value)} stroke="var(--s1)" strokeWidth="2" strokeLinecap="round"
            strokeDasharray={switches.has(i + 1) ? '2 6' : undefined} />
        ))}
        {pts.map((k, i) => {
          const out = outOfRange(k), high = k.refHigh != null && k.value > k.refHigh
          const fill = out ? 'var(--critical)' : 'var(--s1)'
          return (
            <g key={k.m.id}>
              <circle cx={X(xs[i])} cy={Y(k.value)} r={k === shown && date ? 6 : 4.25} fill={fill} stroke="var(--surface)" strokeWidth="1.75" />
              {out && (
                <text x={X(xs[i]) + 8} y={Y(k.value) + 4} fontSize="10" fontWeight="700" fill="var(--critical-ink)">{high ? 'H' : 'L'}</text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
