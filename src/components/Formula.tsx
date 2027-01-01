import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Camera, ExternalLink, Globe, X } from 'lucide-react'
import { fmtDate, today } from '../lib/app'
import { barcodeOf, fetchLabel, searchLabels, servingChoices, toFormula, type LabelResults, type RawLabel } from '../lib/dsld'
import { amountText, compareLabels, countOf, dailyTotals, editRow, fmtAmount, labelAge, labelUrl, SECTIONS, servingsPerDay, withRead, type Formula, type Ingredient } from '../lib/formula'
import { MAX_PHOTOS, readLabelPhotos, readMakerPage } from '../lib/labelReader'
import { supabase } from '../lib/supabase'
import type { Intervention } from '../lib/types'

const SHORT = 8
const UNITS = ['mcg', 'mg', 'g', 'IU', 'mcg DFE', 'mcg RAE', 'mg NE', 'mL']

type OnPick = (f: Formula, suggested: number) => void

/** The newest version of this label that someone corrected to match a bottle, so it only has to be done once. */
async function savedCorrection(labelId: string): Promise<Formula | null> {
  const { data } = await supabase.from('intervention_catalog').select('formula').eq('formula->>label_id', labelId)
  return ((data ?? []) as { formula: Formula }[]).map((r) => r.formula).filter((f) => f.edited || f.source !== 'dsld')
    .sort((a, b) => b.confirmed_on.localeCompare(a.confirmed_on))[0] ?? null
}

/** Takes or picks photos of the Supplement Facts panel and hands over what they say. */
export function PhotoButton({ label, onRead }: { label: string; onRead: OnPick }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const read = async (files: File[]) => {
    if (!files.length) return
    setBusy(true); setErr('')
    try { const { formula, suggested } = await readLabelPhotos(files); onRead(formula, suggested) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div style={{ margin: '10px 0' }}>
      <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Label photos"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void read(files) }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()}><Camera size={14} /> {busy ? 'Reading the label…' : label}</button>
      <div className="muted xs" style={{ marginTop: 4 }}>{busy ? 'This can take up to a minute.' : `Fill the frame with the Supplement Facts panel. Up to ${MAX_PHOTOS} photos if it wraps around the bottle.`}</div>
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  )
}

/** Has the maker's own product page found and read, for products or formulas the label database doesn't have. */
export function MakerButton({ label, product, known, onRead }: { label: string; product: string; known?: Formula; onRead: OnPick }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const open = useRef(true) // so an answer that arrives after the product was changed isn't used
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  const read = async () => {
    setBusy(true); setErr('')
    try {
      const { formula, suggested } = await readMakerPage(product, known ?? null)
      if (open.current) onRead(formula, suggested)
    } catch (e) { if (open.current) setErr((e as Error).message) } finally { if (open.current) setBusy(false) }
  }
  return (
    <div style={{ margin: '10px 0' }}>
      <button type="button" disabled={busy} onClick={() => void read()}><Globe size={14} /> {busy ? "Reading the maker's website…" : label}</button>
      <div className="muted xs" style={{ marginTop: 4 }}>{busy ? 'This can take a few minutes.' : "AI finds the product on the maker's own website and copies its amounts for you to check."}</div>
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  )
}

/** A saved label beside a newly read one, showing what differs. */
function LabelCompare({ saved, read, useLabel, onUse, onKeep }: { saved: Formula; read: Formula; useLabel: string; onUse: () => void; onKeep: () => void }) {
  const { changes, same, rescaled, servingDiffers } = compareLabels(saved, read)
  const from = read.source === 'photo' ? 'Your photo' : "Maker's website"
  return (
    <div className="label-compare" role="region" aria-label="Label comparison">
      <p className="small" style={{ margin: '0 0 8px' }}>
        <b>{changes.length || servingDiffers ? `${from} differs from these amounts.` : `${from} gives the same amounts.`}</b>{' '}
        {same > 0 && changes.length > 0 && `${same} other ${same === 1 ? 'ingredient is' : 'ingredients are'} the same. `}<LabelLink f={read} />
      </p>
      {read.source === 'maker' && read.name && read.name.toLowerCase() !== saved.name.toLowerCase() && <p className="small" style={{ margin: '0 0 8px' }}>The page calls it <b>{read.name}</b>. Make sure that is the same product.</p>}
      {servingDiffers && <p className="old-label small"><AlertTriangle size={14} /><span>One serving was {servingText(saved)} and is now {servingText(read)}, so the amounts below aren't for the same quantity.</span></p>}
      {rescaled && <p className="muted small" style={{ margin: '0 0 8px' }}>One serving was {servingText(saved)} and is now {servingText(read)}. Both columns show amounts for {servingText(read)}.</p>}
      {changes.length > 0 && <div className="formula-check"><table>
        <thead><tr><th>Ingredient</th><th>You have</th><th>{from}</th></tr></thead>
        <tbody>{changes.map((c) => (
          <tr key={c.name}><td>{c.name}{c.kind === 'units' && <div className="muted xs">Units can't be compared</div>}</td>
            <td className="num">{c.before ?? <span className="muted">Not listed</span>}</td><td className="num"><b>{c.after ?? 'Not listed'}</b></td></tr>
        ))}</tbody>
      </table></div>}
      <div className="row" style={{ marginTop: 10 }}>
        {(changes.length > 0 || servingDiffers) && <button type="button" className="primary" onClick={onUse}>{useLabel}</button>}
        <button type="button" onClick={onKeep}>{changes.length || servingDiffers ? 'Keep the amounts I have' : 'Close'}</button>
      </div>
    </div>
  )
}

/** Matches from the NIH label database for what is typed, a moment after typing stops. */
export function LabelSearch({ query, onPick }: { query: string; onPick: OnPick }) {
  const q = query.trim()
  const [found, setFound] = useState<LabelResults & { q: string; err: string }>({ q: '', matches: [], brandOnly: null, err: '' })
  const [limit, setLimit] = useState(SHORT)
  const [opening, setOpening] = useState('')
  const [openErr, setOpenErr] = useState('')
  const [choose, setChoose] = useState<RawLabel | null>(null) // a label with more than one serving size
  const ready = q.length >= 3

  useEffect(() => {
    setLimit(SHORT); setOpenErr(''); setChoose(null)
    if (!ready) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      searchLabels(q, stop.signal).then((r) => setFound({ q, ...r, err: '' }))
        .catch(() => { if (!stop.signal.aborted) setFound({ q, matches: [], brandOnly: null, err: "Couldn't reach the NIH label database. Try again in a moment." }) })
    }, 350)
    return () => { clearTimeout(timer); stop.abort() }
  }, [q, ready])

  const take = (label: RawLabel, order: number) => { const { formula, suggested } = toFormula(label, order); onPick(formula, suggested) }
  const open = async (id: string) => {
    setOpening(id); setOpenErr('')
    try {
      const [label, saved] = await Promise.all([fetchLabel(id), savedCorrection(id)])
      if (saved) return onPick(saved, saved.serving.quantity)
      if ((label.servingSizes?.length ?? 0) > 1) setChoose(label)
      else take(label, label.servingSizes?.[0]?.order ?? 1)
    } catch { setOpenErr("Couldn't open that label. Try again in a moment.") } finally { setOpening('') }
  }

  const pickRead: OnPick = (f, n) => onPick({ ...f, name: f.name || q }, n)
  const photo = <PhotoButton label="Read a photo of the label" onRead={pickRead} />
  if (!ready) return photo
  if (choose) return (
    <div style={{ marginTop: 12 }}>
      <div className="muted xs">{choose.fullName} lists more than one serving. Which one applies?</div>
      <div className="picklist">{servingChoices(choose).map((s) => <button type="button" key={s.order} onClick={() => take(choose, s.order)}>{s.text}</button>)}</div>
    </div>
  )
  const { matches, brandOnly, err } = found
  return (
    <div style={{ marginTop: 12 }}>
      <div className="muted xs">From the NIH supplement label database{found.q === q && matches[0]?.close ? '. Nothing matches every word, so these are the closest names' : ''}</div>
      {found.q === q && brandOnly && <p className="small" role="status" style={{ margin: '6px 0' }}>These are only some of the {brandOnly} products. To find yours, add a word from its name.</p>}
      {(err || openErr) && <div className="err" role="alert">{err || openErr}</div>}
      {found.q !== q ? <p className="muted small" role="status">Searching…</p> : !err && matches.length === 0 ? (
        <p className="muted small">{barcodeOf(q) ? 'No label has that barcode. Try the product name.' : 'No label found. Try the brand and the main words of the name.'}</p>
      ) : matches.length > 0 && (
        <div className="picklist">
          {matches.slice(0, limit).map((m) => (
            <button type="button" key={m.id} disabled={!!opening} onClick={() => void open(m.id)}>
              <span><b>{m.name}</b> <span className="muted small">{m.brand}</span>
                <span className="muted xs" style={{ display: 'block' }}>{[m.size, m.year && `label from ${m.year}`].filter(Boolean).join(' · ')}</span></span>
              {opening === m.id ? <span className="muted xs">Opening…</span> : m.offMarket && <span className="badge">Off market, per NIH</span>}
            </button>
          ))}
          {matches.length > limit && <button type="button" className="muted small" onClick={() => setLimit((n) => n + SHORT * 2)}>Show more</button>}
        </div>
      )}
      {found.q === q && !brandOnly && <MakerButton key={q} label="Not listed? Read the maker's website" product={q} onRead={pickRead} />}
      {photo}
    </div>
  )
}

const indent = (i: Ingredient) => ({ paddingLeft: 12 + i.depth * 16 })
const Name = ({ i }: { i: Ingredient }) => (
  <>{i.name}{(i.form || i.note) && <div className="muted xs">{[i.form, i.note].filter(Boolean).join(' · ')}</div>}</>
)
const servingText = (f: Formula) => f.serving.unit === 'serving' ? f.serving.note ?? 'not described on the label' : `${countOf(f.serving.quantity, f.serving.unit)}${f.serving.note ? ` (${f.serving.note})` : ''}`
const LabelLink = ({ f }: { f: Formula }) => f.source === 'maker' && f.page_url ? (
  <a href={f.page_url} target="_blank" rel="noreferrer">See the maker's page <ExternalLink size={11} /></a>
) : f.label_id && (
  <a href={labelUrl(f.label_id)} target="_blank" rel="noreferrer">See the NIH label <ExternalLink size={11} /></a>
)

/**
 * The label's amounts, open to correct so they match the bottle. With `onUpdate` they are already saved, so newly read amounts
 * are handed to it as a new version of the label instead of a correction.
 */
export function FormulaCheck({ formula, onChange, onUpdate }: { formula: Formula; onChange: (f: Formula) => void; onUpdate?: (f: Formula) => void }) {
  const [read, setRead] = useState<Formula | null>(null)
  const rows = formula.ingredients
  const change = (ingredients: Ingredient[]) => onChange({ ...formula, ingredients, edited: true, confirmed_on: today() })
  const set = (n: number, part: Partial<Ingredient>) => change(editRow(rows, n, part))
  const years = labelAge(formula, today())
  const product = [formula.brand, formula.name].filter(Boolean).join(' ')
  const add = () => change([...rows, { name: '', group: '', category: 'other', form: null, note: null, amount: null, unit: 'mg', below: false, depth: 0 }])
  return (
    <div className="field">
      <p className="small" style={{ margin: '0 0 8px' }}>
        Check this against your bottle and fix anything that differs. Amounts are for one serving, {servingText(formula)}.{' '}
        {formula.source === 'photo' ? <span className="muted">Read from your photo. </span>
          : formula.source === 'maker' ? <span className="muted">Read from the maker's website by AI. </span>
          : formula.label_date && <span className="muted">Label added {fmtDate(formula.label_date)}{formula.off_market ? ', marked off market by NIH' : ''}. </span>}<LabelLink f={formula} />
      </p>
      {formula.edited ? <p className="muted small" style={{ margin: '0 0 8px' }}>Includes corrections made to match a bottle.</p> : years && (
        <p className="old-label small"><AlertTriangle size={14} /><span>This label is {years} years old and the formula may have changed. Check every amount against your bottle.</span></p>
      )}
      {read ? (
        <LabelCompare saved={formula} read={read} useLabel={onUpdate ? 'Update label' : 'Use the new amounts'} onKeep={() => setRead(null)}
          onUse={() => { (onUpdate ?? onChange)(withRead(formula, read)); setRead(null) }} />
      ) : <>
        {(onUpdate || formula.source === 'dsld') && <MakerButton key={product} label="Compare with the maker's website" product={product} known={formula} onRead={setRead} />}
        {(onUpdate || formula.source !== 'photo') && <PhotoButton label={onUpdate ? 'Compare with a photo of your bottle' : 'Fill in from a photo of your bottle'}
          onRead={(f) => onUpdate ? setRead(f) : onChange(withRead(formula, f))} />}
      </>}
      <datalist id="amount-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="formula-check"><table>
        <thead><tr><th>Ingredient</th><th>Amount</th><th>Unit</th><th /></tr></thead>
        <tbody>{rows.map((i, n) => (
          <tr key={n}>
            <td style={indent(i)}>{i.group ? <Name i={i} /> : <input aria-label="Ingredient" autoFocus value={i.name} onChange={(e) => set(n, { name: e.target.value })} />}</td>
            <td><input aria-label={`Amount of ${i.name}`} type="number" min="0" step="any" value={i.amount ?? ''} placeholder="Not given"
              onChange={(e) => set(n, { amount: e.target.value === '' ? null : Number(e.target.value), below: false, unit: i.unit ?? 'mg' })} />{i.below && <div className="muted xs">less than</div>}</td>
            <td><input aria-label={`Unit of ${i.name}`} list="amount-units" value={i.unit ?? ''} onChange={(e) => set(n, { unit: e.target.value || null })} /></td>
            <td><button type="button" className="icon-btn" aria-label={`Remove ${i.name || 'row'}`} onClick={() => change(rows.filter((_, x) => x !== n))}><X size={13} /></button></td>
          </tr>
        ))}</tbody>
      </table></div>
      {rows.length === 0 && <p className="muted small">This label has no ingredients listed.</p>}
      <button type="button" className="link small" style={{ marginTop: 8 }} onClick={add}>Add an ingredient</button>
      {formula.other && <p className="muted xs" style={{ margin: '8px 0 0' }}>Other ingredients: {formula.other}</p>}
    </div>
  )
}

export function DailyCount({ formula, value, onChange }: { formula: Formula; value: number | null; onChange: (n: number | null) => void }) {
  const servings = value ? servingsPerDay(formula, value) : null
  return (
    <div className="field">
      <label htmlFor="per-day">How many {countOf(2, formula.serving.unit).replace(/^2 /, '')} a day?</label>
      <input id="per-day" type="number" min="0" step="any" style={{ maxWidth: 140 }} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value) > 0 ? Number(e.target.value) : null)} />
      <div className="muted xs" style={{ marginTop: 4 }}>
        {servings ? `${fmtAmount(servings)} ${servings === 1 ? 'serving' : 'servings'} a day. ` : ''}One serving is {servingText(formula)}. For every other day, enter half.
      </div>
    </div>
  )
}

/** A saved formula, closed until clicked. With a daily count it shows amounts per day, otherwise per serving. */
export function IngredientList({ formula, perDay }: { formula: Formula; perDay?: number | null }) {
  const times = perDay ? servingsPerDay(formula, perDay) : 1
  return (
    <details className="ingredients small">
      <summary>{formula.ingredients.length} {formula.ingredients.length === 1 ? 'ingredient' : 'ingredients'}</summary>
      <table>
        <thead><tr><th>Ingredient</th><th>{perDay ? 'Per day' : 'Per serving'}</th></tr></thead>
        <tbody>{formula.ingredients.map((i, n) => (
          <tr key={n}><td style={indent(i)}><Name i={i} /></td><td className="num">{amountText(i, times) ?? <span className="muted">Not given</span>}</td></tr>
        ))}</tbody>
      </table>
      <p className="muted xs">{formula.brand ? `${formula.brand} ` : ''}{formula.name}. Confirmed {fmtDate(formula.confirmed_on)}{formula.source === 'photo' ? ' from a photo of the bottle' : formula.source === 'maker' ? " from the maker's website" : ''}{formula.edited ? ', with changes to match the bottle' : ''}. <LabelLink f={formula} /></p>
    </details>
  )
}

/** Every nutrient added up across what is taken now. */
export function DailyTotals({ current }: { current: Intervention[] }) {
  const counted = current.filter((p) => p.formula && p.units_per_day)
  if (!current.some((p) => p.formula)) return null
  const totals = dailyTotals(counted)
  const left = current.length - counted.length
  return (
    <div className="card">
      <h2 style={{ margin: '0 0 4px' }}>Daily totals</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        From the {counted.length} of {current.length} taken now that have ingredients and a daily count.{left > 0 && ` The other ${left} ${left === 1 ? "isn't" : "aren't"} included.`}{' '}
        Amounts the labels don't give, such as inside a blend, can't be counted.
      </p>
      {SECTIONS.map((section) => {
        const rows = totals.filter((t) => t.section === section)
        return rows.length > 0 && (
          <div className="scroll" key={section}><table className="stack">
            <thead><tr><th style={{ width: '34%' }}>{section}</th><th style={{ width: '20%' }}>A day</th><th>From</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.key}><td><b>{t.nutrient}</b></td><td className="num">{t.text}</td>
                <td className="muted small">{t.from.map((s) => t.from.length > 1 ? `${s.name} ${s.text}` : s.name).join(', ')}</td></tr>
            ))}</tbody>
          </table></div>
        )
      })}
    </div>
  )
}
