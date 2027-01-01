import type { Intervention } from './types.ts'

export interface Ingredient {
  name: string
  group: string            // the label database's common name, used to add up the same nutrient across products
  category: string
  form: string | null      // "Methylcobalamin"
  note: string | null
  amount: number | null    // per serving; null when the label gives no amount
  unit: string | null
  below: boolean           // printed as "less than" the amount
  depth: number            // above 0 when it is listed as part of the row before it
}
/** What is in a supplement, as confirmed against the bottle. Saved on each period it was taken. */
export interface Formula {
  source: 'dsld' | 'photo' | 'maker' // where the amounts came from: the label database, a photo of the bottle, or the maker's website
  page_url?: string | null  // the maker's page they were read from
  label_id: string | null   // the database label it started from
  label_date: string | null // when the label was added to the database
  off_market: boolean
  name: string
  brand: string | null
  upc: string | null
  serving: { quantity: number; unit: string; note: string | null }
  ingredients: Ingredient[]
  other: string | null
  edited: boolean           // changed by hand to match the bottle
  confirmed_on: string
}

/** The formula as it is saved: rows left without a name are dropped. */
export const confirmed = (f: Formula): Formula => ({ ...f, ingredients: f.ingredients.filter((i) => i.name.trim()) })

export const labelUrl = (id: string) => `https://dsld.od.nih.gov/label/${id}`

const OLD_YEARS = 2
/** How many full years ago the label was added to the database, once that is long enough for the formula to have changed. */
export function labelAge(f: Formula, now: string): number | null {
  if (f.source !== 'dsld' || !f.label_date) return null
  const years = Number(now.slice(0, 4)) - Number(f.label_date.slice(0, 4)) - (now.slice(5, 10) < f.label_date.slice(5, 10) ? 1 : 0)
  return years >= OLD_YEARS ? years : null
}

/**
 * Changes one row. When a row's amount is the sum of the rows under it (total vitamin K over K1 and K2), correcting one of
 * those corrects the total too.
 */
export function editRow(rows: Ingredient[], n: number, part: Partial<Ingredient>): Ingredient[] {
  const out = rows.map((r, i) => i === n ? { ...r, ...part } : r)
  const { depth } = rows[n]
  let top = n - 1
  while (top >= 0 && rows[top].depth >= depth) top--
  if (top < 0 || part.amount == null) return out
  const parent = rows[top]
  const sum = (list: Ingredient[]) => {
    let total = 0
    for (let i = top + 1; i < list.length && list[i].depth > parent.depth; i++) {
      if (list[i].depth !== depth) continue
      if (list[i].unit !== parent.unit || list[i].amount == null) return null
      total += list[i].amount!
    }
    return total
  }
  const before = sum(rows), after = sum(out)
  if (parent.amount && before != null && after != null && Math.abs(before - parent.amount) < 1e-6 * parent.amount) out[top] = { ...parent, amount: Number(after.toFixed(6)) }
  return out
}

/**
 * Puts newly read amounts in place of a formula's, which stays the same product and keeps the label it started from.
 */
export const withRead = (f: Formula, read: Formula): Formula => ({
  ...f, source: read.source, page_url: read.page_url, serving: read.serving, ingredients: read.ingredients, other: read.other ?? f.other,
  edited: false, confirmed_on: read.confirmed_on,
})

/** 1125 as "1,125", 0.3333 as "0.333", 10000000000 (common for probiotics) as "10 billion" */
export const fmtAmount = (n: number): string => n >= 1e9 ? `${fmtAmount(n / 1e9)} billion` : n >= 1e6 ? `${fmtAmount(n / 1e6)} million` : n.toLocaleString('en-US', n >= 100 ? { maximumFractionDigits: 1 } : { maximumSignificantDigits: 3 })
export const countOf = (n: number, unit: string) =>
  `${fmtAmount(n)} ${n === 1 ? unit : /[^aeiou]y$/.test(unit) ? `${unit.slice(0, -1)}ies` : `${unit}s`}`
export const amountText = (i: Pick<Ingredient, 'amount' | 'unit' | 'below'>, times = 1) =>
  i.amount == null ? null : `${i.below ? '<' : ''}${fmtAmount(i.amount * times)}${i.unit ? ` ${i.unit}` : ''}`

/** How many servings a day a number of capsules, tablets and so on comes to. */
export const servingsPerDay = (f: Formula, unitsPerDay: number) => unitsPerDay / f.serving.quantity

/** The dose wording saved with a period, so the timeline and AI tools read it like any other dose. */
export const doseFor = (f: Formula, unitsPerDay: number) =>
  ({ dose: countOf(unitsPerDay, f.serving.unit), frequency: Number.isInteger(unitsPerDay) ? 'daily' : 'daily on average' })

/**
 * The dose wording after the daily count changes. Wording the person typed ("5000 IU") is kept, because only
 * they know how it relates to the count.
 */
export function redose(f: Formula, before: number | null, after: number, now: { dose: string; frequency: string }) {
  const auto = before == null ? null : doseFor(f, before)
  const untouched = (!now.dose && !now.frequency) || (now.dose === auto?.dose && now.frequency === auto.frequency)
  return untouched ? doseFor(f, after) : now
}

// ---------- totals ----------

// The database has used several common names for the same vitamin over the years.
const VITAMINS: [RegExp, string][] = [
  [/^vitamin a\b/, 'Vitamin A'], [/^(vitamin b1\b|thiamin)/, 'Thiamin (B1)'], [/^(vitamin b2\b|riboflavin)/, 'Riboflavin (B2)'],
  [/^(vitamin b3\b|niacin)/, 'Niacin (B3)'], [/^(vitamin b5\b|pantothenic)/, 'Pantothenic acid (B5)'], [/^vitamin b6\b/, 'Vitamin B6'],
  [/^(vitamin b7\b|biotin)/, 'Biotin (B7)'], [/^(vitamin b9\b|folate|folic)/, 'Folate (B9)'], [/^vitamin b12\b/, 'Vitamin B12'],
  [/^vitamin c\b/, 'Vitamin C'], [/^vitamin d\b/, 'Vitamin D'], [/^vitamin e\b/, 'Vitamin E'], [/^vitamin k\b/, 'Vitamin K'],
]
const MINERAL = /^(boron|calcium|chloride|chromium|copper|iodine|iron|magnesium|manganese|molybdenum|phosphorus|potassium|selenium|sodium|vanadium|zinc)\b/i
export function nutrientName(i: Pick<Ingredient, 'name' | 'group'>) {
  const group = (i.group || i.name).trim().replace(/ \(unspecified\)$/i, '')
  return VITAMINS.find(([re]) => re.test(group.toLowerCase()))?.[1] ?? group.charAt(0).toUpperCase() + group.slice(1)
}
/** Rows a person typed in have no category of their own. */
const categoryOf = (i: Ingredient, nutrient: string) => VITAMINS.some(([, name]) => name === nutrient) ? 'vitamin' : MINERAL.test(nutrient) ? 'mineral' : i.category

const MASS: Record<string, number> = { mcg: 1, mg: 1000, g: 1_000_000 }
/**
 * Puts an amount in a unit it can be added in. IU is only converted for vitamin D, where it is a fixed amount; for vitamins A and E
 * it depends on the form. Folate in DFE is not the same as plain mcg, so it is counted apart.
 */
function comparable(nutrient: string, amount: number, unit: string): { amount: number; unit: string; shown: string } {
  const plain = unit.replace(/ (RAE|NE)$/, '')
  if (plain in MASS) return { amount: amount * MASS[plain], unit: 'mcg', shown: plain }
  if (unit === 'mg DFE') return { amount: amount * 1000, unit: 'mcg DFE', shown: 'mcg DFE' }
  if (unit === 'IU' && nutrient === 'Vitamin D') return { amount: amount / 40, unit: 'mcg', shown: 'mcg' }
  return { amount, unit, shown: unit }
}
const readable = (amount: number, shown: string) => `${fmtAmount(amount / (MASS[shown] ?? 1))} ${shown}`

const isFoodFact = (i: Ingredient) => /^(calories|cholesterol)/i.test(i.group) || /\bfat\b/i.test(i.group)

/** `amount` is in `unit`, the one it is added up in; `shown` is the unit the label uses. */
interface Amount { nutrient: string; category: string; amount: number; unit: string; shown: string; below: boolean }
/**
 * One amount per nutrient and unit in a serving. A row listed under another is part of it, so it only counts when the row
 * above doesn't already cover that nutrient, and of several such rows for one nutrient only the largest (the "total" line) counts.
 */
export function servingAmounts(f: Formula): Amount[] {
  const blocks: Ingredient[][] = []
  for (const i of f.ingredients) {
    if (i.depth === 0 || !blocks.length) blocks.push([i])
    else blocks.at(-1)!.push(i)
  }
  const out = new Map<string, Amount>()
  for (const block of blocks) {
    const mine = new Map<string, Amount>()
    const covered = new Set<string>()
    block.forEach((i, n) => {
      if (!i.amount || !i.unit || isFoodFact(i)) return
      const nutrient = nutrientName(i)
      if (n === 0) covered.add(nutrient)
      else if (covered.has(nutrient)) return
      const c = comparable(nutrient, i.amount, i.unit)
      const key = `${nutrient}|${c.unit}`
      if ((mine.get(key)?.amount ?? 0) < c.amount) mine.set(key, { nutrient, category: categoryOf(i, nutrient), below: i.below, ...c })
    })
    for (const [key, a] of mine) {
      const seen = out.get(key)
      out.set(key, seen ? { ...seen, amount: seen.amount + a.amount, below: seen.below || a.below } : a)
    }
  }
  return [...out.values()]
}

export interface NutrientTotal { key: string; nutrient: string; section: string; text: string; from: { id: string; name: string; text: string }[] }
export const SECTIONS = ['Vitamins', 'Minerals', 'Everything else']
const sectionOf = (category: string) => category === 'vitamin' ? SECTIONS[0] : category === 'mineral' ? SECTIONS[1] : SECTIONS[2]

/** What a day's supplements add up to. Amounts that can't be converted into each other get a line each. */
export function dailyTotals(periods: Intervention[]): NutrientTotal[] {
  const by = new Map<string, Amount & { from: { id: string; name: string; amount: number; below: boolean }[] }>()
  for (const p of periods) {
    if (!p.formula || !p.units_per_day) continue
    const times = servingsPerDay(p.formula, Number(p.units_per_day))
    for (const a of servingAmounts(p.formula)) {
      const key = `${a.nutrient}|${a.unit}`
      const t = by.get(key) ?? { ...a, amount: 0, below: false, from: [] }
      t.amount += a.amount * times
      t.below ||= a.below
      t.from.push({ id: p.id, name: p.name, amount: a.amount * times, below: a.below })
      by.set(key, t)
    }
  }
  const show = (amount: number, shown: string, below: boolean) => `${below ? 'up to ' : ''}${readable(amount, shown)}`
  return [...by].map(([key, t]) => ({
    key, nutrient: t.nutrient, section: sectionOf(t.category), text: show(t.amount, t.shown, t.below),
    from: t.from.sort((a, b) => b.amount - a.amount).map((s) => ({ id: s.id, name: s.name, text: show(s.amount, t.shown, s.below) })),
  })).sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || a.nutrient.localeCompare(b.nutrient, 'en', { numeric: true }))
}

// ---------- comparing two labels ----------

export interface LabelChange { name: string; before: string | null; after: string | null; kind: 'changed' | 'added' | 'removed' | 'units' /* can't be compared */ }
export interface LabelDiff { changes: LabelChange[]; same: number; rescaled: boolean; servingDiffers: boolean }

interface Side { name: string; amounts: Amount[] }
const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
function sideOf(f: Formula): Map<string, Side> {
  const out = new Map<string, Side>()
  for (const a of servingAmounts(f)) {
    const side = out.get(keyOf(a.nutrient)) ?? { name: a.nutrient, amounts: [] }
    side.amounts.push(a)
    out.set(keyOf(a.nutrient), side)
  }
  // Ingredients without an amount, such as those inside a blend, still count as listed.
  for (const i of f.ingredients) {
    const name = nutrientName(i)
    if (i.name.trim() && !isFoodFact(i) && !out.has(keyOf(name))) out.set(keyOf(name), { name, amounts: [] })
  }
  return out
}
const near = (a: number, b: number) => Math.abs(a - b) <= 0.005 * Math.max(a, b)

/**
 * What differs between a saved label and a newly read one, nutrient by nutrient. If the serving size changed from 2 capsules to 1,
 * the saved amounts are put in terms of the new serving first, so that only real changes show.
 */
export function compareLabels(saved: Formula, read: Formula): LabelDiff {
  const servingDiffers = saved.serving.unit !== read.serving.unit || (saved.serving.unit === 'serving' && (saved.serving.note ?? '') !== (read.serving.note ?? ''))
  const times = servingDiffers ? 1 : read.serving.quantity / saved.serving.quantity
  const a = sideOf(saved), b = sideOf(read)
  const show = (s: Side, by: number) => s.amounts.length
    ? s.amounts.map((x) => `${x.below ? '<' : ''}${readable(x.amount * by, x.shown)}`).join(' + ') : 'Listed without an amount'
  const changes: LabelChange[] = []
  let same = 0
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key), y = b.get(key)
    const row = { name: (y ?? x)!.name, before: x ? show(x, times) : null, after: y ? show(y, 1) : null }
    if (!x || !y) { changes.push({ ...row, kind: x ? 'removed' : 'added' }); continue }
    const units = (s: Side) => s.amounts.map((m) => m.unit).sort().join()
    if (x.amounts.length && y.amounts.length && units(x) !== units(y)) changes.push({ ...row, kind: 'units' })
    else if (x.amounts.length === y.amounts.length && x.amounts.every((m) => { const o = y.amounts.find((n) => n.unit === m.unit)!; return near(m.amount * times, o.amount) && m.below === o.below })) same++
    else changes.push({ ...row, kind: 'changed' })
  }
  // A total can stay the same while its parts move, such as K1 and K2 within vitamin K.
  const parts = (f: Formula) => new Map(f.ingredients.filter((i) => i.depth > 0 && i.amount != null && i.unit).map((i) => [keyOf(i.name), i]))
  const before = parts(saved)
  for (const [key, i] of parts(read)) {
    const old = before.get(key)
    if (!old || changes.some((c) => keyOf(c.name) === key || keyOf(c.name) === keyOf(nutrientName(i)))) continue
    const x = comparable('', old.amount!, old.unit!), y = comparable('', i.amount!, i.unit!)
    if (x.unit === y.unit && !near(x.amount * times, y.amount)) changes.push({ name: i.name, kind: 'changed', before: amountText(old, times), after: amountText(i) })
  }
  return { changes, same, servingDiffers, rescaled: !servingDiffers && times !== 1 }
}
