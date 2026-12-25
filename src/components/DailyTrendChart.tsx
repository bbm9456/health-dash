import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmtDate, fmtNum } from '../lib/app'
import { niceTicks, t, type ChartMarker, type TargetStep } from './SeriesChart'
import type { DailyPoint } from '../lib/wearables'

export function DailyTrendChart({
  points,
  unit,
  color = 'var(--s1)',
  height = 230,
  targets = [],
  markers = [],
  zeroLine = false,
  formatVal,
  formatAxis,
}: {
  points: DailyPoint[]
  unit?: string | null
  color?: string
  height?: number
  targets?: TargetStep[]
  markers?: ChartMarker[]
  zeroLine?: boolean
  formatVal?: (v: number) => string
  formatAxis?: (v: number) => string
}) {
  const gradId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(720)
  const [hover, setHover] = useState<number | null>(null)
  const [hoverMarker, setHoverMarker] = useState<ChartMarker | null>(null)

  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const fmtV = formatVal ?? ((v: number) => (unit ? `${fmtNum(v)} ${unit}` : fmtNum(v)))
  const fmtA = formatAxis ?? fmtNum
  const m = { l: 54, r: 18, t: 22, b: 28 }

  const g = useMemo(() => {
    const pts = [...points].sort((a, b) => a.day.localeCompare(b.day))
    if (!pts.length) return null
    const xs = pts.map((p) => t(p.day))
    let x0 = xs[0]
    let x1 = xs[xs.length - 1]
    const spanMs = Math.max(x1 - x0, 6 * 86400000)
    const padX = Math.max(spanMs * 0.03, 86400000)
    x0 -= padX
    x1 += padX

    const vals = pts.flatMap((p) => (p.avg7 != null ? [p.value, p.avg7] : [p.value]))
    const dataMin = Math.min(...vals)
    const dataMax = Math.max(...vals)
    const span = dataMax - dataMin || Math.abs(dataMax) || 1
    const near = (v: number | null) => v != null && v > dataMin - span * 2.5 && v < dataMax + span * 2.5
    const extra: number[] = []
    if (zeroLine) extra.push(0)
    for (const s of targets) {
      if (near(s.low)) extra.push(s.low!)
      if (near(s.high)) extra.push(s.high!)
    }

    const lo = Math.min(dataMin, ...extra)
    const hi = Math.max(dataMax, ...extra)
    const padLo = lo - (hi - lo || 1) * 0.08
    const padHi = hi + (hi - lo || 1) * 0.08
    const ticks = niceTicks(lo >= 0 && !zeroLine ? Math.max(0, padLo) : padLo, padHi, 4)
    const y0 = ticks[0]
    const y1 = ticks[ticks.length - 1]

    const X = (ms: number) => m.l + ((ms - x0) / (x1 - x0 || 1)) * (w - m.l - m.r)
    const Y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (height - m.t - m.b)
    const clampY = (v: number | null, fb: number) => Y(Math.min(y1, Math.max(y0, v ?? fb)))

    const xt: { x: number; label: string }[] = []
    const daysSpan = (x1 - x0) / 86400000
    if (daysSpan <= 45) {
      const stepD = daysSpan <= 16 ? 3 : 7
      for (let ms = x0 + 86400000; ms < x1; ms += stepD * 86400000) {
        const dd = new Date(ms)
        xt.push({ x: X(ms), label: dd.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) })
      }
    } else if (daysSpan <= 420) {
      const stepM = daysSpan > 210 ? 2 : 1
      const d = new Date(x0)
      for (let y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1; ; mo += stepM) {
        const ms = Date.UTC(y, mo, 1)
        if (ms >= x1) break
        const dd = new Date(ms)
        xt.push({ x: X(ms), label: dd.toLocaleDateString(undefined, { month: 'short', year: daysSpan > 260 ? '2-digit' : undefined, timeZone: 'UTC' }) })
      }
    } else {
      const d = new Date(x0)
      const stepY = Math.max(1, Math.ceil((daysSpan / 365.25) / 7))
      for (let y = d.getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y += stepY) {
        xt.push({ x: X(Date.UTC(y, 0, 1)), label: String(y) })
      }
    }

    const tsteps = [...targets]
      .sort((a, b) => a.from.localeCompare(b.from))
      .map((s, i, arr) => {
        const left = Math.max(x0, i === 0 ? x0 : t(s.from))
        const right = i === arr.length - 1 ? x1 : Math.min(x1, t(arr[i + 1].from))
        if (right <= left) return null
        const top = clampY(s.high, y1)
        const bot = clampY(s.low, y0)
        return { x: X(left), w: X(right) - X(left), y: top, h: Math.max(0, bot - top), s }
      })

    return { pts, xs, X, Y, ticks, xt, tsteps, x0, x1, y0, y1 }
  }, [points, targets, zeroLine, w, height]) // eslint-disable-line

  if (!g) return <div ref={wrap} className="muted small" style={{ padding: '18px 0' }}>No data in this range.</div>

  const { pts, xs, X, Y, ticks, xt, tsteps, y0, y1 } = g
  const baseY = height - m.b

  // Break the 7-day line across gaps larger than 5 days so missing stretches stay honest
  const avgSegments: string[] = []
  let curSeg = ''
  for (let i = 0; i < pts.length; i++) {
    const v = pts[i].avg7
    if (v == null) continue
    const gap = i > 0 && xs[i] - xs[i - 1] > 5 * 86400000
    const cmd = !curSeg || gap ? 'M' : 'L'
    if (gap && curSeg) {
      avgSegments.push(curSeg)
      curSeg = ''
    }
    curSeg += `${cmd}${X(xs[i]).toFixed(1)},${Y(v).toFixed(1)}`
  }
  if (curSeg) avgSegments.push(curSeg)

  const avgPoints = pts.filter((p) => p.avg7 != null)
  const area = avgSegments.length === 1 && avgPoints.length > 1
    ? `${avgSegments[0]} L${X(t(avgPoints[avgPoints.length - 1].day)).toFixed(1)},${baseY} L${X(t(avgPoints[0].day)).toFixed(1)},${baseY} Z`
    : ''

  const hp = hover != null ? pts[hover] : null
  const dotRadius = pts.length > 200 ? 2.1 : pts.length > 80 ? 2.7 : 3.3
  const visMarkers = markers.filter((k) => t(k.date) >= g.x0 && t(k.date) <= g.x1)

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (hoverMarker) return
    const r = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - r.left
    let best = 0
    let bd = Infinity
    xs.forEach((x, i) => {
      const dd = Math.abs(X(x) - mx)
      if (dd < bd) { bd = dd; best = i }
    })
    setHover(best)
  }

  const tipLeft = hp ? Math.max(m.l, Math.min(X(xs[hover!]) + 14, w - 220)) : 0
  const markerLeft = hoverMarker ? Math.max(m.l, Math.min(X(t(hoverMarker.date)) + 10, w - 220)) : 0

  return (
    <div className="chartwrap" ref={wrap}>
      <svg
        width={w}
        height={height}
        onMouseMove={onMove}
        onMouseLeave={() => { setHover(null); setHoverMarker(null) }}
        style={{ display: 'block' }}
        role="img"
        aria-label="Daily wearable trend chart"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.16" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={m.l}
              x2={w - m.r}
              y1={Y(v)}
              y2={Y(v)}
              stroke="var(--grid)"
              strokeDasharray={v === ticks[0] ? undefined : '2 3'}
            />
            <text x={m.l - 9} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)" className="num">
              {fmtA(v)}
            </text>
          </g>
        ))}

        {zeroLine && y0 <= 0 && y1 >= 0 && (
          <line x1={m.l} x2={w - m.r} y1={Y(0)} y2={Y(0)} stroke="var(--axis)" strokeWidth="1.2" strokeDasharray="4 3" />
        )}

        {tsteps.map((b, i) => b && (
          <g key={i}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--target-band)" opacity={b.s.low != null && b.s.high != null ? 1 : 0.45} />
            {b.s.high != null && <line x1={b.x} x2={b.x + b.w} y1={b.y} y2={b.y} stroke="var(--good)" strokeWidth="1.3" strokeDasharray="5 4" />}
            {b.s.low != null && <line x1={b.x} x2={b.x + b.w} y1={b.y + b.h} y2={b.y + b.h} stroke="var(--good)" strokeWidth="1.3" strokeDasharray="5 4" />}
          </g>
        ))}

        {xt.map((k) => (
          <text key={`${k.x}-${k.label}`} x={k.x} y={height - 7} textAnchor="middle" fontSize="11" fill="var(--ink-3)">
            {k.label}
          </text>
        ))}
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
              <line x1={mx} x2={mx} y1={m.t - 4} y2={baseY} stroke={active ? 'var(--s7)' : 'var(--axis)'} strokeWidth={active ? 1.5 : 1} strokeDasharray="3 3" />
              <circle cx={mx} cy={m.t - 8} r="9" fill="transparent" />
              <path d={`M${mx - 4},${m.t - 11}h8l-4,6.5z`} fill="var(--s7)" />
            </g>
          )
        })}

        {hp && <line x1={X(xs[hover!])} x2={X(xs[hover!])} y1={m.t} y2={baseY} stroke="var(--axis)" strokeDasharray="3 3" />}

        {/* Daily dots sit behind the 7-day rolling average */}
        {pts.map((p, i) => (
          <circle
            key={p.day}
            cx={X(xs[i])}
            cy={Y(p.value)}
            r={i === hover ? dotRadius + 2 : dotRadius}
            fill={color}
            fillOpacity={i === hover ? 0.95 : 0.34}
          />
        ))}

        {area && <path d={area} fill={`url(#${gradId})`} />}
        {avgSegments.map((seg, i) => (
          <path key={i} d={seg} fill="none" stroke={color} strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round" />
        ))}

        {hp && hp.avg7 != null && (
          <circle cx={X(xs[hover!])} cy={Y(hp.avg7)} r="5.5" fill={color} stroke="var(--surface)" strokeWidth="2" />
        )}
      </svg>

      {hp && !hoverMarker && (
        <div className="tooltip" style={{ left: tipLeft, top: 6 }}>
          <div className="muted xs">{fmtDate(hp.day)}</div>
          <div style={{ marginTop: 3 }}>
            <span className="muted xs">7-day avg: </span>
            <b className="num">{hp.avg7 != null ? fmtV(hp.avg7) : '–'}</b>
          </div>
          <div className="xs" style={{ marginTop: 1 }}>
            <span className="muted">That day: </span>
            <span className="num" style={{ fontWeight: 500 }}>{fmtV(hp.value)}</span>
          </div>
        </div>
      )}

      {hoverMarker && (
        <div className="tooltip" style={{ left: markerLeft, top: 6 }}>
          <div className="muted xs">{fmtDate(hoverMarker.date)} · Routine / supplement</div>
          <div style={{ fontWeight: 600, marginTop: 2 }}>{hoverMarker.label}</div>
        </div>
      )}

      <div className="legend">
        <span><i className="sw" style={{ background: color, height: 3 }} /> 7-day average</span>
        <span><i className="dot" style={{ background: color, opacity: 0.45 }} /> Daily reading</span>
        {tsteps.some(Boolean) && (
          <span><i className="sw" style={{ background: 'var(--target-band)', borderTop: '1.5px dashed var(--good)' }} /> Your range</span>
        )}
        {visMarkers.length > 0 && <span><i style={{ color: 'var(--s7)', fontStyle: 'normal' }}>▼</i> Supplement / routine change</span>}
      </div>
    </div>
  )
}
