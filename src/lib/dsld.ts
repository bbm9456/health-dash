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

export interface LabelMatch { id: string; name: string; brand: string | null; size: string | null; year: string | null; offMarket: boolean; close: boolean /* not every word typed is in its name */ }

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

const words = (s: string) => s.toLowerCase().replace(/\bmulti[\s-]+(?=vitamin|mineral)/g, 'multi').replace(/\b((?:[a-z]\.){2,})/g, (m) => m.replace(/\./g, '')).split(/[^a-z0-9]+/).filter(Boolean)
const tidyUnit = (unit: string) => unit.trim().replace(/\((s|ies)\)$/i, '').toLowerCase().replace(/gummie$/, 'gummy')
const toMatch = (id: string, s: RawSummary): LabelMatch => ({
  id, name: s.fullName, brand: s.brandName, close: false, offMarket: !!s.offMarket, year: s.entryDate?.slice(0, 4) ?? null,
  size: s.netContents?.[0]?.display.replace(/y\(ies\)/gi, 'ies').replace(/\((s|ies)\)/gi, (_, end: string) => end) ?? null,
})

type Hit = { _id: string; _score: number; _source: RawSummary }
const search = (q: string, size: number, signal?: AbortSignal, brand?: string) =>
  get<{ hits?: Hit[] }>(`search-filter?${new URLSearchParams({ q, size: String(size), ...(brand && { brand }) })}`, signal).then((r) => r.hits ?? [])

export interface LabelResults { matches: LabelMatch[]; brandOnly: string | null /* set when only a brand was typed, so the matches are just some of its products */ }

/**
 * Labels matching a product name or barcode, best first. Of equally good matches, ones with fewer other words in the name come first,
 * then ones still sold, then newer labels.
 */
export async function searchLabels(query: string, signal?: AbortSignal): Promise<LabelResults> {
  const barcode = barcodeOf(query)
  if (barcode) {
    // An unknown barcode still returns unrelated products, so check each label's own barcode.
    const hits = await search(barcode, 8, signal)
    const labels = await Promise.all(hits.map((h) => get<RawLabel>(`label/${h._id}`, signal)))
    const matches = labels.filter((l) => l.upcSku && digits(l.upcSku) === barcode).map((l) => toMatch(String(l.id), l))
      .sort((a, b) => Number(a.offMarket) - Number(b.offMarket) || (b.year ?? '').localeCompare(a.year ?? ''))
    return { matches, brandOnly: null }
  }
  const wanted = [...new Set(words(query))]
  const first = await searchNames(query, signal)
  // Once the brand is known, search inside it: "life extension k complex" otherwise never reaches Life Extension's Super K.
  const brand = [...new Set(first.map((h) => h._source.brandName ?? ''))]
    .filter((b) => words(b).length && words(b).every((x) => wanted.some((w) => inBrandName(w, x)))).sort((a, b) => b.length - a.length)[0]
  const rest = brand ? wanted.filter((w) => !words(brand).some((x) => inBrandName(w, x))) : []
  const inBrand = brand ? await searchNames(rest.join(' ') || brand, signal, brand) : []
  const hits = new Map([...first, ...inBrand].map((h) => [h._id, h]))
  const ranked = [...hits.values()].map((h) => {
    const have = words(`${h._source.brandName ?? ''} ${h._source.fullName}`)
    return { h, ours: brand && h._source.brandName === brand ? 1 : 0, found: wanted.filter((w) => have.some((x) => matches(w, x))).length,
      extra: have.filter((x) => !wanted.some((w) => matches(w, x))).length }
  }).sort((a, b) => b.ours - a.ours || b.found - a.found || a.extra - b.extra || a.h._source.offMarket - b.h._source.offMarket
    || (b.h._source.entryDate ?? '').localeCompare(a.h._source.entryDate ?? '') || b.h._score - a.h._score)
  // One line per product and size first, so that older labels of one product don't fill the list.
  const seen = new Set<string>()
  const repeats: LabelMatch[] = [], out: LabelMatch[] = []
  for (const { h, found } of ranked) {
    const m = { ...toMatch(h._id, h._source), close: found < wanted.length }
    const key = [m.brand, m.name, m.size].join('|').toLowerCase()
    if (seen.has(key)) repeats.push(m)
    else { seen.add(key); out.push(m) }
  }
  return { matches: [...out, ...repeats], brandOnly: brand && !rest.length ? brand : null }
}
/** Longer words may be cut short, such as "encapsulation" for "Encapsulations". */
const inBrandName = (wanted: string, word: string) => word === wanted || (wanted.length > 4 && word.startsWith(wanted))
/** Short words such as "k" only match themselves and numbered kinds like "k2", not every word that starts with them. */
const matches = (wanted: string, word: string) => wanted.length > 2 ? word.startsWith(wanted) : word === wanted || (word.startsWith(wanted) && /^\d+$/.test(word.slice(wanted.length)))
/** The database doesn't match "one" to names written "O.N.E.", or "multi-vitamin" to "multivitamin", so ask for both. */
const searchNames = async (typed: string, signal?: AbortSignal, brand?: string) => {
  const joined = typed.replace(/\bmulti[\s-]+(?=vitamin|mineral)/gi, 'multi')
  const spellings = new Set([typed, joined, joined.replace(/\bone\b/gi, 'O.N.E.')])
  return (await Promise.all([...spellings].map((x) => search(x, 40, signal, brand)))).flat()
}

export const fetchLabel = (id: string) => get<RawLabel>(`label/${encodeURIComponent(id)}`)

/** Things a person counts out. Powders and liquids are counted in servings instead. */
const COUNTED = /capsule|softgel|tablet|caplet|gumm|lozenge|pack|stick|gel cap|chew|wafer|pill|berry|drop\b|spray/

/** A serving as it is saved: counted out, or as "1 serving" with its size in the note. */
export function servingOf(quantity: number, unit: string, note: string | null): Formula['serving'] {
  const u = tidyUnit(unit)
  if (COUNTED.test(u) && quantity > 0) return { quantity, unit: u, note }
  return { quantity: 1, unit: 'serving', note: u === 'serving' ? note : [`${quantity} ${u}`, note].filter(Boolean).join(', ') }
}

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
  const serving = servingOf(amountsFor ?? s?.maxQuantity ?? 1, s?.unit ?? 'serving', s?.notes || null)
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
