import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmtDate } from '../lib/app'
import { fmtMinutes } from '../lib/wearables'

export interface SleepStageDay {
  day: string
  deepMin: number
  remMin: number
  lightMin: number
  awakeMin: number
  efficiency?: number | null
}

export function SleepStagesChart({ days, height = 220 }: { days: SleepStageDay[]; height?: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(720)
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const m = { l: 44, r: 14, t: 16, b: 28 }

  const g = useMemo(() => {
    const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day))
    if (!sorted.length) return null
    // When showing >120 days, show the most recent 120 nights cleanly so bars remain legible
    const shown = sorted.length > 120 ? sorted.slice(-120) : sorted
    const totals = shown.map((d) => d.deepMin + d.remMin + d.lightMin + d.awakeMin)
    const maxMin = Math.max(480, ...totals)
    const maxHr = Math.ceil(maxMin / 60)
    const yMax = maxHr * 60
    const plotW = w - m.l - m.r
    const plotH = height - m.t - m.b
    const step = plotW / shown.length
    const barW = Math.max(2, Math.min(18, step * 0.72))
    const Y = (min: number) => m.t + (1 - min / yMax) * plotH
    const ticks: number[] = []
    const stepHr = maxHr > 10 ? 3 : 2
    for (let h = 0; h <= maxHr; h += stepHr) ticks.push(h * 60)
    return { shown, step, barW, Y, ticks, plotH }
  }, [days, w, height]) // eslint-disable-line

  if (!g) return <div ref={wrap} className="muted small" style={{ padding: '18px 0' }}>No sleep stage data in this range.</div>

  const { shown, step, barW, Y, ticks } = g
  const baseY = height - m.b
  const hp = hover != null ? shown[hover] : null
  const labelEvery = Math.max(1, Math.ceil(shown.length / 7))

  return (
    <div className="chartwrap" ref={wrap}>
      <svg
        width={w}
        height={height}
        onMouseLeave={() => setHover(null)}
        style={{ display: 'block' }}
        role="img"
        aria-label="Daily sleep stages breakdown"
      >
        {ticks.map((min) => (
          <g key={min}>
            <line x1={m.l} x2={w - m.r} y1={Y(min)} y2={Y(min)} stroke="var(--grid)" strokeDasharray={min === 0 ? undefined : '2 3'} />
            <text x={m.l - 8} y={Y(min) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)" className="num">
              {min / 60}h
            </text>
          </g>
        ))}

        {shown.map((d, i) => {
          const x = m.l + i * step + (step - barW) / 2
          const hDeep = baseY - Y(d.deepMin)
          const hRem = baseY - Y(d.remMin)
          const hLight = baseY - Y(d.lightMin)
          const hAwake = baseY - Y(d.awakeMin)
          const yDeep = baseY - hDeep
          const yRem = yDeep - hRem
          const yLight = yRem - hLight
          const yAwake = yLight - hAwake
          const active = i === hover

          return (
            <g key={d.day} onMouseEnter={() => setHover(i)}>
              <rect x={m.l + i * step} y={m.t} width={step} height={baseY - m.t} fill={active ? 'var(--wash)' : 'transparent'} />
              {hDeep > 0 && <rect x={x} y={yDeep} width={barW} height={hDeep} rx="1.5" fill="var(--s3)" opacity={active ? 1 : 0.9} />}
              {hRem > 0 && <rect x={x} y={yRem} width={barW} height={hRem} rx="1.5" fill="var(--s7)" opacity={active ? 1 : 0.88} />}
              {hLight > 0 && <rect x={x} y={yLight} width={barW} height={hLight} rx="1.5" fill="var(--s1)" opacity={active ? 0.95 : 0.55} />}
              {hAwake > 0 && <rect x={x} y={yAwake} width={barW} height={hAwake} rx="1.5" fill="var(--axis)" opacity={active ? 0.9 : 0.5} />}
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={height - 7} textAnchor="middle" fontSize="10.5" fill="var(--ink-3)">
                  {d.day.slice(5)}
                </text>
              )}
            </g>
          )
        })}
      </svg>

      {hp && (
        <div
          className="tooltip"
          style={{
            left: Math.max(m.l, Math.min(m.l + hover! * step + 14, w - 210)),
            top: 6,
          }}
        >
          <div className="muted xs">{fmtDate(hp.day)}</div>
          <div className="xs num" style={{ marginTop: 4, display: 'grid', gridTemplateColumns: 'auto auto', gap: '2px 12px' }}>
            <span className="muted">Total asleep:</span><b>{fmtMinutes(hp.deepMin + hp.remMin + hp.lightMin)}</b>
            <span style={{ color: 'var(--s3)' }}>Deep:</span><span>{fmtMinutes(hp.deepMin)}</span>
            <span style={{ color: 'var(--s7)' }}>REM:</span><span>{fmtMinutes(hp.remMin)}</span>
            <span style={{ color: 'var(--s1)' }}>Light:</span><span>{fmtMinutes(hp.lightMin)}</span>
            <span className="muted">Awake:</span><span>{fmtMinutes(hp.awakeMin)}</span>
            {hp.efficiency != null && <><span className="muted">Efficiency:</span><span>{Math.round(hp.efficiency)}%</span></>}
          </div>
        </div>
      )}

      <div className="legend">
        <span><i className="sw" style={{ background: 'var(--s3)' }} /> Deep</span>
        <span><i className="sw" style={{ background: 'var(--s7)' }} /> REM</span>
        <span><i className="sw" style={{ background: 'var(--s1)', opacity: 0.6 }} /> Light</span>
        <span><i className="sw" style={{ background: 'var(--axis)', opacity: 0.6 }} /> Awake</span>
        {days.length > 120 && <span className="muted">Showing latest 120 nights</span>}
      </div>
    </div>
  )
}
