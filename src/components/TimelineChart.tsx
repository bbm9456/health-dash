import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmtDate, fmtNum, today } from '../lib/app'
import { changeSummary, doseText, groupPeriods, isMed, isOngoing, type Schedule } from '../lib/interventions'
import { fmtLb } from '../lib/gym'
import { countText, type WorkoutWeek } from '../lib/workouts'
import { EVENT_LABELS, KIND_LABELS, type EventType, type HealthEvent, type Intervention } from '../lib/types'

export interface WearableLaneData {
  label: string
  unit: string
  color: string
  points: { day: string; value: number; avg7: number | null }[]
  restPeriods: { id: string; start: string; end: string }[]
  tags: { id: string; day: string; label: string }[]
  formatValue?: (v: number) => string
}

export const LANES: { key: string; label: string; color: string; types: EventType[] }[] = [
  { key: 'visit', label: 'Visits', color: 'var(--s1)', types: ['visit'] },
  { key: 'lab', label: 'Labs', color: 'var(--s2)', types: ['lab_draw'] },
  { key: 'imaging', label: 'Imaging', color: 'var(--s3)', types: ['imaging'] },
  { key: 'dexa', label: 'DEXA', color: 'var(--s4)', types: ['dexa'] },
  { key: 'dx', label: 'Diagnoses & procedures', color: 'var(--s5)', types: ['procedure', 'diagnosis', 'vaccination', 'hospitalization', 'genetic_test', 'other'] },
]
export const laneFor = (t: EventType) => LANES.find((l) => l.types.includes(t)) ?? LANES[4]

const UNKNOWN_W = 18

const ms = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function TimelineChart({ events, interventions, schedules, selected, onSelect, from, to, onEvent, onIntervention, workoutWeeks, wearable, needsInput }: {
  events: HealthEvent[]; interventions: Intervention[]; from: string; to: string
  schedules: Schedule[]; selected: { key: string; date: string } | null; onSelect: (s: { key: string; date: string } | null) => void
  onEvent: (e: HealthEvent) => void; onIntervention: (i: Intervention) => void
  workoutWeeks: WorkoutWeek[]
  wearable?: WearableLaneData | null
  needsInput?: Set<string>   // records with an open question, marked with a small amber dot
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [open, setOpen] = useState<string[]>([])
  const toggle = (key: string) => setOpen((o) => o.includes(key) ? o.filter((k) => k !== key) : [...o, key])
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub: string } | null>(null)
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(360, e.contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const L = Math.min(176, Math.max(122, Math.round(w * 0.3)))
  const R = 16, laneH = 36, barH = 24, workH = 40
  const x0 = ms(from), x1 = ms(to)
  const X = (v: number) => L + ((Math.min(x1, Math.max(x0, v)) - x0) / (x1 - x0 || 1)) * (w - L - R)

  const layout = useMemo(() => {
    const inRange = (i: Intervention) => ms(i.started_on) <= x1 && ms(i.stop_date_unknown ? i.started_on : i.stopped_on ?? today()) >= x0
    const shown = interventions.filter(inRange)
    const routines = groupPeriods(shown.filter((i) => !isMed(i)))
    let y = 28
    const lanes = LANES.map((l) => { const o = { ...l, y }; y += laneH; return o })
    y += 8
    const sched = schedules.map((s) => {
      const o = { ...s, y, open: open.includes(s.key), rows: groupPeriods(s.items.filter(inRange)) }
      y += laneH + (o.open ? o.rows.length * barH : 0)
      return o
    })
    y += 6
    const routY = y + 8; y = routY + Math.max(1, routines.length) * barH + 8
    const workY = y + 4; y = workY + workH + 4
    const wearY = wearable ? y + 10 : null
    const wearH = 58
    if (wearY != null) y = wearY + wearH + 8
    return { lanes, sched, routines, routY, workY, wearY, wearH, height: y + 6 }
  }, [interventions, schedules, x0, x1, open, wearable])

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
    setTip({ x: Math.max(8, Math.min(ev.clientX - r.left + 12, w - 246)), y: ev.clientY - r.top + 14, title, sub })
  }

  const bars = (rows: Intervention[][], top: number, color: string) => rows.map((row, k) => row.map((i, n) => {
    const a = X(ms(i.started_on))
    const b = i.stop_date_unknown ? a + UNKNOWN_W : X(ms(i.stopped_on ?? today())) - (row[n + 1]?.started_on === i.stopped_on ? 2 : 0)
    const y = top + k * barH
    const ongoing = isOngoing(i)
    const last = n === row.length - 1
    const rowStart = X(ms(row[0].started_on))
    const label = `${i.name}${i.dose ? ` ${i.dose}` : ''}`
    const wide = Math.max(6, b - a)
    return (
      <g key={i.id} style={{ cursor: 'pointer' }} onClick={() => onIntervention(i)}
        onMouseMove={(e) => show(e, label, `${KIND_LABELS[i.kind]} · ${fmtDate(i.started_on)} to ${ongoing ? 'now' : i.stop_date_unknown ? 'an unknown date' : fmtDate(i.stopped_on)}`)}
        onMouseLeave={() => setTip(null)}>
        <rect x={a} y={y + 4} width={wide} height={barH - 8} rx="5" fill={color}
          fillOpacity={i.stop_date_unknown ? 0.2 : ongoing ? 0.92 : 0.45} stroke={i.stop_date_unknown ? color : 'none'} strokeDasharray="3 3" />
        {(() => {
          const tw = label.length * 6.4
          const inside = wide > tw + 14
          if (!inside && !last) return null
          const rightRoom = a + wide + 6 + tw < w - R
          return <text x={inside ? a + 7 : rightRoom ? a + wide + 6 : rowStart - 6} y={y + barH / 2 + 4} fontSize="11" fontWeight="500"
            textAnchor={inside || rightRoom ? 'start' : 'end'} fill={inside ? '#fff' : 'var(--ink)'}>{label}</text>
        })()}
      </g>
    )
  }))

  const mark = (id: string, cx: number, cy: number) => needsInput?.has(id) &&
    <circle cx={cx} cy={cy} r="3.5" fill="var(--warning)" stroke="var(--surface)" strokeWidth="1.2" pointerEvents="none" />
  const inView = (iso: string) => ms(iso) >= x0 && ms(iso) <= x1
  type Lane = typeof layout.sched[number]
  const pick = (key: string, date: string) => onSelect(selected?.key === key && selected.date === date ? null : { key, date })
  const scheduleLine = ({ key, color, steps, y: top }: Lane) => {
    const mid = top + laneH / 2
    const chosen = (date: string) => selected?.key === key && selected.date === date
    return <g>
      {steps.map((s) => {
        const a = X(ms(s.date)), b = X(ms(s.until ?? today()))
        if (!s.active.length || b <= a) return null
        const text = `Taking ${s.active.length} since ${fmtDate(s.date)}`
        return (
          <g key={s.date} style={{ cursor: 'pointer' }} onClick={() => pick(key, s.date)}
            onMouseMove={(e) => show(e, text, 'Click to inspect stack')} onMouseLeave={() => setTip(null)}>
            <line x1={a} x2={b} y1={mid} y2={mid} stroke={color} strokeWidth={chosen(s.date) ? 5 : 3.2} strokeLinecap="round" />
            <rect x={a} y={mid - 11} width={b - a} height={22} fill="transparent" />
          </g>
        )
      })}
      {steps.filter((s) => s.unclear && !s.active.length && inView(s.date)).map((s) => (
        <line key={s.date} x1={X(ms(s.date))} x2={X(ms(s.date)) + UNKNOWN_W + 8} y1={mid} y2={mid} stroke={color} strokeWidth="2" strokeDasharray="3 3" />
      ))}
      {steps.filter((s) => inView(s.date)).map((s) => {
        const k = `${key}-${s.date}`
        const isSel = chosen(s.date) || hoverKey === k
        return (
          <g key={s.date}>
            {isSel && <circle cx={X(ms(s.date))} cy={mid} r="11" fill={color} fillOpacity="0.2" />}
            <circle cx={X(ms(s.date))} cy={mid} r={chosen(s.date) ? 7.5 : 5.75} fill={color} stroke="var(--surface)" strokeWidth="2"
              role="button" tabIndex={0} aria-label={`Schedule change ${fmtDate(s.date)}: ${changeSummary(s.changes)}`} style={{ cursor: 'pointer' }}
              onClick={() => pick(key, s.date)} onKeyDown={(e) => { if (e.key === 'Enter') pick(key, s.date) }}
              onMouseMove={(e) => { setHoverKey(k); show(e, fmtDate(s.date), changeSummary(s.changes)) }}
              onMouseLeave={() => { setHoverKey(null); setTip(null) }} />
          </g>
        )
      })}
    </g>
  }

  const itemRows = ({ rows, color, y: top }: Lane) => rows.map((row, k) => {
    const y = top + laneH + k * barH + barH / 2
    const name = row[0].name
    const maxC = Math.max(12, Math.floor((L - 28) / 6.5))
    return (
      <g key={row[0].id}>
        {k % 2 === 1 && <rect x={0} y={top + laneH + k * barH} width={w - R} height={barH} rx="4" fill="var(--wash)" />}
        <text x={22} y={y + 4} fontSize="11.5" fill="var(--ink-2)">{name.length > maxC ? `${name.slice(0, maxC - 1)}…` : name}<title>{name}</title></text>
        {row.map((i, n) => {
          const a = X(ms(i.started_on)), b = i.stop_date_unknown ? a + UNKNOWN_W : X(ms(i.stopped_on ?? today()))
          const stopped = !!i.stopped_on && row[n + 1]?.started_on !== i.stopped_on
          const end = isOngoing(i) ? 'now' : i.stop_date_unknown ? 'an unknown date' : fmtDate(i.stopped_on)
          return (
            <g key={i.id} style={{ cursor: 'pointer' }} onClick={() => onIntervention(i)}
              onMouseMove={(e) => show(e, `${name} ${doseText(i)}`, `${fmtDate(i.started_on)} to ${end}`)} onMouseLeave={() => setTip(null)}>
              <rect x={a - 5} y={y - barH / 2} width={b - a + 10} height={barH} fill="transparent" />
              <line x1={a} x2={b} y1={y} y2={y} stroke={color} strokeWidth="2.2" strokeDasharray={i.stop_date_unknown ? '3 3' : undefined} />
              {stopped && inView(i.stopped_on!) && <circle cx={b} cy={y} r="4" fill="var(--surface)" stroke={color} strokeWidth="2" />}
              {inView(i.started_on) && <circle cx={a} cy={y} r="4.5" fill={color} />}
              {inView(i.started_on) && mark(i.id, a + 4, y - 5)}
            </g>
          )
        })}
      </g>
    )
  })

  const workoutBars = () => {
    const weeks = workoutWeeks.filter((k) => ms(k.week) + 7 * 86400000 > x0 && ms(k.week) <= x1)
    if (!weeks.length) return <text x={L} y={layout.workY + 18} fontSize="11" fill="var(--ink-3)">None in this period</text>
    const top = Math.max(...weeks.map((k) => k.volume), 1), base = layout.workY + workH - 2
    return <g>
      <line x1={L} x2={w - R} y1={base} y2={base} stroke="var(--grid)" />
      {weeks.map((k) => {
        const a = X(ms(k.week)), full = X(ms(k.week) + 7 * 86400000) - a
        const width = Math.max(2, Math.min(28, full - 1)), h = Math.max(3, k.volume / top * (workH - 8))
        const on = selected?.key === 'workouts' && selected.date === k.week
        const text = `${countText(k.workouts.length)}, ${fmtLb(k.volume)} lb`
        return (
          <g key={k.week} role="button" tabIndex={0} aria-label={`Week of ${fmtDate(k.week)}: ${text}`} style={{ cursor: 'pointer' }}
            onClick={() => pick('workouts', k.week)} onKeyDown={(e) => { if (e.key === 'Enter') pick('workouts', k.week) }}
            onMouseMove={(e) => show(e, `Week of ${fmtDate(k.week)}`, text)} onMouseLeave={() => setTip(null)}>
            <rect x={a} y={base - h} width={width} height={h} rx={Math.min(2, width / 3)} fill="var(--s8)" fillOpacity={on ? 1 : 0.7} />
            <rect x={a} y={layout.workY} width={Math.max(width, full)} height={workH} fill="transparent" />
          </g>
        )
      })}
    </g>
  }

  const todayX = X(ms(today()))

  return (
    <div className="chartwrap" ref={wrap}>
      <svg width={w} height={layout.height + 24} style={{ display: 'block' }} role="img" aria-label="Health timeline">
        {ticks.map((k) => (
          <g key={k.x}>
            <line x1={k.x} x2={k.x} y1={22} y2={layout.height} stroke="var(--grid)" strokeDasharray="2 3" />
            <text x={k.x} y={14} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{k.label}</text>
          </g>
        ))}

        {layout.lanes.map((l) => (
          <g key={l.key}>
            <line x1={L} x2={w - R} y1={l.y + laneH / 2} y2={l.y + laneH / 2} stroke="var(--grid)" />
            <circle cx={10} cy={l.y + laneH / 2} r="4" fill={l.color} />
            <text x={22} y={l.y + laneH / 2 + 4} fontSize="12" fontWeight="500" fill="var(--ink)">{l.label}</text>
          </g>
        ))}

        <line x1={0} x2={w - R} y1={layout.sched[0].y - 4} y2={layout.sched[0].y - 4} stroke="var(--grid)" />
        {layout.sched.map((s) => {
          const mid = s.y + laneH / 2
          return (
            <g key={s.key}>
              <g role="button" tabIndex={0} aria-expanded={s.open} aria-label={`${s.label} list`} style={{ cursor: 'pointer' }}
                onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(s.key)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(s.key) } }}>
                <rect x={0} y={s.y} width={L - 8} height={laneH} rx="6" fill="transparent" />
                <circle cx={10} cy={mid} r="4" fill={s.color} />
                <text x={22} y={mid + 4} fontSize="12" fontWeight="500" fill="var(--ink)">{s.label} {s.open ? '▾' : '▸'}</text>
              </g>
              {s.rows.length === 0 && <text x={L} y={mid + 4} fontSize="11" fill="var(--ink-3)">None in this period</text>}
              {scheduleLine(s)}
              {s.open && itemRows(s)}
            </g>
          )
        })}

        <circle cx={10} cy={layout.routY + 12} r="4" fill="var(--s7)" />
        <text x={22} y={layout.routY + 16} fontSize="12" fontWeight="500" fill="var(--ink)">Routines</text>
        <line x1={0} x2={w - R} y1={layout.routY - 4} y2={layout.routY - 4} stroke="var(--grid)" />
        {layout.routines.length === 0 && <text x={L} y={layout.routY + 16} fontSize="11" fill="var(--ink-3)">None in this period</text>}
        {bars(layout.routines, layout.routY, 'var(--s7)')}

        <line x1={0} x2={w - R} y1={layout.workY - 4} y2={layout.workY - 4} stroke="var(--grid)" />
        <circle cx={10} cy={layout.workY + 14} r="4" fill="var(--s8)" />
        <text x={22} y={layout.workY + 18} fontSize="12" fontWeight="500" fill="var(--ink)">Workouts</text>
        <text x={22} y={layout.workY + 32} fontSize="10.5" fill="var(--ink-3)">lb per week</text>
        {workoutBars()}

        {wearable && layout.wearY != null && (() => {
          const top = layout.wearY
          const h = layout.wearH
          const visPts = wearable.points.filter((p) => ms(p.day) >= x0 && ms(p.day) <= x1)
          const vals = visPts.flatMap((p) => (p.avg7 != null ? [p.value, p.avg7] : [p.value]))
          const mn = vals.length ? Math.min(...vals) : 0
          const mx = vals.length ? Math.max(...vals) : 1
          const pad = (mx - mn || Math.abs(mx) || 1) * 0.12
          const yMin = mn - pad
          const yMax = mx + pad
          const WY = (v: number) => top + 8 + (1 - (v - yMin) / (yMax - yMin || 1)) * (h - 16)
          const fmt = wearable.formatValue ?? ((v: number) => `${fmtNum(v)} ${wearable.unit}`.trim())

          // Build 7-day average path segments (breaking on >7 day gaps)
          const segs: string[] = []
          let cur = ''
          for (let i = 0; i < visPts.length; i++) {
            const v = visPts[i].avg7 ?? visPts[i].value
            const gap = i > 0 && ms(visPts[i].day) - ms(visPts[i - 1].day) > 7 * 86400000
            if (gap && cur) { segs.push(cur); cur = '' }
            cur += `${!cur || gap ? 'M' : 'L'}${X(ms(visPts[i].day)).toFixed(1)},${WY(v).toFixed(1)}`
          }
          if (cur) segs.push(cur)

          const visRest = wearable.restPeriods.filter((r) => ms(r.end) >= x0 && ms(r.start) <= x1)
          const visTags = wearable.tags.filter((tg) => ms(tg.day) >= x0 && ms(tg.day) <= x1)

          return (
            <g>
              <line x1={0} x2={w - R} y1={top - 4} y2={top - 4} stroke="var(--grid)" />
              <circle cx={10} cy={top + 18} r="4" fill={wearable.color} />
              <text x={22} y={top + 22} fontSize="12" fontWeight="500" fill="var(--ink)">{wearable.label}</text>
              <text x={22} y={top + 37} fontSize="10.5" fill="var(--ink-3)">7-day avg · Oura</text>

              {visRest.map((r) => {
                const rx1 = X(ms(r.start))
                const rx2 = Math.max(rx1 + 5, X(ms(r.end)))
                return (
                  <rect
                    key={r.id}
                    x={rx1}
                    y={top + 2}
                    width={rx2 - rx1}
                    height={h - 4}
                    rx="4"
                    fill="var(--warning-bg)"
                    onMouseMove={(ev) => show(ev, 'Oura Rest Mode', `${fmtDate(r.start)} to ${fmtDate(r.end)}`)}
                    onMouseLeave={() => setTip(null)}
                  />
                )
              })}

              {visPts.length === 0 ? (
                <text x={L} y={top + 26} fontSize="11" fill="var(--ink-3)">No Oura readings in this period</text>
              ) : (
                <>
                  <text x={L - 8} y={top + 14} textAnchor="end" fontSize="10" fill="var(--ink-3)" className="num">{fmtNum(mx)}</text>
                  <text x={L - 8} y={top + h - 6} textAnchor="end" fontSize="10" fill="var(--ink-3)" className="num">{fmtNum(mn)}</text>
                  {visPts.map((p) => (
                    <circle key={p.day} cx={X(ms(p.day))} cy={WY(p.value)} r="1.8" fill={wearable.color} fillOpacity="0.32" />
                  ))}
                  {segs.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke={wearable.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                  ))}
                  <rect
                    x={L}
                    y={top}
                    width={w - L - R}
                    height={h}
                    fill="transparent"
                    onMouseMove={(ev) => {
                      const r = wrap.current!.getBoundingClientRect()
                      const mxPos = ev.clientX - r.left
                      let best = visPts[0]
                      let bd = Infinity
                      for (const p of visPts) {
                        const dd = Math.abs(X(ms(p.day)) - mxPos)
                        if (dd < bd) { bd = dd; best = p }
                      }
                      if (best) {
                        show(ev, `${wearable.label} · ${fmtDate(best.day)}`, `7d avg ${fmt(best.avg7 ?? best.value)} · Day ${fmt(best.value)}`)
                      }
                    }}
                    onMouseLeave={() => setTip(null)}
                  />
                </>
              )}

              {visTags.map((tg) => {
                const tx = X(ms(tg.day))
                const ty = top + 10
                return (
                  <g
                    key={tg.id}
                    style={{ cursor: 'pointer' }}
                    onMouseMove={(ev) => show(ev, `Oura tag: ${tg.label}`, fmtDate(tg.day))}
                    onMouseLeave={() => setTip(null)}
                  >
                    <rect x={tx - 4} y={ty - 4} width="8" height="8" rx="1.5" transform={`rotate(45 ${tx} ${ty})`} fill="var(--s4)" stroke="var(--surface)" strokeWidth="1.2" />
                  </g>
                )
              })}
            </g>
          )
        })()}

        {visible.map((e) => {
          const lane = layout.lanes.find((l) => l.types.includes(e.event_type)) ?? layout.lanes[4]
          const cx = X(ms(e.occurred_on)), cy = lane.y + laneH / 2
          const active = hoverKey === e.id
          return (
            <g key={e.id}>
              {active && <circle cx={cx} cy={cy} r="11" fill={lane.color} fillOpacity="0.22" />}
              <circle cx={cx} cy={cy} r={active ? 7 : 5.75} fill={lane.color} stroke="var(--surface)" strokeWidth="2"
                style={{ cursor: 'pointer' }} onClick={() => onEvent(e)}
                onMouseMove={(ev) => { setHoverKey(e.id); show(ev, e.title, `${EVENT_LABELS[e.event_type]} · ${fmtDate(e.occurred_on)}${needsInput?.has(e.id) ? ' · needs input' : ''}`) }}
                onMouseLeave={() => { setHoverKey(null); setTip(null) }} />
              {mark(e.id, cx + 5, cy - 6)}
            </g>
          )
        })}

        {x1 >= ms(today()) && x0 <= ms(today()) && (
          <g>
            <line x1={todayX} x2={todayX} y1={22} y2={layout.height} stroke="var(--accent)" strokeWidth="1.4" strokeDasharray="5 4" />
            <rect x={todayX - 42} y={layout.height + 2} width="42" height="17" rx="8.5" fill="var(--accent-soft)" />
            <text x={todayX - 21} y={layout.height + 14} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent-ink)">Today</text>
          </g>
        )}
      </svg>
      {tip && <div className="tooltip" style={{ left: tip.x, top: tip.y }}><b>{tip.title}</b><div className="muted xs" style={{ marginTop: 2 }}>{tip.sub}</div></div>}
    </div>
  )
}
