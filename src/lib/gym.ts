/** Workout data and sums for the gym app. No browser or network code here. */

/** Weight in pounds, then reps. */
export type Part = [weight: number, reps: number]
/** One set. More than one part means the weight changed within the set. */
export interface GymSet { parts: Part[]; done: boolean; at: string | null }
export interface Lift { exerciseId: string; sets: GymSet[] }
export interface Workout {
  id: string; planId: string | null; name: string; day: string
  startedAt: string; finishedAt: string | null; lifts: Lift[]
}
export interface Exercise { id: string; name: string; step: number }
export interface Plan { id: string; name: string; exerciseIds: string[]; archived: boolean }

export interface SetRow {
  exercise_id: string; exercise_no: number; set_no: number; part_no: number
  weight_lb: number; reps: number; completed_at: string | null
}
export interface WorkoutRow {
  id: string; plan_id: string | null; name: string; performed_on: string
  started_at: string; finished_at: string | null; workout_sets: SetRow[]
}

export const WORKOUT_COLUMNS = 'id, plan_id, name, performed_on, started_at, finished_at, workout_sets(exercise_id, exercise_no, set_no, part_no, weight_lb, reps, completed_at)'

export const setVolume = (s: GymSet) => s.parts.reduce((a, [w, r]) => a + w * r, 0)
export const doneVolume = (l: Lift | undefined) => (l?.sets ?? []).reduce((a, s) => a + (s.done ? setVolume(s) : 0), 0)
export const plannedVolume = (l: Lift) => l.sets.reduce((a, s) => a + setVolume(s), 0)
export const setLabel = (parts: Part[]) => parts.map(([w, r]) => `${w} × ${r}`).join(' + ')
export const fmtLb = (n: number) => Math.round(n).toLocaleString('en-US')
export const change = (now: number, before: number) => {
  const d = (now / before - 1) * 100
  return `${d < 0 ? '−' : '+'}${d !== 0 && Math.abs(d) < 1 ? '<1' : Math.round(Math.abs(d))}%`
}

export type Nudge = 'rep' | 'weight'
/** The lift with one more rep, or one more step of weight, on every set still to do. */
export const nudge = (l: Lift, how: Nudge, step: number): Lift => ({
  ...l,
  sets: l.sets.map((s) => s.done ? s : {
    ...s, parts: s.parts.map(([w, r]): Part => how === 'rep' ? [w, r + 1] : [w + step, r]),
  }),
})

const byNewest = (a: Workout, b: Workout) => b.day.localeCompare(a.day) || b.startedAt.localeCompare(a.startedAt)

/** The session to copy sets from: the last one of the same plan with this exercise, or else the last one of any plan. */
export function lastTime(all: Workout[], exerciseId: string, before: Pick<Workout, 'id' | 'planId' | 'day' | 'startedAt'>): { day: string; lift: Lift } | null {
  const past = all
    .filter((w) => w.id !== before.id && (w.day < before.day || (w.day === before.day && w.startedAt < before.startedAt)))
    .sort(byNewest)
    .flatMap((w) => {
      const l = w.lifts.find((x) => x.exerciseId === exerciseId)
      const sets = l?.sets.filter((s) => s.done) ?? []
      return sets.length ? [{ planId: w.planId, day: w.day, lift: { exerciseId, sets } }] : []
    })
  return (before.planId && past.find((p) => p.planId === before.planId)) || past[0] || null
}

/** Sets to open an exercise with: what was done last time, not yet checked off. */
export const startingSets = (last: { lift: Lift } | null): GymSet[] => last
  ? last.lift.sets.map((s) => ({ parts: s.parts.map(([w, r]): Part => [w, r]), done: false, at: null }))
  : [1, 2, 3].map(() => ({ parts: [[45, 10]], done: false, at: null }))

const lastSetAt = (w: Workout) => w.lifts.flatMap((l) => l.sets.flatMap((s) => s.done && s.at ? [s.at] : []))
  .reduce<string | null>((a, b) => a && +new Date(a) >= +new Date(b) ? a : b, null)
/** When a workout was completed: when Finish was tapped or, if it never was, when the last set was done. */
export const completedAt = (w: Workout) => w.finishedAt ?? lastSetAt(w)
/** The time of day, such as 6:12 PM, where the person is now. */
export const fmtTime = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/**
 * The workout with only its completed sets, logged on the day and time it was completed. One left open and finished on a later
 * day is logged at its last set, not at the late tap. One already finished keeps its time. Null when no set was done.
 */
export function finished(w: Workout, now: Date): Workout | null {
  const lifts = w.lifts.map((l) => ({ ...l, sets: l.sets.filter((s) => s.done) })).filter((l) => l.sets.length)
  if (!lifts.length) return null
  if (w.finishedAt) return { ...w, lifts }
  const last = lastSetAt(w)
  const at = last && isoDay(new Date(last)) < isoDay(now) ? new Date(last) : now
  return { ...w, lifts, finishedAt: at.toISOString(), day: isoDay(at) }
}

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** The Monday that starts a day's week. */
export function weekOf(day: string, weeksBack = 0) {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) - weeksBack * 7)
  return isoDay(date)
}

/** Completed volume for each of the last `weeks` weeks, oldest first, for one exercise or all of them. */
export function weeklyVolume(all: Workout[], today: string, weeks: number, exerciseId: string | null) {
  const out = Array.from({ length: weeks }, (_, i) => ({ week: weekOf(today, weeks - 1 - i), volume: 0 }))
  const byWeek = new Map(out.map((w) => [w.week, w]))
  for (const w of all) {
    const bucket = byWeek.get(weekOf(w.day))
    if (!bucket) continue
    for (const l of w.lifts) if (!exerciseId || l.exerciseId === exerciseId) bucket.volume += doneVolume(l)
  }
  return out
}

export function toRows(w: Workout): SetRow[] {
  return w.lifts.flatMap((l, li) => l.sets.filter((s) => s.done).flatMap((s, si) => s.parts.map(([weight, reps], pi) => ({
    exercise_id: l.exerciseId, exercise_no: li + 1, set_no: si + 1, part_no: pi + 1,
    weight_lb: weight, reps, completed_at: s.at,
  }))))
}

export function fromRow(row: WorkoutRow): Workout {
  const lifts = new Map<string, Lift>()
  const rows = [...row.workout_sets].sort((a, b) => a.exercise_no - b.exercise_no || a.set_no - b.set_no || a.part_no - b.part_no)
  for (const r of rows) {
    let lift = lifts.get(r.exercise_id)
    if (!lift) lifts.set(r.exercise_id, lift = { exerciseId: r.exercise_id, sets: [] })
    const part: Part = [Number(r.weight_lb), r.reps]
    if (r.part_no === 1) lift.sets.push({ parts: [part], done: true, at: r.completed_at })
    else lift.sets[lift.sets.length - 1].parts.push(part)
  }
  return {
    id: row.id, planId: row.plan_id, name: row.name, day: row.performed_on,
    startedAt: row.started_at, finishedAt: row.finished_at, lifts: [...lifts.values()],
  }
}

/**
 * Where one exercise, or all of them together, stands this week. The target is the last full week's total: the last week that
 * matched or beat its own target. So a light or missed week leaves the target where it was, and the first week logged sets it.
 * Weeks run Monday to Sunday.
 */
export interface Goal { target: number; done: number; from: string | null }
export function weekGoal(all: Workout[], day: string, exerciseId: string | null): Goal {
  const now = weekOf(day)
  const weeks = new Map<string, number>()
  for (const w of all) {
    const week = weekOf(w.day)
    if (week > now) continue
    for (const l of w.lifts) if (!exerciseId || l.exerciseId === exerciseId) weeks.set(week, (weeks.get(week) ?? 0) + doneVolume(l))
  }
  const goal: Goal = { target: 0, done: weeks.get(now) ?? 0, from: null }
  for (const [week, volume] of [...weeks].sort(([a], [b]) => a.localeCompare(b))) {
    if (week < now && volume > 0 && volume >= goal.target) { goal.target = volume; goal.from = week }
  }
  return goal
}

/** All lifts together last week, up to and including the same weekday as this one. */
export function lastWeekByNow(all: Workout[], day: string): number {
  const week = weekOf(day, 1), left = daysLeft(day)
  return all.filter((w) => weekOf(w.day) === week && daysLeft(w.day) >= left)
    .reduce((sum, w) => sum + w.lifts.reduce((a, l) => a + doneVolume(l), 0), 0)
}

/** How a week's volume compares with its target, in a few words. */
export const standing = ({ target, done }: Pick<Goal, 'target' | 'done'>) => target === 0 ? 'No target yet'
  : done < target ? `${fmtLb(Math.ceil(target - done))} lb to go`
    : done === target ? 'Target matched' : `${change(done, target)} past target`

/** How many more sets like this one it takes to go past the target. */
export const setsToPass = ({ target, done }: Pick<Goal, 'target' | 'done'>, set: GymSet | undefined) => {
  const v = set ? setVolume(set) : 0
  return target > 0 && done <= target && v > 0 ? Math.floor((target - done) / v) + 1 : 0
}
/** Days left in the week, today included. */
export const daysLeft = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return 7 - (new Date(y, m - 1, d).getDay() + 6) % 7
}
