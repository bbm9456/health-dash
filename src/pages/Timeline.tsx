import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Pill, Plus, Repeat } from 'lucide-react'
import { getEvents, getInterventions, getMeasurements, invalidatePerson } from '../lib/cache'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import { shiftIsoDays, yearsBefore } from '../lib/dates'
import { EVENT_LABELS, KIND_LABELS, type HealthEvent, type Intervention, type Measurement } from '../lib/types'
import { toSeries } from '../lib/series'
import { LANES, laneFor, outOfRange } from '../lib/charts'
import { CardSkeleton } from '../components/Skeleton'
import { TimelineChart, type WearableLaneData } from '../components/TimelineChart'
import { EventForm, InterventionForm } from '../components/Forms'
import { NeedsInputBadge } from '../components/NeedsInputBadge'
import { StartForm } from '../components/SupplementForms'
import { changesOf, changeReason, changeSummary, changeText, doseText, kindColor, scheduleOf, schedulesOf, type Change, type Schedule } from '../lib/interventions'
import { fmtLb, fmtTime } from '../lib/gym'
import { byWeek, countText, fetchWorkouts, type LoggedWorkout, type WorkoutWeek } from '../lib/workouts'
import { useReview } from '../lib/reviewContext'
import {
  fetchWearableDaily,
  fetchWearableRecords,
  fmtSigned,
  fmtSleepHours,
  withRollingAvg,
  type WearableDaily,
  type WearableRecord,
} from '../lib/wearables'

const WEARABLE_LANES = [
  { slug: 'oura_hrv', label: 'HRV', unit: 'ms', color: 'var(--s1)' },
  { slug: 'oura_lowest_hr', label: 'Lowest HR', unit: 'bpm', color: 'var(--s3)' },
  { slug: 'oura_sleep_duration', label: 'Sleep duration', unit: 'hr', color: 'var(--s7)', formatValue: (v: number) => fmtSleepHours(v) },
  { slug: 'oura_readiness_score', label: 'Readiness', unit: '', color: 'var(--s6)' },
  { slug: 'oura_temp_deviation', label: 'Temp deviation', unit: '°C', color: 'var(--s2)', formatValue: (v: number) => `${fmtSigned(v, 2)} °C` },
] as const

const RANGES = [{ k: '1y', label: '1 year', y: 1 }, { k: '3y', label: '3 years', y: 3 }, { k: '5y', label: '5 years', y: 5 }, { k: 'all', label: 'All', y: 0 }]
const LOG_PAGE = 40
const shift = yearsBefore

type FeedItem = { date: string; key: string } & (
  | { kind: 'event'; e: HealthEvent }
  | { kind: 'change'; c: Change }
  | { kind: 'workouts'; k: WorkoutWeek }
  | { kind: 'schedule'; changes: Change[]; label: string; color: string })

function WorkoutDetail({ w }: { w: LoggedWorkout }) {
  return (
    <div className="small" style={{ marginTop: 6 }}>
      <b>{w.name}</b> <span className="muted">· {fmtDate(w.day)}, {fmtTime(w.at)} · <span className="num">{fmtLb(w.volume)} lb</span></span>
      {w.lifts.map((l, i) => <div key={i}>{l.name} <span className="muted num">{l.sets}</span></div>)}
    </div>
  )
}

export function TimelinePage() {
  const { person, practitioners, facilities, biomarkerById, conversions } = useApp()
  const { recordIds, refresh } = useReview()
  const [events, setEvents] = useState<HealthEvent[]>([])
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [workouts, setWorkouts] = useState<LoggedWorkout[]>([])
  const [meas, setMeas] = useState<Measurement[]>([])
  const [wearDaily, setWearDaily] = useState<WearableDaily[]>([])
  const [wearRecords, setWearRecords] = useState<WearableRecord[]>([])
  const [wearMetric, setWearMetric] = useState<string>('oura_hrv')
  const [range, setRange] = useState('3y')
  const [lane, setLane] = useState<string>('all')
  const [pracId, setPracId] = useState('')
  const [editEvent, setEditEvent] = useState<HealthEvent | null | 'new'>(null)
  const [editInt, setEditInt] = useState<Intervention | null | 'new'>(null)
  const [selected, setSelected] = useState<{ key: string; date: string } | null>(null)
  const [openDays, setOpenDays] = useState<Set<string>>(new Set())
  const [addMed, setAddMed] = useState(false)
  const [feedLimit, setFeedLimit] = useState(LOG_PAGE)
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async (force = false) => {
    if (!person) return
    try {
      if (force) invalidatePerson(person.id, 'events', 'interventions', 'measurements')
      const [e, i, m, wo, wd, wr] = await Promise.all([
        getEvents(person.id),
        getInterventions(person.id),
        getMeasurements(person.id),
        fetchWorkouts(person.id).catch(() => [] as LoggedWorkout[]),
        fetchWearableDaily(person.id, { slugs: WEARABLE_LANES.map((w) => w.slug) }).catch(() => [] as WearableDaily[]),
        fetchWearableRecords(person.id, { dataTypes: ['rest_mode_period', 'enhanced_tag', 'tag'], limit: 400 }).catch(() => [] as WearableRecord[]),
      ])
      setEvents(e); setInterventions(i); setMeas(m); setWorkouts(wo)
      setWearDaily(wd); setWearRecords(wr)
      setErr('')
    } catch (ex) {
      setErr((ex as { message?: string }).message ?? 'Could not load timeline.')
    } finally {
      setLoaded(true)
    }
  }, [person])
  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load(false) }
    void run()
    return () => { active = false }
  }, [load])

  const onSaved = () => { void load(true); void refresh() }

  const to = today()
  const earliest = useMemo(() => [...events.map((e) => e.occurred_on), ...interventions.map((i) => i.started_on), ...workouts.map((w) => w.day)].sort()[0], [events, interventions, workouts])
  const sel = RANGES.find((r) => r.k === range)!
  const from = sel.y ? shift(to, sel.y) : earliest && earliest < shift(to, 1) ? earliest : shift(to, 1)
  const padDays = Math.max(14, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 * 0.03))
  const toPadded = shiftIsoDays(to, padDays)

  const pracById = useMemo(() => new Map(practitioners.map((p) => [p.id, p.name])), [practitioners])
  const facById = useMemo(() => new Map(facilities.map((f) => [f.id, f.name])), [facilities])
  const pName = (id: string | null) => (id ? pracById.get(id) : undefined)
  const fName = (id: string | null) => (id ? facById.get(id) : undefined)
  /** Results outside the range they are judged by, the same one the biomarker pages use. */
  const outside = useMemo(() => {
    const by = new Map<string, Measurement[]>()
    for (const x of meas) {
      if (!x.biomarker_id) continue
      const arr = by.get(x.biomarker_id)
      if (arr) arr.push(x)
      else by.set(x.biomarker_id, [x])
    }
    return new Set([...by].flatMap(([id, ms]) => toSeries(ms, biomarkerById.get(id), conversions).filter(outOfRange).map((p) => p.m.id)))
  }, [meas, biomarkerById, conversions])
  const measByEvent = useMemo(() => {
    const m = new Map<string, Measurement[]>()
    for (const x of meas) {
      if (!x.event_id) continue
      const arr = m.get(x.event_id)
      if (arr) arr.push(x)
      else m.set(x.event_id, [x])
    }
    return m
  }, [meas])

  const weeks = useMemo(() => byWeek(workouts), [workouts])

  const feed = useMemo(() => {
    const items: FeedItem[] = []
    for (const e of events) {
      if (lane !== 'all' && laneFor(e.event_type).key !== lane) continue
      if (pracId && e.practitioner_id !== pracId) continue
      items.push({ kind: 'event', e, date: e.occurred_on, key: e.id })
    }
    const days = new Map<string, { schedule: Pick<Schedule, 'key' | 'label' | 'color'>; date: string; changes: Change[] }>()
    for (const c of changesOf(interventions)) {
      const i = c.item
      const schedule = scheduleOf(i)
      if (lane !== 'all' && lane !== (schedule?.key ?? 'routines')) continue
      if (pracId && i.practitioner_id !== pracId) continue
      if (schedule) {
        const key = `${schedule.key}-${c.date}`
        const hit = days.get(key)
        if (hit) hit.changes.push(c)
        else days.set(key, { schedule, date: c.date, changes: [c] })
      }
      else items.push({ kind: 'change', c, date: c.date, key: c.key })
    }
    for (const [key, { schedule, date, changes }] of days) {
      items.push(changes.length > 1 ? { kind: 'schedule', changes, date, key, label: schedule.label, color: schedule.color } : { kind: 'change', c: changes[0], date, key: changes[0].key })
    }
    if (!pracId && (lane === 'all' || lane === 'workouts')) {
      // Weekly among everything else, so training doesn't bury visits and labs. One by one when only workouts are shown.
      const groups = lane === 'all' ? byWeek(workouts.filter((w) => w.day >= from)) : workouts.map((w) => ({ week: w.week, volume: w.volume, workouts: [w] }))
      for (const k of groups) items.push({ kind: 'workouts', k, date: k.workouts[0].day, key: `workouts-${k.workouts[0].id}` })
    }
    return items.filter((x) => x.date >= from).sort((a, b) => b.date.localeCompare(a.date))
  }, [events, interventions, workouts, lane, pracId, from])

  const schedules = useMemo(() => schedulesOf(interventions), [interventions])
  const wearableLane = useMemo<WearableLaneData | null>(() => {
    if (!wearDaily.length || wearMetric === 'off') return null
    const cfg = WEARABLE_LANES.find((w) => w.slug === wearMetric) ?? WEARABLE_LANES[0]
    const pts = withRollingAvg(wearDaily.filter((r) => r.metric_slug === cfg.slug), 7)
    const restPeriods = wearRecords
      .filter((r) => r.data_type === 'rest_mode_period')
      .map((r) => ({
        id: r.id,
        start: (typeof r.payload.start_day === 'string' ? r.payload.start_day : r.day) ?? '',
        end: (typeof r.payload.end_day === 'string' ? r.payload.end_day : typeof r.payload.start_day === 'string' ? r.payload.start_day : r.day) ?? '',
      }))
      .filter((x) => !!x.start)
    const tags = wearRecords
      .filter((r) => r.data_type === 'enhanced_tag' || r.data_type === 'tag')
      .map((r) => {
        const day = (typeof r.payload.start_day === 'string' ? r.payload.start_day : r.day) ?? ''
        const comment = typeof r.payload.comment === 'string' && r.payload.comment.trim() ? r.payload.comment.trim() : null
        const custom = typeof r.payload.custom_name === 'string' && r.payload.custom_name.trim() ? r.payload.custom_name.trim() : null
        const code = typeof r.payload.tag_type_code === 'string' ? r.payload.tag_type_code.replace(/^tag_generic_/, '').replace(/_/g, ' ') : null
        const text = typeof r.payload.text === 'string' && r.payload.text.trim() ? r.payload.text.trim() : null
        return { id: r.id, day, label: custom || comment || text || code || 'Tag' }
      })
      .filter((x) => !!x.day)
    return {
      label: cfg.label,
      unit: cfg.unit,
      color: cfg.color,
      points: pts,
      restPeriods,
      tags,
      formatValue: 'formatValue' in cfg ? cfg.formatValue : undefined,
    }
  }, [wearDaily, wearRecords, wearMetric])
  const stepSchedule = schedules.find((s) => s.key === selected?.key)
  const step = stepSchedule?.steps.find((s) => s.date === selected?.date)
  const week = selected?.key === 'workouts' ? weeks.find((k) => k.week === selected.date) : undefined
  const toggleDay = (d: string) => setOpenDays((s) => { const n = new Set(s); if (!n.delete(d)) n.add(d); return n })

  if (!person) return null
  const empty = loaded && events.length === 0 && interventions.length === 0 && workouts.length === 0

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{person.display_name}'s timeline</h1>
          <div className="muted">Everything from every doctor, lab, and scan in one unified view.</div>
        </div>
        <div className="row">
          <button type="button" onClick={() => setAddMed(true)}><Pill size={15} /> Add supplement</button>
          <button type="button" onClick={() => setEditInt('new')}><Repeat size={15} /> Add routine</button>
          <button type="button" className="primary" onClick={() => setEditEvent('new')}><Plus size={15} /> Add event</button>
        </div>
      </div>

      {err ? (
        <div className="err">Could not load timeline: {err}</div>
      ) : !loaded ? (
        <CardSkeleton rows={6} />
      ) : empty ? (
        <div className="card" style={{ padding: '28px 24px', textAlign: 'center' }}>
          <h2>Nothing here yet</h2>
          <p className="muted">Start by <Link to="/import">importing a lab report or spreadsheet</Link>, or add a doctor visit, scan, or supplement with the buttons above.</p>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="row between" style={{ marginBottom: 12 }}>
              <div className="row">
                {RANGES.map((r) => <button type="button" key={r.k} className={`chip ${range === r.k ? 'on' : ''}`} onClick={() => setRange(r.k)}>{r.label}</button>)}
              </div>
              <div className="row" style={{ gap: 10 }}>
                {wearDaily.length > 0 && (
                  <select
                    style={{ width: 'auto' }}
                    aria-label="Oura trend lane"
                    value={wearMetric}
                    onChange={(e) => setWearMetric(e.target.value)}
                  >
                    {WEARABLE_LANES.map((w) => (
                      <option key={w.slug} value={w.slug}>Oura lane: {w.label}</option>
                    ))}
                    <option value="off">Oura lane: Off</option>
                  </select>
                )}
                <span className="xs muted">Click any dot or bar to view details</span>
              </div>
            </div>
            <TimelineChart events={events} interventions={interventions} schedules={schedules} selected={selected} onSelect={setSelected} from={from} to={toPadded}
              onEvent={(e) => setEditEvent(e)} onIntervention={(i) => setEditInt(i)} workoutWeeks={weeks} wearable={wearableLane} needsInput={recordIds} />
            {week && (
              <div className="step">
                <div className="row between">
                  <h3 style={{ margin: 0 }}>Week of {fmtDate(week.week)} · {countText(week.workouts.length)}, {fmtLb(week.volume)} lb</h3>
                  <button type="button" className="link small" onClick={() => setSelected(null)}>Close</button>
                </div>
                {week.workouts.map((w) => <WorkoutDetail key={w.id} w={w} />)}
              </div>
            )}
            {step && stepSchedule && (
              <div className="step">
                <div className="row between">
                  <h3 style={{ margin: 0 }}>{stepSchedule.label} · {fmtDate(step.date)} to {step.until ? fmtDate(step.until) : 'now'}</h3>
                  <button type="button" className="link small" onClick={() => setSelected(null)}>Close</button>
                </div>
                <div className="grid2" style={{ marginTop: 10 }}>
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 4 }}>Changed on {fmtDate(step.date)}</div>
                    {step.changes.map((c) => <div className="small" key={c.key}>{changeText(c)}</div>)}
                  </div>
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 4 }}>Taking after that ({step.active.length})</div>
                    {step.active.map((i) => <div className="small" key={i.id}>{i.name} <span className="muted">{doseText(i)}</span></div>)}
                  </div>
                </div>
                <div style={{ marginTop: 10 }}><Link className="small" to="/supplements">Open supplements →</Link></div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="row between" style={{ marginBottom: 12, gap: 10 }}>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className={`chip ${lane === 'all' ? 'on' : ''}`} onClick={() => setLane('all')}>Everything</button>
                {LANES.map((l) => <button type="button" key={l.key} className={`chip ${lane === l.key ? 'on' : ''}`} onClick={() => setLane(l.key)}>{l.label}</button>)}
                {schedules.map((s) => <button type="button" key={s.key} className={`chip ${lane === s.key ? 'on' : ''}`} onClick={() => setLane(s.key)}>{s.label}</button>)}
                <button type="button" className={`chip ${lane === 'routines' ? 'on' : ''}`} onClick={() => setLane('routines')}>Routines</button>
                <button type="button" className={`chip ${lane === 'workouts' ? 'on' : ''}`} onClick={() => setLane('workouts')}>Workouts</button>
              </div>
              <select style={{ width: 200 }} value={pracId} onChange={(e) => setPracId(e.target.value)} aria-label="Filter by doctor">
                <option value="">All doctors</option>
                {practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {feed.length === 0 && <p className="muted">Nothing matches in this period.</p>}
            {feed.slice(0, feedLimit).map((x) => x.kind === 'workouts' ? (
              <div className="feed-item" key={x.key}>
                <div className="muted small num">{fmtDate(x.date)}</div>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: 'var(--s8)' }} />Workout</span>
                    <b>{x.k.workouts.length > 1 ? `${countText(x.k.workouts.length)}, week of ${fmtDate(x.k.week)}` : x.k.workouts[0].name}</b>
                    <span className="small muted num">{x.k.workouts.length === 1 && `${fmtTime(x.k.workouts[0].at)} · `}{fmtLb(x.k.volume)} lb</span>
                    <button type="button" className="link small" aria-expanded={openDays.has(x.key)} onClick={() => toggleDay(x.key)}>{openDays.has(x.key) ? 'Hide sets' : 'Show sets'}</button>
                  </div>
                  {openDays.has(x.key) && x.k.workouts.map((w) => <WorkoutDetail key={w.id} w={w} />)}
                </div>
              </div>
            ) : x.kind === 'schedule' ? (
              <div className="feed-item" key={x.key}>
                <div className="muted small num">{fmtDate(x.date)}</div>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: x.color }} />{x.label}</span>
                    <b>{changeSummary(x.changes)}</b>
                    <button type="button" className="link small" aria-expanded={openDays.has(x.key)} onClick={() => toggleDay(x.key)}>{openDays.has(x.key) ? 'Hide list' : 'Show list'}</button>
                    <NeedsInputBadge ids={x.changes.map((c) => c.item.id)} />
                  </div>
                  {openDays.has(x.key) && x.changes.map((c) => (
                    <div className="small" style={{ marginTop: 5 }} key={c.key}>{changeText(c)} <button type="button" className="link xs" onClick={() => setEditInt(c.item)}>Edit</button> <NeedsInputBadge ids={[c.item.id]} />
                      {changeReason(c) && <span className="muted"> · {changeReason(c)}</span>}</div>
                  ))}
                </div>
              </div>
            ) : x.kind === 'event' ? (
              <div className="feed-item" key={x.key}>
                <div className="muted small num">{fmtDate(x.date)}</div>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: laneFor(x.e.event_type).color }} />{EVENT_LABELS[x.e.event_type]}</span>
                    <b>{x.e.title}</b>
                    <button type="button" className="link xs" onClick={() => setEditEvent(x.e)}>Edit</button>
                    <NeedsInputBadge ids={[x.e.id]} />
                  </div>
                  {(pName(x.e.practitioner_id) || fName(x.e.facility_id)) && <div className="muted xs" style={{ marginTop: 2 }}>{[pName(x.e.practitioner_id), fName(x.e.facility_id)].filter(Boolean).join(' · ')}</div>}
                  {x.e.summary && <div className="pre small" style={{ marginTop: 5 }}>{x.e.summary}</div>}
                  {x.e.findings && <div className="pre small" style={{ marginTop: 4 }}><span className="muted">Findings: </span>{x.e.findings}</div>}
                  {x.e.impression && <div className="pre small" style={{ marginTop: 4 }}><span className="muted">Impression: </span>{x.e.impression}</div>}
                  {(measByEvent.get(x.e.id)?.length ?? 0) > 0 && (
                    <div className="small" style={{ marginTop: 6 }}>
                      <span className="muted">{measByEvent.get(x.e.id)!.length} results</span>
                      {(() => {
                        const flagged = measByEvent.get(x.e.id)!.filter((m) => outside.has(m.id))
                        return flagged.length ? <> · <span style={{ color: 'var(--warning-ink)', fontWeight: 500 }}>{flagged.length} outside lab range: </span>{flagged.slice(0, 6).map((m, k) => (
                          <span key={m.id}>{k ? ', ' : ''}{m.biomarker_id ? <Link to={`/biomarkers/${m.biomarker_id}`}>{biomarkerById.get(m.biomarker_id)?.short_name ?? m.raw_name}</Link> : m.raw_name} <span className="num">{fmtNum(m.value)}</span></span>
                        ))}{flagged.length > 6 ? '…' : ''}</> : measByEvent.get(x.e.id)!.some((m) => m.ref_low != null || m.ref_high != null) ? <> · <span style={{ color: 'var(--good-ink)' }}>all within lab ranges</span></> : null
                      })()}
                      {x.e.event_type === 'dexa' && <> · <Link to="/body">See by body region</Link></>}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="feed-item" key={x.key}>
                <div className="muted small num">{fmtDate(x.date)}</div>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: kindColor(x.c.item) }} />{KIND_LABELS[x.c.item.kind]}</span>
                    <b>{changeText(x.c)}</b>
                    <button type="button" className="link xs" onClick={() => setEditInt(x.c.item)}>Edit</button>
                    <NeedsInputBadge ids={[x.c.item.id]} />
                  </div>
                  {changeReason(x.c) && <div className="small muted" style={{ marginTop: 2 }}>{changeReason(x.c)}</div>}
                </div>
              </div>
            ))}
            {feed.length > feedLimit && (
              <div style={{ textAlign: 'center', paddingTop: 12 }}>
                <button type="button" onClick={() => setFeedLimit((n) => n + LOG_PAGE)}>
                  Show more ({feed.length - feedLimit} remaining)
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {editEvent && <EventForm event={editEvent === 'new' ? null : editEvent} onClose={() => setEditEvent(null)} onSaved={onSaved} />}
      {addMed && <StartForm onClose={() => setAddMed(false)} onSaved={onSaved} />}
      {editInt && <InterventionForm item={editInt === 'new' ? null : editInt} onClose={() => setEditInt(null)} onSaved={onSaved} />}
    </div>
  )
}
