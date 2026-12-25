import { useLayoutEffect, useRef, useState } from 'react'
import { fmtDate, today } from '../lib/app'
import { doseText, isOngoing, kindColor } from '../lib/interventions'
import type { Intervention } from '../lib/types'
import { t } from './SeriesChart'

const ROW = 30, TOP = 26, R = 16, STUB = 18

/** One row per supplement, one bar per period at a dose. A gap means it was paused. */
export function HistoryChart({ rows, from, onSelect }: { rows: Intervention[][]; from: string; onSelect: (i: Intervention) => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [tip, setTip] = useState<{ x: number; y: number; i: Intervention } | null>(null)
  const [hoverRow, setHoverRow] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])
  const L = Math.min(196, w * 0.35)
  const x0 = t(from), x1 = t(today())
  const X = (v: number) => L + ((Math.min(x1, Math.max(x0, v)) - x0) / (x1 - x0 || 1)) * (w - L - R)
  const height = TOP + rows.length * ROW + 6

  const months = (x1 - x0) / (30.44 * 86400000)
  const room = Math.max(2, Math.floor((w - L - R) / 70))
  const step = [1, 3, 6, 12, 24, 60, 120].find((s) => months / s <= room) ?? 240
  const ticks: { x: number; label: string }[] = []
  const d0 = new Date(x0)
  for (let m = Math.ceil((d0.getUTCFullYear() * 12 + d0.getUTCMonth() + (d0.getUTCDate() > 1 ? 1 : 0)) / step) * step; Date.UTC(Math.floor(m / 12), m % 12) <= x1; m += step) {
    const at = Date.UTC(Math.floor(m / 12), m % 12)
    ticks.push({ x: X(at), label: step >= 12 ? String(Math.floor(m / 12)) : new Date(at).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
  }
  const chars = Math.floor((L - 14) / 6.6)

  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={height} style={{ display: 'block' }} role="img" aria-label="Supplement history">
        {ticks.map((k) => (
          <g key={k.x}>
            <line x1={k.x} x2={k.x} y1={TOP - 6} y2={height} stroke="var(--grid)" strokeDasharray="2 3" />
            <text x={k.x} y={13} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{k.label}</text>
          </g>
        ))}
        {rows.map((row, n) => {
          const y = TOP + n * ROW
          const name = row[0].name
          const bg = hoverRow === n ? 'var(--wash-strong)' : n % 2 === 1 ? 'var(--wash)' : 'transparent'
          return (
            <g key={row[0].id} onMouseEnter={() => setHoverRow(n)} onMouseLeave={() => setHoverRow(null)}>
              <rect x={0} y={y} width={w} height={ROW} rx="6" fill={bg} />
              <text x={8} y={y + ROW / 2 + 4} fontSize="12" fontWeight="500" fill="var(--ink)">
                {name.length > chars ? `${name.slice(0, chars - 1)}…` : name}
                <title>{name}</title>
              </text>
              {row.map((i, k) => {
                if (!i.stop_date_unknown && t(i.stopped_on ?? today()) < x0) return null
                if (i.stop_date_unknown && t(i.started_on) < x0) return null
                const a = X(t(i.started_on))
                const joined = !!i.stopped_on && row[k + 1]?.started_on === i.stopped_on
                const width = i.stop_date_unknown ? STUB : Math.max(5, X(t(i.stopped_on ?? today())) - a - (joined ? 2 : 0))
                const label = i.dose ?? ''
                return (
                  <g
                    key={i.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelect(i)}
                    onMouseMove={(e) => {
                      const r = wrap.current!.getBoundingClientRect()
                      setTip({ x: Math.max(0, Math.min(e.clientX - r.left + 12, w - 250)), y: e.clientY - r.top + 14, i })
                    }}
                    onMouseLeave={() => setTip(null)}
                  >
                    <rect
                      x={a}
                      y={y + 6}
                      width={width}
                      height={ROW - 12}
                      rx="5"
                      fill={kindColor(i)}
                      fillOpacity={i.stop_date_unknown ? 0.2 : isOngoing(i) ? 0.92 : 0.45}
                      stroke={i.stop_date_unknown ? kindColor(i) : 'none'}
                      strokeDasharray="3 3"
                    />
                    {label && width > label.length * 6.4 + 14 && (
                      <text x={a + 7} y={y + ROW / 2 + 4} fontSize="11" fontWeight="500" fill={isOngoing(i) ? '#fff' : 'var(--ink)'}>
                        {label}
                      </text>
                    )}
                    {i.stop_date_unknown && k === row.length - 1 && (
                      <text x={a + STUB + 6} y={y + ROW / 2 + 4} fontSize="11" fill="var(--ink-3)">end date unknown</text>
                    )}
                  </g>
                )
              })}
            </g>
          )
        })}
      </svg>
      {tip && (
        <div className="tooltip" style={{ left: tip.x, top: tip.y }}>
          <b>{tip.i.name}</b>
          <div style={{ marginTop: 2 }}>{doseText(tip.i) || 'Dose not recorded'}</div>
          <div className="muted xs" style={{ marginTop: 2 }}>
            {fmtDate(tip.i.started_on)} to {isOngoing(tip.i) ? 'now' : tip.i.stop_date_unknown ? 'an unknown date' : fmtDate(tip.i.stopped_on)}
          </div>
        </div>
      )}
      <div className="legend">
        {rows.some((r) => r[0].kind === 'peptide') && <span><i className="sw" style={{ background: 'var(--s8)' }} /> Peptide</span>}
        <span><i className="sw" style={{ background: 'var(--s6)' }} /> Taking now</span>
        <span><i className="sw" style={{ background: 'var(--s6)', opacity: 0.45 }} /> Earlier dose or stopped</span>
        <span><i className="sw" style={{ border: '1px dashed var(--s6)' }} /> Stopped, date unknown</span>
      </div>
    </div>
  )
}
