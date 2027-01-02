import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, CalendarCheck2, CheckCircle2, Clock, Upload } from 'lucide-react'
import { getEvents, getInterventions, getMeasurements, getOuraConnection, getTargets, invalidatePerson } from '../lib/cache'
import { fmtDate, today, useApp } from '../lib/app'
import { yearsBefore } from '../lib/dates'
import { AREAS, summarize } from '../lib/areas'
import { changeSummary, changeText, schedulesOf } from '../lib/interventions'
import { currentTarget, latestRows, needsAttention, type Row } from '../lib/series'
import { EVENT_LABELS, type HealthEvent, type Intervention, type Measurement, type Target } from '../lib/types'
import { AreaTile } from '../components/AreaTile'
import { SleepRecoveryTile } from '../components/SleepRecoveryTile'
import { TilesSkeleton } from '../components/Skeleton'
import { TargetForm } from '../components/TargetForm'
import { laneFor } from '../lib/charts'
import { TimelineStrip } from '../components/TimelineStrip'
import {
  compareToBaseline,
  fetchWearableDaily,
  shiftIsoDays,
  type OuraConnection,
  type WearableDaily,
} from '../lib/wearables'

const STRIP_YEARS = 2
const RECENT = 6

export function OverviewPage() {
  const { person, biomarkers, conversions } = useApp()
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [events, setEvents] = useState<HealthEvent[]>([])
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [ouraConn, setOuraConn] = useState<OuraConnection | null>(null)
  const [wearableDaily, setWearableDaily] = useState<WearableDaily[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [rangeFor, setRangeFor] = useState<Row | null>(null)

  const load = useCallback(async () => {
    if (!person) return
    try {
      const sinceDay = shiftIsoDays(today(), -120)
      const [m, t, e, i, oc, wd] = await Promise.all([
        getMeasurements(person.id),
        getTargets(person.id),
        getEvents(person.id),
        getInterventions(person.id),
        getOuraConnection(person.id).catch(() => null),
        fetchWearableDaily(person.id, {
          slugs: ['oura_hrv', 'oura_lowest_hr', 'oura_sleep_duration', 'oura_vo2_max'],
          sinceDay,
        }).catch(() => [] as WearableDaily[]),
      ])
      setMeas(m); setTargets(t); setEvents(e); setInterventions(i)
      setOuraConn(oc); setWearableDaily(wd)
      setErr('')
    } catch (x) {
      setErr((x as { message?: string }).message ?? 'Unknown error')
    }
    setLoaded(true)
  }, [person])
  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load() }
    void run()
    return () => { active = false }
  }, [load])
  const reloadTargets = useCallback(async () => {
    if (!person) return
    invalidatePerson(person.id, 'targets')
    try { setTargets(await getTargets(person.id)) } catch { /* handled on full load */ }
  }, [person])

  const now = today()
  const from = yearsBefore(now, STRIP_YEARS)
  const rows = useMemo(() => latestRows(meas, targets, biomarkers, conversions), [meas, targets, biomarkers, conversions])
  const tiles = useMemo(() => AREAS.map((area) => ({ area, summary: summarize(area, rows, now) })), [rows, now])
  const schedules = useMemo(() => schedulesOf(interventions), [interventions])
  const recent = useMemo(() => [
    ...events.map((e) => ({ key: e.id, date: e.occurred_on, label: EVENT_LABELS[e.event_type], color: laneFor(e.event_type).color, text: e.title })),
    ...schedules.flatMap(({ key, label, color, steps }) => steps.map((s) => ({
      key: `${key}-${s.date}`, date: s.date, label, color,
      text: s.changes.length === 1 ? changeText(s.changes[0]) : changeSummary(s.changes),
    }))),
  ].filter((x) => x.date >= from && x.date <= now).sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT), [events, schedules, from, now])

  const stats = useMemo(() => {
    const inRange = rows.filter((r) => r.status.status === 'on_target' || r.status.status === 'in_range').length
    const attention = rows.filter((r) => needsAttention(r.status)).length
    const overdue = new Set(tiles.flatMap((t) => t.summary.overdue.map((r) => r.b.id))).size
    const latestDate = rows.map((r) => r.last.m.measured_on).sort().at(-1) ?? null
    return { total: rows.length, inRange, attention, overdue, latestDate }
  }, [rows, tiles])

  const fitnessLowestHr = useMemo(
    () => compareToBaseline(wearableDaily.filter((r) => r.metric_slug === 'oura_lowest_hr')),
    [wearableDaily],
  )
  const fitnessVo2 = useMemo(
    () => compareToBaseline(wearableDaily.filter((r) => r.metric_slug === 'oura_vo2_max')),
    [wearableDaily],
  )

  if (!person) return null
  if (!loaded) return <TilesSkeleton />

  const empty = !meas.length && !events.length && !interventions.length && !wearableDaily.length
  const fitnessExtra = (fitnessLowestHr.recentAvg != null || fitnessVo2.latestValue != null) ? (
    <div className="row" style={{ gap: 6, marginTop: 2 }}>
      {fitnessLowestHr.recentAvg != null && (
        <Link to="/sleep" className="over tile-tag num">
          Oura lowest HR {fitnessLowestHr.recentAvg.toFixed(0)} bpm (7d)
        </Link>
      )}
      {fitnessVo2.latestValue != null && (
        <Link to="/sleep" className="over tile-tag num">
          Oura VO2max est. {fitnessVo2.latestValue.toFixed(0)} mL/kg/min
        </Link>
      )}
    </div>
  ) : undefined
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{person.display_name}'s health overview</h1>
          <div className="muted">Each area leads with the marker furthest outside its range.</div>
        </div>
        <Link to="/import">
          <button type="button" className="primary"><Upload size={15} /> Import results</button>
        </Link>
      </div>

      {err ? <div className="err">Could not load the overview: {err}</div> : empty ? (
        <div className="card" style={{ padding: '32px 28px', textAlign: 'center' }}>
          <h2 style={{ marginBottom: 6 }}>Nothing here yet</h2>
          <p className="muted" style={{ maxWidth: 440, margin: '0 auto 16px' }}>
            Start by importing a lab report, DEXA scan, or spreadsheet, or add a doctor visit or supplement on the timeline.
          </p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <Link to="/import"><button type="button" className="primary"><Upload size={15} /> Import a report</button></Link>
            <Link to="/timeline"><button type="button">Open timeline</button></Link>
          </div>
        </div>
      ) : (
        <>
          {stats.total > 0 && (
            <div className="kpi-strip">
              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: 'var(--good-bg)', color: 'var(--good-ink)' }}>
                  <CheckCircle2 size={18} />
                </div>
                <div>
                  <div className="eyebrow">In range</div>
                  <div className="kpi-val num">{stats.inRange} <span className="small muted" style={{ fontWeight: 500 }}>/ {stats.total}</span></div>
                </div>
              </div>

              <Link to="/biomarkers?sort=status" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="kpi-card" style={{ height: '100%' }}>
                  <div
                    className="kpi-icon"
                    style={{
                      background: stats.attention > 0 ? 'var(--warning-bg)' : 'var(--surface-2)',
                      color: stats.attention > 0 ? 'var(--warning-ink)' : 'var(--ink-3)',
                    }}
                  >
                    <AlertTriangle size={18} />
                  </div>
                  <div>
                    <div className="eyebrow">Needs attention</div>
                    <div className="kpi-val num">{stats.attention}</div>
                  </div>
                </div>
              </Link>

              <div className="kpi-card">
                <div
                  className="kpi-icon"
                  style={{
                    background: stats.overdue > 0 ? 'var(--moderate-bg)' : 'var(--surface-2)',
                    color: stats.overdue > 0 ? 'var(--moderate-ink)' : 'var(--ink-3)',
                  }}
                >
                  <Clock size={18} />
                </div>
                <div>
                  <div className="eyebrow">Overdue checks</div>
                  <div className="kpi-val num">{stats.overdue}</div>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>
                  <CalendarCheck2 size={18} />
                </div>
                <div>
                  <div className="eyebrow">Latest result</div>
                  <div className="kpi-val num" style={{ fontSize: 16.5 }}>{stats.latestDate ? fmtDate(stats.latestDate) : '–'}</div>
                </div>
              </div>
            </div>
          )}

          <div className="tiles">
            {tiles.map(({ area, summary }) => (
              <AreaTile
                key={area.key}
                area={area}
                summary={summary}
                onSetRange={setRangeFor}
                extra={area.key === 'fitness' ? fitnessExtra : undefined}
              />
            ))}
            <SleepRecoveryTile connection={ouraConn} daily={wearableDaily} />
          </div>

          <div className="card">
            <div className="row between" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0 }}>Last {STRIP_YEARS} years</h2>
                <div className="muted xs">Labs, scans, visits, and supplement schedule changes</div>
              </div>
              <Link className="row small" style={{ gap: 4, fontWeight: 500 }} to="/timeline">
                Open timeline <ArrowRight size={14} />
              </Link>
            </div>
            <TimelineStrip events={events} schedules={schedules} from={from} />
            <div style={{ marginTop: 14 }}>
              {recent.map((x) => (
                <div className="feed-item small" style={{ padding: '9px 0' }} key={x.key}>
                  <div className="muted num">{fmtDate(x.date)}</div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge"><i className="dot" style={{ background: x.color }} />{x.label}</span>
                    <span style={{ fontWeight: 500 }}>{x.text}</span>
                  </div>
                </div>
              ))}
              {!recent.length && <p className="muted small">Nothing recorded in this period.</p>}
            </div>
          </div>

          <p className="muted xs">
            Tiles use each area's main markers; the <Link to="/biomarkers">Biomarkers page</Link> has everything. Overdue means a main marker was last tested over a year ago. That is a simple reminder, not medical advice.
          </p>
        </>
      )}

      {rangeFor && (
        <TargetForm
          biomarkerId={rangeFor.b.id}
          name={rangeFor.b.short_name ?? rangeFor.b.name}
          unit={rangeFor.b.canonical_unit}
          current={currentTarget(targets, rangeFor.b.id)}
          history={targets.filter((t) => t.biomarker_id === rangeFor.b.id)}
          onClose={() => setRangeFor(null)}
          onSaved={reloadTargets}
        />
      )}
    </div>
  )
}
