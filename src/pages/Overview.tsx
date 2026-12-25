import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchMeasurements, supabase } from '../lib/supabase'
import { fmtDate, today, useApp } from '../lib/app'
import { AREAS, summarize } from '../lib/areas'
import { changeSummary, changeText, schedulesOf } from '../lib/interventions'
import { currentTarget, latestRows, type Row } from '../lib/series'
import { EVENT_LABELS, type HealthEvent, type Intervention, type Measurement, type Target } from '../lib/types'
import { AreaTile } from '../components/AreaTile'
import { TargetForm } from '../components/TargetForm'
import { laneFor } from '../components/TimelineChart'
import { TimelineStrip } from '../components/TimelineStrip'

const STRIP_YEARS = 2
const RECENT = 6

export function OverviewPage() {
  const { person, biomarkers, conversions } = useApp()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [events, setEvents] = useState<HealthEvent[]>([])
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [rangeFor, setRangeFor] = useState<Row | null>(null)

  const load = useCallback(async () => {
    if (!person) return
    try {
      const [m, t, e, i] = await Promise.all([
        fetchMeasurements(person.id),
        supabase.from('targets').select('*').eq('person_id', person.id),
        supabase.from('events').select('*').eq('person_id', person.id).order('occurred_on', { ascending: false }),
        supabase.from('interventions').select('*').eq('person_id', person.id),
      ])
      const failed = t.error ?? e.error ?? i.error
      if (failed) throw failed
      setMeas(m); setTargets(t.data as Target[]); setEvents(e.data as HealthEvent[]); setInterventions(i.data as Intervention[])
      setErr('')
    } catch (x) {
      setErr((x as { message?: string }).message ?? 'Unknown error')
    }
    setLoaded(true)
  }, [person])
  useEffect(() => { void load() }, [load])

  const now = today()
  const from = `${Number(now.slice(0, 4)) - STRIP_YEARS}${now.slice(4)}`
  const tiles = useMemo(() => {
    const rows = latestRows(meas, targets, biomarkers, conversions)
    return AREAS.map((area) => ({ area, summary: summarize(area, rows, now) }))
  }, [meas, targets, biomarkers, conversions, now])
  const schedules = useMemo(() => schedulesOf(interventions), [interventions])
  const recent = useMemo(() => [
    ...events.map((e) => ({ key: e.id, date: e.occurred_on, label: EVENT_LABELS[e.event_type], color: laneFor(e.event_type).color, text: e.title })),
    ...schedules.flatMap(({ key, label, color, steps }) => steps.map((s) => ({
      key: `${key}-${s.date}`, date: s.date, label, color,
      text: s.changes.length === 1 ? changeText(s.changes[0]) : changeSummary(s.changes),
    }))),
  ].filter((x) => x.date >= from && x.date <= now).sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT), [events, schedules, from, now])

  if (!person || !loaded) return null
  const empty = !meas.length && !events.length && !interventions.length
  return (
    <div>
      <div style={{ marginBottom: 14 }}><h1>{person.display_name}'s health overview</h1><div className="muted">Each area leads with the marker furthest outside its range.</div></div>
      {err ? <div className="err">Could not load the overview: {err}</div> : empty ? (
        <div className="card">
          <h2>Nothing here yet</h2>
          <p className="muted">Start by <Link to="/import">importing a lab report or spreadsheet</Link>, or add a visit or supplement on the <Link to="/timeline">timeline</Link>.</p>
        </div>
      ) : (
        <>
          <div className="tiles">
            {tiles.map(({ area, summary }) => <AreaTile key={area.key} area={area} summary={summary} onSetRange={setRangeFor} />)}
          </div>
          <div className="card">
            <div className="row between" style={{ marginBottom: 10 }}><h2 style={{ margin: 0 }}>Last {STRIP_YEARS} years</h2><Link className="small" to="/timeline">Open timeline</Link></div>
            <TimelineStrip events={events} schedules={schedules} from={from} />
            <div style={{ marginTop: 10 }}>
              {recent.map((x) => (
                <div className="feed-item small" style={{ padding: '7px 0' }} key={x.key}>
                  <div className="muted num">{fmtDate(x.date)}</div>
                  <div className="row" style={{ gap: 8 }}><span className="badge"><i className="dot" style={{ background: x.color }} />{x.label}</span>{x.text}</div>
                </div>
              ))}
              {!recent.length && <p className="muted small">Nothing recorded in this period.</p>}
            </div>
          </div>
          <p className="muted small">Tiles use each area's main markers; the <Link to="/biomarkers">Biomarkers page</Link> has everything. Overdue means a main marker was last tested over a year ago. That is a simple reminder, not medical advice.</p>
        </>
      )}
      {rangeFor && <TargetForm biomarkerId={rangeFor.b.id} name={rangeFor.b.short_name ?? rangeFor.b.name} unit={rangeFor.b.canonical_unit} current={currentTarget(targets, rangeFor.b.id)}
        history={targets.filter((t) => t.biomarker_id === rangeFor.b.id)} onClose={() => setRangeFor(null)} onSaved={load} />}
    </div>
  )
}
