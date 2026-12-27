import { doneVolume, fromRow, isoDay, setLabel, weekOf, WORKOUT_COLUMNS, completedAt, type Workout, type WorkoutRow } from './gym'
import { supabase } from './supabase'

/** A workout as the timeline shows it, placed on the day and time it was completed. */
export interface LoggedWorkout { id: string; name: string; at: string; day: string; week: string; volume: number; lifts: { name: string; sets: string }[] }
export interface WorkoutWeek { week: string; volume: number; workouts: LoggedWorkout[] }

const PAGE = 1000

/** Every completed workout for a person, newest first. */
export async function fetchWorkouts(personId: string): Promise<LoggedWorkout[]> {
  const ex = await supabase.from('exercises').select('id, name').eq('person_id', personId)
  if (ex.error) throw ex.error
  const names = new Map(ex.data.map((e) => [e.id as string, e.name as string]))
  const rows: WorkoutRow[] = []
  for (;;) {
    const { data, error } = await supabase.from('workouts').select(WORKOUT_COLUMNS).eq('person_id', personId)
      .order('started_at').order('id').range(rows.length, rows.length + PAGE - 1)
    if (error) throw error
    rows.push(...(data as unknown as WorkoutRow[]))
    if (data.length < PAGE) break
  }
  return logged(rows.map(fromRow), names, isoDay(new Date()))
}

/** Leaves out a workout still under way today. One from an earlier day that was never finished counts from its last set. */
export function logged(all: Workout[], names: Map<string, string>, today: string): LoggedWorkout[] {
  return all.flatMap((w) => {
    const at = completedAt(w)
    if (!at || !w.lifts.length || (!w.finishedAt && w.day >= today)) return []
    const day = isoDay(new Date(at))
    return [{
      id: w.id, name: w.name, at, day, week: weekOf(day), volume: w.lifts.reduce((a, l) => a + doneVolume(l), 0),
      lifts: w.lifts.map((l) => ({ name: names.get(l.exerciseId) ?? 'Lift', sets: l.sets.map((s) => setLabel(s.parts)).join(', ') })),
    }]
  }).sort((a, b) => +new Date(b.at) - +new Date(a.at))
}

/** Workouts by the Monday that starts their week, in the order given. */
export function byWeek(all: LoggedWorkout[]): WorkoutWeek[] {
  const weeks = new Map<string, WorkoutWeek>()
  for (const w of all) {
    const week = weeks.get(w.week) ?? { week: w.week, volume: 0, workouts: [] }
    week.volume += w.volume
    week.workouts.push(w)
    weeks.set(w.week, week)
  }
  return [...weeks.values()]
}

export const countText = (n: number) => `${n} ${n === 1 ? 'workout' : 'workouts'}`
