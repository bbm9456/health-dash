import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { labKey } from '../lib/match'
import { fmtDate, fmtNum } from '../lib/app'

export interface SeriesPoint {
  id: string
  date: string
  value: number
  refLow: number | null   // already in the chart's unit
  refHigh: number | null
  lab: string | null
  printed?: string | null // the lab's own range, when a stricter one is shown
  original?: string       // "4.2 mmol/L" when converted
  noteCount: number
}
export interface TargetStep { from: string; low: number | null; high: number | null }
export interface ChartMarker { date: string; label: string }

export const t = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
export function niceTicks(min: number, max: number, n = 5) {
  const span = max - min || Math.abs(max) || 1
  const step0 = span / n
  const mag = 10 ** Math.floor(Math.log10(step0))
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= step0) ?? step0
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const out: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toPrecision(10))
  return out
}
/** Year labels for long spans, month labels for short ones. */
export function timeTicks(x0: number, x1: number, most = 8) {
  const out: { ms: number; label: string }[] = []
  const years = (x1 - x0) / (365.25 * 86400000)
  const d = new Date(x0)
  if (years > 2.5) {
    const stepY = Math.ceil(years / most)
    for (let y = d.getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y += stepY) out.push({ ms: Date.UTC(y, 0, 1), label: String(y) })
    return out
  }
  const stepM = years > 1.2 ? 3 : years > 0.5 ? 2 : 1
  const y = d.getUTCFullYear()
  for (let mo = Math.ceil((d.getUTCMonth() + 1) / stepM) * stepM; ; mo += stepM) {
    const ms = Date.UTC(y, mo, 1)
    if (ms >= x1) return out
    out.push({ ms, label: new Date(ms).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
  }
}
/** Positions in a dated list of results where the lab is not the one before. An unnamed lab counts as unknown, not as a change. */
export const labChanges = (labs: (string | null)[]) => new Set(labs.flatMap((lab, i) => (i && lab && labs[i - 1] && labKey(lab) !== labKey(labs[i - 1]) ? [i] : [])))
export const LabChangeKey = () => (
  <svg width="22" height="6" aria-hidden="true" style={{ verticalAlign: 'middle' }}><line x1="2" x2="20" y1="3" y2="3" stroke="var(--s1)" strokeWidth="2.25" strokeLinecap="round" strokeDasharray="2 6" /></svg>
)
export function outOfRange(p: { value: number; refLow: number | null; refHigh: number | null }) {
  return (p.refLow != null && p.value < p.refLow) || (p.refHigh != null && p.value > p.refHigh)
}

export function SeriesChart({
  points, targets = [], markers = [], unit, height = 310, selectedId, onSelect,
}: {
  points: SeriesPoint[]; targets?: TargetStep[]; markers?: ChartMarker[]; unit: string | null
  height?: number; selectedId?: string | null; onSelect?: (id: string) => void
}) {
  const gradId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(800)
  const [hover, setHover] = useState<number | null>(null)
  const [hoverMarker, setHoverMarker] = useState<ChartMarker | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const m = { l: 50, r: 22, t: 28, b: 30 }
  const g = useMemo(() => {
    const pts = [...points].sort((a, b) => a.date.localeCompare(b.date))
    if (!pts.length) return null
    const xs = pts.map((p) => t(p.date))
    let x0 = xs[0], x1 = xs[xs.length - 1]
    const pad = Math.max((x1 - x0) * 0.05, 15 * 86400000)
    x0 -= pad; x1 += pad
    const vals = pts.map((p) => p.value)
    const dataMin = Math.min(...vals), dataMax = Math.max(...vals)
    const span = dataMax - dataMin || Math.abs(dataMax) || 1
    const near = (v: number | null) => v != null && v > dataMin - span * 3 && v < dataMax + span * 3
    const extra: number[] = []
    for (const p of pts) { if (near(p.refLow)) extra.push(p.refLow!); if (near(p.refHigh)) extra.push(p.refHigh!) }
    for (const s of targets) { if (near(s.low)) extra.push(s.low!); if (near(s.high)) extra.push(s.high!) }
    const lo = Math.min(dataMin, ...extra), hi = Math.max(dataMax, ...extra)
    const padLo = lo - (hi - lo) * 0.07
    const ticks = niceTicks(dataMin >= 0 ? Math.max(0, padLo) : padLo, hi + (hi - lo) * 0.07)
    const y0 = ticks[0], y1 = ticks[ticks.length - 1]
    const X = (ms: number) => m.l + ((ms - x0) / (x1 - x0)) * (w - m.l - m.r)
    const Y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (height - m.t - m.b)
    const clampY = (v: number | null, fallback: number) => Y(Math.min(y1, Math.max(y0, v ?? fallback)))
    const xt = timeTicks(x0, x1).map((k) => ({ x: X(k.ms), label: k.label }))
    const bands = pts.map((p, i) => {
      if (p.refLow == null && p.refHigh == null) return null
      const left = i === 0 ? x0 : (xs[i - 1] + xs[i]) / 2
      const right = i === pts.length - 1 ? x1 : (xs[i] + xs[i + 1]) / 2
      const top = clampY(p.refHigh, y1), bot = clampY(p.refLow, y0)
      return { x: X(left), w: X(right) - X(left), y: top, h: Math.max(0, bot - top) }
    })
    const tsteps = [...targets].sort((a, b) => a.from.localeCompare(b.from)).map((s, i, arr) => {
      const left = Math.max(x0, i === 0 ? x0 : t(s.from))
      const right = i === arr.length - 1 ? x1 : Math.min(x1, t(arr[i + 1].from))
      if (right <= left) return null
      const top = clampY(s.high, y1), bot = clampY(s.low, y0)
      return { x: X(left), w: X(right) - X(left), y: top, h: Math.max(0, bot - top), s }
    })
    return { pts, xs, X, Y, ticks, xt, bands, tsteps, x0, x1 }
  }, [points, targets, w, height]) // eslint-disable-line

  if (!g) return <div ref={wrap} className="muted small">No numeric results yet.</div>
  const { pts, xs, X, Y, ticks, xt, bands, tsteps } = g
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(p.value).toFixed(1)}`).join('')
  const switches = labChanges(pts.map((p) => p.lab))
  const baseY = height - m.b
  const area = pts.length > 1
    ? `${path} L${X(xs[xs.length - 1]).toFixed(1)},${baseY} L${X(xs[0]).toFixed(1)},${baseY} Z`
    : ''
  const hp = hover != null ? pts[hover] : null
  const lastTarget = tsteps.filter(Boolean).at(-1)
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (hoverMarker) return
    const r = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - r.left
    let best = 0, bd = Infinity
    xs.forEach((x, i) => { const dd = Math.abs(X(x) - mx); if (dd < bd) { bd = dd; best = i } })
    setHover(best)
  }
  const visMarkers = markers.filter((k) => t(k.date) >= g.x0 && t(k.date) <= g.x1)

  const tipLeft = hp ? Math.max(m.l, Math.min(X(xs[hover!]) + 14, w - 236)) : 0
  const markerLeft = hoverMarker ? Math.max(m.l, Math.min(X(t(hoverMarker.date)) + 10, w - 236)) : 0

  return (
    <div className="chartwrap" ref={wrap}>
      <svg
        width={w}
        height={height}
        onMouseMove={onMove}
        onMouseLeave={() => { setHover(null); setHoverMarker(null) }}
        onClick={() => hp && onSelect?.(hp.id)}
        style={{ display: 'block', cursor: onSelect ? 'pointer' : 'default' }}
        role="img"
        aria-label="Results over time"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--s1)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--s1)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" strokeDasharray={v === ticks[0] ? undefined : '2 3'} />
            <text x={m.l - 10} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)" className="num">{fmtNum(v)}</text>
          </g>
        ))}

        {bands.map((b, i) => b && <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--ref-band)" />)}
        {tsteps.map((b, i) => b && (
          <g key={i}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--target-band)" opacity={b.s.low != null && b.s.high != null ? 1 : 0.45} />
            {b.s.high != null && <line x1={b.x} x2={b.x + b.w} y1={b.y} y2={b.y} stroke="var(--good)" strokeWidth="1.4" strokeDasharray="5 4" />}
            {b.s.low != null && <line x1={b.x} x2={b.x + b.w} y1={b.y + b.h} y2={b.y + b.h} stroke="var(--good)" strokeWidth="1.4" strokeDasharray="5 4" />}
          </g>
        ))}

        {xt.map((k) => <text key={k.x} x={k.x} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{k.label}</text>)}
        <line x1={m.l} x2={w - m.r} y1={baseY} y2={baseY} stroke="var(--grid)" />

        {visMarkers.map((k, i) => {
          const mx = X(t(k.date))
          const active = hoverMarker === k
          return (
            <g
              key={i}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => { setHover(null); setHoverMarker(k) }}
              onMouseLeave={() => setHoverMarker(null)}
            >
              <line x1={mx} x2={mx} y1={m.t - 6} y2={baseY} stroke={active ? 'var(--s7)' : 'var(--axis)'} strokeWidth={active ? 1.5 : 1} strokeDasharray="3 3" />
              <circle cx={mx} cy={m.t - 10} r="10" fill="transparent" />
              <path d={`M${mx - 4.5},${m.t - 14}h9l-4.5,7.5z`} fill="var(--s7)" />
            </g>
          )
        })}

        {hp && <line x1={X(xs[hover!])} x2={X(xs[hover!])} y1={m.t} y2={baseY} stroke="var(--axis)" strokeDasharray="3 3" />}
        {area && <path d={area} fill={`url(#${gradId})`} />}
        {pts.slice(1).map((p, i) => (
          <line key={p.id} x1={X(xs[i])} y1={Y(pts[i].value)} x2={X(xs[i + 1])} y2={Y(p.value)} stroke="var(--s1)" strokeWidth="2.25" strokeLinecap="round"
            strokeDasharray={switches.has(i + 1) ? '2 6' : undefined} />
        ))}

        {pts.map((p, i) => {
          const out = outOfRange(p)
          const isHigh = p.refHigh != null && p.value > p.refHigh
          const sel = p.id === selectedId || i === hover
          const cx = X(xs[i]), cy = Y(p.value)
          const fill = out ? 'var(--critical)' : 'var(--s1)'
          return (
            <g key={p.id}>
              {sel && <circle cx={cx} cy={cy} r="11" fill={fill} fillOpacity="0.18" />}
              <circle cx={cx} cy={cy} r={sel ? 6.5 : 4.75} fill={fill} stroke="var(--surface)" strokeWidth="2" />
              {out && (
                <text x={cx} y={cy + (isHigh ? -11 : 19)} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--critical-ink)">
                  {isHigh ? 'H' : 'L'}
                </text>
              )}
              {p.noteCount > 0 && (
                <rect x={cx - 3.5} y={baseY - 10} width="7" height="7" rx="1" transform={`rotate(45 ${cx} ${baseY - 6.5})`} fill="var(--s4)" />
              )}
            </g>
          )
        })}

        {pts.length > 0 && (() => {
          const p = pts[pts.length - 1]
          const isHigh = p.refHigh != null && p.value > p.refHigh
          const lx = Math.min(X(xs[xs.length - 1]) + 8, w - 4)
          const ly = isHigh ? Y(p.value) + 20 : Y(p.value) - 11
          return (
            <text x={lx} y={ly} textAnchor="end" fontSize="12" fontWeight="700" fill="var(--ink)" className="num">
              {fmtNum(p.value)}
            </text>
          )
        })()}
      </svg>

      {hp && !hoverMarker && (
        <div className="tooltip" style={{ left: tipLeft, top: 8 }}>
          <div className="muted xs">{fmtDate(hp.date)}{hp.lab ? ` · ${hp.lab}` : ''}</div>
          <div style={{ fontSize: 14, marginTop: 2 }}>
            <b className="num">{fmtNum(hp.value)}</b> <span className="muted small">{unit}</span>
            {hp.original ? <span className="muted xs"> ({hp.original})</span> : null}
          </div>
          {(hp.refLow != null || hp.refHigh != null) && (
            <div className="muted xs" style={{ marginTop: 2 }}>
              {hp.printed ? 'Stricter lab range' : 'Lab range'}: {hp.refLow != null && hp.refHigh != null ? `${fmtNum(hp.refLow)}–${fmtNum(hp.refHigh)}` : hp.refHigh != null ? `under ${fmtNum(hp.refHigh)}` : `over ${fmtNum(hp.refLow)}`}
              {outOfRange(hp) ? <span style={{ color: 'var(--critical-ink)', fontWeight: 600 }}> · out of range</span> : ''}
            </div>
          )}
          {hp.printed && <div className="muted xs">{hp.lab} printed {hp.printed}</div>}
          {hp.noteCount > 0 && <div className="muted xs" style={{ marginTop: 2 }}>{hp.noteCount} note{hp.noteCount > 1 ? 's' : ''}</div>}
        </div>
      )}

      {hoverMarker && (
        <div className="tooltip" style={{ left: markerLeft, top: 8 }}>
          <div className="muted xs">{fmtDate(hoverMarker.date)} · Routine / supplement</div>
          <div style={{ fontWeight: 600, marginTop: 2 }}>{hoverMarker.label}</div>
        </div>
      )}

      <div className="legend">
        <span><i className="dot" style={{ background: 'var(--s1)' }} /> Result</span>
        <span><i className="dot" style={{ background: 'var(--critical)' }} /> Outside lab range (H/L)</span>
        <span><i className="sw" style={{ background: 'var(--ref-band)', border: '1px solid var(--grid)' }} /> {pts.some((p) => p.printed) ? 'Stricter of the Quest and LabCorp ranges' : 'Lab reference range'}</span>
        {switches.size > 0 && <span><LabChangeKey /> Lab changed</span>}
        {lastTarget && (
          <span>
            <i className="sw" style={{ background: 'var(--target-band)', borderTop: '1.5px dashed var(--good)' }} />
            Your range: {lastTarget.s.low != null && lastTarget.s.high != null ? `${fmtNum(lastTarget.s.low)}–${fmtNum(lastTarget.s.high)}`
              : lastTarget.s.high != null ? `under ${fmtNum(lastTarget.s.high)}` : `over ${fmtNum(lastTarget.s.low)}`}
          </span>
        )}
        <span><i className="sw" style={{ background: 'var(--s4)', width: 8, height: 8, transform: 'rotate(45deg)' }} /> Has a note</span>
        {visMarkers.length > 0 && <span><i style={{ color: 'var(--s7)', fontStyle: 'normal' }}>▼</i> Supplement or routine change</span>}
      </div>
    </div>
  )
}

interface Range { low: number | null; high: number | null }

/** Small trend line over its shaded ranges: the lab's in neutral, the person's own in green. */
export function Sparkline({ values, lab, own, width = 116, height = 34, color = 'var(--s1)' }: {
  values: number[]; lab?: Range | null; own?: Range | null; width?: number; height?: number; color?: string
}) {
  const gradId = useId()
  if (!values.length) return null
  const all = [...values, lab?.low, lab?.high, own?.low, own?.high].filter((v) => v != null)
  const mn = Math.min(...all), mx = Math.max(...all)
  const pad = 6
  const X = (i: number) => pad + (values.length === 1 ? (width - pad * 2) / 2 : (i / (values.length - 1)) * (width - pad * 2))
  const Y = (v: number) => (mx === mn ? height / 2 : pad + (1 - (v - mn) / (mx - mn)) * (height - pad * 2))
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const area = values.length > 1
    ? `${d} L${X(values.length - 1).toFixed(1)},${height} L${X(0).toFixed(1)},${height} Z`
    : ''
  const band = (r: Range | null | undefined, fill: string) => {
    if (!r || (r.low == null && r.high == null)) return null
    const top = r.high == null ? 0 : Y(r.high), bottom = r.low == null ? height : Y(r.low)
    return <rect x="0" width={width} y={top} height={Math.max(2, bottom - top)} rx="3" fill={fill} />
  }
  const lastX = X(values.length - 1), lastY = Y(values[values.length - 1])
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: 'block', flex: 'none' }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {band(lab, 'var(--spark-band)')}
      {band(own, 'var(--target-band)')}
      {area && <path d={area} fill={`url(#${gradId})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="3.8" fill={color} stroke="var(--surface)" strokeWidth="1.6" />
    </svg>
  )
}
