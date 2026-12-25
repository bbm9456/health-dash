import { useId, useLayoutEffect, useRef, useState } from 'react'
import { fmtDate } from '../lib/app'
import { niceTicks, t } from './SeriesChart'

export interface TrendPoint { id: string; date: string; value: number }

/** Compact single-series line chart. The two scans being compared get larger markers; the rest stay quiet. */
export function TrendChart({ points, color, fmt, unit, label, fromId, toId, hoverId, onHover, height = 136 }: {
  points: TrendPoint[]; color: string; fmt: (n: number) => string; unit: string; label: string
  fromId: string; toId: string; hoverId: string | null; onHover: (id: string | null) => void; height?: number
}) {
  const gradId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(260)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(140, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])
  const pts = [...points].sort((a, b) => a.date.localeCompare(b.date))
  if (!pts.length) return <div ref={wrap} className="muted small" style={{ padding: '16px 0' }}>Not measured.</div>

  const m = { l: 38, r: 10, t: 10, b: 22 }
  const xs = pts.map((p) => t(p.date))
  const pad = Math.max((xs[xs.length - 1] - xs[0]) * 0.05, 15 * 86400000)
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
  const linePath = pts.map((p, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(p.value).toFixed(1)}`).join('')
  const baseY = height - m.b
  const areaPath = pts.length > 1 ? `${linePath} L${X(xs[xs.length - 1]).toFixed(1)},${baseY} L${X(xs[0]).toFixed(1)},${baseY} Z` : ''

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
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.16" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" strokeDasharray="2 3" />
            <text x={m.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="10.5" fill="var(--ink-3)" className="num">{+v.toFixed(3)}</text>
          </g>
        ))}
        {years.map((y) => <text key={y} x={X(Date.UTC(y, 0, 1))} y={height - 6} textAnchor="middle" fontSize="10.5" fill="var(--ink-3)">{y}</text>)}
        {hp && <line x1={X(xs[hi])} x2={X(xs[hi])} y1={m.t} y2={baseY} stroke="var(--axis)" strokeDasharray="3 3" />}
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        <path d={linePath} fill="none" stroke={color} strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => {
          const chosen = p.id === fromId || p.id === toId
          const isHover = i === hi
          return (
            <g key={p.id}>
              {isHover && <circle cx={X(xs[i])} cy={Y(p.value)} r="9.5" fill={color} fillOpacity="0.2" />}
              <circle
                cx={X(xs[i])}
                cy={Y(p.value)}
                r={chosen || isHover ? 5.5 : 3.75}
                fill={p.id === fromId ? 'var(--surface)' : color}
                stroke={p.id === fromId ? color : 'var(--surface)'}
                strokeWidth="2"
              />
            </g>
          )
        })}
      </svg>
      {hp && (
        <div className="tooltip" style={{ left: Math.max(0, Math.min(X(xs[hi]) + 10, w - 134)), top: -6 }}>
          <div className="muted xs">{fmtDate(hp.date)}</div>
          <div><b className="num">{fmt(hp.value)}</b> <span className="muted xs">{unit}</span></div>
        </div>
      )}
    </div>
  )
}
