import { supabase } from './supabase'
import { fromRow, isoDay, toRows, WORKOUT_COLUMNS, type Exercise, type Plan, type Workout, type WorkoutRow } from './gym'

/** Everything the gym app shows, kept on the phone so it works with no signal. `unsent` lists what the server hasn't got yet. */
export interface GymData {
  exercises: Exercise[]
  plans: Plan[]
  workouts: Workout[]
  unsent: { exercises: string[]; plans: string[]; workouts: string[]; deleted: string[] }
}
export type SyncState = 'saved' | 'waiting' | 'failed'
interface Snapshot { data: GymData; sync: SyncState; error: string | null }

const HISTORY = 400
const empty = (): GymData => ({
  exercises: [], plans: [], workouts: [], unsent: { exercises: [], plans: [], workouts: [], deleted: [] },
})
const add = (list: string[], id: string) => list.includes(id) ? list : [...list, id]
const pending = ({ unsent: u }: GymData) => u.exercises.length + u.plans.length + u.workouts.length + u.deleted.length > 0
const isOffline = (message: string) => !navigator.onLine || /fetch|network|load failed|timed? ?out/i.test(message)

export class GymStore {
  private snap: Snapshot
  private listeners = new Set<() => void>()
  private key: string
  private personId: string
  private timer: number | undefined
  private running: Promise<void> | null = null
  private again = false
  private read = false

  constructor(userId: string, personId: string) {
    this.personId = personId
    this.key = `hd.gym.1.${userId}.${personId}`
    let data = empty()
    try { data = { ...data, ...JSON.parse(localStorage.getItem(this.key) ?? '{}') as Partial<GymData> } } catch { /* start empty */ }
    this.snap = { data, sync: pending(data) ? 'waiting' : 'saved', error: null }
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  get = () => this.snap
  dispose = () => { window.clearTimeout(this.timer); this.timer = undefined }

  private set(next: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...next }
    if (next.data) {
      try { localStorage.setItem(this.key, JSON.stringify(next.data)) } catch { /* storage full or blocked: still in memory and sent below */ }
    }
    this.listeners.forEach((fn) => fn())
  }

  private change(data: GymData) {
    this.set({ data, sync: pending(data) ? 'waiting' : 'saved', error: null })
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.sync(), 1200)
  }

  putExercise(e: Exercise) {
    const d = this.snap.data
    this.change({ ...d, exercises: [...d.exercises.filter((x) => x.id !== e.id), e], unsent: { ...d.unsent, exercises: add(d.unsent.exercises, e.id) } })
  }
  putPlan(p: Plan) {
    const d = this.snap.data
    const plans = d.plans.some((x) => x.id === p.id) ? d.plans.map((x) => x.id === p.id ? p : x) : [...d.plans, p]
    this.change({ ...d, plans, unsent: { ...d.unsent, plans: add(d.unsent.plans, p.id) } })
  }
  /** A workout is sent once it has a completed set, and from then on whenever it changes. */
  putWorkout(w: Workout) {
    const d = this.snap.data
    const send = d.unsent.workouts.includes(w.id) || [w, d.workouts.find((x) => x.id === w.id)].some((x) => x?.lifts.some((l) => l.sets.some((s) => s.done)))
    this.change({
      ...d, workouts: [w, ...d.workouts.filter((x) => x.id !== w.id)],
      unsent: send ? { ...d.unsent, workouts: add(d.unsent.workouts, w.id) } : d.unsent,
    })
  }
  deleteWorkout(id: string) {
    const d = this.snap.data
    this.change({
      ...d, workouts: d.workouts.filter((w) => w.id !== id),
      unsent: { ...d.unsent, workouts: d.unsent.workouts.filter((x) => x !== id), deleted: add(d.unsent.deleted, id) },
    })
  }

  /**
   * Sends what is waiting and, when asked, reads the latest from the server. After a set it only sends, to go easy on a weak
   * signal. A call made while one is running gets a run of its own after it.
   */
  sync = (read = false): Promise<void> => {
    this.read ||= read
    if (this.running) { this.again = true; return this.running }
    this.running = this.run().finally(() => {
      this.running = null
      if (this.again) { this.again = false; void this.sync() }
    })
    return this.running
  }

  private async run() {
    try {
      const { data: auth } = await supabase.auth.getSession()
      if (!auth.session) return
      await this.send()
      if (this.read) { await this.load(); this.read = false }
      this.set({ sync: pending(this.snap.data) ? 'waiting' : 'saved', error: null })
    } catch (e) {
      const message = (e as { message?: string }).message ?? String(e)
      this.set(isOffline(message) ? { sync: pending(this.snap.data) ? 'waiting' : 'saved', error: null } : { sync: 'failed', error: message })
    }
  }

  private async send() {
    const person_id = this.personId
    // Exercises and plans go first, because workouts point at them (batched per table).
    const exEntries = this.snap.data.unsent.exercises.map((id) => [id, this.snap.data.exercises.find((x) => x.id === id)] as const)
    const exRows = exEntries.flatMap(([, e]) => e ? [{ id: e.id, person_id, name: e.name, weight_step: e.step }] : [])
    if (exRows.length) await ok(supabase.from('exercises').upsert(exRows))
    for (const [id, e] of exEntries) this.sent('exercises', id, e, (d) => d.exercises.find((x) => x.id === id))

    const plEntries = this.snap.data.unsent.plans.map((id) => [id, this.snap.data.plans.find((x) => x.id === id)] as const)
    const plRows = plEntries.flatMap(([, p]) => p ? [{ id: p.id, person_id, name: p.name, exercise_ids: p.exerciseIds, archived: p.archived }] : [])
    if (plRows.length) await ok(supabase.from('workout_plans').upsert(plRows))
    for (const [id, p] of plEntries) this.sent('plans', id, p, (d) => d.plans.find((x) => x.id === id))

    for (const id of this.snap.data.unsent.workouts) {
      const w = this.snap.data.workouts.find((x) => x.id === id)
      if (w) {
        await ok(supabase.rpc('save_workout', {
          p_workout: { id, person_id, plan_id: w.planId, name: w.name, performed_on: w.day, started_at: w.startedAt, finished_at: w.finishedAt },
          p_sets: toRows(w),
        }))
      }
      this.sent('workouts', id, w, (d) => d.workouts.find((x) => x.id === id))
    }
    for (const id of this.snap.data.unsent.deleted) {
      await ok(supabase.from('workouts').delete().eq('id', id))
      this.sent('deleted', id, null, () => null)
    }
  }

  /** Takes an item off the waiting list, unless it changed while it was being sent. */
  private sent<T>(kind: keyof GymData['unsent'], id: string, was: T, now: (d: GymData) => T) {
    const d = this.snap.data
    if (now(d) !== was) return
    this.set({ data: { ...d, unsent: { ...d.unsent, [kind]: d.unsent[kind].filter((x) => x !== id) } } })
  }

  private async load() {
    const [ex, pl, wo] = await Promise.all([
      ok(supabase.from('exercises').select('id, name, weight_step').eq('person_id', this.personId)),
      ok(supabase.from('workout_plans').select('id, name, exercise_ids, archived').eq('person_id', this.personId).order('created_at')),
      ok(supabase.from('workouts').select(WORKOUT_COLUMNS)
        .eq('person_id', this.personId).order('performed_on', { ascending: false }).order('started_at', { ascending: false }).limit(HISTORY)),
    ])
    const d = this.snap.data
    const merge = <T extends { id: string }>(server: T[], local: T[], keep: (l: T) => boolean) => {
      const mine = new Map(local.filter(keep).map((l) => [l.id, l]))
      return [...server.map((s) => mine.get(s.id) ?? s), ...[...mine.values()].filter((l) => !server.some((s) => s.id === l.id))]
    }
    const exercises = (ex as { id: string; name: string; weight_step: number }[]).map((e): Exercise => ({ id: e.id, name: e.name, step: Number(e.weight_step) }))
    const plans = (pl as { id: string; name: string; exercise_ids: string[]; archived: boolean }[]).map((p): Plan => ({ id: p.id, name: p.name, exerciseIds: p.exercise_ids, archived: p.archived }))
    const workouts = (wo as unknown as WorkoutRow[]).map(fromRow).filter((w) => !d.unsent.deleted.includes(w.id))
    this.set({
      data: {
        ...d,
        exercises: merge(exercises, d.exercises, (e) => d.unsent.exercises.includes(e.id)),
        plans: merge(plans, d.plans, (p) => d.unsent.plans.includes(p.id)),
        // The server has only completed sets, so a workout in progress stays as it is on this phone.
        // One from an earlier day that was opened but never used is dropped.
        workouts: merge(workouts, d.workouts, (w) => d.unsent.workouts.includes(w.id)
          || (!w.finishedAt && (w.day >= isoDay(new Date()) || w.lifts.some((l) => l.sets.some((s) => s.done))))),
      },
    })
  }
}

async function ok<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data
}
