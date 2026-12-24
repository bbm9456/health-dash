import { useMemo, useRef, useState, useLayoutEffect } from 'react'
import { fmtDate, fmtNum } from '../lib/app'

export interface SeriesPoint {
  id: string
  date: string
  value: number
  refLow: number | null   // already in the chart's unit
  refHigh: number | null
  lab: string | null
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
export function outOfRange(p: { value: number; refLow: number | null; refHigh: number | null }) {
  return (p.refLow != null && p.value < p.refLow) || (p.refHigh != null && p.value > p.refHigh)
}

export function SeriesChart({
  points, targets = [], markers = [], unit, height = 300, selectedId, onSelect,
}: {
  points: SeriesPoint[]; targets?: TargetStep[]; markers?: ChartMarker[]; unit: string | null
  height?: number; selectedId?: string | null; onSelect?: (id: string) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(800)
  const [hover, setHover] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const m = { l: 48, r: 18, t: 22, b: 28 }
  const g = useMemo(() => {
    const pts = [...points].sort((a, b) => a.date.localeCompare(b.date))
    if (!pts.length) return null
    const xs = pts.map((p) => t(p.date))
    let x0 = xs[0], x1 = xs[xs.length - 1]
    const pad = Math.max((x1 - x0) * 0.04, 15 * 86400000)
    x0 -= pad; x1 += pad
    const vals = pts.map((p) => p.value)
    const dataMin = Math.min(...vals), dataMax = Math.max(...vals)
    const span = dataMax - dataMin || Math.abs(dataMax) || 1
    // Bands only stretch the axis when they sit reasonably close to the data.
    const near = (v: number | null) => v != null && v > dataMin - span * 3 && v < dataMax + span * 3
    const extra: number[] = []
    for (const p of pts) { if (near(p.refLow)) extra.push(p.refLow!); if (near(p.refHigh)) extra.push(p.refHigh!) }
    for (const s of targets) { if (near(s.low)) extra.push(s.low!); if (near(s.high)) extra.push(s.high!) }
    const lo = Math.min(dataMin, ...extra), hi = Math.max(dataMax, ...extra)
    const padLo = lo - (hi - lo) * 0.06
    const ticks = niceTicks(dataMin >= 0 ? Math.max(0, padLo) : padLo, hi + (hi - lo) * 0.06)
    const y0 = ticks[0], y1 = ticks[ticks.length - 1]
    const X = (ms: number) => m.l + ((ms - x0) / (x1 - x0)) * (w - m.l - m.r)
    const Y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (height - m.t - m.b)
    const clampY = (v: number | null, fallback: number) => Y(Math.min(y1, Math.max(y0, v ?? fallback)))
    // x ticks: years, or months for short spans
    const xt: { x: number; label: string }[] = []
    const years = (x1 - x0) / (365.25 * 86400000)
    const d = new Date(x0)
    if (years > 2.5) {
      const stepY = Math.ceil(years / 8)
      for (let y = d.getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y += stepY) xt.push({ x: X(Date.UTC(y, 0, 1)), label: String(y) })
    } else {
      const stepM = years > 1.2 ? 3 : years > 0.5 ? 2 : 1
      let y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1
      mo = Math.ceil(mo / stepM) * stepM
      for (;; mo += stepM) {
        const ms = Date.UTC(y, mo, 1)
        if (ms >= x1) break
        const dd = new Date(ms)
        xt.push({ x: X(ms), label: dd.toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
      }
    }
    // stepped reference band: each result's own lab range holds halfway to its neighbours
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
  const hp = hover != null ? pts[hover] : null
  const lastTarget = tsteps.filter(Boolean).at(-1)
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - r.left
    let best = 0, bd = Infinity
    xs.forEach((x, i) => { const dd = Math.abs(X(x) - mx); if (dd < bd) { bd = dd; best = i } })
    setHover(best)
  }
  const visMarkers = markers.filter((k) => t(k.date) >= g.x0 && t(k.date) <= g.x1)

  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={height} onMouseMove={onMove} onMouseLeave={() => setHover(null)}
        onClick={() => hp && onSelect?.(hp.id)} style={{ display: 'block', cursor: onSelect ? 'pointer' : 'default' }}
        role="img" aria-label="Results over time">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" />
            <text x={m.l - 8} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--ink-2)" className="num">{fmtNum(v)}</text>
          </g>
        ))}
        {bands.map((b, i) => b && <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--ref-band)" />)}
        {tsteps.map((b, i) => b && (
          <g key={i}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--target-band)" opacity={b.s.low != null && b.s.high != null ? 1 : 0.45} />
            {b.s.high != null && <line x1={b.x} x2={b.x + b.w} y1={b.y} y2={b.y} stroke="var(--good)" strokeWidth="1.5" strokeDasharray="6 4" />}
            {b.s.low != null && <line x1={b.x} x2={b.x + b.w} y1={b.y + b.h} y2={b.y + b.h} stroke="var(--good)" strokeWidth="1.5" strokeDasharray="6 4" />}
          </g>
        ))}
        {xt.map((k) => <text key={k.x} x={k.x} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--ink-2)">{k.label}</text>)}
        <line x1={m.l} x2={w - m.r} y1={height - m.b} y2={height - m.b} stroke="var(--axis)" />
        {visMarkers.map((k, i) => (
          <g key={i}>
            <line x1={X(t(k.date))} x2={X(t(k.date))} y1={m.t - 6} y2={height - m.b} stroke="var(--axis)" />
            <path d={`M${X(t(k.date)) - 4},${m.t - 12}h8l-4,7z`} fill="var(--s7)"><title>{`${fmtDate(k.date)}: ${k.label}`}</title></path>
          </g>
        ))}
        {hp && <line x1={X(xs[hover!])} x2={X(xs[hover!])} y1={m.t} y2={height - m.b} stroke="var(--axis)" />}
        <path d={path} fill="none" stroke="var(--s1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => {
          const out = outOfRange(p)
          const sel = p.id === selectedId || i === hover
          return (
            <g key={p.id}>
              <circle cx={X(xs[i])} cy={Y(p.value)} r={sel ? 6.5 : 5} fill={out ? 'var(--critical)' : 'var(--s1)'} stroke="var(--surface)" strokeWidth="2" />
              {out && <text x={X(xs[i])} y={Y(p.value) + (p.refHigh != null && p.value > p.refHigh ? -10 : 18)} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--ink)">{p.refHigh != null && p.value > p.refHigh ? 'H' : 'L'}</text>}
              {p.noteCount > 0 && <rect x={X(xs[i]) - 3} y={height - m.b - 9} width="6" height="6" transform={`rotate(45 ${X(xs[i])} ${height - m.b - 6})`} fill="var(--s4)" />}
            </g>
          )
        })}
        {pts.length > 0 && (() => {
          const p = pts[pts.length - 1]
          return <text x={Math.min(X(xs[xs.length - 1]) + 9, w - 2)} y={Y(p.value) - 9} textAnchor="end" fontSize="12" fontWeight="600" fill="var(--ink)" className="num">{fmtNum(p.value)}</text>
        })()}
      </svg>
      {hp && (
        <div className="tooltip" style={{ left: Math.min(X(xs[hover!]) + 12, w - 220), top: 8 }}>
          <div className="muted">{fmtDate(hp.date)}{hp.lab ? ` · ${hp.lab}` : ''}</div>
          <div><b className="num">{fmtNum(hp.value)}</b> {unit}{hp.original ? <span className="muted"> ({hp.original})</span> : null}</div>
          {(hp.refLow != null || hp.refHigh != null) && (
            <div className="muted">Lab range: {hp.refLow != null && hp.refHigh != null ? `${fmtNum(hp.refLow)}–${fmtNum(hp.refHigh)}` : hp.refHigh != null ? `under ${fmtNum(hp.refHigh)}` : `over ${fmtNum(hp.refLow)}`}
              {outOfRange(hp) ? ' · out of range' : ''}</div>
          )}
          {hp.noteCount > 0 && <div className="muted">{hp.noteCount} note{hp.noteCount > 1 ? 's' : ''}</div>}
        </div>
      )}
      <div className="legend">
        <span><i className="dot" style={{ background: 'var(--s1)' }} /> Result</span>
        <span><i className="dot" style={{ background: 'var(--critical)' }} /> Outside lab range (H/L)</span>
        <span><i className="sw" style={{ background: 'var(--ref-band)', border: '1px solid var(--grid)' }} /> Lab reference range</span>
        {lastTarget && <span><i className="sw" style={{ background: 'var(--target-band)', borderTop: '1.5px dashed var(--good)' }} /> Your range: {lastTarget.s.low != null && lastTarget.s.high != null ? `${fmtNum(lastTarget.s.low)}–${fmtNum(lastTarget.s.high)}`
          : lastTarget.s.high != null ? `under ${fmtNum(lastTarget.s.high)}` : `over ${fmtNum(lastTarget.s.low)}`}</span>}
        <span><i className="sw" style={{ background: 'var(--s4)', width: 8, height: 8, transform: 'rotate(45deg)' }} /> Has a note</span>
        {visMarkers.length > 0 && <span><i style={{ color: 'var(--s7)' }}>▼</i> Supplement or routine change</span>}
      </div>
    </div>
  )
}

interface Range { low: number | null; high: number | null }

/** Small trend line over its shaded ranges: the lab's in grey, the person's own in green. A one-sided range shades to the edge. */
export function Sparkline({ values, lab, own, width = 120, height = 32 }: {
  values: number[]; lab?: Range | null; own?: Range | null; width?: number; height?: number
}) {
  if (!values.length) return null
  const all = [...values, lab?.low, lab?.high, own?.low, own?.high].filter((v) => v != null)
  const mn = Math.min(...all), mx = Math.max(...all)
  const pad = 6 // room for the end dot, and for a one-sided range to show past its limit
  const X = (i: number) => pad + (values.length === 1 ? (width - pad * 2) / 2 : (i / (values.length - 1)) * (width - pad * 2))
  const Y = (v: number) => (mx === mn ? height / 2 : pad + (1 - (v - mn) / (mx - mn)) * (height - pad * 2))
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const band = (r: Range | null | undefined, fill: string) => {
    if (!r || (r.low == null && r.high == null)) return null
    const top = r.high == null ? 0 : Y(r.high), bottom = r.low == null ? height : Y(r.low)
    return <rect x="0" width={width} y={top} height={Math.max(1, bottom - top)} fill={fill} />
  }
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: 'block' }}>
      {band(lab, 'var(--spark-band)')}
      {band(own, 'var(--target-band)')}
      <path d={d} fill="none" stroke="var(--s1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={X(values.length - 1)} cy={Y(values[values.length - 1])} r="3.5" fill="var(--s1)" stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  )
}
