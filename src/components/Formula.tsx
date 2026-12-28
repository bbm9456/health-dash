import { useEffect, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { fmtDate, today } from '../lib/app'
import { barcodeOf, fetchLabel, searchLabels, servingChoices, toFormula, type LabelMatch, type RawLabel } from '../lib/dsld'
import { amountText, countOf, dailyTotals, fmtAmount, labelUrl, SECTIONS, servingsPerDay, type Formula, type Ingredient } from '../lib/formula'
import type { Intervention } from '../lib/types'

const SHORT = 8
const UNITS = ['mcg', 'mg', 'g', 'IU', 'mcg DFE', 'mcg RAE', 'mg NE', 'mL']

/** Matches from the NIH label database for what is typed, a moment after typing stops. */
export function LabelSearch({ query, onPick }: { query: string; onPick: (f: Formula, suggested: number) => void }) {
  const q = query.trim()
  const [found, setFound] = useState<{ q: string; matches: LabelMatch[]; err: string }>({ q: '', matches: [], err: '' })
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
      searchLabels(q, stop.signal).then((matches) => setFound({ q, matches, err: '' }))
        .catch(() => { if (!stop.signal.aborted) setFound({ q, matches: [], err: "Couldn't reach the NIH label database. Try again in a moment." }) })
    }, 350)
    return () => { clearTimeout(timer); stop.abort() }
  }, [q, ready])

  const use = (label: RawLabel, order: number) => { const { formula, suggested } = toFormula(label, order); onPick(formula, suggested) }
  const open = async (id: string) => {
    setOpening(id); setOpenErr('')
    try {
      const label = await fetchLabel(id)
      if ((label.servingSizes?.length ?? 0) > 1) setChoose(label)
      else use(label, label.servingSizes?.[0]?.order ?? 1)
    } catch { setOpenErr("Couldn't open that label. Try again in a moment.") } finally { setOpening('') }
  }

  if (!ready) return null
  if (choose) return (
    <div style={{ marginTop: 12 }}>
      <div className="muted xs">{choose.fullName} lists more than one serving. Which one applies?</div>
      <div className="picklist">{servingChoices(choose).map((s) => <button type="button" key={s.order} onClick={() => use(choose, s.order)}>{s.text}</button>)}</div>
    </div>
  )
  const { matches, err } = found
  return (
    <div style={{ marginTop: 12 }}>
      <div className="muted xs">From the NIH supplement label database</div>
      {(err || openErr) && <div className="err" role="alert">{err || openErr}</div>}
      {found.q !== q ? <p className="muted small" role="status">Searching…</p> : !err && matches.length === 0 ? (
        <p className="muted small">{barcodeOf(q) ? 'No label has that barcode. Try the product name.' : 'No label found. Try the brand and the main words of the name.'}</p>
      ) : matches.length > 0 && (
        <div className="picklist">
          {matches.slice(0, limit).map((m) => (
            <button type="button" key={m.id} disabled={!!opening} onClick={() => void open(m.id)}>
              <span><b>{m.name}</b> <span className="muted small">{m.brand}</span>
                <span className="muted xs" style={{ display: 'block' }}>{[m.size, m.year && `label from ${m.year}`].filter(Boolean).join(' · ')}</span></span>
              {opening === m.id ? <span className="muted xs">Opening…</span> : m.offMarket && <span className="badge">No longer sold</span>}
            </button>
          ))}
          {matches.length > limit && <button type="button" className="muted small" onClick={() => setLimit((n) => n + SHORT * 2)}>Show more</button>}
        </div>
      )}
    </div>
  )
}

const indent = (i: Ingredient) => ({ paddingLeft: 12 + i.depth * 16 })
const Name = ({ i }: { i: Ingredient }) => (
  <>{i.name}{(i.form || i.note) && <div className="muted xs">{[i.form, i.note].filter(Boolean).join(' · ')}</div>}</>
)
const servingText = (f: Formula) => f.serving.unit === 'serving' ? f.serving.note ?? 'not described on the label' : `${countOf(f.serving.quantity, f.serving.unit)}${f.serving.note ? ` (${f.serving.note})` : ''}`
const LabelLink = ({ f }: { f: Formula }) => (
  <a href={labelUrl(f)} target="_blank" rel="noreferrer">See the label <ExternalLink size={11} /></a>
)

/** The label's amounts, open to correct so they match the bottle. */
export function FormulaCheck({ formula, onChange }: { formula: Formula; onChange: (f: Formula) => void }) {
  const rows = formula.ingredients
  const change = (ingredients: Ingredient[]) => onChange({ ...formula, ingredients, edited: true, confirmed_on: today() })
  const set = (n: number, part: Partial<Ingredient>) => change(rows.map((r, i) => i === n ? { ...r, ...part } : r))
  const add = () => change([...rows, { name: '', group: '', category: 'other', form: null, note: null, amount: null, unit: 'mg', below: false, depth: 0 }])
  return (
    <div className="field">
      <p className="small" style={{ margin: '0 0 8px' }}>
        Check this against your bottle and fix anything that differs. Amounts are for one serving, {servingText(formula)}.{' '}
        {formula.label_date && <span className="muted">Label added {fmtDate(formula.label_date)}{formula.off_market ? ', no longer sold' : ''}. </span>}<LabelLink f={formula} />
      </p>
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
      <p className="muted xs">{formula.brand ? `${formula.brand} ` : ''}{formula.name}. Confirmed {fmtDate(formula.confirmed_on)}{formula.edited ? ', with changes to match the bottle' : ''}. <LabelLink f={formula} /></p>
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
