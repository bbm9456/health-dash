import { supabase } from './supabase'
import { fmtDate } from './app'
import { CATALOG_KINDS, type Intervention } from './types'

type Period = Pick<Intervention, 'started_on' | 'stopped_on' | 'stop_date_unknown'>

/** Taken from the pick list (a supplement, medication or peptide), as opposed to a routine. */
export const isMed = (i: Intervention) => (CATALOG_KINDS as string[]).includes(i.kind)
/** The separate schedules drawn on the timeline. Peptides get their own line and color. */
const SCHEDULES = [
  { key: 'meds', label: 'Supplements & meds', color: 'var(--s6)', has: (i: Intervention) => isMed(i) && i.kind !== 'peptide' },
  { key: 'peptides', label: 'Peptides', color: 'var(--s8)', has: (i: Intervention) => i.kind === 'peptide' },
]
export const scheduleOf = (i: Intervention) => SCHEDULES.find((s) => s.has(i))
export const kindColor = (i: Intervention) => scheduleOf(i)?.color ?? 'var(--s7)'
export const isOngoing = (p: Period) => !p.stopped_on && !p.stop_date_unknown
export const doseText = (i: Pick<Intervention, 'dose' | 'frequency'>) => [i.dose, i.frequency].filter(Boolean).join(' ')

/** One group per supplement, medication or peptide (each routine entry is its own group), periods oldest first. */
export function groupPeriods(items: Intervention[]): Intervention[][] {
  const groups = new Map<string, Intervention[]>()
  for (const i of [...items].sort((a, b) => a.started_on.localeCompare(b.started_on))) {
    const key = i.catalog_id ?? i.id
    const arr = groups.get(key)
    if (arr) arr.push(i)
    else groups.set(key, [i])
  }
  return [...groups.values()]
}

export interface Change {
  key: string; date: string; type: 'start' | 'dose' | 'restart' | 'stop'
  item: Intervention; prev?: Intervention
}

/** Every start, dose change, restart and stop. A period that begins the day the last one ended is a dose change. */
export function changesOf(items: Intervention[]): Change[] {
  return groupPeriods(items).flatMap((row) => row.flatMap((item, n) => {
    const prev = row[n - 1] as Intervention | undefined
    const next = row[n + 1] as Intervention | undefined
    const out: Change[] = [{
      key: `${item.id}-a`, date: item.started_on, item, prev,
      type: !prev ? 'start' : prev.stopped_on === item.started_on ? 'dose' : 'restart',
    }]
    if (item.stopped_on && next?.started_on !== item.stopped_on) out.push({ key: `${item.id}-b`, date: item.stopped_on, type: 'stop', item })
    return out
  }))
}

/** A new period that only records a changed label: same dose, other ingredients. */
const isLabelUpdate = ({ type, item, prev }: Change) =>
  type === 'dose' && !!prev?.formula && !!item.formula && doseText(prev) === doseText(item) && JSON.stringify(prev.formula) !== JSON.stringify(item.formula)

export function changeText(change: Change) {
  const { type, item, prev } = change
  const dose = doseText(item)
  if (isLabelUpdate(change)) return `${item.name}: label updated`
  if (type === 'stop') return `Stopped ${item.name}`
  if (type === 'dose') return `${item.name}: ${(prev && doseText(prev)) || 'dose not recorded'} to ${dose || 'dose not recorded'}`
  return `${type === 'start' ? 'Started' : 'Restarted'} ${item.name}${dose ? ` ${dose}` : ''}`
}
export const changeReason = (c: Change) => c.type === 'stop' ? c.item.stop_reason : c.item.reason

const END = '9999-12-31'
const endOf = (p: Period) => p.stop_date_unknown ? p.started_on : p.stopped_on ?? END

function overlapMessage(list: (Period & { id: string })[], p: Period, except: string[]): string | null {
  const clash = list.find((o) =>
    !except.includes(o.id) && (p.started_on === o.started_on || (p.started_on < endOf(o) && o.started_on < endOf(p))))
  if (!clash) return null
  const until = isOngoing(clash) ? 'now' : clash.stop_date_unknown ? 'an unknown date' : fmtDate(clash.stopped_on)
  return `This overlaps the period already recorded from ${fmtDate(clash.started_on)} to ${until}.`
}

/** Says what is wrong if this period would overlap another one of the same item, otherwise null. */
export async function checkOverlap(catalogId: string, p: Period, except: string[] = []): Promise<string | null> {
  const { data, error } = await supabase.from('interventions').select('id, started_on, stopped_on, stop_date_unknown').eq('catalog_id', catalogId)
  if (error) throw error
  return overlapMessage((data ?? []) as (Period & { id: string })[], p, except)
}

/**
 * Correct one period's dates. Where it meets the period before or after (a dose change), that one's date moves too,
 * so the change stays a change. Returns what is wrong, or null once saved.
 */
export async function correctPeriod(item: Intervention, row: Partial<Intervention> & Period): Promise<string | null> {
  const { data, error } = await supabase.from('interventions').select('id, started_on, stopped_on, stop_date_unknown').eq('catalog_id', item.catalog_id!)
  if (error) throw error
  const all = (data ?? []) as (Period & { id: string })[]
  const others = all.filter((o) => o.id !== item.id)
  const before = row.started_on === item.started_on ? undefined : others.find((o) => o.stopped_on === item.started_on)
  const after = !row.stopped_on || row.stopped_on === item.stopped_on ? undefined : others.find((o) => o.started_on === item.stopped_on)
  if (before && row.started_on <= before.started_on) return `This has to start after the earlier dose, which began ${fmtDate(before.started_on)}.`
  if (after?.stopped_on && row.stopped_on! >= after.stopped_on) return `This has to end before the next dose does, on ${fmtDate(after.stopped_on)}.`
  const clash = overlapMessage(all, row, [item.id, ...(before ? [before.id] : []), ...(after ? [after.id] : [])])
  if (clash) return clash
  const updates: [string, Partial<Intervention>][] = [[item.id, row]]
  if (before) updates.push([before.id, { stopped_on: row.started_on }])
  if (after) updates.push([after.id, { started_on: row.stopped_on! }])
  const results = await Promise.all(updates.map(([id, change]) => supabase.from('interventions').update(change).eq('id', id)))
  const failed = results.find((r) => r.error)?.error
  if (failed) throw failed
  return null
}

export interface ScheduleStep {
  date: string; changes: Change[]
  active: Intervention[]   // what was being taken from this date
  until: string | null     // the next change, or null if this is the latest
  unclear: boolean         // something started here with no known end date
}

/** A schedule as a series of steps, one per date on which anything changed. */
function scheduleSteps(items: Intervention[]): ScheduleStep[] {
  const byDate = new Map<string, Change[]>()
  for (const c of changesOf(items)) {
    const arr = byDate.get(c.date)
    if (arr) arr.push(c)
    else byDate.set(c.date, [c])
  }
  const dates = [...byDate.keys()].sort()
  return dates.map((date, n) => ({
    date, changes: byDate.get(date)!, until: dates[n + 1] ?? null,
    active: items.filter((i) => !i.stop_date_unknown && i.started_on <= date && (!i.stopped_on || i.stopped_on > date))
      .sort((a, b) => a.name.localeCompare(b.name)),
    unclear: items.some((i) => i.stop_date_unknown && i.started_on === date),
  }))
}

/** "3 started, 1 dose changed" */
export function changeSummary(changes: Change[]) {
  const count = (t: Change['type']) => changes.filter((c) => c.type === t).length
  const parts: [number, string][] = [[count('start'), 'started'], [count('restart'), 'restarted'], [count('stop'), 'stopped']]
  const labels = changes.filter(isLabelUpdate).length, dose = count('dose') - labels
  return [...parts.filter(([n]) => n).map(([n, s]) => `${n} ${s}`), ...(dose ? [`${dose} ${dose > 1 ? 'doses' : 'dose'} changed`] : []),
    ...(labels ? [`${labels} ${labels > 1 ? 'labels' : 'label'} updated`] : [])].join(', ')
}

export interface Schedule { key: string; label: string; color: string; items: Intervention[]; steps: ScheduleStep[] }

/** Each schedule with its steps. Peptides are left out for someone who has none. */
export const schedulesOf = (interventions: Intervention[]): Schedule[] => SCHEDULES.flatMap(({ has, ...s }) => {
  const items = interventions.filter(has)
  return items.length || s.key === 'meds' ? [{ ...s, items, steps: scheduleSteps(items) }] : []
})
