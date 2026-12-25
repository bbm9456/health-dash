import { doseText, groupPeriods, isMed, isOngoing } from './interventions'
import { fmtDate } from './app'
import { supabase } from './supabase'
import type { HealthEvent, Intervention } from './types'

export type ReviewStatus = 'open' | 'later' | 'unknowable' | 'answered'
export interface ReviewRow {
  id: string; person_id: string; key: string; kind: 'gap' | 'question' | 'document'
  question: string; context: string | null; important: boolean
  intervention_id: string | null; event_id: string | null
  status: ReviewStatus; answer: string | null; applied: Record<string, unknown> | null; previous: Record<string, unknown> | null
  snooze_until: string | null; updated_at: string
}
/** What an answer corrects: a stop date, a dose, an event's date, or nothing (the answer is kept as text). */
export type ReviewField = 'stop' | 'dose' | 'date' | 'text'
export type ReviewGroup = 'first' | 'questions' | 'medications' | 'supplements' | 'dates' | 'documents'

export interface ReviewItem {
  key: string; kind: ReviewRow['kind']; field: ReviewField; group: ReviewGroup
  question: string; now: string | null; context: string | null
  intervention?: Intervention; next?: Intervention; event?: HealthEvent; row?: ReviewRow
  later: boolean
}

export const GROUPS: { key: ReviewGroup; label: string; hint: string }[] = [
  { key: 'first', label: 'Answer these first', hint: 'Open medical questions and what is being taken now.' },
  { key: 'questions', label: 'Other questions', hint: 'Things the records leave unclear.' },
  { key: 'medications', label: 'Medications', hint: 'Missing stop dates and doses.' },
  { key: 'supplements', label: 'Supplements and peptides', hint: 'Missing stop dates and doses.' },
  { key: 'dates', label: 'Approximate dates', hint: 'Recorded with a best guess.' },
  { key: 'documents', label: 'Missing documents', hint: 'Reports that would fill in or confirm what is recorded.' },
]

export const LATER_DAYS = 30
const FIELDS: ReviewField[] = ['stop', 'dose', 'date']
const fieldOf = (key: string) => FIELDS.find((f) => key.startsWith(`${f}:`)) ?? 'text'
export const NO_UNIT = /^[\d.,\s]+$/
/** Entry details without the tag an import leaves in them. */
const cleanDetails = (i: Intervention) => i.details?.replace(/\s*\[import: [^\]]*\]/g, '').trim() || null
const periodText = (i: Intervention) =>
  `${doseText(i) || 'No dose recorded'}, from ${fmtDate(i.started_on)} ${isOngoing(i) ? 'until now' : `to ${i.stop_date_unknown ? 'an unknown date' : fmtDate(i.stopped_on)}`}`

type Gap = Omit<ReviewItem, 'row' | 'later'>

/** Everything the records themselves show to be missing. */
function findGaps(interventions: Intervention[], events: HealthEvent[]): Gap[] {
  const gaps: Gap[] = []
  for (const periods of groupPeriods(interventions.filter(isMed))) periods.forEach((i, n) => {
    const next = periods[n + 1] as Intervention | undefined
    const base = { kind: 'gap' as const, intervention: i, next, now: periodText(i), context: cleanDetails(i) }
    const group = i.kind === 'medication' ? 'medications' as const : 'supplements' as const
    if (i.stop_date_unknown) {
      gaps.push({ ...base, key: `stop:${i.id}`, field: 'stop', group, question: next ? `When was ${i.name} stopped, before it started again?` : `When was ${i.name} stopped?` })
    }
    if (!i.dose || NO_UNIT.test(i.dose)) {
      gaps.push({ ...base, key: `dose:${i.id}`, field: 'dose', group: isOngoing(i) ? 'first' : group, question: i.dose ? `What unit is the ${i.name} dose in?` : `What was the dose of ${i.name}?` })
    }
  })
  for (const e of events) if (e.details?.date_approximate) {
    gaps.push({ key: `date:${e.id}`, kind: 'gap', field: 'date', group: 'dates', event: e, question: `What was the exact date of "${e.title}"?`, now: `Recorded as ${fmtDate(e.occurred_on)}`, context: e.summary })
  }
  return gaps
}

/** Gaps found in the records plus questions from imports, without what has been answered or dismissed. */
export function reviewItems(rows: ReviewRow[], interventions: Intervention[], events: HealthEvent[], today: string): ReviewItem[] {
  const rowByKey = new Map(rows.map((r) => [r.key, r]))
  const waiting = (r?: ReviewRow) => r?.status === 'later' && !!r.snooze_until && r.snooze_until > today
  const out: ReviewItem[] = []
  const seen = new Set<string>()
  for (const g of findGaps(interventions, events)) {
    const row = rowByKey.get(g.key)
    seen.add(g.key)
    if (row?.status === 'unknowable') continue
    // A gap that is still there after an answer has come back, for example through an edit, so it is asked again.
    out.push({ ...g, row, later: waiting(row), question: row?.question ?? g.question, context: row?.context ?? g.context, group: row?.important ? 'first' : g.group })
  }
  for (const row of rows) {
    // A stored gap that is no longer in the records was fixed somewhere else.
    if (seen.has(row.key) || row.kind === 'gap' || row.status === 'answered' || row.status === 'unknowable') continue
    const intervention = interventions.find((i) => i.id === row.intervention_id)
    const event = events.find((e) => e.id === row.event_id)
    out.push({
      key: row.key, kind: row.kind, field: fieldOf(row.key), row, intervention, event, later: waiting(row), question: row.question, context: row.context,
      now: intervention ? periodText(intervention) : null,
      group: row.important ? 'first' : row.kind === 'document' ? 'documents' : 'questions',
    })
  }
  return out
}

const PAGE = 1000
/** Reads a whole table for one person. Supabase returns at most 1000 rows per request. */
async function fetchAll<T>(table: string, personId: string): Promise<T[]> {
  const out: T[] = []
  for (;;) {
    const { data, error } = await supabase.from(table).select('*').eq('person_id', personId).order('id').range(out.length, out.length + PAGE - 1)
    if (error) throw error
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

export async function fetchReview(personId: string) {
  const [rows, interventions, events] = await Promise.all([
    fetchAll<ReviewRow>('review_items', personId), fetchAll<Intervention>('interventions', personId), fetchAll<HealthEvent>('events', personId),
  ])
  return { rows, interventions, events }
}

/** Saves an answer. With a change, the record is corrected in the same step and its old values are kept. */
export async function answerItem(personId: string, item: ReviewItem, answer: string, change?: Record<string, unknown>) {
  const { error } = await supabase.rpc('answer_review', {
    p_person: personId, p_key: item.key, p_kind: item.kind, p_question: item.question, p_answer: answer,
    p_intervention: item.intervention?.id ?? null, p_event: item.event?.id ?? null, p_change: change ?? null,
  })
  if (error) throw error
}

export async function setStatus(personId: string, items: ReviewItem[], status: 'later' | 'unknowable' | 'open', snoozeUntil: string | null = null) {
  const { error } = await supabase.from('review_items').upsert(items.map((i) => ({
    person_id: personId, key: i.key, kind: i.kind, question: i.question,
    intervention_id: i.intervention?.id ?? null, event_id: i.event?.id ?? null,
    status, snooze_until: snoozeUntil, answer: null, previous: null, applied: null,
  })), { onConflict: 'person_id,key' })
  if (error) throw error
}

export async function undoItem(id: string) {
  const { error } = await supabase.rpc('undo_review', { p_id: id })
  if (error) throw error
}
