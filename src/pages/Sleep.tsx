import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Clock,
  HeartPulse,
  Moon,
  RefreshCw,
  SlidersHorizontal,
  Thermometer,
  Wind,
  Zap,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getInterventions, getOuraConnection, getTargets, invalidatePerson } from '../lib/cache'
import { fmtDate, fmtNum, today, useApp } from '../lib/app'
import { changesOf, changeText } from '../lib/interventions'
import { currentTarget, rangeText } from '../lib/series'
import type { Intervention, Note, Target } from '../lib/types'
import {
  compareToBaseline,
  fetchWearableDaily,
  fetchWearableRecords,
  fmtClockHours,
  fmtMinutes,
  fmtRelativeSync,
  fmtSigned,
  fmtSleepHours,
  RESILIENCE_LABELS,
  shiftIsoDays,
  syncOura,
  withRollingAvg,
  type OuraConnection,
  type WearableDaily,
  type WearableRecord,
} from '../lib/wearables'
import { DailyTrendChart } from '../components/DailyTrendChart'
import { OuraConnectionCard } from '../components/OuraConnectionCard'
import { CardSkeleton } from '../components/Skeleton'
import { SleepStagesChart, type SleepStageDay } from '../components/SleepStagesChart'
import { TargetForm } from '../components/TargetForm'

type RangeKey = '30d' | '90d' | '1y' | 'all'
const RANGES: { k: RangeKey; label: string; days: number }[] = [
  { k: '30d', label: '30 days', days: 30 },
  { k: '90d', label: '90 days', days: 90 },
  { k: '1y', label: '1 year', days: 365 },
  { k: 'all', label: 'All time', days: 0 },
]

export function SleepPage() {
  const { person, biomarkers } = useApp()
  const [conn, setConn] = useState<OuraConnection | null>(null)
  const [daily, setDaily] = useState<WearableDaily[]>([])
  const [records, setRecords] = useState<WearableRecord[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [ints, setInts] = useState<Intervention[]>([])
  const [range, setRange] = useState<RangeKey>('90d')
  const [showMarkers, setShowMarkers] = useState(true)
  const [showRaw, setShowRaw] = useState(false)
  const [rawLoaded, setRawLoaded] = useState(false)
  const [rawFilter, setRawFilter] = useState('all')
  const [targetSlug, setTargetSlug] = useState<string | null>(null)
  const [noteSlug, setNoteSlug] = useState('oura_hrv')
  const [noteBody, setNoteBody] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')

  const bmBySlug = useMemo(() => new Map(biomarkers.map((b) => [b.slug, b])), [biomarkers])
  const rangeDays = RANGES.find((r) => r.k === range)!.days

  const load = useCallback(async (force = false) => {
    if (!person) return
    try {
      if (force) invalidatePerson(person.id, 'oura_connection', 'targets', 'interventions')
      // Fetch only the selected range plus 75 days of baseline padding; 'all' fetches full history.
      const sinceDay = rangeDays > 0 ? shiftIsoDays(today(), -(rangeDays + 75)) : undefined
      const [c, d, t, n, i] = await Promise.all([
        getOuraConnection(person.id),
        fetchWearableDaily(person.id, sinceDay ? { sinceDay } : undefined),
        getTargets(person.id),
        supabase.from('notes').select('*').eq('person_id', person.id).order('noted_on', { ascending: false }),
        getInterventions(person.id),
      ])
      if (n.error) throw n.error
      setConn(c)
      setDaily(d)
      setTargets(t)
      setNotes((n.data ?? []) as Note[])
      setInts(i)
      setErr('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load wearable data')
    }
    setLoaded(true)
  }, [person, rangeDays])

  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load(false) }
    void run()
    return () => { active = false }
  }, [load])

  // Lazy-load raw JSONB wearable records only when the user opens the inspector.
  useEffect(() => {
    if (!showRaw || rawLoaded || !person) return
    let active = true
    void fetchWearableRecords(person.id, { limit: 150 })
      .then((r) => { if (active) { setRecords(r); setRawLoaded(true) } })
      .catch(() => {})
    return () => { active = false }
  }, [showRaw, rawLoaded, person])

  const bySlug = useMemo(() => {
    const map = new Map<string, WearableDaily[]>()
    for (const row of daily) {
      const arr = map.get(row.metric_slug)
      if (arr) arr.push(row)
      else map.set(row.metric_slug, [row])
    }
    return map
  }, [daily])

  const latestDay = useMemo(() => {
    let max = ''
    for (const row of daily) if (row.day > max) max = row.day
    return max || today()
  }, [daily])

  const cutoffDay = rangeDays > 0 ? shiftIsoDays(latestDay, -(rangeDays - 1)) : ''

  const chartSeries = useMemo(() => {
    const slugs = ['oura_hrv', 'oura_lowest_hr', 'oura_sleep_duration', 'oura_bedtime_start', 'oura_temp_deviation', 'oura_spo2', 'oura_stress_high'] as const
    const map = new Map<string, ReturnType<typeof withRollingAvg>>()
    for (const slug of slugs) {
      const full = withRollingAvg(bySlug.get(slug) ?? [], 7)
      map.set(slug, cutoffDay ? full.filter((p) => p.day >= cutoffDay) : full)
    }
    return map
  }, [bySlug, cutoffDay])

  const chartTargets = useMemo(() => {
    const map = new Map<string, { from: string; low: number | null; high: number | null }[]>()
    for (const [slug, bm] of bmBySlug) {
      const list = targets
        .filter((t) => t.biomarker_id === bm.id)
        .map((t) => ({ from: t.effective_from, low: t.target_low, high: t.target_high }))
      if (list.length) map.set(slug, list)
    }
    return map
  }, [bmBySlug, targets])

  const seriesOf = (slug: string) => chartSeries.get(slug) ?? []
  const targetStepsOf = (slug: string) => chartTargets.get(slug) ?? []

  const currentTargetOf = useCallback(
    (slug: string) => {
      const bm = bmBySlug.get(slug)
      return bm ? currentTarget(targets, bm.id) : null
    },
    [bmBySlug, targets],
  )

  const markers = useMemo(
    () => (showMarkers ? changesOf(ints).map((c) => ({ date: c.date, label: changeText(c) })) : []),
    [ints, showMarkers],
  )

  // 7-day vs preceding 60-day personal baseline comparisons (no invented medical ranges)
  const kpis = useMemo(() => ({
    hrv: compareToBaseline(bySlug.get('oura_hrv') ?? []),
    lowestHr: compareToBaseline(bySlug.get('oura_lowest_hr') ?? []),
    sleepDur: compareToBaseline(bySlug.get('oura_sleep_duration') ?? []),
    tempDev: compareToBaseline(bySlug.get('oura_temp_deviation') ?? []),
    spo2: compareToBaseline(bySlug.get('oura_spo2') ?? []),
    readiness: compareToBaseline(bySlug.get('oura_readiness_score') ?? []),
    sleepScore: compareToBaseline(bySlug.get('oura_sleep_score') ?? []),
    steps: compareToBaseline(bySlug.get('oura_steps') ?? []),
    vo2: compareToBaseline(bySlug.get('oura_vo2_max') ?? []),
    vascularAge: compareToBaseline(bySlug.get('oura_vascular_age') ?? []),
  }), [bySlug])

  // Sleep stage stacked bars
  const stageDays = useMemo<SleepStageDay[]>(() => {
    const map = new Map<string, SleepStageDay>()
    const put = (slug: string, field: keyof SleepStageDay) => {
      for (const r of bySlug.get(slug) ?? []) {
        if (cutoffDay && r.day < cutoffDay) continue
        if (r.value == null) continue
        const cur = map.get(r.day) ?? { day: r.day, deepMin: 0, remMin: 0, lightMin: 0, awakeMin: 0, efficiency: null }
        ;(cur as unknown as Record<string, number | string | null>)[field] = r.value
        map.set(r.day, cur)
      }
    }
    put('oura_deep_sleep', 'deepMin')
    put('oura_rem_sleep', 'remMin')
    put('oura_light_sleep', 'lightMin')
    put('oura_awake_time', 'awakeMin')
    put('oura_sleep_efficiency', 'efficiency')
    return [...map.values()].sort((a, b) => a.day.localeCompare(b.day))
  }, [bySlug, cutoffDay])

  // Wearable notes (attached to any oura_* biomarker)
  const wearableBmIds = useMemo(
    () => new Set(biomarkers.filter((b) => b.slug.startsWith('oura_')).map((b) => b.id)),
    [biomarkers],
  )
  const wearableNotes = useMemo(
    () => notes.filter((n) => n.biomarker_id && wearableBmIds.has(n.biomarker_id)),
    [notes, wearableBmIds],
  )

  const addNote = async () => {
    const bm = bmBySlug.get(noteSlug)
    if (!person || !bm || !noteBody.trim()) return
    const { error } = await supabase.from('notes').insert({
      person_id: person.id,
      biomarker_id: bm.id,
      noted_on: today(),
      body: noteBody.trim(),
    })
    if (error) return setErr(error.message)
    setNoteBody('')
    void load()
  }

  const delNote = async (id: string) => {
    const { error } = await supabase.from('notes').delete().eq('id', id)
    if (error) return setErr(error.message)
    setNotes((cur) => cur.filter((x) => x.id !== id))
  }

  const quickSync = async () => {
    if (!person) return
    setSyncing(true)
    setErr('')
    try {
      await syncOura(person.id, 'recent', 14)
      setRawLoaded(false)
      await load(true)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sync failed')
    }
    setSyncing(false)
  }

  const targetBm = targetSlug ? bmBySlug.get(targetSlug) ?? null : null
  const rawTypes = useMemo(() => [...new Set(records.map((r) => r.data_type))].sort(), [records])
  const filteredRaw = useMemo(
    () => (rawFilter === 'all' ? records : records.filter((r) => r.data_type === rawFilter)).slice(0, 50),
    [records, rawFilter],
  )

  if (!person) return null
  if (!loaded) return <CardSkeleton rows={7} />

  const hasData = daily.length > 0
  const isConnected = conn && conn.status !== 'disconnected'

  const renderTargetBtn = (slug: string) => {
    const bm = bmBySlug.get(slug)
    if (!bm) return null
    const cur = currentTargetOf(slug)
    return (
      <button type="button" className="link xs" onClick={() => setTargetSlug(slug)}>
        <SlidersHorizontal size={11} /> {cur ? `Yours ${rangeText(cur.target_low, cur.target_high, fmtNum)}` : 'Set your range'}
      </button>
    )
  }

  const baselineLine = (c: { baselineAvg: number | null; delta: number | null; baselineCount: number }, unit: string, fmt?: (n: number) => string) => {
    if (c.delta == null || c.baselineAvg == null) return <span className="muted xs">Building 60d baseline</span>
    const f = fmt ?? ((v: number) => `${fmtSigned(v, 1)} ${unit}`)
    return <span className="muted xs num">{f(c.delta)} vs prior 60d</span>
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Sleep &amp; recovery</h1>
          <div className="muted">
            {person.display_name}'s daily Oura Ring trends — 7-day averages compared against their own prior 60-day baseline.
          </div>
        </div>
        {isConnected && (
          <div className="row" style={{ gap: 8 }}>
            <span className="xs muted">Synced {fmtRelativeSync(conn.last_synced_at)}</span>
            <button type="button" className="primary" disabled={syncing} onClick={quickSync}>
              <RefreshCw size={14} className={syncing ? 'spin' : undefined} /> Sync now
            </button>
          </div>
        )}
      </div>

      {err && <div className="err" style={{ marginBottom: 16 }}>{err}</div>}

      {!hasData ? (
        <>
          <OuraConnectionCard onSynced={load} />
          <div className="card" style={{ maxWidth: 680 }}>
            <h2>How Oura readings work here</h2>
            <ul className="muted small" style={{ paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Nightly HRV and lowest heart rate come from primary sleep periods (not Oura's 0–100 readiness contributor scores).</li>
              <li>Skin temperature is tracked as a deviation from your own baseline (°C), not an absolute body temperature.</li>
              <li>Oura data is stored separately from lab measurements and is only shared with AI access keys if you include Wearables for that key.</li>
              <li>Sleep and readiness sync once you open the Oura app on your phone.</li>
            </ul>
          </div>
        </>
      ) : (
        <>
          {/* Range & overlay toolbar */}
          <div className="toolbar">
            <div className="row" style={{ gap: 6 }}>
              {RANGES.map((r) => (
                <button key={r.k} type="button" className={`chip ${range === r.k ? 'on' : ''}`} onClick={() => setRange(r.k)}>
                  {r.label}
                </button>
              ))}
            </div>
            <label className="row small muted" style={{ gap: 7, marginLeft: 'auto', marginBottom: 0, cursor: 'pointer' }}>
              <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} />
              <span>Show supplement &amp; routine changes</span>
            </label>
          </div>

          {/* 7-day vs prior 60-day baseline KPI strip */}
          <div className="kpi-strip">
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>
                <HeartPulse size={18} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">HRV (7d avg)</div>
                <div className="kpi-val num">
                  {kpis.hrv.recentAvg != null ? Math.round(kpis.hrv.recentAvg) : '–'}{' '}
                  <span className="small muted" style={{ fontWeight: 500 }}>ms</span>
                </div>
                {baselineLine(kpis.hrv, 'ms', (d) => `${fmtSigned(d, 0)} ms vs prior 60d`)}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: 'rgba(42, 126, 168, 0.12)', color: 'var(--s3)' }}>
                <Activity size={18} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Lowest HR (7d avg)</div>
                <div className="kpi-val num">
                  {kpis.lowestHr.recentAvg != null ? fmtNum(kpis.lowestHr.recentAvg) : '–'}{' '}
                  <span className="small muted" style={{ fontWeight: 500 }}>bpm</span>
                </div>
                {baselineLine(kpis.lowestHr, 'bpm')}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: 'rgba(107, 84, 184, 0.12)', color: 'var(--s7)' }}>
                <Moon size={18} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Sleep (7d avg)</div>
                <div className="kpi-val num">{fmtSleepHours(kpis.sleepDur.recentAvg)}</div>
                {baselineLine(kpis.sleepDur, 'min', (d) => `${fmtSigned(d * 60, 0)}m vs prior 60d`)}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: 'rgba(217, 107, 56, 0.12)', color: 'var(--s2)' }}>
                <Thermometer size={18} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Temp dev (7d avg)</div>
                <div className="kpi-val num">
                  {kpis.tempDev.recentAvg != null ? `${fmtSigned(kpis.tempDev.recentAvg, 2)} °C` : '–'}
                </div>
                <div className="muted xs">
                  {kpis.spo2.recentAvg != null ? `SpO2 ${kpis.spo2.recentAvg.toFixed(1)}%` : 'vs personal baseline'}
                </div>
              </div>
            </div>
          </div>

          {/* Primary Recovery: HRV & Lowest Nightly HR */}
          <div className="grid2">
            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Nightly HRV (RMSSD)</h2>
                  <div className="muted xs">From primary sleep periods (ms)</div>
                </div>
                {renderTargetBtn('oura_hrv')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_hrv')}
                unit="ms"
                color="var(--s1)"
                targets={targetStepsOf('oura_hrv')}
                markers={markers}
              />
            </div>

            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Lowest nightly heart rate</h2>
                  <div className="muted xs">Actual bpm from sleep periods (not readiness score)</div>
                </div>
                {renderTargetBtn('oura_lowest_hr')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_lowest_hr')}
                unit="bpm"
                color="var(--s3)"
                targets={targetStepsOf('oura_lowest_hr')}
                markers={markers}
              />
            </div>
          </div>

          {/* Sleep Stages & Duration */}
          <div className="grid2">
            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Sleep stages</h2>
                  <div className="muted xs">Nightly deep, REM, light, and awake time</div>
                </div>
                {kpis.sleepScore.recentAvg != null && (
                  <span className="badge num">7d sleep score {Math.round(kpis.sleepScore.recentAvg)}</span>
                )}
              </div>
              <SleepStagesChart days={stageDays} />
            </div>

            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Total sleep duration</h2>
                  <div className="muted xs">Actual time asleep per primary sleep period</div>
                </div>
                {renderTargetBtn('oura_sleep_duration')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_sleep_duration')}
                color="var(--s7)"
                targets={targetStepsOf('oura_sleep_duration')}
                markers={markers}
                formatVal={(v) => fmtSleepHours(v)}
                formatAxis={(v) => `${v.toFixed(1)}h`}
              />
            </div>
          </div>

          {/* Bedtime & Wake Time */}
          <div className="grid2">
            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div className="row" style={{ gap: 6 }}>
                  <Clock size={15} style={{ color: 'var(--ink-2)' }} />
                  <h2 style={{ margin: 0 }}>Bedtime</h2>
                </div>
                {renderTargetBtn('oura_bedtime_start')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_bedtime_start')}
                color="var(--s5)"
                zeroLine
                targets={targetStepsOf('oura_bedtime_start')}
                formatVal={(v) => fmtClockHours(v)}
                formatAxis={(v) => fmtClockHours(v)}
              />
            </div>

            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Temperature deviation</h2>
                  <div className="muted xs">Difference from personal baseline (°C), not body temperature</div>
                </div>
                {renderTargetBtn('oura_temp_deviation')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_temp_deviation')}
                unit="°C"
                color="var(--s2)"
                zeroLine
                targets={targetStepsOf('oura_temp_deviation')}
                markers={markers}
                formatVal={(v) => `${fmtSigned(v, 2)} °C`}
                formatAxis={(v) => `${fmtSigned(v, 1)}°`}
              />
            </div>
          </div>

          {/* SpO2, Breathing Rate, Stress & Resilience */}
          <div className="grid2">
            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div className="row" style={{ gap: 6 }}>
                  <Wind size={15} style={{ color: 'var(--ink-2)' }} />
                  <div>
                    <h2 style={{ margin: 0 }}>Blood oxygen (SpO2)</h2>
                    <div className="muted xs">Nightly average saturation (Gen 3+ ring)</div>
                  </div>
                </div>
                {renderTargetBtn('oura_spo2')}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_spo2')}
                unit="%"
                color="var(--s6)"
                targets={targetStepsOf('oura_spo2')}
              />
            </div>

            <div className="card">
              <div className="row between" style={{ marginBottom: 8 }}>
                <div className="row" style={{ gap: 6 }}>
                  <Zap size={15} style={{ color: 'var(--ink-2)' }} />
                  <div>
                    <h2 style={{ margin: 0 }}>Daytime stress &amp; resilience</h2>
                    <div className="muted xs">High-stress minutes per day (plus resilience level)</div>
                  </div>
                </div>
                {(() => {
                  const latestRes = (bySlug.get('oura_resilience_level') ?? []).at(-1)
                  if (!latestRes) return null
                  const label = latestRes.value_text
                    ? latestRes.value_text[0].toUpperCase() + latestRes.value_text.slice(1)
                    : latestRes.value ? RESILIENCE_LABELS[latestRes.value] : null
                  return label ? <span className="badge badge-accent">Resilience: {label}</span> : null
                })()}
              </div>
              <DailyTrendChart
                points={seriesOf('oura_stress_high')}
                color="var(--s4)"
                formatVal={(v) => fmtMinutes(v)}
                formatAxis={(v) => fmtMinutes(v)}
              />
            </div>
          </div>

          {/* Activity & Cardiovascular snapshot */}
          {(kpis.steps.recentAvg != null || kpis.vo2.latestValue != null || kpis.vascularAge.latestValue != null) && (
            <div className="card">
              <div className="row between" style={{ marginBottom: 10 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Activity &amp; cardiovascular snapshot</h2>
                  <div className="muted xs">Oura VO2 max is an estimate kept separate from clinical/DexaFit VO2 max tests.</div>
                </div>
                {kpis.readiness.recentAvg != null && (
                  <span className="badge num">7d readiness {Math.round(kpis.readiness.recentAvg)}</span>
                )}
              </div>
              <div className="grid3">
                <div className="metric">
                  <div className="eyebrow">Daily steps (7d avg)</div>
                  <div className="big num">{kpis.steps.recentAvg != null ? Math.round(kpis.steps.recentAvg).toLocaleString() : '–'}</div>
                  {baselineLine(kpis.steps, 'steps', (d) => `${fmtSigned(d, 0)} vs prior 60d`)}
                </div>
                <div className="metric">
                  <div className="eyebrow">Oura VO2 max estimate</div>
                  <div className="big num">
                    {kpis.vo2.latestValue != null ? fmtNum(kpis.vo2.latestValue) : '–'}{' '}
                    <span className="small muted" style={{ fontWeight: 500 }}>mL/kg/min</span>
                  </div>
                  <div className="muted xs num">{kpis.vo2.latestDay ? `Latest ${fmtDate(kpis.vo2.latestDay)}` : 'Not available yet'}</div>
                </div>
                <div className="metric">
                  <div className="eyebrow">Cardiovascular age</div>
                  <div className="big num">
                    {kpis.vascularAge.latestValue != null ? `${Math.round(kpis.vascularAge.latestValue)} yrs` : '–'}
                  </div>
                  <div className="muted xs num">
                    {kpis.vascularAge.latestDay ? `Latest ${fmtDate(kpis.vascularAge.latestDay)}` : 'Not available yet'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Notes on wearable metrics */}
          <div className="card">
            <h2>Notes</h2>
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <select style={{ width: 'auto', minWidth: 190 }} value={noteSlug} onChange={(e) => setNoteSlug(e.target.value)} aria-label="Metric for note">
                {biomarkers.filter((b) => b.slug.startsWith('oura_')).map((b) => (
                  <option key={b.slug} value={b.slug}>{b.name}</option>
                ))}
              </select>
              <input
                style={{ flex: '1 1 240px' }}
                placeholder="Add a note about travel, illness, sleep experiment…"
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void addNote() }}
              />
              <button type="button" className="primary" disabled={!noteBody.trim()} onClick={addNote}>Add note</button>
            </div>
            {wearableNotes.length === 0 ? (
              <p className="muted small">No wearable notes yet.</p>
            ) : (
              wearableNotes.map((n) => {
                const bm = biomarkers.find((b) => b.id === n.biomarker_id)
                return (
                  <div key={n.id} className="feed-item small" style={{ padding: '8px 0' }}>
                    <div className="muted num">{fmtDate(n.noted_on)}</div>
                    <div className="row between" style={{ gap: 8 }}>
                      <div>
                        {bm && <span className="badge" style={{ marginRight: 8 }}>{bm.short_name ?? bm.name}</span>}
                        <span>{n.body}</span>
                      </div>
                      <button type="button" className="link xs danger" onClick={() => delNote(n.id)}>Delete</button>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Lossless All Data inspector */}
          <div className="card">
            <div className="row between">
              <button type="button" className="link" onClick={() => setShowRaw((s) => !s)} style={{ color: 'var(--ink)' }}>
                {showRaw ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <b>All synced Oura records</b>
                <span className="muted xs">({rawLoaded ? `${records.length} most recent raw records` : 'click to load'})</span>
              </button>
              {showRaw && (
                <select style={{ width: 'auto' }} value={rawFilter} onChange={(e) => setRawFilter(e.target.value)} aria-label="Filter raw data type">
                  <option value="all">All types</option>
                  {rawTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              )}
            </div>
            {showRaw && (
              <div className="scroll" style={{ marginTop: 12 }}>
                {!rawLoaded ? <div className="muted small">Loading raw records…</div> : (
                  <table>
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th>Type</th>
                        <th>Fields</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRaw.map((r) => {
                        const raw = JSON.stringify(r.payload)
                        return (
                          <tr key={r.id}>
                            <td className="num small muted" style={{ whiteSpace: 'nowrap' }}>{r.day ? fmtDate(r.day) : '–'}</td>
                            <td><span className="badge">{r.data_type}</span></td>
                            <td className="xs muted" style={{ maxWidth: 640, overflowWrap: 'anywhere' }}>
                              <code>{raw.length > 260 ? `${raw.slice(0, 260)}…` : raw}</code>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          {/* Compact connection & backfill manager */}
          <OuraConnectionCard compact initialConnection={conn} onSynced={() => { setRawLoaded(false); void load(true) }} />
        </>
      )}

      {targetBm && (
        <TargetForm
          biomarkerId={targetBm.id}
          name={targetBm.short_name ?? targetBm.name}
          unit={targetBm.canonical_unit}
          current={currentTarget(targets, targetBm.id)}
          history={targets.filter((t) => t.biomarker_id === targetBm.id)}
          onClose={() => setTargetSlug(null)}
          onSaved={() => void load(true)}
        />
      )}
    </div>
  )
}
