import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Check, ChevronLeft, Minus, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtDate, today } from '../lib/dates'
import { GymStore } from '../lib/gymStore'
import { rememberGymUser } from '../lib/gymUser'
import {
  daysLeft, doneVolume, finished, fmtLb, fmtTime, lastTime, lastWeekByNow, nudge, plannedVolume, setLabel, setsToPass, standing, startingSets, weekGoal, weekOf, weeklyVolume,
  type Exercise, type Goal, type GymSet, type Lift, type Part, type Plan, type Workout,
} from '../lib/gym'
import '@fontsource/saira-condensed/latin-500.css'
import '@fontsource/saira-condensed/latin-600.css'
import '@fontsource/saira-condensed/latin-700.css'
import './gym.css'

const WEEKS = 8
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** A date without its year, for recent days. */
const shortDate = (iso: string | null) => fmtDate(iso).replace(/,? \d{4}$/, '')
const UNDO_MS = 6000

/** Shrinks a big number just enough to fit: `room` is how many digits fit at full size. */
function fit(text: string, room: number): CSSProperties {
  const digits = [...text].reduce((n, c) => n + (/\d/.test(c) ? 1 : 0.5), 0)
  return { '--fit': Math.min(1, room / Math.max(digits, 1)) } as CSSProperties
}

interface Who { id: string; name: string; several: boolean }
const whoKey = (userId: string) => `hd.gym.person.${userId}`
function savedWho(userId: string): Who | null {
  try { return JSON.parse(localStorage.getItem(whoKey(userId)) ?? 'null') as Who | null } catch { return null }
}

/** The gym app. It opens from what the phone has saved and syncs whenever there is a login and a signal. */
export function GymPage({ userId, session }: { userId: string; session: Session | null }) {
  const [who, setWho] = useState(() => savedWho(userId))
  const [problem, setProblem] = useState('')
  const signedIn = !!session

  useEffect(() => {
    if (!signedIn) return
    rememberGymUser(userId)
    void supabase.from('people').select('id, display_name').order('created_at').then(({ data, error }) => {
      if (error) { setProblem('Could not load your profile. Check your signal and reopen the app.'); return }
      const chosen = localStorage.getItem('hd.person')
      const p = data.find((x) => x.id === chosen) ?? data[0]
      if (!p) { setProblem('Set up your profile in Health Dash first.'); return }
      const next = { id: p.id as string, name: p.display_name as string, several: data.length > 1 }
      try { localStorage.setItem(whoKey(userId), JSON.stringify(next)) } catch { /* ignore */ }
      setWho((old) => old && old.id === next.id && old.name === next.name && old.several === next.several ? old : next)
    })
  }, [userId, signedIn])

  if (who) return <Gym key={who.id} userId={userId} who={who} signedIn={signedIn} />
  return (
    <div className="gym"><div className="gym-top gym-wait">
      {problem ? <p>{problem} <a href="/">Open Health Dash</a></p> : <div className="spinner" aria-label="Loading" />}
    </div></div>
  )
}

interface Undo { text: string; undo: () => void }

function Gym({ userId, who, signedIn }: { userId: string; who: Who; signedIn: boolean }) {
  const [store] = useState(() => new GymStore(userId, who.id))
  const { data, sync, error } = useSyncExternalStore(store.subscribe, store.get)
  const [openId, setOpenId] = useState<string | null>(() => activeWorkout(data.workouts)?.id ?? null)
  const [openLift, setOpenLift] = useState<string | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)

  useEffect(() => () => store.dispose(), [store])

  useEffect(() => {
    if (!signedIn) return
    const run = () => { void store.sync(true) }
    run()
    // On the way to the background too, so the last set isn't left behind.
    const onVisible = () => { void store.sync(document.visibilityState === 'visible') }
    window.addEventListener('online', run)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(() => { if (store.get().sync !== 'saved') run() }, 30000)
    return () => {
      window.removeEventListener('online', run)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [store, signedIn])

  useEffect(() => {
    // Ask the phone not to clear the login and unsent sets when it runs low on space.
    void navigator.storage?.persist?.().catch(() => {})
    if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/gym-sw.js', { scope: '/gym' }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!undo) return
    const t = window.setTimeout(() => setUndo(null), UNDO_MS)
    return () => window.clearTimeout(t)
  }, [undo])

  const open = data.workouts.find((w) => w.id === openId) ?? null
  const status = error ? `Not saved: ${error}` : sync === 'saved' ? '' : signedIn && navigator.onLine ? 'Saving…' : 'Saved on this phone'

  return (
    <div className="gym">
      {open
        ? <WorkoutScreen key={open.id} store={store} workout={open} startWith={openLift} status={status} onUndo={setUndo} onClose={() => { setUndo(null); setOpenId(null) }} />
        : <HomeScreen store={store} who={who} status={status} onUndo={setUndo} onOpen={(id, exerciseId) => { setUndo(null); setOpenLift(exerciseId ?? null); setOpenId(id) }} />}
      {undo && (
        <div className="gym-toast" role="status">
          <span>{undo.text}</span>
          <button type="button" onClick={() => { undo.undo(); setUndo(null) }}>Undo</button>
        </div>
      )}
    </div>
  )
}

const activeWorkout = (all: Workout[], planId?: string) =>
  all.find((w) => !w.finishedAt && w.day === today() && (planId === undefined || w.planId === planId))

/* ---------- home: this week against its target, workouts to start, history ---------- */

/** Solid is done, pale is still planned for today, and the tall mark is the target. The pointer is where last week stood by this weekday. */
function GoalBar({ goal, planned = goal.done, small, lastWeek = 0 }: { goal: Goal; planned?: number; small?: boolean; lastWeek?: number }) {
  const max = Math.max(planned, goal.target, 1) * 1.04
  return (
    <div className={`gym-bar ${small ? 'small' : ''}`} aria-hidden="true">
      <i style={{ width: `${planned / max * 100}%` }} />
      <i style={{ width: `${goal.done / max * 100}%` }} />
      {goal.target > 0 && <b style={{ left: `${goal.target / max * 100}%` }} />}
      {lastWeek > 0 && <b className="gym-then" style={{ left: `${lastWeek / max * 100}%` }} />}
    </div>
  )
}

function WeekChart({ workouts, exerciseId }: { workouts: Workout[]; exerciseId: string | null }) {
  const weeks = weeklyVolume(workouts, today(), WEEKS, exerciseId)
  const max = Math.max(...weeks.map((w) => w.volume))
  return (
    <div className="gym-chart" role="img" aria-label={`Weekly volume in pounds: ${weeks.map((w) => `week of ${fmtDate(w.week)}, ${fmtLb(w.volume)}`).join('; ')}`}>
      {weeks.map((w, i) => (
        <div key={w.week} className={i === WEEKS - 1 ? 'now' : ''}>
          {w.volume > 0 && (w.volume >= 9950 ? `${Math.round(w.volume / 1000)}k` : w.volume >= 1000 ? `${(w.volume / 1000).toFixed(1)}k` : Math.round(w.volume))}
          <i style={{ height: `${max ? w.volume / max * 75 : 0}%` }} />
          {i === WEEKS - 1 ? 'Now' : `${WEEKS - 1 - i}w`}
        </div>
      ))}
    </div>
  )
}

function HomeScreen({ store, who, status, onUndo, onOpen }: {
  store: GymStore; who: Who; status: string; onUndo: (u: Undo | null) => void; onOpen: (id: string, exerciseId?: string) => void
}) {
  const { data } = store.get()
  const [pick, setPick] = useState<string | null>(null)
  const [name, setName] = useState('')
  const day = today()
  const left = daysLeft(day)
  const { total, then, thenAt, ahead, plans, past, groups, next, lastDayByPlan, lastSetByExercise } = useMemo(() => {
    const totalGoal = weekGoal(data.workouts, day, null)
    const byNow = lastWeekByNow(data.workouts, day)
    // Once last week had reached the target by this weekday, the target mark already shows it.
    const thenVal = byNow < totalGoal.target ? byNow : 0
    const thenPos = thenVal / Math.max(totalGoal.done, totalGoal.target, 1) * 96
    const aheadVal = Math.round(totalGoal.done - thenVal)
    const activePlans = data.plans.filter((p) => !p.archived)
    const pastWorkouts = data.workouts
      .filter((w) => w.lifts.some((l) => doneVolume(l) > 0))
      .sort((a, b) => b.day.localeCompare(a.day) || b.startedAt.localeCompare(a.startedAt))
    // Single pass over sorted pastWorkouts for both plan last-done days and exercise latest sets.
    const planDays = new Map<string, string>()
    const exSets = new Map<string, GymSet>()
    for (const w of pastWorkouts) {
      if (w.planId && !planDays.has(w.planId)) planDays.set(w.planId, w.day)
      for (const l of w.lifts) {
        if (!exSets.has(l.exerciseId) && l.sets.some((s) => s.done)) {
          exSets.set(l.exerciseId, l.sets[0])
        }
      }
    }
    const lifts = data.exercises.map((e) => ({ e, goal: weekGoal(data.workouts, day, e.id) }))
      .sort((a, b) => (b.goal.target - b.goal.done) - (a.goal.target - a.goal.done) || a.e.name.localeCompare(b.e.name))
    // A target holds until it is matched, so a lift dropped from every workout and not done for a month stops asking for volume.
    const recent = weekOf(day, 4)
    const current = new Set([...activePlans.flatMap((p) => p.exerciseIds), ...pastWorkouts.filter((w) => w.day >= recent).flatMap((w) => w.lifts.map((l) => l.exerciseId))])
    const liftGroups = [
      { title: 'Still to do', lifts: lifts.filter(({ e, goal: g }) => g.target > 0 && g.done <= g.target && current.has(e.id)) },
      { title: 'Past target', lifts: lifts.filter(({ goal: g }) => g.target > 0 && g.done > g.target) },
      { title: 'No target yet', lifts: lifts.filter(({ goal: g }) => g.target === 0) },
      { title: 'Not in use', lifts: lifts.filter(({ e, goal: g }) => g.target > 0 && g.done <= g.target && !current.has(e.id)) },
    ]
    // The solid button: the workout under way, or else the one not done for longest.
    const nextPlan = activePlans.find((p) => activeWorkout(data.workouts, p.id))
      ?? [...activePlans].sort((a, b) => (planDays.get(a.id) ?? '').localeCompare(planDays.get(b.id) ?? ''))[0]
    return {
      total: totalGoal, then: thenVal, thenAt: thenPos, ahead: aheadVal,
      plans: activePlans, past: pastWorkouts, groups: liftGroups, next: nextPlan,
      lastDayByPlan: planDays, lastSetByExercise: exSets,
    }
  }, [data.workouts, data.plans, data.exercises, day])
  const lastDay = (p: Plan) => lastDayByPlan.get(p.id) ?? ''
  const older = (g: Goal) => g.from !== null && g.from !== weekOf(day, 1)

  const start = (plan: Plan) => {
    const active = activeWorkout(data.workouts, plan.id)
    if (active) { onOpen(active.id); return }
    const w: Workout = {
      id: crypto.randomUUID(), planId: plan.id, name: plan.name, day: today(), startedAt: new Date().toISOString(), finishedAt: null, lifts: [],
    }
    w.lifts = plan.exerciseIds.map((exerciseId) => ({ exerciseId, sets: startingSets(lastTime(data.workouts, exerciseId, w)) }))
    store.putWorkout(w)
    onOpen(w.id)
  }
  const create = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const plan: Plan = { id: crypto.randomUUID(), name: name.trim(), exerciseIds: [], archived: false }
    store.putPlan(plan)
    setName('')
    start(plan)
  }
  /** Adds sets of one lift today, in the workout under way or else in one of its own. */
  const log = (e: Exercise) => {
    const active = activeWorkout(data.workouts)
    const w: Workout = active ?? {
      id: crypto.randomUUID(), planId: null, name: 'Extra sets', day: today(), startedAt: new Date().toISOString(), finishedAt: null, lifts: [],
    }
    if (!w.lifts.some((l) => l.exerciseId === e.id)) {
      store.putWorkout({ ...w, lifts: [...w.lifts, { exerciseId: e.id, sets: startingSets(lastTime(data.workouts, e.id, w)) }] })
    }
    onOpen(w.id, e.id)
  }
  const removePlan = (plan: Plan) => {
    store.putPlan({ ...plan, archived: true })
    onUndo({ text: `${plan.name} removed`, undo: () => store.putPlan(plan) })
  }

  return (
    <main className="gym-top">
      <header className={past.length ? 'gym-hero' : ''}>
        <div className="gym-row gym-head">
          <a href="/" className="gym-link"><ChevronLeft size={20} aria-hidden="true" />Health Dash</a>
          <span className="gym-dim">{status || [who.several && who.name, past.length > 0 && (left === 1 ? 'Last day' : `${left} days left`)].filter(Boolean).join(', ')}</span>
        </div>
        {past.length > 0 && <>
          <h1>This week</h1>
          <div className="gym-total num" style={fit(fmtLb(total.done), 5.5)}>{fmtLb(total.done)}</div>
          <div className="gym-row">
            <span>lb, all lifts</span>
            {total.target > 0 && <span className="num">{older(total) ? `Week of ${shortDate(total.from)}:` : 'Last week'} {fmtLb(total.target)}</span>}
          </div>
          <GoalBar goal={total} lastWeek={then} />
          {then > 0 && (
            <p className="gym-then-label num" style={thenAt < 30 ? undefined : thenAt > 70 ? { textAlign: 'right' } : { width: 'max-content', marginLeft: `${thenAt}%`, transform: 'translateX(-50%)' }}>
              Last week by {WEEKDAYS[7 - left]} {fmtLb(then)}
            </p>
          )}
          <p className="gym-row gym-left num">
            <span>{standing(total)}</span>
            {then > 0 && <span>{ahead === 0 ? 'Level' : `${fmtLb(Math.abs(ahead))} lb ${ahead > 0 ? 'ahead' : 'behind'}`}</span>}
          </p>
        </>}
      </header>

      {plans.length === 0 && <><h1>Set up your first workout</h1><p>Name it, then add the lifts you do. Next time it opens with the weights and reps you did last.</p></>}
      {plans.length > 0 && (
        <div className="gym-plans">
          {plans.map((p) => (
            <button key={p.id} type="button" className={p === next ? 'main' : ''} onClick={() => start(p)}>
              {activeWorkout(data.workouts, p.id) ? 'Continue' : 'Start'} {p.name}
              <small>{lastDay(p) ? `Last done ${lastDay(p) === today() ? 'today' : shortDate(lastDay(p))}` : `${p.exerciseIds.length} ${p.exerciseIds.length === 1 ? 'lift' : 'lifts'}`}</small>
            </button>
          ))}
        </div>
      )}
      <form className="gym-add" onSubmit={create}>
        <input aria-label="New workout name" placeholder={plans.length ? 'New workout' : 'Push, Upper body…'} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit">Create</button>
      </form>

      {past.length > 0 && groups.map((g) => g.lifts.length > 0 && (
        <section key={g.title}>
          <h2>{g.title}</h2>
          <div className="gym-list">
            {g.lifts.map(({ e, goal }) => {
              const like = lastSetByExercise.get(e.id)
              const sets = setsToPass(goal, like)
              return (
                <div key={e.id} className={pick === e.id ? 'open' : ''}>
                  <button type="button" className="gym-goal" aria-expanded={pick === e.id} onClick={() => setPick(pick === e.id ? null : e.id)}>
                    <span className="gym-row"><strong>{e.name}</strong><span className="num">{goal.target ? standing(goal) : `${fmtLb(goal.done)} lb`}</span></span>
                    {goal.target > 0 && <GoalBar goal={goal} small />}
                    {goal.target > 0 && <span className="gym-dim num">{fmtLb(goal.done)} of {fmtLb(goal.target)} lb{like && sets > 0 && `, about ${sets} more ${sets === 1 ? 'set' : 'sets'} of ${setLabel(like.parts)}`}</span>}
                  </button>
                  {pick === e.id && <div className="gym-detail">
                    {older(goal) && <p className="gym-dim">Target from the week of {shortDate(goal.from)}, your last full week.</p>}
                    <WeekChart workouts={data.workouts} exerciseId={e.id} />
                    <button type="button" onClick={() => log(e)}>Log sets today</button>
                  </div>}
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {past.length > 0 && <><h2>Last {WEEKS} weeks, all lifts</h2><WeekChart workouts={data.workouts} exerciseId={null} /></>}

      {past.length > 0 && <>
        <h2>History</h2>
        <div className="gym-list">
          {past.slice(0, 30).map((w) => (
            <button key={w.id} type="button" onClick={() => onOpen(w.id)}>
              <span>{w.name}<br /><span className="gym-dim">{fmtDate(w.day)}{w.finishedAt && `, ${fmtTime(w.finishedAt)}`}</span></span>
              <span className="num">{fmtLb(w.lifts.reduce((a, l) => a + doneVolume(l), 0))} lb</span>
            </button>
          ))}
        </div>
      </>}

      {plans.length > 0 && (
        <details className="gym-more">
          <summary>Remove a workout</summary>
          <p className="gym-dim">What you have logged stays in your history.</p>
          <div className="gym-list">{plans.map((p) => <button key={p.id} type="button" onClick={() => removePlan(p)}><span>{p.name}</span><span className="gym-link">Remove</span></button>)}</div>
        </details>
      )}
      <InstallHint />
    </main>
  )
}

/** iPhones only add a page to the Home Screen from Safari's own menu, so say where that is. */
function InstallHint() {
  const show = /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches
  return show ? <p className="gym-dim gym-hint">To open this like an app, tap Share in Safari, then Add to Home Screen. Sign in there once and it keeps you signed in. It also works with no signal.</p> : null
}

/* ---------- one workout ---------- */

const firstOpen = (l: Lift | undefined) => l?.sets.findIndex((s) => !s.done) ?? -1

function WorkoutScreen({ store, workout, startWith, status, onUndo, onClose }: {
  store: GymStore; workout: Workout; startWith: string | null; status: string; onUndo: (u: Undo | null) => void; onClose: () => void
}) {
  const { data } = store.get()
  const [li, setLi] = useState(() => {
    const asked = workout.lifts.findIndex((l) => l.exerciseId === startWith)
    return asked >= 0 ? asked : Math.max(0, workout.lifts.findIndex((l) => firstOpen(l) >= 0))
  })
  const [si, setSi] = useState(() => firstOpen(workout.lifts[li]))
  const [pi, setPi] = useState(0)
  const [restFrom, setRestFrom] = useState<number | null>(null)
  const [adding, setAdding] = useState(workout.lifts.length === 0)
  const lift = workout.lifts[li] as Lift | undefined
  const exercise = data.exercises.find((e) => e.id === lift?.exerciseId)
  const step = exercise?.step ?? 5
  const set = lift?.sets[si] as GymSet | undefined
  const part = Math.min(pi, (set?.parts.length ?? 1) - 1)
  // The week the workout belongs to, so an old one opened from history shows its own week.
  const goal: Goal = lift ? weekGoal(data.workouts, workout.day, lift.exerciseId) : { target: 0, done: 0, from: null }

  const selected = useRef<HTMLDivElement>(null)
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [li, si, lift?.sets.length])

  // Buttons held down repeat faster than React renders, so always change the store's newest copy.
  const latest = () => store.get().data.workouts.find((w) => w.id === workout.id) ?? workout
  const putLift = (fn: (l: Lift) => Lift) => {
    const w = latest()
    store.putWorkout({ ...w, lifts: w.lifts.map((l, i) => i === li ? fn(l) : l) })
  }
  const putSet = (i: number, fn: (s: GymSet) => GymSet) => putLift((l) => ({ ...l, sets: l.sets.map((s, x) => x === i ? fn(s) : s) }))
  /** Runs a change that can be taken back. Any later change withdraws the offer, so an undo never loses a completed set. */
  const undoable = (text: string, run: () => void) => {
    const before = latest(), at = [li, si] as const
    onUndo({ text, undo: () => { store.putWorkout(before); setLi(at[0]); setSi(at[1]); setPi(0) } })
    run()
  }

  const goTo = (i: number) => { setAdding(false); setLi(i); setSi(firstOpen(latest().lifts[i])); setPi(0) }
  const select = (i: number) => { setSi(i); setPi(0) }
  const finishSet = (i: number) => {
    onUndo(null)
    putSet(i, (s) => ({ ...s, done: true, at: s.at ?? new Date().toISOString() }))
    if (!lift?.sets[i].done && !workout.finishedAt) setRestFrom(Date.now())
    if (i !== si && set && !set.done) return // checked off out of order: stay on the current set
    const sets = lift?.sets.map((s, x) => x === i ? { ...s, done: true } : s) ?? []
    const after = sets.findIndex((s, x) => x > i && !s.done)
    select(after >= 0 ? after : sets.findIndex((s) => !s.done))
  }
  const toggle = (i: number) => {
    if (!lift?.sets[i].done) { finishSet(i); return }
    onUndo(null)
    putSet(i, (s) => ({ ...s, done: false, at: null }))
    select(i)
  }
  const setNumber = (which: 0 | 1, fn: (n: number) => number) => {
    onUndo(null)
    putSet(si, (s) => ({
      ...s, parts: s.parts.map((p, i): Part => {
        if (i !== part) return p
        const n = Math.min(which ? 999 : 9999, Math.max(0, fn(p[which])))
        return which ? [p[0], Math.round(n)] : [Math.round(n * 100) / 100, p[1]]
      }),
    }))
  }
  const applyNudge = (how: 'rep' | 'weight') => {
    undoable(how === 'rep' ? 'Rep added to remaining sets' : `${step} lb added to remaining sets`, () => putLift((l) => nudge(l, how, step)))
  }
  const addSet = () => {
    if (!lift) return
    onUndo(null)
    const from = lift.sets[lift.sets.length - 1]?.parts ?? [[45, 10] as Part]
    putLift((l) => ({ ...l, sets: [...l.sets, { parts: from, done: false, at: null }] }))
    select(lift.sets.length)
  }
  const removeSet = () => {
    undoable('Set removed', () => putLift((l) => ({ ...l, sets: l.sets.filter((_, i) => i !== si) })))
    select(lift ? firstOpen({ ...lift, sets: lift.sets.filter((_, i) => i !== si) }) : -1)
  }
  const removePart = () => {
    undoable('Weight removed', () => putSet(si, (s) => ({ ...s, parts: s.parts.filter((_, i) => i !== part) })))
    setPi(0)
  }
  const addPart = () => {
    if (!set) return
    onUndo(null)
    const [w, r] = set.parts[set.parts.length - 1]
    putSet(si, (s) => ({ ...s, parts: [...s.parts, [Math.round(w * 0.8 / step) * step, Math.max(1, Math.round(r / 2))]] }))
    setPi(set.parts.length)
  }
  const copyDown = () => {
    if (!set) return
    undoable('Copied to later sets', () => putLift((l) => ({
      ...l, sets: l.sets.map((s, i) => i > si && !s.done ? { ...s, parts: set.parts } : s),
    })))
  }

  const plan = data.plans.find((p) => p.id === workout.planId)
  const addExercise = (e: Exercise) => {
    onUndo(null)
    const w = latest()
    const at = w.lifts.findIndex((l) => l.exerciseId === e.id)
    if (at >= 0) { goTo(at); return }
    if (plan && !workout.finishedAt && !plan.exerciseIds.includes(e.id)) store.putPlan({ ...plan, exerciseIds: [...plan.exerciseIds, e.id] })
    const sets = startingSets(lastTime(data.workouts, e.id, w))
    store.putWorkout({ ...w, lifts: [...w.lifts, { exerciseId: e.id, sets }] })
    setAdding(false); setLi(w.lifts.length); select(0)
  }
  const removeLift = () => {
    if (!lift) return
    const w = latest()
    const planBefore = plan
    onUndo({ text: `${exercise?.name ?? 'Lift'} removed`, undo: () => { store.putWorkout(w); if (planBefore) store.putPlan(planBefore) } })
    if (plan && !workout.finishedAt) store.putPlan({ ...plan, exerciseIds: plan.exerciseIds.filter((x) => x !== lift.exerciseId) })
    const lifts = w.lifts.filter((_, i) => i !== li)
    store.putWorkout({ ...w, lifts })
    const next = Math.max(0, Math.min(li, lifts.length - 1))
    setLi(next); setSi(firstOpen(lifts[next])); setPi(0); setAdding(lifts.length === 0)
  }
  const deleteWorkout = () => {
    const w = latest()
    store.deleteWorkout(w.id)
    onClose()
    // The old id is on its way out, so an undo brings the workout back under a new one.
    onUndo({ text: 'Workout deleted', undo: () => store.putWorkout({ ...w, id: crypto.randomUUID() }) })
  }
  const finish = () => {
    const w = latest()
    const done = finished(w, new Date())
    if (done) store.putWorkout(done)
    onClose()
    if (done && !w.finishedAt) onUndo({ text: `${w.name} finished`, undo: () => store.putWorkout(w) })
  }
  const canFinish = !workout.finishedAt && workout.lifts.some((l) => l.sets.some((s) => s.done))

  const nextLift = workout.lifts.findIndex((l) => firstOpen(l) >= 0)
  const planned = lift ? goal.done + plannedVolume(lift) - doneVolume(lift) : 0
  const needed = setsToPass(goal, lift?.sets[lift.sets.length - 1])

  return <>
    <main className="gym-top">
      <div className="gym-row gym-head">
        <button type="button" className="gym-link" onClick={onClose}><ChevronLeft size={20} aria-hidden="true" />This week</button>
        <span className="gym-dim">{status || (workout.day === today() ? workout.name : `${workout.name}, ${fmtDate(workout.day)}`)}</span>
        {canFinish && <button type="button" className="gym-link" onClick={finish}>Finish</button>}
      </div>
      <nav className="gym-strip" aria-label="Lifts">
        {workout.lifts.map((l, i) => {
          const name = data.exercises.find((e) => e.id === l.exerciseId)?.name ?? 'Lift'
          return (
            <button key={l.exerciseId} type="button" aria-label={name} aria-current={i === li && !adding ? 'true' : undefined} onClick={() => goTo(i)}>
              <i><i style={{ width: `${l.sets.length ? l.sets.filter((s) => s.done).length / l.sets.length * 100 : 0}%` }} /></i>
            </button>
          )
        })}
        <button type="button" className="gym-strip-add" aria-label="Add a lift" onClick={() => setAdding(true)}><Plus size={22} /></button>
      </nav>

      {adding || !lift ? <AddLift store={store} used={workout.lifts.map((l) => l.exerciseId)} onPick={addExercise} /> : <>
        <h1>{exercise?.name ?? 'Lift'}</h1>
        <div className="gym-row">
          <span className="num">{fmtLb(goal.done)} lb this week</span>
          {goal.target > 0 && <span className="num">Target {fmtLb(goal.target)}</span>}
        </div>
        <GoalBar goal={goal} planned={planned} />
        {goal.target > 0 && <p className="gym-left num">{standing(goal)}</p>}
        <div className="gym-sets">
          {lift.sets.map((s, i) => (
            <div key={i} ref={i === si ? selected : undefined} className={`gym-set ${s.done ? 'done' : ''} ${i === si ? 'on' : ''}`}>
              <button type="button" aria-label={`Edit set ${i + 1}: ${setLabel(s.parts)}`} aria-current={i === si ? 'true' : undefined} onClick={() => select(i)}><span>{i + 1}</span><b className="num">{setLabel(s.parts)}</b></button>
              <button type="button" className="gym-tick" aria-label={`Set ${i + 1} done`} aria-pressed={s.done} onClick={() => toggle(i)}><Check strokeWidth={3.5} /></button>
            </div>
          ))}
        </div>
        {firstOpen(lift) >= 0 && goal.target > 0 && (
          <div className="gym-nudge">
            {(['rep', 'weight'] as const).map((how) => {
              const week = goal.done + plannedVolume(nudge(lift, how, step)) - doneVolume(lift)
              return <button key={how} type="button" onClick={() => applyNudge(how)}>{how === 'rep' ? '+1 rep each set' : `+${step} lb each set`}<small>{standing({ target: goal.target, done: week })}</small></button>
            })}
          </div>
        )}
        <div className="gym-row">
          <button type="button" className="gym-link" onClick={addSet}><Plus size={20} aria-hidden="true" />Add set</button>
          {set && lift.sets.some((s, i) => i > si && !s.done) && <button type="button" className="gym-link" onClick={copyDown}>Copy down</button>}
          {set && <button type="button" className="gym-link" onClick={set.parts.length > 1 ? removePart : removeSet}>{set.parts.length > 1 ? 'Remove weight' : `Remove set ${si + 1}`}</button>}
        </div>
        <details className="gym-more">
          <summary>Lift options</summary>
          {exercise && <EditLift key={exercise.id} exercise={exercise} onSave={(e) => store.putExercise(e)} />}
          <div className="gym-list">
            <button type="button" onClick={removeLift}><span>Remove this lift</span></button>
            <button type="button" onClick={deleteWorkout}><span>Delete this whole workout</span></button>
          </div>
        </details>
      </>}
    </main>

    {!adding && lift && (
      <section className="gym-dock" aria-label="Current set">
        {set ? <>
          <div className="gym-row">
            <span>Set {si + 1} of {lift.sets.length}</span>
            <Rest from={restFrom} />
            <button type="button" className="gym-link" onClick={addPart}><Plus size={20} aria-hidden="true" />Weight change</button>
          </div>
          {set.parts.length > 1 && <div className="gym-parts">
            {set.parts.map((p, i) => <button key={i} type="button" aria-pressed={i === part} onClick={() => setPi(i)}>{setLabel([p])}</button>)}
          </div>}
          <div className="gym-steps">
            <Stepper id="gym-weight" label="Weight, lb" value={set.parts[part][0]} step={step} onChange={(fn) => setNumber(0, fn)} />
            <Stepper id="gym-reps" label="Reps" value={set.parts[part][1]} step={1} onChange={(fn) => setNumber(1, fn)} />
          </div>
          <button type="button" className="gym-go" onClick={() => finishSet(si)}>{set.done ? 'Save' : 'Done'}: {setLabel(set.parts)}</button>
        </> : <>
          <div className="gym-row gym-sum">
            <span><strong>{standing(goal)}</strong>{needed > 0 && <><br /><span className="gym-dim">{needed} more {needed === 1 ? 'set' : 'sets'} like the last one to pass your target</span></>}</span>
            <Rest from={restFrom} />
          </div>
          {nextLift >= 0
            ? <button type="button" className="gym-go" onClick={() => goTo(nextLift)}>Next: {data.exercises.find((e) => e.id === workout.lifts[nextLift].exerciseId)?.name}</button>
            : <button type="button" className="gym-go" onClick={finish}>{workout.finishedAt ? 'Close' : 'Finish workout'}</button>}
        </>}
      </section>
    )}
  </>
}

/** Time since the last completed set. It stops showing after 20 minutes. */
function Rest({ from }: { from: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (from === null) return
    if (Math.floor((Date.now() - from) / 1000) > 1200) return
    const t = window.setInterval(() => {
      const cur = Date.now()
      setNow(cur)
      if (Math.floor((cur - from) / 1000) > 1200) window.clearInterval(t)
    }, 1000)
    return () => window.clearInterval(t)
  }, [from])
  if (from === null) return null
  const s = Math.max(0, Math.floor((now - from) / 1000))
  return s > 1200 ? null : <span className="gym-dim num">Rest {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
}

/** A number with large − and + buttons. Hold a button to keep going, or tap the number to type it. */
function Stepper({ id, label, value, step, onChange }: {
  id: string; label: string; value: number; step: number; onChange: (fn: (n: number) => number) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const delayRef = useRef<number | undefined>(undefined)
  const repeatRef = useRef<number | undefined>(undefined)
  const repeated = useRef(false)
  const stop = () => {
    window.clearTimeout(delayRef.current)
    window.clearInterval(repeatRef.current)
  }
  useEffect(() => stop, [])
  const press = (by: number) => {
    stop()
    setTyped(null)
    repeated.current = false
    delayRef.current = window.setTimeout(() => {
      repeated.current = true
      repeatRef.current = window.setInterval(() => onChange((n) => n + by), 110)
    }, 420)
  }
  const button = (by: number, name: string) => (
    <button type="button" aria-label={`${name} ${label.toLowerCase()} by ${step}`}
      onPointerDown={() => press(by)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onClick={() => { setTyped(null); if (!repeated.current) onChange((n) => n + by); repeated.current = false }}>
      {by < 0 ? <Minus /> : <Plus />}
    </button>
  )
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} inputMode="decimal" autoComplete="off" style={fit(typed ?? String(value), 3.6)} value={typed ?? String(value)}
        onFocus={(e) => { setTyped(String(value)); e.target.select() }}
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onChange={(e) => {
          setTyped(e.target.value)
          const n = parseFloat(e.target.value.replace(',', '.'))
          if (Number.isFinite(n)) onChange(() => n)
        }} />
      <div className="gym-pm">{button(-step, 'Lower')}{button(step, 'Raise')}</div>
    </div>
  )
}

function AddLift({ store, used, onPick }: { store: GymStore; used: string[]; onPick: (e: Exercise) => void }) {
  const { exercises } = store.get().data
  const [name, setName] = useState('')
  const wanted = name.trim().toLowerCase()
  const others = exercises.filter((e) => !used.includes(e.id) && e.name.toLowerCase().includes(wanted)).sort((a, b) => a.name.localeCompare(b.name))
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (!wanted) return
    const known = exercises.find((e) => e.name.toLowerCase() === wanted)
    if (known) { onPick(known); return }
    const e: Exercise = { id: crypto.randomUUID(), name: name.trim(), step: 5 }
    store.putExercise(e)
    onPick(e)
  }
  return <>
    <h1>Add a lift</h1>
    <form className="gym-add" onSubmit={submit}>
      <input aria-label="Lift name" placeholder="Bench press" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <button type="submit">Add</button>
    </form>
    <p className="gym-dim">For lifts that use your body weight, such as pull-ups, enter your body weight so they count toward volume.</p>
    {others.length > 0 && <div className="gym-list">{others.map((e) => <button key={e.id} type="button" onClick={() => onPick(e)}><span>{e.name}</span><span className="gym-link">Add</span></button>)}</div>}
  </>
}

function EditLift({ exercise, onSave }: { exercise: Exercise; onSave: (e: Exercise) => void }) {
  const [name, setName] = useState(exercise.name)
  const [step, setStep] = useState(String(exercise.step))
  const n = parseFloat(step.replace(',', '.'))
  const valid = name.trim() !== '' && n > 0 && n <= 100
  return (
    <form className="gym-edit" onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ ...exercise, name: name.trim(), step: n }) }}>
      <div><label htmlFor="gym-name">Name</label><input id="gym-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div><label htmlFor="gym-step">+ and − change weight by, lb</label><input id="gym-step" inputMode="decimal" value={step} onChange={(e) => setStep(e.target.value)} /></div>
      <button type="submit" disabled={!valid || (name.trim() === exercise.name && n === exercise.step)}>Save</button>
    </form>
  )
}
