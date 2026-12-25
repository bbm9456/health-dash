import { useLayoutEffect, useRef, useState } from 'react'
import { fmtDate, today } from '../lib/app'
import { changeSummary, type Schedule } from '../lib/interventions'
import { EVENT_LABELS, type EventType, type HealthEvent } from '../lib/types'
import { laneFor } from './TimelineChart'

const ROWS: { label: string; types: EventType[] }[] = [
  { label: 'Labs', types: ['lab_draw'] },
  { label: 'Scans', types: ['dexa', 'imaging'] },
  { label: 'Visits & other', types: ['visit', 'procedure', 'diagnosis', 'vaccination', 'hospitalization', 'genetic_test', 'other'] },
]
const L = 104, R = 14, H = 28, TOP = 22
const ms = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)

/** A read-only, small version of the timeline: a dot per event, and each supplement or peptide schedule as dots joined by a line. */
export function TimelineStrip({ events, schedules, from }: { events: HealthEvent[]; schedules: Schedule[]; from: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub: string } | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const x0 = ms(from), x1 = ms(today())
  const X = (iso: string) => L + ((Math.min(x1, Math.max(x0, ms(iso))) - x0) / (x1 - x0)) * (w - L - R)
  const inView = (iso: string) => ms(iso) >= x0 && ms(iso) <= x1
  const bottom = TOP + (ROWS.length + schedules.length) * H

  const ticks: { x: number; label: string }[] = []
  const every = w < 560 ? 6 : 3
  for (const d = new Date(x0); ;) {
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1)
    if (+d > x1) break
    if (d.getUTCMonth() % every === 0) ticks.push({ x: X(d.toISOString()), label: d.toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
  }
  const dot = (key: string, x: number, y: number, color: string, title: string, sub: string) => (
    <g key={key} tabIndex={0} role="img" aria-label={`${title}, ${sub}`} onMouseLeave={() => setTip(null)} onBlur={() => setTip(null)}
      onMouseEnter={() => setTip({ x, y, title, sub })} onFocus={() => setTip({ x, y, title, sub })}>
      <circle cx={x} cy={y} r="12" fill="transparent" />
      <circle cx={x} cy={y} r="5.5" fill={color} stroke="var(--surface)" strokeWidth="2" />
    </g>
  )

  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={bottom + 4} style={{ display: 'block' }} role="group" aria-label="Recent health timeline">
        {ticks.map((t) => (
          <g key={t.x}>
            <line x1={t.x} x2={t.x} y1={TOP - 4} y2={bottom} stroke="var(--grid)" />
            <text x={t.x} y={12} textAnchor={t.x > w - 30 ? 'end' : 'middle'} fontSize="11" fill="var(--ink-2)">{t.label}</text>
          </g>
        ))}
        {[...ROWS.map((r) => r.label), ...schedules.map((s) => s.key === 'meds' ? 'Supplements' : s.label)].map((label, k) => (
          <g key={label}>
            <text x={0} y={TOP + k * H + H / 2 + 4} fontSize="12" fill="var(--ink)">{label}</text>
            <line x1={L} x2={w - R} y1={TOP + k * H + H / 2} y2={TOP + k * H + H / 2} stroke="var(--grid)" />
          </g>
        ))}
        {ROWS.flatMap((row, k) => events.filter((e) => row.types.includes(e.event_type) && inView(e.occurred_on)).map((e) =>
          dot(e.id, X(e.occurred_on), TOP + k * H + H / 2, laneFor(e.event_type).color, e.title, `${EVENT_LABELS[e.event_type]} · ${fmtDate(e.occurred_on)}`)))}
        {schedules.map(({ key, label, color, steps }, k) => {
          const y = TOP + (ROWS.length + k) * H + H / 2
          const taking = steps.filter((s) => s.active.length && ms(s.until ?? today()) > x0)
          const changes = steps.filter((s) => inView(s.date))
          return (
            <g key={key}>
              {taking.map((s) => <line key={s.date} x1={X(s.date)} x2={X(s.until ?? today())} y1={y} y2={y} stroke={color} strokeWidth="3" />)}
              {changes.map((s) => dot(s.date, X(s.date), y, color, changeSummary(s.changes), `${label} · ${fmtDate(s.date)}`))}
              {!taking.length && !changes.length && (
                <text x={L + 6} y={y + 4} fontSize="11" fill="var(--ink-2)" stroke="var(--surface)" strokeWidth="6" paintOrder="stroke">No changes recorded</text>
              )}
            </g>
          )
        })}
      </svg>
      {tip && <div className="tooltip" style={{ left: Math.max(0, Math.min(tip.x + 10, w - 230)), top: tip.y + 12, width: 220 }}><b>{tip.title}</b><div className="muted">{tip.sub}</div></div>}
    </div>
  )
}
