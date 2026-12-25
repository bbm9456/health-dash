import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { fmtDate, today, useApp } from '../lib/app'
import { checkOverlap, doseText } from '../lib/interventions'
import { GROUPS, LATER_DAYS, NO_UNIT, answerItem, setStatus, undoItem, type ReviewGroup, type ReviewItem } from '../lib/review'
import { useReview } from '../lib/reviewContext'
import { EventForm, InterventionForm } from '../components/Forms'
import { CardSkeleton } from '../components/Skeleton'

const DONE_PAGE = 10
const FOLD_OVER = 8   // longer groups start folded, so they don't bury the rest
const message = (e: unknown) => {
  const m = (e as { message?: string }).message ?? 'Something went wrong.'
  return m.includes('row-level security') ? "You can view this person's records but not change them." : m
}
const inDays = (n: number) => {
  const d = new Date(`${today()}T12:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Save = (action: () => Promise<string | null | void>) => Promise<void>

/** The controls that answer one item. What they are depends on what is missing. */
function AnswerFields({ item, busy, save }: { item: ReviewItem; busy: boolean; save: Save }) {
  const { person } = useApp()
  const { intervention: i, event: e, next } = item
  const [date, setDate] = useState(item.field === 'date' ? e?.occurred_on ?? '' : '')
  const [dose, setDose] = useState(i?.dose ?? '')
  const [frequency, setFrequency] = useState(i?.frequency ?? '')
  const [text, setText] = useState('')
  const personId = person!.id

  const setStop = (stopped_on: string | null, answer: string) => save(async () => {
    const clash = i!.catalog_id ? await checkOverlap(i!.catalog_id, { started_on: i!.started_on, stopped_on, stop_date_unknown: false }, [i!.id]) : null
    if (clash) return clash
    await answerItem(personId, item, answer, { stopped_on, stop_date_unknown: false })
  })

  if (item.field === 'stop' && i) {
    const last = next?.started_on ?? today()
    return (
      <div className="answer">
        <form className="row" onSubmit={(ev) => {
          ev.preventDefault()
          if (!date || date < i.started_on || date > last) {
            return void save(async () => `Pick a date from ${fmtDate(i.started_on)} to ${fmtDate(last)}.`)
          }
          void setStop(date, `Stopped ${fmtDate(date)}`)
        }}>
          <input type="date" aria-label="Stopped on" min={i.started_on} max={last} value={date} onChange={(ev) => setDate(ev.target.value)} />
          <button className="primary" disabled={busy || !date}>Save stop date</button>
        </form>
        {next
          ? <button type="button" disabled={busy} onClick={() => setStop(next.started_on, `No break before ${fmtDate(next.started_on)}`)}>No break before {fmtDate(next.started_on)}</button>
          : <button type="button" disabled={busy} onClick={() => setStop(null, 'Still taking it')}>Still taking it</button>}
      </div>
    )
  }
  if (item.field === 'dose' && i) {
    return (
      <form className="answer" onSubmit={(ev) => {
        ev.preventDefault()
        const change = { dose: dose.trim(), frequency: frequency.trim() || null }
        void save(() => answerItem(personId, item, doseText(change), change))
      }}>
        <input aria-label="Dose" placeholder="500 mg" value={dose} onChange={(ev) => setDose(ev.target.value)} />
        <input aria-label="How often" placeholder="How often" value={frequency} onChange={(ev) => setFrequency(ev.target.value)} />
        <button className="primary" disabled={busy || !dose.trim() || NO_UNIT.test(dose)}>Save dose</button>
      </form>
    )
  }
  if (item.field === 'date' && e) {
    return (
      <form className="answer" onSubmit={(ev) => {
        ev.preventDefault()
        void save(() => answerItem(personId, item, fmtDate(date), { occurred_on: date }))
      }}>
        <input type="date" aria-label="Date" max={today()} value={date} onChange={(ev) => setDate(ev.target.value)} />
        <button className="primary" disabled={busy || !date || date > today()}>{date === e.occurred_on ? 'Date is right' : 'Save date'}</button>
      </form>
    )
  }
  return (
    <form className="answer" onSubmit={(ev) => { ev.preventDefault(); void save(() => answerItem(personId, item, text.trim())) }}>
      <input className="wide" aria-label="Answer" placeholder={item.kind === 'document' ? 'Where it is, or what happened with it' : 'Your answer'} value={text} onChange={(ev) => setText(ev.target.value)} />
      <button className="primary" disabled={busy || !text.trim()}>Save answer</button>
      {item.kind === 'document' && <Link className="small" to="/import">Import the report</Link>}
    </form>
  )
}

function ItemRow({ item, startOpen, highlight, checked, onCheck, onSaved, onEdit }: {
  item: ReviewItem; startOpen: boolean; highlight: boolean; checked: boolean; onCheck?: () => void
  onSaved: () => Promise<void>; onEdit: () => void
}) {
  const { person } = useApp()
  const [open, setOpen] = useState(startOpen)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save: Save = async (action) => {
    setBusy(true); setErr('')
    try {
      const problem = await action()
      if (problem) setErr(problem)
      else await onSaved()
    } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  return (
    <div className={`review-item ${highlight ? 'on' : ''}`} id={`item-${item.key}`}>
      {onCheck && <input type="checkbox" aria-label={`Select: ${item.question}`} checked={checked} onChange={onCheck} />}
      <div>
        <div className="row between" style={{ gap: 10 }}>
          <b>{item.question}</b>
          {!open && <button type="button" className="link small" onClick={() => setOpen(true)}>Answer</button>}
        </div>
        {item.now && <div className="small">{item.now}</div>}
        {open && <>
          {item.context && <div className="muted small pre" style={{ marginTop: 3 }}>{item.context}</div>}
          <AnswerFields item={item} busy={busy} save={save} />
          <div className="row" style={{ gap: 16 }}>
            <button type="button" className="link small" disabled={busy} onClick={() => save(() => setStatus(person!.id, [item], 'unknowable'))}>Can't be known</button>
            {item.later
              ? <button type="button" className="link small" disabled={busy} onClick={() => save(() => setStatus(person!.id, [item], 'open'))}>Ask again now</button>
              : <button type="button" className="link small" disabled={busy} onClick={() => save(() => setStatus(person!.id, [item], 'later', inDays(LATER_DAYS)))}>Later</button>}
            {(item.intervention || item.event) && <button type="button" className="link small" onClick={onEdit}>Open the full entry</button>}
          </div>
          {err && <div className="err" role="alert">{err}</div>}
        </>}
      </div>
    </div>
  )
}

export function NeedsInputPage() {
  const { person } = useApp()
  const { items, open, done, loaded, failed, refresh } = useReview()
  const [params] = useSearchParams()
  const wanted = params.get('item')
  const [folded, setFolded] = useState<Partial<Record<ReviewGroup | 'later', boolean>>>({})
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<ReviewItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [bulk, setBulk] = useState<{ items: ReviewItem[]; text: string } | null>(null)
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE)

  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, items: open.filter((i) => i.group === g.key) })).filter((g) => g.items.length), [open])
  const later = items.filter((i) => i.later)

  useEffect(() => {
    if (loaded && wanted) document.getElementById(`item-${wanted}`)?.scrollIntoView({ block: 'center' })
  }, [loaded, wanted])

  if (!person) return null
  if (!loaded) return failed ? <div className="err">The list couldn't be loaded. Check your connection and reload the page.</div> : <CardSkeleton rows={6} />

  const isFolded = (key: ReviewGroup | 'later', list: ReviewItem[]) =>
    folded[key] ?? (!list.some((i) => i.key === wanted) && (key === 'later' || (key !== 'first' && list.length > FOLD_OVER)))
  const toggle = (key: string) => setSelected((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n })
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setErr('')
    try { await action(); await refresh() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const markAll = (list: ReviewItem[], status: 'unknowable' | 'later') => run(async () => {
    await setStatus(person.id, list, status, status === 'later' ? inDays(LATER_DAYS) : null)
    setSelected(new Set())
    setBulk({ items: list, text: `${list.length} ${list.length === 1 ? 'item' : 'items'} ${status === 'later' ? `put off until ${fmtDate(inDays(LATER_DAYS))}` : "marked as can't be known"}.` })
  })
  const row = (i: ReviewItem, startOpen: boolean, selectable: boolean) => (
    <ItemRow key={i.key} item={i} startOpen={startOpen || i.key === wanted} highlight={i.key === wanted} checked={selected.has(i.key)}
      onCheck={selectable ? () => toggle(i.key) : undefined} onSaved={refresh} onEdit={() => setEditing(i)} />
  )
  const section = (key: ReviewGroup | 'later', label: string, hint: ReactNode, list: ReviewItem[]) => {
    const fold = isFolded(key, list)
    const picked = list.filter((i) => selected.has(i.key))
    const selectable = key !== 'first' && key !== 'later'
    return (
      <div className="card" key={key}>
        <div className="row between">
          <div>
            <div className="row" style={{ gap: 8 }}><h2 style={{ margin: 0 }}>{label}</h2><span className={`badge num ${key === 'first' ? 'badge-warning' : ''}`}>{list.length}</span></div>
            <div className="muted small">{hint}</div>
          </div>
          <button type="button" className="link small" aria-expanded={!fold} onClick={() => setFolded((f) => ({ ...f, [key]: !fold }))}>{fold ? 'Show' : 'Hide'}</button>
        </div>
        {!fold && <>
          {selectable && list.length > 1 && (
            <div className="row" style={{ gap: 14, marginTop: 12 }}>
              <label className="row small" style={{ gap: 8, margin: 0, cursor: 'pointer' }}>
                <input type="checkbox" checked={picked.length === list.length} onChange={(ev) => setSelected((s) => {
                  const n = new Set(s)
                  for (const i of list) if (ev.target.checked) n.add(i.key); else n.delete(i.key)
                  return n
                })} /> Select all
              </label>
              {picked.length > 0 && <>
                <button type="button" disabled={busy} onClick={() => markAll(picked, 'unknowable')}>Can't be known ({picked.length})</button>
                <button type="button" disabled={busy} onClick={() => markAll(picked, 'later')}>Later ({picked.length})</button>
              </>}
            </div>
          )}
          <div style={{ marginTop: 6 }}>{list.map((i) => row(i, key === 'first', selectable))}</div>
        </>}
      </div>
    )
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Needs input</h1>
          <div className="muted">What is missing or unclear in {person.display_name}'s records. Nothing changes until you answer.</div>
        </div>
      </div>
      {err && <div className="err" role="alert" style={{ marginBottom: 14 }}>{err}</div>}
      {bulk && (
        <div className="ok row between" role="status" style={{ marginBottom: 14 }}>
          <span>{bulk.text}</span>
          <span className="row" style={{ gap: 14 }}>
            <button type="button" className="link small" disabled={busy} onClick={() => run(async () => { await setStatus(person.id, bulk.items, 'open'); setBulk(null) })}>Undo</button>
            <button type="button" className="link small" onClick={() => setBulk(null)}>Close</button>
          </span>
        </div>
      )}
      {open.length === 0 && <div className="card"><h2>Nothing needs your input</h2><p className="muted">New gaps and questions from imports will show up here.</p></div>}
      {groups.map((g) => section(g.key, g.label, g.hint, g.items))}
      {later.length > 0 && section('later', 'Later', `Asked again ${LATER_DAYS} days after you put them off.`, later)}
      {done.length > 0 && (
        <div className="card">
          <h2>Answered</h2>
          {done.slice(0, doneLimit).map((r) => (
            <div className="feed-item" key={r.id}>
              <div className="muted small">{fmtDate(r.updated_at)}</div>
              <div className="row between">
                <div><div>{r.question}</div><div className="muted small">{r.status === 'unknowable' ? "Can't be known" : r.answer}</div></div>
                <button type="button" className="link small" disabled={busy} onClick={() => run(() => undoItem(r.id))}>Undo</button>
              </div>
            </div>
          ))}
          {done.length > doneLimit && <button type="button" style={{ marginTop: 12 }} onClick={() => setDoneLimit((n) => n + DONE_PAGE)}>Show more ({done.length - doneLimit})</button>}
        </div>
      )}
      {editing?.intervention && <InterventionForm item={editing.intervention} onClose={() => setEditing(null)} onSaved={refresh} />}
      {editing?.event && !editing.intervention && <EventForm event={editing.event} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
  )
}
