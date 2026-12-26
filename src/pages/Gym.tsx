import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Check, ChevronLeft, Minus, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtDate, today } from '../lib/app'
import { GymStore } from '../lib/gymStore'
import { rememberGymUser } from '../lib/gymUser'
import {
  change, doneVolume, fmtLb, lastTime, nudge, plannedVolume, setLabel, startingSets, weekOf, weeklyVolume,
  type Exercise, type GymSet, type Lift, type Part, type Plan, type Workout,
} from '../lib/gym'
import './gym.css'

const WEEKS = 8
const UNDO_MS = 6000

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
  const [undo, setUndo] = useState<Undo | null>(null)

  useEffect(() => {
    if (!signedIn) return
    const run = () => { void store.sync() }
    run()
    const onVisible = () => run() // going to the background too, so the last set isn't left behind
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
        ? <WorkoutScreen key={open.id} store={store} workout={open} status={status} onUndo={setUndo} onClose={() => { setUndo(null); setOpenId(null) }} />
        : <HomeScreen store={store} who={who} status={status} onUndo={setUndo} onOpen={(id) => { setUndo(null); setOpenId(id) }} />}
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

/* ---------- home: weekly volume, workouts to start, history ---------- */

function HomeScreen({ store, who, status, onUndo, onOpen }: {
  store: GymStore; who: Who; status: string; onUndo: (u: Undo | null) => void; onOpen: (id: string) => void
}) {
  const { data } = store.get()
  const [pick, setPick] = useState<string | null>(null)
  const [name, setName] = useState('')
  const weeks = useMemo(() => weeklyVolume(data.workouts, today(), WEEKS, pick), [data.workouts, pick])
  const now = weeks[WEEKS - 1].volume, before = weeks[WEEKS - 2].volume
  const max = Math.max(...weeks.map((w) => w.volume))
  const plans = data.plans.filter((p) => !p.archived)
  const past = data.workouts.filter((w) => w.lifts.some((l) => doneVolume(l) > 0))
    .sort((a, b) => b.day.localeCompare(a.day) || b.startedAt.localeCompare(a.startedAt))
  const lifts = data.exercises.map((e) => {
    const [last, current] = weeklyVolume(data.workouts, today(), 2, e.id)
    return { e, last: last.volume, current: current.volume }
  }).sort((a, b) => b.current - a.current || b.last - a.last || a.e.name.localeCompare(b.e.name))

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
  const removePlan = (plan: Plan) => {
    store.putPlan({ ...plan, archived: true })
    onUndo({ text: `${plan.name} removed`, undo: () => store.putPlan(plan) })
  }

  return (
    <main className="gym-top">
      <div className="gym-row gym-head">
        <a href="/" className="gym-link"><ChevronLeft size={18} aria-hidden="true" />Health Dash</a>
        <span className="gym-dim">{status || (who.several ? who.name : '')}</span>
      </div>
      {past.length > 0 && <>
        <h1>{pick ? data.exercises.find((e) => e.id === pick)?.name : 'All lifts'}</h1>
        <p>{fmtLb(now)} lb so far this week. {before === 0 ? 'Nothing logged last week.'
          : now >= before ? <><strong>{change(now, before)}</strong> on last week.</> : `${fmtLb(before - now)} lb to match last week.`}</p>
        <div className="gym-chart" role="img" aria-label={`Weekly volume in pounds: ${weeks.map((w) => `week of ${fmtDate(w.week)}, ${fmtLb(w.volume)}`).join('; ')}`}>
          {weeks.map((w, i) => (
            <div key={w.week} className={i === WEEKS - 1 ? 'now' : ''}>
              {w.volume > 0 && (w.volume >= 9950 ? `${Math.round(w.volume / 1000)}k` : w.volume >= 1000 ? `${(w.volume / 1000).toFixed(1)}k` : Math.round(w.volume))}
              <i style={{ height: `${max ? w.volume / max * 75 : 0}%` }} />
              {i === WEEKS - 1 ? 'Now' : `${WEEKS - 1 - i}w`}
            </div>
          ))}
        </div>
      </>}

      {plans.length === 0 && <><h1>Set up your first workout</h1><p>Name it, then add the lifts you do. Next time it opens with the weights and reps you did last.</p></>}
      {plans.length > 0 && <>
        <h2>Workouts</h2>
        <div className="gym-list">
          {plans.map((p) => {
            const active = activeWorkout(data.workouts, p.id)
            const last = past.find((w) => w.planId === p.id)
            return (
              <button key={p.id} type="button" onClick={() => start(p)}>
                <span><strong>{p.name}</strong><br /><span className="gym-dim">{last ? `Last done ${last.day === today() ? 'today' : fmtDate(last.day)}` : `${p.exerciseIds.length} lifts`}</span></span>
                <span className="gym-link">{active ? 'Continue' : 'Start'}</span>
              </button>
            )
          })}
        </div>
      </>}
      <form className="gym-add" onSubmit={create}>
        <input aria-label="New workout name" placeholder={plans.length ? 'New workout' : 'Push, Upper body…'} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit">Create</button>
      </form>

      {lifts.length > 0 && <>
        <h2>Lifts this week</h2>
        <div className="gym-list">
          <button type="button" aria-pressed={pick === null} onClick={() => setPick(null)}><span>All lifts</span></button>
          {lifts.map(({ e, last, current }) => (
            <button key={e.id} type="button" aria-pressed={pick === e.id} onClick={() => setPick(e.id)}>
              <span>{e.name}</span>
              <span className={current ? 'num' : 'gym-dim'}>{current ? `${fmtLb(current)} lb${last ? `, ${change(current, last)}` : ''}` : last ? `${fmtLb(last)} last week` : 'Not yet'}</span>
            </button>
          ))}
        </div>
      </>}

      {past.length > 0 && <>
        <h2>History</h2>
        <div className="gym-list">
          {past.slice(0, 30).map((w) => (
            <button key={w.id} type="button" onClick={() => onOpen(w.id)}>
              <span>{w.name}<br /><span className="gym-dim">{fmtDate(w.day)}</span></span>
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
  return show ? <p className="gym-dim gym-hint">To open this like an app, tap Share in Safari, then Add to Home Screen. Sign in there before you go, and it also works with no signal.</p> : null
}

/* ---------- one workout ---------- */

const firstOpen = (l: Lift | undefined) => l?.sets.findIndex((s) => !s.done) ?? -1

function WorkoutScreen({ store, workout, status, onUndo, onClose }: {
  store: GymStore; workout: Workout; status: string; onUndo: (u: Undo | null) => void; onClose: () => void
}) {
  const { data } = store.get()
  const [li, setLi] = useState(() => Math.max(0, workout.lifts.findIndex((l) => firstOpen(l) >= 0)))
  const [si, setSi] = useState(() => firstOpen(workout.lifts[Math.max(0, workout.lifts.findIndex((l) => firstOpen(l) >= 0))]))
  const [pi, setPi] = useState(0)
  const [restFrom, setRestFrom] = useState<number | null>(null)
  const [adding, setAdding] = useState(workout.lifts.length === 0)
  const lift = workout.lifts[li] as Lift | undefined
  const exercise = data.exercises.find((e) => e.id === lift?.exerciseId)
  const step = exercise?.step ?? 5
  const set = lift?.sets[si] as GymSet | undefined
  const part = Math.min(pi, (set?.parts.length ?? 1) - 1)
  const last = lift ? lastTime(data.workouts, lift.exerciseId, workout) : null
  const lastVolume = last ? doneVolume(last.lift) : 0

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
    const lifts = w.lifts.map((l) => ({ ...l, sets: l.sets.filter((s) => s.done) })).filter((l) => l.sets.length)
    if (lifts.length) store.putWorkout({ ...w, lifts, finishedAt: w.finishedAt ?? new Date().toISOString() })
    onClose()
  }

  const nextLift = workout.lifts.findIndex((l) => firstOpen(l) >= 0)
  const done = lift ? doneVolume(lift) : 0, planned = lift ? plannedVolume(lift) : 0
  const max = Math.max(planned, lastVolume, 1) * 1.04
  const lastLabel = !last ? '' : weekOf(last.day) === weekOf(workout.day, 1) ? 'Last week' : fmtDate(last.day).replace(/,? \d{4}$/, '')

  return <>
    <main className="gym-top">
      <div className="gym-row gym-head">
        <button type="button" className="gym-link" onClick={onClose}><ChevronLeft size={18} aria-hidden="true" />Progress</button>
        <span className="gym-dim">{status || (workout.day === today() ? workout.name : `${workout.name}, ${fmtDate(workout.day)}`)}</span>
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
        <button type="button" className="gym-strip-add" aria-label="Add a lift" onClick={() => setAdding(true)}><Plus size={18} /></button>
      </nav>

      {adding || !lift ? <AddLift store={store} used={workout.lifts.map((l) => l.exerciseId)} onPick={addExercise} /> : <>
        <h1>{exercise?.name ?? 'Lift'}</h1>
        <div className="gym-bar" aria-hidden="true">
          <i style={{ width: `${planned / max * 100}%` }} />
          <i style={{ width: `${done / max * 100}%` }} />
          {lastVolume > 0 && <><b style={{ left: `${lastVolume / max * 100}%` }} /><span style={{ right: `${100 - lastVolume / max * 100}%` }}>{lastLabel} {fmtLb(lastVolume)}</span></>}
        </div>
        <div className="gym-row">
          <span><strong>{fmtLb(done)} lb</strong> <span className="gym-dim">done{done === planned ? '' : `, ${fmtLb(planned)} planned`}</span></span>
          {lastVolume > 0 && <span className={`gym-pct num ${planned < lastVolume ? 'neg' : ''}`}>{change(planned, lastVolume)}</span>}
        </div>
        {firstOpen(lift) >= 0 && lastVolume > 0 && (
          <div className="gym-nudge">
            {(['rep', 'weight'] as const).map((how) => {
              const total = plannedVolume(nudge(lift, how, step))
              return <button key={how} type="button" onClick={() => applyNudge(how)}>{how === 'rep' ? '+1 rep each set' : `+${step} lb each set`}<small>{fmtLb(total)} lb, {change(total, lastVolume)}</small></button>
            })}
          </div>
        )}
        <div className="gym-sets">
          {lift.sets.map((s, i) => (
            <div key={i} ref={i === si ? selected : undefined} className={`gym-set ${s.done ? 'done' : ''} ${i === si ? 'on' : ''}`}>
              <button type="button" aria-label={`Edit set ${i + 1}: ${setLabel(s.parts)}`} onClick={() => select(i)}><span>{i + 1}</span><b className="num">{setLabel(s.parts)}</b></button>
              <button type="button" className="gym-tick" aria-label={`Set ${i + 1} done`} aria-pressed={s.done} onClick={() => toggle(i)}><Check strokeWidth={3.5} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="gym-link" onClick={addSet}><Plus size={18} aria-hidden="true" />Add set</button>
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
            <span><strong>Set {si + 1}</strong> <Rest from={restFrom} /></span>
            <span className="gym-row">
              {lift.sets.some((s, i) => i > si && !s.done) && <button type="button" className="gym-link" onClick={copyDown}>Copy down</button>}
              <button type="button" className="gym-link" onClick={set.parts.length > 1 ? removePart : removeSet}>Remove</button>
            </span>
          </div>
          <div className="gym-parts">
            {set.parts.length > 1 && set.parts.map((p, i) => <button key={i} type="button" aria-pressed={i === part} onClick={() => setPi(i)}>{setLabel([p])}</button>)}
            <button type="button" onClick={addPart}><Plus size={15} aria-hidden="true" />Weight change</button>
          </div>
          <div className="gym-steps">
            <Stepper id="gym-weight" label="Weight, lb" value={set.parts[part][0]} step={step} onChange={(fn) => setNumber(0, fn)} />
            <Stepper id="gym-reps" label="Reps" value={set.parts[part][1]} step={1} onChange={(fn) => setNumber(1, fn)} />
          </div>
          <button type="button" className="gym-go" onClick={() => finishSet(si)}>{set.done ? 'Save' : 'Done'}: {setLabel(set.parts)}</button>
        </> : <>
          <div className="gym-row gym-sum"><strong>{exercise?.name}: {fmtLb(done)} lb{lastVolume > 0 && `, ${change(done, lastVolume)}`}</strong><Rest from={restFrom} /></div>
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
    const t = window.setInterval(() => setNow(Date.now()), 1000)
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
  const timer = useRef<number | undefined>(undefined)
  const repeated = useRef(false)
  const stop = () => window.clearInterval(timer.current)
  useEffect(() => stop, [])
  const press = (by: number) => {
    stop()
    repeated.current = false
    timer.current = window.setTimeout(() => {
      repeated.current = true
      timer.current = window.setInterval(() => onChange((n) => n + by), 110)
    }, 420)
  }
  const button = (by: number, name: string) => (
    <button type="button" aria-label={`${name} ${label.toLowerCase()} by ${step}`}
      onPointerDown={() => press(by)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onClick={() => { if (!repeated.current) onChange((n) => n + by); repeated.current = false }}>
      {by < 0 ? <Minus /> : <Plus />}
    </button>
  )
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} inputMode="decimal" autoComplete="off" value={typed ?? String(value)}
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
