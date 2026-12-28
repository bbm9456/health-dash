import { today } from './app'
import type { Formula, Ingredient } from './formula'

// The NIH Dietary Supplement Label Database (https://dsld.od.nih.gov). It is open to browsers and needs no key.
// Only the words typed into the search are sent.
const API = 'https://api.ods.od.nih.gov/dsld/v9'

interface RawQuantity { servingSizeOrder: number; servingSizeQuantity: number; servingSizeUnit: string; operator: string | null; quantity: number | null; unit: string | null }
interface RawRow {
  name: string; ingredientGroup: string | null; category: string | null; notes: string | null
  quantity: RawQuantity[] | null; nestedRows: RawRow[] | null; forms: { name: string }[] | null
}
interface RawServing { order: number; minQuantity: number; maxQuantity: number; minDailyServings: number | null; unit: string; notes?: string | null }
interface RawSummary {
  fullName: string; brandName: string | null; offMarket: number; entryDate: string | null
  netContents: { display: string }[] | null
}
export interface RawLabel extends RawSummary {
  id: number; upcSku: string | null; servingSizes: RawServing[] | null; ingredientRows: RawRow[] | null
  otheringredients: { text: string | null; ingredients: { name: string }[] | null } | null
}

export interface LabelMatch { id: string; name: string; brand: string | null; size: string | null; year: string | null; offMarket: boolean }

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API}/${path}`, { signal })
  if (!res.ok) throw new Error(`The label database answered with an error (${res.status}).`)
  return await res.json() as T
}

const digits = (s: string) => s.replace(/\D/g, '')
/** The barcode in a search, or null if it is a name. A 13-digit code starting with 0 is a US code with a zero in front. */
export function barcodeOf(query: string): string | null {
  if (!/^[\d\s-]+$/.test(query.trim())) return null
  const d = digits(query)
  return d.length === 13 && d[0] === '0' ? d.slice(1) : d.length >= 12 && d.length <= 14 ? d : null
}

const words = (s: string) => s.toLowerCase().replace(/\b((?:[a-z]\.){2,})/g, (m) => m.replace(/\./g, '')).split(/[^a-z0-9]+/).filter(Boolean)
const tidyUnit = (unit: string) => unit.trim().replace(/\((s|ies)\)$/i, '').toLowerCase().replace(/gummie$/, 'gummy')
const toMatch = (id: string, s: RawSummary): LabelMatch => ({
  id, name: s.fullName, brand: s.brandName, offMarket: !!s.offMarket, year: s.entryDate?.slice(0, 4) ?? null,
  size: s.netContents?.[0]?.display.replace(/\((s|ies)\)/gi, (_, end: string) => end) ?? null,
})

type Hit = { _id: string; _score: number; _source: RawSummary }
const search = (q: string, size: number, signal?: AbortSignal) =>
  get<{ hits?: Hit[] }>(`search-filter?${new URLSearchParams({ q, size: String(size) })}`, signal).then((r) => r.hits ?? [])

/** Labels matching a product name or barcode, best first. Of equally good matches, ones still sold come first. */
export async function searchLabels(query: string, signal?: AbortSignal): Promise<LabelMatch[]> {
  const barcode = barcodeOf(query)
  if (barcode) {
    // An unknown barcode still returns unrelated products, so check each label's own barcode.
    const hits = await search(barcode, 8, signal)
    const labels = await Promise.all(hits.map((h) => get<RawLabel>(`label/${h._id}`, signal)))
    return labels.filter((l) => l.upcSku && digits(l.upcSku) === barcode).map((l) => toMatch(String(l.id), l))
      .sort((a, b) => Number(a.offMarket) - Number(b.offMarket) || (b.year ?? '').localeCompare(a.year ?? ''))
  }
  // The database doesn't match "one" to names written "O.N.E.", so ask for both.
  const queries = /\bone\b/i.test(query) ? [query, query.replace(/\bone\b/gi, 'O.N.E.')] : [query]
  const hits = new Map((await Promise.all(queries.map((q) => search(q, 40, signal)))).flat().map((h) => [h._id, h]))
  const wanted = [...new Set(words(query))]
  return [...hits.values()].map((h) => {
    const have = words(`${h._source.brandName ?? ''} ${h._source.fullName}`)
    return { h, found: wanted.filter((w) => have.some((x) => x.startsWith(w))).length }
  }).sort((a, b) => b.found - a.found || a.h._source.offMarket - b.h._source.offMarket || b.h._score - a.h._score)
    .map(({ h }) => toMatch(h._id, h._source))
}

export const fetchLabel = (id: string) => get<RawLabel>(`label/${encodeURIComponent(id)}`)

/** Things a person counts out. Powders and liquids are counted in servings instead. */
const COUNTED = /capsule|softgel|tablet|caplet|gumm|lozenge|pack|stick|gel cap|chew|wafer|pill|berry|drop\b|spray/

export interface ServingChoice { order: number; text: string }
/** The serving sizes on a label. Some labels have one for children and one for adults. */
export const servingChoices = (l: RawLabel): ServingChoice[] => (l.servingSizes ?? []).map((s) => ({
  order: s.order, text: [`${s.maxQuantity} ${tidyUnit(s.unit)}`, s.notes].filter(Boolean).join(', '),
}))

/** A label's ingredients for one of its serving sizes, ready to check against the bottle, with the daily count it suggests. */
export function toFormula(l: RawLabel, order: number): { formula: Formula; suggested: number } {
  const s = l.servingSizes?.find((x) => x.order === order)
  const ingredients: Ingredient[] = []
  let amountsFor: number | null = null // the label's amounts can be for either end of a serving given as a range
  const add = (rows: RawRow[] | null, depth: number) => {
    for (const r of rows ?? []) {
      const q = r.quantity?.find((x) => x.servingSizeOrder === order)
      const given = !!q && q.quantity != null && !!q.unit && q.unit !== 'NP' // NP: the label doesn't print an amount
      if (q?.servingSizeQuantity) amountsFor ??= q.servingSizeQuantity
      ingredients.push({
        name: r.name, group: r.ingredientGroup?.trim() || r.name, category: r.category ?? 'other', depth,
        form: r.forms?.map((f) => f.name).filter((n) => n.toLowerCase() !== r.name.toLowerCase()).join(', ') || null, note: r.notes?.trim() || null,
        amount: given ? q.quantity : null, unit: given ? unitOf(q.unit!) : null, below: given && !!q.operator?.includes('<'),
      })
      add(r.nestedRows, depth + 1)
    }
  }
  add(l.ingredientRows, 0)
  const unit = s ? tidyUnit(s.unit) : 'serving'
  const size = amountsFor ?? s?.maxQuantity ?? 1
  const counted = COUNTED.test(unit) && size > 0
  const serving = counted ? { quantity: size, unit, note: s?.notes || null }
    : { quantity: 1, unit: 'serving', note: s ? [`${size} ${unit}`, s.notes].filter(Boolean).join(', ') : null }
  return {
    suggested: serving.quantity * (s?.minDailyServings || 1),
    formula: {
      source: 'dsld', label_id: String(l.id), label_date: l.entryDate, off_market: !!l.offMarket, name: l.fullName, brand: l.brandName,
      upc: l.upcSku ? digits(l.upcSku) || null : null, serving, ingredients,
      other: l.otheringredients?.ingredients?.map((i) => i.name).join(', ') || l.otheringredients?.text || null,
      edited: false, confirmed_on: today(),
    },
  }
}
const unitOf = (unit: string) => {
  const u = unit.replace(/[{}]/g, '').trim()
  return /^grams?(\(s\))?$/i.test(u) ? 'g' : u.replace(/\(s\)$/, 's')
}
