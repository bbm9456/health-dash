import { useLayoutEffect, useRef, useState } from 'react'
import { fmtDate } from '../lib/app'
import { niceTicks, t } from './SeriesChart'

export interface TrendPoint { id: string; date: string; value: number }

/** Compact single-series line chart. The two scans being compared get larger markers; the rest stay quiet. */
export function TrendChart({ points, color, fmt, unit, label, fromId, toId, hoverId, onHover, height = 132 }: {
  points: TrendPoint[]; color: string; fmt: (n: number) => string; unit: string; label: string
  fromId: string; toId: string; hoverId: string | null; onHover: (id: string | null) => void; height?: number
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(260)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(140, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])
  const pts = [...points].sort((a, b) => a.date.localeCompare(b.date))
  if (!pts.length) return <div ref={wrap} className="muted small">Not measured.</div>

  const m = { l: 38, r: 10, t: 10, b: 22 }
  const xs = pts.map((p) => t(p.date))
  const pad = Math.max((xs[xs.length - 1] - xs[0]) * 0.04, 15 * 86400000)
  const x0 = xs[0] - pad, x1 = xs[xs.length - 1] + pad
  const vals = pts.map((p) => p.value)
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals), 3)
  const y0 = ticks[0], y1 = ticks[ticks.length - 1]
  const X = (ms: number) => m.l + ((ms - x0) / (x1 - x0)) * (w - m.l - m.r)
  const Y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0 || 1)) * (height - m.t - m.b)
  const firstYear = new Date(x0).getUTCFullYear() + 1, lastYear = new Date(x1).getUTCFullYear()
  const step = Math.max(1, Math.ceil((lastYear - firstYear + 1) / Math.max(2, Math.floor(w / 70))))
  const years: number[] = []
  for (let y = firstYear; y <= lastYear; y += step) years.push(y)
  const hi = pts.findIndex((p) => p.id === hoverId)
  const hp = hi >= 0 ? pts[hi] : null

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const mx = e.clientX - e.currentTarget.getBoundingClientRect().left
    let best = 0
    xs.forEach((x, i) => { if (Math.abs(X(x) - mx) < Math.abs(X(xs[best]) - mx)) best = i })
    onHover(pts[best].id)
  }
  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={height} style={{ display: 'block' }} role="img" aria-label={`${label} over time`}
        onMouseMove={onMove} onMouseLeave={() => onHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" />
            <text x={m.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--ink-2)" className="num">{+v.toFixed(3)}</text>
          </g>
        ))}
        {years.map((y) => <text key={y} x={X(Date.UTC(y, 0, 1))} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--ink-2)">{y}</text>)}
        {hp && <line x1={X(xs[hi])} x2={X(xs[hi])} y1={m.t} y2={height - m.b} stroke="var(--axis)" />}
        <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(p.value).toFixed(1)}`).join('')}
          fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => {
          const chosen = p.id === fromId || p.id === toId
          return <circle key={p.id} cx={X(xs[i])} cy={Y(p.value)} r={chosen || i === hi ? 6 : 4}
            fill={p.id === fromId ? 'var(--surface)' : color} stroke={p.id === fromId ? color : 'var(--surface)'} strokeWidth="2" />
        })}
      </svg>
      {hp && (
        <div className="tooltip" style={{ left: Math.max(0, Math.min(X(xs[hi]) + 10, w - 130)), top: -6 }}>
          <div className="muted">{fmtDate(hp.date)}</div>
          <div><b className="num">{fmt(hp.value)}</b> {unit}</div>
        </div>
      )}
    </div>
  )
}
