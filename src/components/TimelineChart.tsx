import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmtDate, today } from '../lib/app'
import { EVENT_LABELS, KIND_LABELS, type EventType, type HealthEvent, type Intervention } from '../lib/types'

export const LANES: { key: string; label: string; color: string; types: EventType[] }[] = [
  { key: 'visit', label: 'Visits', color: 'var(--s1)', types: ['visit'] },
  { key: 'lab', label: 'Labs', color: 'var(--s2)', types: ['lab_draw'] },
  { key: 'imaging', label: 'Imaging', color: 'var(--s3)', types: ['imaging'] },
  { key: 'dexa', label: 'DEXA', color: 'var(--s4)', types: ['dexa'] },
  { key: 'dx', label: 'Diagnoses & procedures', color: 'var(--s5)', types: ['procedure', 'diagnosis', 'vaccination', 'hospitalization', 'genetic_test', 'other'] },
]
export const laneFor = (t: EventType) => LANES.find((l) => l.types.includes(t)) ?? LANES[4]
const MEDS = ['supplement', 'medication']

const ms = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function TimelineChart({ events, interventions, from, to, onEvent, onIntervention }: {
  events: HealthEvent[]; interventions: Intervention[]; from: string; to: string
  onEvent: (e: HealthEvent) => void; onIntervention: (i: Intervention) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub: string } | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(360, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const L = 170, R = 16, laneH = 34, barH = 22
  const x0 = ms(from), x1 = ms(to)
  const X = (v: number) => L + ((Math.min(x1, Math.max(x0, v)) - x0) / (x1 - x0 || 1)) * (w - L - R)

  const layout = useMemo(() => {
    const inRange = (i: Intervention) => ms(i.started_on) <= x1 && ms(i.stopped_on ?? today()) >= x0
    const meds = interventions.filter((i) => MEDS.includes(i.kind) && inRange(i)).sort((a, b) => a.started_on.localeCompare(b.started_on))
    const routines = interventions.filter((i) => !MEDS.includes(i.kind) && inRange(i)).sort((a, b) => a.started_on.localeCompare(b.started_on))
    let y = 26
    const lanes = LANES.map((l) => { const o = { ...l, y }; y += laneH; return o })
    const medsY = y + 8; y = medsY + Math.max(1, meds.length) * barH + 6
    const routY = y + 8; y = routY + Math.max(1, routines.length) * barH + 6
    return { lanes, meds, routines, medsY, routY, height: y + 6 }
  }, [interventions, x0, x1])

  const ticks = useMemo(() => {
    const out: { x: number; label: string }[] = []
    const years = (x1 - x0) / (365.25 * 86400000)
    const d0 = new Date(x0)
    if (years > 2.2) {
      const step = Math.ceil(years / 10)
      for (let y = d0.getUTCFullYear() + 1; Date.UTC(y, 0, 1) <= x1; y += step) out.push({ x: X(Date.UTC(y, 0, 1)), label: String(y) })
    } else {
      const step = years > 1 ? 3 : 1
      for (let y = d0.getUTCFullYear(), mo = Math.ceil((d0.getUTCMonth() + 1) / step) * step; Date.UTC(y, mo, 1) <= x1; mo += step) {
        const d = new Date(Date.UTC(y, mo, 1))
        out.push({ x: X(+d), label: d.toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
      }
    }
    return out
  }, [x0, x1, w]) // eslint-disable-line

  const visible = events.filter((e) => ms(e.occurred_on) >= x0 && ms(e.occurred_on) <= x1)
  const show = (ev: React.MouseEvent, title: string, sub: string) => {
    const r = wrap.current!.getBoundingClientRect()
    setTip({ x: Math.min(ev.clientX - r.left + 12, w - 240), y: ev.clientY - r.top + 12, title, sub })
  }
  const bars = (list: Intervention[], top: number, color: string) => list.map((i, k) => {
    const a = X(ms(i.started_on)), b = X(ms(i.stopped_on ?? today()))
    const y = top + k * barH
    const ongoing = !i.stopped_on
    const label = `${i.name}${i.dose ? ` ${i.dose}` : ''}`
    const wide = Math.max(6, b - a)
    return (
      <g key={i.id} style={{ cursor: 'pointer' }} onClick={() => onIntervention(i)}
        onMouseMove={(e) => show(e, label, `${KIND_LABELS[i.kind]} · ${fmtDate(i.started_on)} to ${ongoing ? 'now' : fmtDate(i.stopped_on)}`)}
        onMouseLeave={() => setTip(null)}>
        <rect x={a} y={y + 3} width={wide} height={barH - 6} rx="4" fill={color} opacity={ongoing ? 0.9 : 0.5} />
        {(() => {
          const tw = label.length * 6.4
          const inside = wide > tw + 12
          const rightRoom = a + wide + 6 + tw < w - R
          return <text x={inside ? a + 6 : rightRoom ? a + wide + 6 : a - 6} y={y + barH / 2 + 4} fontSize="11"
            textAnchor={inside || rightRoom ? 'start' : 'end'} fill={inside ? '#fff' : 'var(--ink)'}>{label}</text>
        })()}
      </g>
    )
  })

  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={layout.height + 22} style={{ display: 'block' }} role="img" aria-label="Health timeline">
        {ticks.map((k) => (
          <g key={k.x}>
            <line x1={k.x} x2={k.x} y1={20} y2={layout.height} stroke="var(--grid)" />
            <text x={k.x} y={14} textAnchor="middle" fontSize="11" fill="var(--ink-2)">{k.label}</text>
          </g>
        ))}
        {layout.lanes.map((l) => (
          <g key={l.key}>
            <line x1={L} x2={w - R} y1={l.y + laneH / 2} y2={l.y + laneH / 2} stroke="var(--grid)" />
            <circle cx={10} cy={l.y + laneH / 2} r="4" fill={l.color} />
            <text x={22} y={l.y + laneH / 2 + 4} fontSize="12" fill="var(--ink)">{l.label}</text>
          </g>
        ))}
        <circle cx={10} cy={layout.medsY + 11} r="4" fill="var(--s6)" />
        <text x={22} y={layout.medsY + 15} fontSize="12" fill="var(--ink)">Supplements & meds</text>
        <line x1={0} x2={w - R} y1={layout.medsY - 4} y2={layout.medsY - 4} stroke="var(--grid)" />
        <circle cx={10} cy={layout.routY + 11} r="4" fill="var(--s7)" />
        <text x={22} y={layout.routY + 15} fontSize="12" fill="var(--ink)">Routines</text>
        <line x1={0} x2={w - R} y1={layout.routY - 4} y2={layout.routY - 4} stroke="var(--grid)" />
        {layout.meds.length === 0 && <text x={L} y={layout.medsY + 15} fontSize="11" fill="var(--ink-2)">None in this period</text>}
        {layout.routines.length === 0 && <text x={L} y={layout.routY + 15} fontSize="11" fill="var(--ink-2)">None in this period</text>}
        {bars(layout.meds, layout.medsY, 'var(--s6)')}
        {bars(layout.routines, layout.routY, 'var(--s7)')}
        {visible.map((e) => {
          const lane = layout.lanes.find((l) => l.types.includes(e.event_type)) ?? layout.lanes[4]
          return (
            <circle key={e.id} cx={X(ms(e.occurred_on))} cy={lane.y + laneH / 2} r="6" fill={lane.color} stroke="var(--surface)" strokeWidth="2"
              style={{ cursor: 'pointer' }} onClick={() => onEvent(e)}
              onMouseMove={(ev) => show(ev, e.title, `${EVENT_LABELS[e.event_type]} · ${fmtDate(e.occurred_on)}`)} onMouseLeave={() => setTip(null)} />
          )
        })}
        {x1 >= ms(today()) && x0 <= ms(today()) && (
          <g>
            <line x1={X(ms(today()))} x2={X(ms(today()))} y1={20} y2={layout.height} stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" />
            <text x={X(ms(today())) - 4} y={layout.height + 14} textAnchor="end" fontSize="11" fill="var(--ink-2)">Today</text>
          </g>
        )}
      </svg>
      {tip && <div className="tooltip" style={{ left: tip.x, top: tip.y }}><b>{tip.title}</b><div className="muted">{tip.sub}</div></div>}
    </div>
  )
}
