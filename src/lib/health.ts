// Turns a person's records into the answers AI tools read. Used by the health-mcp edge function and by the app's
// "Download for AI" button, so both say the same thing, and statuses come from the same code as the Biomarkers page.
// Keep this file free of React, Supabase and browser code: it also runs in the edge function.
import { assess, currentTarget, familyOf, pctChange, statusText, toSeries, type Assessment } from './series.ts'
import type {
  Biomarker, Conversion, DexaRegion, DexaRegionKey, EventType, HealthEvent, Intervention, Measurement, Note, Target, Variant,
} from './types.ts'

export type Area = 'labs' | 'body_scans' | 'supplements' | 'events' | 'genetics' | 'notes' | 'wearables'
export const AREAS: Record<Area, string> = {
  labs: 'Labs and vitals', body_scans: 'Body scans', supplements: 'Supplements, meds and routines',
  events: 'Visits, imaging and procedures', genetics: 'DNA findings', notes: 'Notes', wearables: 'Wearable readings',
}
export interface WearableDay { day: string; biomarker_id: string; source: string; value: number | null; value_text: string | null; unit: string | null }
export interface Named { id: string; name: string; specialty?: string | null }
export interface HealthData {
  age: number | null; sex: string | null
  withheld: number        // items marked sensitive that were left out
  notShared: Area[]       // whole areas the reader may not see
  biomarkers: Biomarker[]; conversions: Conversion[]; measurements: Measurement[]; targets: Target[]
  events: HealthEvent[]; regions: DexaRegion[]; interventions: Intervention[]; variants: Variant[]; notes: Note[]
  wearables: WearableDay[] // only filled for the wearable tool
  practitioners: Named[]; facilities: Named[]
}

const SPECIALTY = /^(Genova|SpectraCell|Home meter|Telomeres)/
const BODY = ['body_composition', 'Body measurements (Fit3D)']
export const markerGroup = (b: Biomarker) => (SPECIALTY.test(b.category) ? 'specialty' : BODY.includes(b.category) ? 'body' : 'standard')
const EVENT_AREA: Partial<Record<EventType, Area>> = { lab_draw: 'labs', dexa: 'body_scans', genetic_test: 'genetics' }
const eventArea = (t: EventType): Area => EVENT_AREA[t] ?? 'events'

const round = (n: number | null, digits = 6) => (n == null ? null : +n.toPrecision(digits))
const byDate = <T>(key: (x: T) => string) => (a: T, b: T) => key(a).localeCompare(key(b))
const nameOf = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name ?? null
const range = (low: number | null, high: number | null) => (low == null && high == null ? null : { low: round(low), high: round(high) })

// ---------- what was being taken ----------
const label = (i: Intervention) => [i.name, i.dose, i.frequency].filter(Boolean).join(' ')
/** Entries with an unknown stop date are kept apart: they may or may not have been taken on the day. */
function intakeOn(items: Intervention[], date: string) {
  const started = items.filter((i) => i.started_on <= date).sort(byDate((i) => i.name))
  return {
    taking: started.filter((i) => !i.stop_date_unknown && (!i.stopped_on || i.stopped_on > date)),
    unknown: started.filter((i) => i.stop_date_unknown),
  }
}
const intakeText = (items: Intervention[], date: string) => {
  const { taking, unknown } = intakeOn(items, date)
  return { taking: taking.map(label), started_earlier_and_stop_date_unknown: unknown.map((i) => i.name) }
}
const period = (i: Intervention, practitioners: Named[]) => ({
  id: i.id, kind: i.kind, name: i.name, dose: i.dose, frequency: i.frequency, started_on: i.started_on, stopped_on: i.stopped_on,
  status: i.stop_date_unknown ? 'stopped, or stop date unknown' : i.stopped_on ? 'stopped' : 'current',
  reason: i.reason, stop_reason: i.stop_reason, prescribed_by: nameOf(practitioners, i.practitioner_id),
})
export function interventions(d: HealthData, onDate?: string) {
  if (onDate) {
    const { taking, unknown } = intakeOn(d.interventions, onDate)
    return { on_date: onDate, taking: taking.map((i) => period(i, d.practitioners)), stop_date_unknown: unknown.map((i) => period(i, d.practitioners)) }
  }
  return { history: [...d.interventions].sort(byDate((i) => i.started_on)).map((i) => period(i, d.practitioners)) }
}

// ---------- biomarkers ----------
export interface MarkerPoint {
  id: string; date: string; value: number | null; unit: string | null; as_printed: string | null
  lab: string | null; printed_lab_range: { low: number | null; high: number | null } | null; lab_range: { low: number | null; high: number | null } | null; lab_range_text: string | null; flag: string | null; event_id: string | null
}
export interface Marker {
  biomarker_id: string; name: string; group: string; panel: string; loinc: string[]; unit: string | null
  method: string | null; results: number; latest: MarkerPoint; status: string; assessment: Assessment | null
  your_range: { low: number | null; high: number | null } | null
  previous: { date: string; value: number; change_pct: number | null; lab_changed: boolean } | null
  points: MarkerPoint[]
}
/** One entry per marker with any result, including results that are words rather than numbers. */
export function markers(d: HealthData): Marker[] {
  const by = new Map<string, Measurement[]>()
  // Same-day results go in id order, as the app reads them, so both pick the same latest value.
  for (const m of [...d.measurements].sort(byDate((x) => x.id))) {
    if (!m.biomarker_id) continue
    const arr = by.get(m.biomarker_id)
    if (arr) arr.push(m)
    else by.set(m.biomarker_id, [m])
  }
  return d.biomarkers.filter((b) => by.has(b.id)).map((b) => {
    const all = by.get(b.id)!, series = toSeries(all, b, d.conversions), charted = new Map(series.map((p) => [p.m.id, p]))
    const points = [...all].sort(byDate((m) => m.measured_on)).map((m): MarkerPoint => {
      const p = charted.get(m.id)
      const printed = m.value_text ?? (m.value == null ? null : [m.value, m.unit].filter((x) => x != null).join(' '))
      return {
        id: m.id, date: m.measured_on, value: round(p?.value ?? null), unit: p ? b.canonical_unit ?? m.unit : null,
        as_printed: !p || p.converted || m.value_text ? printed : null, lab: m.lab_provider,
        printed_lab_range: p?.printed ? range(p.printed.low, p.printed.high) : null, lab_range: p ? range(p.refLow, p.refHigh) : null, lab_range_text: p && (p.refLow != null || p.refHigh != null) ? null : m.ref_text,
        flag: m.flag, event_id: m.event_id,
      }
    })
    const last = series.at(-1), prev = series.at(-2), target = currentTarget(d.targets, b.id)
    const assessment = last ? assess(last, target) : null
    return {
      biomarker_id: b.id, name: b.name, group: markerGroup(b), panel: b.category, loinc: b.loinc_codes ?? [], unit: b.canonical_unit, method: b.method,
      results: all.length, latest: last ? points.find((p) => p.id === last.m.id)! : points.at(-1)!, points, assessment,
      status: assessment ? statusText(assessment) : 'Not a number', your_range: target && range(target.target_low, target.target_high),
      previous: last && prev ? {
        date: prev.m.measured_on, value: round(prev.value)!, change_pct: round(pctChange(last.value, prev.value), 3), lab_changed: prev.m.lab_provider !== last.m.lab_provider,
      } : null,
    }
  })
}
const outside = (m: Marker) => !!m.assessment?.side
const furthest = (a: Marker, b: Marker) => b.assessment!.level - a.assessment!.level || b.assessment!.excess - a.assessment!.excess
/** Matches a marker by id, name, short name or LOINC code: exactly if possible, otherwise by part of the name. */
export function findMarkers(d: HealthData, all: Marker[], q: string): Marker[] {
  const t = q.trim().toLowerCase(), info = new Map(d.biomarkers.map((b) => [b.id, b]))
  const names = (m: Marker) => [m.biomarker_id, m.name, info.get(m.biomarker_id)?.short_name ?? '', info.get(m.biomarker_id)?.slug ?? '', ...m.loinc].map((x) => x.toLowerCase())
  const exact = all.filter((m) => names(m).includes(t))
  // Asking for "insulin" should also bring back insulin measured by another method.
  const families = new Set(d.biomarkers.filter((b) => exact.some((m) => m.biomarker_id === b.id) && b.id !== t).map(familyOf))
  if (exact.length) return all.filter((m) => exact.includes(m) || families.has(familyOf(info.get(m.biomarker_id)!)))
  return all.filter((m) => names(m).some((n) => n.includes(t)))
}
export function markerHistory(d: HealthData, found: Marker[]) {
  const dates = [...new Set(found.flatMap((m) => m.points.map((p) => p.date)))].sort()
  return {
    markers: found.map((m) => {
      const { assessment, latest, ...rest } = m
      void assessment; void latest
      return {
        ...rest, notes: d.notes.filter((n) => n.biomarker_id === m.biomarker_id || m.points.some((p) => p.id === n.measurement_id)).map(noteOut),
      }
    }),
    taken_at_the_time: d.notShared.includes('supplements') ? 'not shared' : Object.fromEntries(dates.map((x) => [x, intakeText(d.interventions, x)])),
  }
}

// ---------- events, notes, scans ----------
const noteOut = (n: Note) => ({
  id: n.id, date: n.noted_on, text: n.body, biomarker_id: n.biomarker_id, event_id: n.event_id, measurement_id: n.measurement_id, body_region: n.dexa_region,
})
const DETAILS = ['modality', 'body_part', 'vaccine', 'manufacturer', 'test', 'percentiles', 'reference_ages', 'height_in', 'rmr_kcal_day']
export const eventOut = (d: HealthData, e: HealthEvent) => ({
  id: e.id, type: e.event_type, date: e.occurred_on, ended_on: e.ended_on, title: e.title,
  practitioner: nameOf(d.practitioners, e.practitioner_id), facility: nameOf(d.facilities, e.facility_id),
  summary: e.summary, findings: e.findings, impression: e.impression,
  details: Object.fromEntries(Object.entries(e.details ?? {}).filter(([k]) => DETAILS.includes(k))),
})
export function eventDetail(d: HealthData, id: string) {
  const e = d.events.find((x) => x.id === id)
  if (!e) return null
  const results = markers(d).flatMap((m) => m.points.filter((p) => p.event_id === id).map((p) => ({ biomarker_id: m.biomarker_id, name: m.name, ...p })))
  return {
    ...eventOut(d, e), results, body_regions: d.regions.filter((r) => r.event_id === id).map(regionOut),
    notes: d.notes.filter((n) => n.event_id === id).map(noteOut),
    taken_at_the_time: d.notShared.includes('supplements') ? 'not shared' : intakeText(d.interventions, e.occurred_on),
  }
}

const REGION_FIELDS = ['fat_pct', 'fat_lb', 'lean_lb', 'bmd_g_cm2', 'volume_cm3'] as const
const regionOut = (r: DexaRegion) => ({ region: r.region, ...Object.fromEntries(REGION_FIELDS.filter((k) => r[k] != null).map((k) => [k, r[k]])) })
export function bodyScans(d: HealthData, region?: DexaRegionKey) {
  const scans = d.events.filter((e) => e.event_type === 'dexa').sort(byDate((e) => e.occurred_on))
    .map((e) => ({ e, regions: d.regions.filter((r) => r.event_id === e.id && (!region || r.region === region)) })).filter((s) => s.regions.length)
  return scans.map(({ e, regions }, n) => {
    const before = scans[n - 1], provider = (x: HealthEvent) => (typeof x.details?.source === 'string' ? x.details.source : null)
    return {
      event_id: e.id, date: e.occurred_on, provider: provider(e),
      compared_with: before ? { date: before.e.occurred_on, same_provider: provider(before.e) === provider(e) } : null,
      regions: regions.map((r) => {
        const old = before?.regions.find((x) => x.region === r.region)
        const change = REGION_FIELDS.filter((k) => old?.[k] != null && r[k] != null).map((k) => [k, +(r[k]! - old![k]!).toFixed(3)])
        return { ...regionOut(r), ...(change.length ? { change: Object.fromEntries(change) } : {}) }
      }),
    }
  })
}

export const variantOut = (v: Variant) => ({
  id: v.id, gene: v.gene, rsid: v.rsid, genotype: v.genotype, significance: v.significance, interpretation: v.interpretation, source: v.source,
})

// ---------- wearables ----------
/** Zero is not a possible reading for these, so it means the ring recorded nothing. */
const NEVER_ZERO = ['oura_hrv', 'oura_lowest_hr', 'oura_avg_hr', 'oura_breathing_rate', 'oura_spo2']
const shiftDay = (day: string, by: number) => new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
/** The Monday of a day's week, or the first of its month. */
const periodStart = (day: string, by: 'week' | 'month') => (by === 'month' ? `${day.slice(0, 7)}-01` : shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7)))
const stats = (rows: { value: number }[]) => {
  const v = rows.map((r) => r.value)
  return { average: round(v.reduce((a, b) => a + b, 0) / v.length, 4), low: Math.min(...v), high: Math.max(...v), readings: v.length }
}
/** Wearable markers by name, short name or slug: exactly if possible, then by part of the name, then by description. */
function findWearables(all: Biomarker[], q: string) {
  const t = q.trim().toLowerCase(), names = (b: Biomarker) => [b.id, b.slug, b.name, b.short_name ?? ''].map((x) => x.toLowerCase())
  const tests = [(b: Biomarker) => names(b).includes(t), (b: Biomarker) => names(b).some((n) => n.includes(t)), (b: Biomarker) => !!b.description?.toLowerCase().includes(t)]
  return tests.map((f) => all.filter(f)).find((hits) => hits.length) ?? []
}
export function wearables(d: HealthData, o: { from: string; to?: string; metrics?: string[]; group_by?: 'week' | 'month'; daily: boolean }) {
  const slug = new Map(d.biomarkers.map((b) => [b.id, b.slug]))
  const rows = d.wearables.filter((r) => r.day >= o.from && (!o.to || r.day <= o.to) && r.value != null && !(r.value === 0 && NEVER_ZERO.includes(slug.get(r.biomarker_id) ?? '')))
    .sort(byDate((r) => r.day)) as (WearableDay & { value: number })[]
  // A very long range is cut to the days that have readings, so it does not list years without any.
  const long = Date.parse(o.to ?? rows.at(-1)?.day ?? o.from) - Date.parse(o.from) > 400 * 86400000
  const from = long ? rows[0]?.day ?? o.from : o.from, to = (long ? null : o.to) ?? rows.at(-1)?.day ?? from
  const days: string[] = []
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day)
  const present = d.biomarkers.filter((b) => rows.some((r) => r.biomarker_id === b.id))
  const asked = o.metrics?.map((q) => ({ q, hits: findWearables(present, q) }))
  const chosen = asked ? present.filter((b) => asked.some((x) => x.hits.includes(b))) : present
  const missed = asked?.filter((x) => !x.hits.length).map((x) => x.q) ?? []
  return {
    from, to, days_in_range: days.length,
    metrics: chosen.map((b) => {
      const mine = rows.filter((r) => r.biomarker_id === b.id), has = new Set(mine.map((r) => r.day))
      const by = o.group_by
      return {
        biomarker_id: b.id, name: b.name, about: b.description ?? null, unit: mine[0].unit ?? b.canonical_unit, sources: [...new Set(mine.map((r) => r.source))],
        ...stats(mine), latest: { day: mine.at(-1)!.day, value: mine.at(-1)!.value },
        ...(by ? { [`by_${by}`]: [...new Set(mine.map((r) => periodStart(r.day, by)))].map((start) => ({ starts: start, ...stats(mine.filter((r) => periodStart(r.day, by) === start)) })) } : {}),
        ...(o.daily ? { daily: mine.map((r) => ({ day: r.day, value: r.value, ...(r.value_text ? { text: r.value_text } : {}) })), days_without_reading: days.filter((x) => !has.has(x)) } : {}),
      }
    }),
    no_results_for: missed, ...(missed.length ? { available: present.map((b) => b.name) } : {}),
  }
}

// ---------- search ----------
export function search(d: HealthData, q: string) {
  const t = q.trim().toLowerCase()
  const hit = (kind: string, id: string, date: string | null, title: string, texts: (string | null | undefined)[]) => {
    const found = [title, ...texts].find((x) => x?.toLowerCase().includes(t))
    if (!found) return []
    const at = found.toLowerCase().indexOf(t), from = Math.max(0, at - 80), to = at + t.length + 160
    return [{ kind, id, date, title, excerpt: `${from ? '…' : ''}${found.slice(from, to)}${to < found.length ? '…' : ''}` }]
  }
  return [
    ...d.events.flatMap((e) => hit('event', e.id, e.occurred_on, e.title, [e.summary, e.findings, e.impression, nameOf(d.practitioners, e.practitioner_id), nameOf(d.facilities, e.facility_id)])),
    ...d.notes.flatMap((n) => hit('note', n.id, n.noted_on, 'Note', [n.body])),
    ...d.interventions.flatMap((i) => hit(i.kind, i.id, i.started_on, i.name, [i.dose, i.details, i.reason, i.stop_reason])),
    ...d.variants.flatMap((v) => hit('genetic_finding', v.id, null, v.gene ?? v.rsid ?? 'Variant', [v.rsid, v.interpretation, v.significance])),
    ...markers(d).flatMap((m) => hit('biomarker', m.biomarker_id, m.latest.date, m.name, [m.panel])),
  ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
}

// ---------- summary ----------
export const HOW_TO_READ = [
  'This is a personal record, not a diagnosis. Quote the date and lab when you use a value.',
  'Status words such as "Slightly above" say how far a value is from a range. They do not measure medical risk.',
  'Whether a lab draw was fasting and the time of day are not recorded.',
  'A marker whose name or method names a test method is kept apart from its other versions. Do not compare values or trends between them.',
  'When both Quest and LabCorp have tested a marker, lab_range uses the strictest limits among the range printed with the result and each lab\'s latest range. printed_lab_range is what that result\'s own lab printed, if different.',
  'Specialty panels and home meter readings use their own scales. Do not compare them with standard labs.',
  'Daily wearable readings (HRV, sleep, heart rate, steps and so on) are kept apart from labs. They are the device\'s own estimates. Connected tools read them with get_wearable_readings.',
]
export function summarize(d: HealthData, today: string) {
  const all = markers(d), standard = all.filter((m) => m.group === 'standard'), scans = bodyScans(d)
  const yPrev = +today.slice(0, 4) - 1
  const yearAgo = `${yPrev}${today.slice(4) === '-02-29' && !(yPrev % 4 === 0 && (yPrev % 100 !== 0 || yPrev % 400 === 0)) ? '-02-28' : today.slice(4)}`
  const now = intakeOn(d.interventions, today)
  const recorded = d.events.filter((e) => eventArea(e.event_type) === 'events').sort(byDate((e) => e.occurred_on)).reverse()
  const newest = [...d.measurements.map((m) => m.measured_on), ...d.events.map((e) => e.occurred_on)].sort().at(-1) ?? null
  const line = (m: Marker) => { const { points, assessment, ...rest } = m; void points; void assessment; return rest }
  const old = standard.filter((m) => m.latest.date < yearAgo)
  return {
    created_on: today, newest_data: newest, person: { age: d.age, sex: d.sex },
    items_withheld: d.withheld, areas_not_shared: d.notShared.map((a) => AREAS[a]), how_to_read: HOW_TO_READ,
    supplements_and_meds: { current: now.taking.map((i) => period(i, d.practitioners)), stop_date_unknown: now.unknown.map((i) => period(i, d.practitioners)) },
    outside_range: all.filter(outside).sort(furthest).map(line),
    standard_markers: standard.map(line),
    other_panels: [...new Set(all.filter((m) => m.group !== 'standard').map((m) => m.panel))].map((panel) => {
      const of = all.filter((m) => m.panel === panel)
      return { panel, markers: of.length, outside_range: of.filter(outside).length, latest: of.map((m) => m.latest.date).sort().at(-1)! }
    }),
    latest_body_scan: scans.at(-1) ?? null,
    events: recorded.map((e) => eventOut(d, e)),
    dna_findings: d.variants.map(variantOut),
    notes: [...d.notes].sort(byDate((n) => n.noted_on)).reverse().map(noteOut),
    known_gaps: [
      ...(now.unknown.length ? [`${now.unknown.length} supplement or medication entries have no known stop date, so it is not clear what is being taken today.`] : []),
      ...(old.length ? [`${old.length} of ${standard.length} standard markers were last tested over a year ago: ${old.map((m) => m.name).join(', ')}.`] : []),
      'Diagnoses, allergies, symptoms and family history are not recorded here yet, so missing entries do not mean there are none.',
    ],
  }
}
export type Summary = ReturnType<typeof summarize>

const rangeWords = (r: { low: number | null; high: number | null } | null) =>
  !r ? '' : r.low != null && r.high != null ? `${r.low} to ${r.high}` : r.high != null ? `under ${r.high}` : `over ${r.low}`
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ')
function markerLine(m: Summary['standard_markers'][number]) {
  const p = m.latest, value = p.value == null ? p.as_printed ?? 'no value' : `${p.value}${p.unit ? ` ${p.unit}` : ''}${p.as_printed ? ` (printed as ${p.as_printed})` : ''}`
  const ranges = [m.your_range && `own range ${rangeWords(m.your_range)}`, p.lab_range ? `lab range ${rangeWords(p.lab_range)}` : p.lab_range_text && `lab range ${p.lab_range_text}`]
  const prev = m.previous && `was ${m.previous.value} on ${m.previous.date}${m.previous.change_pct == null ? '' : `, ${m.previous.change_pct > 0 ? '+' : ''}${m.previous.change_pct}%`}${m.previous.lab_changed ? ', different lab' : ''}`
  return `- **${m.name}:** ${[value, `${p.date}${p.lab ? `, ${p.lab}` : ''}`, m.status, ...ranges, prev, m.results > 2 && `${m.results} results`].filter(Boolean).join('; ')}`
}
export function toMarkdown(s: Summary) {
  const shared = (area: Area) => !s.areas_not_shared.includes(AREAS[area])
  const section = (title: string, lines: string[], area?: Area) => ['', `## ${title}`, '', ...(area && !shared(area) ? ['Not shared.'] : lines.length ? lines : ['None recorded.'])]
  const med = (i: Summary['supplements_and_meds']['current'][number]) => `- ${[i.name, i.dose, i.frequency].filter(Boolean).join(' ')} (${i.kind}, since ${i.started_on})`
  const scan = s.latest_body_scan
  return [
    '# Health summary', '',
    `${[s.person.age != null && `Age ${s.person.age}`, s.person.sex].filter(Boolean).join(', ')}. Created ${s.created_on}. Newest data ${s.newest_data ?? 'none'}.`,
    ...(s.items_withheld ? ['', `${s.items_withheld} ${s.items_withheld === 1 ? 'item was' : 'items were'} marked sensitive and left out.`] : []),
    ...(s.areas_not_shared.length ? ['', `Not shared: ${s.areas_not_shared.join(', ')}.`] : []),
    ...section('How to read this', s.how_to_read.map((x) => `- ${x}`)),
    ...section('Current supplements and medications', [
      ...s.supplements_and_meds.current.map(med),
      ...(!s.supplements_and_meds.current.length && s.supplements_and_meds.stop_date_unknown.length ? ['Nothing is known to be current.'] : []),
      ...(s.supplements_and_meds.stop_date_unknown.length ? ['', 'Taken at some point, stop date unknown:', '', ...s.supplements_and_meds.stop_date_unknown.map(med)] : []),
    ], 'supplements'),
    ...section('Outside range, furthest first', s.outside_range.map((m) => markerLine(m) + (m.group === 'standard' ? '' : `; ${m.panel}`))),
    ...section('Standard markers, latest result', s.standard_markers.map(markerLine), 'labs'),
    ...section('Other panels', s.other_panels.map((p) => `- ${p.panel}: ${p.markers} markers, ${p.outside_range} outside range, latest ${p.latest}`)),
    ...section('Latest body scan', scan ? [
      `${scan.date}${scan.provider ? `, ${scan.provider}` : ''}.${scan.compared_with ? ` Change is since ${scan.compared_with.date}${scan.compared_with.same_provider ? '' : ', on a different provider\'s scanner'}.` : ''}`, '',
      ...scan.regions.map((r) => {
        const { region, change, ...values } = r as { region: string; change?: Record<string, number> } & Record<string, unknown>
        return `- ${region}: ${Object.entries(values).map(([k, v]) => `${k} ${v}${change?.[k] ? ` (${change[k] > 0 ? '+' : ''}${change[k]})` : ''}`).join(', ')}`
      }),
    ] : [], 'body_scans'),
    ...section('Visits, imaging, procedures and vaccinations', s.events.map((e) =>
      `- **${e.date} ${e.title}** (${e.type}${e.practitioner ? `, ${e.practitioner}` : ''}${e.facility ? `, ${e.facility}` : ''})${[e.summary, e.findings && `Findings: ${e.findings}`, e.impression && `Impression: ${e.impression}`].filter(Boolean).map((x) => ` ${oneLine(x as string)}`).join('')}`), 'events'),
    ...section('DNA findings', s.dna_findings.map((v) => `- **${v.gene ?? ''} ${v.rsid ?? ''}** ${v.genotype ?? ''}: ${oneLine([v.significance, v.interpretation].filter(Boolean).join('. '))}`), 'genetics'),
    ...section('Notes', s.notes.map((n) => `- ${n.date}: ${oneLine(n.text)}`), 'notes'),
    ...section('Known gaps', s.known_gaps.map((x) => `- ${x}`)), '',
  ].join('\n')
}

// ---------- leaving out sensitive items (the app's own download; the server's copy is enforced by the database) ----------
export type SensitiveKind = 'biomarker' | 'event' | 'genetic_variant' | 'note' | 'supplement' | 'routine'
export interface SensitiveItem { person_id: string; kind: SensitiveKind; item_id: string }
export function withoutSensitive(d: HealthData, items: SensitiveItem[]): HealthData {
  const hidden = (kind: SensitiveKind, id: string | null) => !!id && items.some((s) => s.kind === kind && s.item_id === id)
  const measurements = d.measurements.filter((m) => !hidden('biomarker', m.biomarker_id) && !hidden('event', m.event_id))
  const events = d.events.filter((e) => !hidden('event', e.id))
  const present: Record<SensitiveKind, (id: string) => boolean> = {
    biomarker: (id) => d.measurements.some((m) => m.biomarker_id === id), event: (id) => d.events.some((e) => e.id === id),
    genetic_variant: (id) => d.variants.some((v) => v.id === id), note: (id) => d.notes.some((n) => n.id === id),
    supplement: (id) => d.interventions.some((i) => i.catalog_id === id), routine: (id) => d.interventions.some((i) => i.id === id),
  }
  return {
    ...d, measurements, events, withheld: items.filter((s) => present[s.kind](s.item_id)).length,
    targets: d.targets.filter((t) => !hidden('biomarker', t.biomarker_id)),
    regions: d.regions.filter((r) => !hidden('event', r.event_id)),
    variants: d.variants.filter((v) => !hidden('genetic_variant', v.id)),
    interventions: d.interventions.filter((i) => !hidden('supplement', i.catalog_id) && !hidden('routine', i.id)),
    notes: d.notes.filter((n) => !hidden('note', n.id) && !hidden('biomarker', n.biomarker_id) && !hidden('event', n.event_id)
      && (!n.measurement_id || measurements.some((m) => m.id === n.measurement_id))),
  }
}
