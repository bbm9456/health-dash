import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import { EVENT_LABELS, KIND_LABELS, type HealthEvent, type Intervention, type Measurement } from '../lib/types'
import { LANES, TimelineChart, laneFor } from '../components/TimelineChart'
import { EventForm, InterventionForm } from '../components/Forms'

const RANGES = [{ k: '1y', label: '1 year', y: 1 }, { k: '3y', label: '3 years', y: 3 }, { k: '5y', label: '5 years', y: 5 }, { k: 'all', label: 'All', y: 0 }]
const shift = (iso: string, years: number) => { const d = new Date(iso); d.setFullYear(d.getFullYear() - years); return d.toISOString().slice(0, 10) }

type FeedItem = { date: string; key: string } & (
  | { kind: 'event'; e: HealthEvent }
  | { kind: 'start' | 'stop'; i: Intervention })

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
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    if (!person) return
    const [e, i, m] = await Promise.all([
      supabase.from('events').select('*').eq('person_id', person.id).order('occurred_on', { ascending: false }),
      supabase.from('interventions').select('*').eq('person_id', person.id).order('started_on', { ascending: false }),
      supabase.from('measurements').select('*').eq('person_id', person.id).not('event_id', 'is', null),
    ])
    setEvents((e.data ?? []) as HealthEvent[]); setInterventions((i.data ?? []) as Intervention[]); setMeas((m.data ?? []) as Measurement[])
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
      if (lane !== 'all' && lane !== 'meds' && lane !== 'routines' && laneFor(e.event_type).key !== lane) continue
      if (lane === 'meds' || lane === 'routines') continue
      if (pracId && e.practitioner_id !== pracId) continue
      items.push({ kind: 'event', e, date: e.occurred_on, key: e.id })
    }
    for (const i of interventions) {
      const isMed = i.kind === 'supplement' || i.kind === 'medication'
      if (lane !== 'all' && !((lane === 'meds' && isMed) || (lane === 'routines' && !isMed))) continue
      if (pracId && i.practitioner_id !== pracId) continue
      items.push({ kind: 'start', i, date: i.started_on, key: `${i.id}-a` })
      if (i.stopped_on) items.push({ kind: 'stop', i, date: i.stopped_on, key: `${i.id}-b` })
    }
    return items.filter((x) => x.date >= from).sort((a, b) => b.date.localeCompare(a.date))
  }, [events, interventions, lane, pracId, from])

  if (!person) return null
  const empty = loaded && events.length === 0 && interventions.length === 0

  return (
    <div>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h1>{person.display_name}'s timeline</h1><div className="muted">Everything from every doctor, lab and scan in one place.</div></div>
        <div className="row">
          <button onClick={() => setEditInt('new')}>Add supplement or routine</button>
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
            <TimelineChart events={events} interventions={interventions} from={from} to={toPadded}
              onEvent={(e) => setEditEvent(e)} onIntervention={(i) => setEditInt(i)} />
          </div>

          <div className="card">
            <div className="row between" style={{ marginBottom: 6 }}>
              <div className="row">
                <button className={`chip ${lane === 'all' ? 'on' : ''}`} onClick={() => setLane('all')}>Everything</button>
                {LANES.map((l) => <button key={l.key} className={`chip ${lane === l.key ? 'on' : ''}`} onClick={() => setLane(l.key)}>{l.label}</button>)}
                <button className={`chip ${lane === 'meds' ? 'on' : ''}`} onClick={() => setLane('meds')}>Supplements & meds</button>
                <button className={`chip ${lane === 'routines' ? 'on' : ''}`} onClick={() => setLane('routines')}>Routines</button>
              </div>
              <select style={{ width: 200 }} value={pracId} onChange={(e) => setPracId(e.target.value)} aria-label="Filter by doctor">
                <option value="">All doctors</option>
                {practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {feed.length === 0 && <p className="muted">Nothing matches in this period.</p>}
            {feed.map((x) => x.kind === 'event' ? (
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
                    <span className="badge"><i className="dot" style={{ background: x.i.kind === 'supplement' || x.i.kind === 'medication' ? 'var(--s6)' : 'var(--s7)' }} />{KIND_LABELS[x.i.kind]}</span>
                    <b>{x.kind === 'start' ? 'Started' : 'Stopped'} {x.i.name}</b>
                    <span className="muted small">{[x.i.dose, x.i.frequency].filter(Boolean).join(', ')}</span>
                    <button className="link small" onClick={() => setEditInt(x.i)}>Edit</button>
                  </div>
                  {x.kind === 'start' && x.i.reason && <div className="small muted">{x.i.reason}</div>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {editEvent && <EventForm event={editEvent === 'new' ? null : editEvent} onClose={() => setEditEvent(null)} onSaved={load} />}
      {editInt && <InterventionForm item={editInt === 'new' ? null : editInt} onClose={() => setEditInt(null)} onSaved={load} />}
    </div>
  )
}
