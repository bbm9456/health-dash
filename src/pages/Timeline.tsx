import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchMeasurements, supabase } from '../lib/supabase'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import { EVENT_LABELS, KIND_LABELS, type HealthEvent, type Intervention, type Measurement } from '../lib/types'
import { LANES, TimelineChart, laneFor } from '../components/TimelineChart'
import { EventForm, InterventionForm } from '../components/Forms'
import { StartForm } from '../components/SupplementForms'
import { changesOf, changeReason, changeSummary, changeText, doseText, kindColor, scheduleOf, schedulesOf, type Change, type Schedule } from '../lib/interventions'

const RANGES = [{ k: '1y', label: '1 year', y: 1 }, { k: '3y', label: '3 years', y: 3 }, { k: '5y', label: '5 years', y: 5 }, { k: 'all', label: 'All', y: 0 }]
const shift = (iso: string, years: number) => { const d = new Date(iso); d.setFullYear(d.getFullYear() - years); return d.toISOString().slice(0, 10) }

type FeedItem = { date: string; key: string } & (
  | { kind: 'event'; e: HealthEvent }
  | { kind: 'change'; c: Change }
  | { kind: 'schedule'; changes: Change[]; label: string; color: string })

export function TimelinePage() {
  const { person, practitioners, facilities, biomarkerById } = useApp()
  const [events, setEvents] = useState<HealthEvent[]>([])
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [meas, setMeas] = useState<Measurement[]>([])
  const [range, setRange] = useState('3y')
  const [lane, setLane] = useState<string>('all')
  const [pracId, setPracId] = useState('')
  const [editEvent, setEditEvent] = useState<HealthEvent | null | 'new'>(null)
  const [editInt, setEditInt] = useState<Intervention | null | 'new'>(null)
  const [selected, setSelected] = useState<{ key: string; date: string } | null>(null)
  const [openDays, setOpenDays] = useState<Set<string>>(new Set())
  const [addMed, setAddMed] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    if (!person) return
    const [e, i, m] = await Promise.all([
      supabase.from('events').select('*').eq('person_id', person.id).order('occurred_on', { ascending: false }),
      supabase.from('interventions').select('*').eq('person_id', person.id).order('started_on', { ascending: false }),
      fetchMeasurements(person.id),
    ])
    setEvents((e.data ?? []) as HealthEvent[]); setInterventions((i.data ?? []) as Intervention[]); setMeas(m)
    setLoaded(true)
  }, [person])
  useEffect(() => { void load() }, [load])

  const to = today()
  const earliest = useMemo(() => [...events.map((e) => e.occurred_on), ...interventions.map((i) => i.started_on)].sort()[0], [events, interventions])
  const sel = RANGES.find((r) => r.k === range)!
  const from = sel.y ? shift(to, sel.y) : earliest && earliest < shift(to, 1) ? earliest : shift(to, 1)
  const toPadded = (() => { const d = new Date(to); d.setDate(d.getDate() + Math.max(14, Math.round((+new Date(to) - +new Date(from)) / 86400000 * 0.03))); return d.toISOString().slice(0, 10) })()

  const pName = (id: string | null) => practitioners.find((p) => p.id === id)?.name
  const fName = (id: string | null) => facilities.find((f) => f.id === id)?.name
  const measByEvent = useMemo(() => {
    const m = new Map<string, Measurement[]>()
    for (const x of meas) { if (!x.event_id) continue; m.set(x.event_id, [...(m.get(x.event_id) ?? []), x]) }
    return m
  }, [meas])

  const feed = useMemo(() => {
    const items: FeedItem[] = []
    for (const e of events) {
      if (lane !== 'all' && laneFor(e.event_type).key !== lane) continue
      if (pracId && e.practitioner_id !== pracId) continue
      items.push({ kind: 'event', e, date: e.occurred_on, key: e.id })
    }
    const days = new Map<string, { schedule: Pick<Schedule, 'key' | 'label' | 'color'>; date: string; changes: Change[] }>() // several on one day are shown as one line until opened
    for (const c of changesOf(interventions)) {
      const i = c.item
      const schedule = scheduleOf(i)
      if (lane !== 'all' && lane !== (schedule?.key ?? 'routines')) continue
      if (pracId && i.practitioner_id !== pracId) continue
      if (schedule) {
        const key = `${schedule.key}-${c.date}`
        days.set(key, { schedule, date: c.date, changes: [...(days.get(key)?.changes ?? []), c] })
      }
      else items.push({ kind: 'change', c, date: c.date, key: c.key })
    }
    for (const [key, { schedule, date, changes }] of days) {
      items.push(changes.length > 1 ? { kind: 'schedule', changes, date, key, label: schedule.label, color: schedule.color } : { kind: 'change', c: changes[0], date, key: changes[0].key })
    }
    return items.filter((x) => x.date >= from).sort((a, b) => b.date.localeCompare(a.date))
  }, [events, interventions, lane, pracId, from])

  const schedules = useMemo(() => schedulesOf(interventions), [interventions])
  const stepSchedule = schedules.find((s) => s.key === selected?.key)
  const step = stepSchedule?.steps.find((s) => s.date === selected?.date)
  const toggleDay = (d: string) => setOpenDays((s) => { const n = new Set(s); if (!n.delete(d)) n.add(d); return n })

  if (!person) return null
  const empty = loaded && events.length === 0 && interventions.length === 0

  return (
    <div>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h1>{person.display_name}'s timeline</h1><div className="muted">Everything from every doctor, lab and scan in one place.</div></div>
        <div className="row">
          <button onClick={() => setAddMed(true)}>Add supplement</button>
          <button onClick={() => setEditInt('new')}>Add routine</button>
          <button className="primary" onClick={() => setEditEvent('new')}>Add event</button>
        </div>
      </div>

      {empty ? (
        <div className="card">
          <h2>Nothing here yet</h2>
          <p className="muted">Start by <Link to="/import">importing a lab report or spreadsheet</Link>, or add a doctor visit, scan, or supplement with the buttons above.</p>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="row" style={{ marginBottom: 10 }}>
              {RANGES.map((r) => <button key={r.k} className={`chip ${range === r.k ? 'on' : ''}`} onClick={() => setRange(r.k)}>{r.label}</button>)}
            </div>
            <TimelineChart events={events} interventions={interventions} schedules={schedules} selected={selected} onSelect={setSelected} from={from} to={toPadded}
              onEvent={(e) => setEditEvent(e)} onIntervention={(i) => setEditInt(i)} />
            {step && stepSchedule && (
              <div className="step">
                <div className="row between">
                  <h3 style={{ margin: 0 }}>{stepSchedule.label}, {fmtDate(step.date)} to {step.until ? fmtDate(step.until) : 'now'}</h3>
                  <button className="link small" onClick={() => setSelected(null)}>Close</button>
                </div>
                <div className="grid2" style={{ marginTop: 8 }}>
                  <div><div className="muted small">Changed on {fmtDate(step.date)}</div>
                    {step.changes.map((c) => <div className="small" key={c.key}>{changeText(c)}</div>)}</div>
                  <div><div className="muted small">Taking after that ({step.active.length})</div>
                    {step.active.map((i) => <div className="small" key={i.id}>{i.name} <span className="muted">{doseText(i)}</span></div>)}</div>
                </div>
                <Link className="small" to="/supplements">Open supplements</Link>
              </div>
            )}
          </div>

          <div className="card">
            <div className="row between" style={{ marginBottom: 6 }}>
              <div className="row">
                <button className={`chip ${lane === 'all' ? 'on' : ''}`} onClick={() => setLane('all')}>Everything</button>
                {LANES.map((l) => <button key={l.key} className={`chip ${lane === l.key ? 'on' : ''}`} onClick={() => setLane(l.key)}>{l.label}</button>)}
                {schedules.map((s) => <button key={s.key} className={`chip ${lane === s.key ? 'on' : ''}`} onClick={() => setLane(s.key)}>{s.label}</button>)}
                <button className={`chip ${lane === 'routines' ? 'on' : ''}`} onClick={() => setLane('routines')}>Routines</button>
              </div>
              <select style={{ width: 200 }} value={pracId} onChange={(e) => setPracId(e.target.value)} aria-label="Filter by doctor">
                <option value="">All doctors</option>
                {practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {feed.length === 0 && <p className="muted">Nothing matches in this period.</p>}
            {feed.map((x) => x.kind === 'schedule' ? (
              <div className="feed-item" key={x.key}>
                <div className="muted small num">{fmtDate(x.date)}</div>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: x.color }} />{x.label}</span>
                    <b>{changeSummary(x.changes)}</b>
                    <button className="link small" aria-expanded={openDays.has(x.key)} onClick={() => toggleDay(x.key)}>{openDays.has(x.key) ? 'Hide list' : 'Show list'}</button>
                  </div>
                  {openDays.has(x.key) && x.changes.map((c) => (
                    <div className="small" style={{ marginTop: 4 }} key={c.key}>{changeText(c)} <button className="link small" onClick={() => setEditInt(c.item)}>Edit</button>
                      {changeReason(c) && <span className="muted"> {changeReason(c)}</span>}</div>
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
                    <button className="link small" onClick={() => setEditEvent(x.e)}>Edit</button>
                  </div>
                  {(pName(x.e.practitioner_id) || fName(x.e.facility_id)) && <div className="muted small">{[pName(x.e.practitioner_id), fName(x.e.facility_id)].filter(Boolean).join(' · ')}</div>}
                  {x.e.summary && <div className="pre small" style={{ marginTop: 4 }}>{x.e.summary}</div>}
                  {x.e.findings && <div className="pre small" style={{ marginTop: 4 }}><span className="muted">Findings: </span>{x.e.findings}</div>}
                  {x.e.impression && <div className="pre small" style={{ marginTop: 4 }}><span className="muted">Impression: </span>{x.e.impression}</div>}
                  {(measByEvent.get(x.e.id)?.length ?? 0) > 0 && (
                    <div className="small" style={{ marginTop: 6 }}>
                      <span className="muted">{measByEvent.get(x.e.id)!.length} results</span>
                      {(() => {
                        const flagged = measByEvent.get(x.e.id)!.filter((m) => m.value != null && ((m.ref_low != null && m.value < m.ref_low) || (m.ref_high != null && m.value > m.ref_high)))
                        return flagged.length ? <> · <span>{flagged.length} outside lab range: </span>{flagged.slice(0, 6).map((m, k) => (
                          <span key={m.id}>{k ? ', ' : ''}{m.biomarker_id ? <Link to={`/biomarkers/${m.biomarker_id}`}>{biomarkerById.get(m.biomarker_id)?.short_name ?? m.raw_name}</Link> : m.raw_name} {fmtNum(m.value)}</span>
                        ))}{flagged.length > 6 ? '…' : ''}</> : measByEvent.get(x.e.id)!.some((m) => m.ref_low != null || m.ref_high != null) ? <> · all within lab ranges</> : null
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
                    <button className="link small" onClick={() => setEditInt(x.c.item)}>Edit</button>
                  </div>
                  {changeReason(x.c) && <div className="small muted">{changeReason(x.c)}</div>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {editEvent && <EventForm event={editEvent === 'new' ? null : editEvent} onClose={() => setEditEvent(null)} onSaved={load} />}
      {addMed && <StartForm onClose={() => setAddMed(false)} onSaved={load} />}
      {editInt && <InterventionForm item={editInt === 'new' ? null : editInt} onClose={() => setEditInt(null)} onSaved={load} />}
    </div>
  )
}
