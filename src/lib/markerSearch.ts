import { familyOf } from './series.ts'
import { CATEGORY_LABELS, type Alias, type Biomarker } from './types.ts'

/** Everyday words people type, beyond the names labs print (those are in biomarker_aliases). */
const SYNONYMS: Record<string, string[]> = {
  glucose: ['sugar', 'blood sugar'], meter_glucose: ['sugar', 'blood sugar', 'fingerstick'], hba1c: ['sugar', 'average blood sugar', 'glycated hemoglobin'],
  meter_ketones: ['ketosis', 'bhb'], uric_acid: ['gout', 'urate'],
  ldl_c: ['bad cholesterol'], hdl_c: ['good cholesterol'], triglycerides: ['blood fats'], lpa: ['lipoprotein little a', 'lp little a'],
  testosterone_total: ['androgen', 'low t'], testosterone_free: ['androgen'], estradiol: ['estrogen', 'oestrogen'], cortisol: ['stress hormone'],
  shbg: ['sex hormone binding globulin'], fsh: ['follicle stimulating hormone'], growth_hormone: ['hgh'], psa: ['prostate'],
  tpo_ab: ['hashimotos', 'thyroid antibodies'], hs_crp: ['c reactive protein'],
  vitamin_d: ['sunshine vitamin'], folate: ['vitamin b9', 'folic acid'], omega3_index: ['fish oil'], epa: ['fish oil', 'omega 3'], dha: ['fish oil', 'omega 3'], mma: ['mma'],
  wbc: ['leukocytes'], rbc: ['erythrocytes'], platelets: ['thrombocytes'], hemoglobin: ['haemoglobin', 'hb'],
  mcv: ['mean corpuscular volume'], mch: ['mean corpuscular hemoglobin'], mchc: ['mean corpuscular hemoglobin concentration'], rdw: ['red cell distribution width'],
  ferritin: ['iron stores'], tibc: ['total iron binding capacity'], egfr: ['glomerular filtration rate', 'gfr'], sodium: ['salt'], ldh: ['lactate dehydrogenase'],
  dexa_bmd_total: ['bone density'], dexa_t_score: ['bone density', 'osteoporosis'], dexa_z_score: ['bone density'], dexa_vat: ['belly fat'], dexa_lean_mass: ['muscle'], dexa_almi: ['muscle'],
  bp_systolic: ['bp'], bp_diastolic: ['bp'], resting_hr: ['pulse'], vo2max: ['cardio fitness', 'aerobic fitness'], oura_hrv: ['heart rate variability'], oura_spo2: ['oxygen saturation'],
}

/** Other words for a whole category. Matched in full, so "heart" finds lipids but "heart rate" does not. */
const CATEGORY_WORDS: Record<string, string[]> = {
  lipids: ['heart', 'cardiovascular', 'cholesterol panel', 'lipid panel'], metabolic: ['diabetes', 'blood sugar'],
  kidney: ['renal', 'kidney function'], liver: ['hepatic', 'liver function', 'lft'], electrolytes: ['minerals'], cbc: ['cbc', 'complete blood count', 'blood cells'],
  thyroid: ['thyroid hormones', 'thyroid panel'], hormones: ['endocrine', 'sex hormones', 'hormone panel'], vitamins: ['nutrients'],
  body_composition: ['dexa', 'dxa', 'bone', 'body fat'], vitals: ['fitness'], toxins: ['heavy metals', 'metals'], inflammation: ['inflammatory'],
}

const GREEK: Record<string, string> = { α: 'alpha', β: 'beta', γ: 'gamma' }
const norm = (s: string) =>
  s.toLowerCase().replace(/[αβγ]/g, (c) => GREEK[c]).normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const squish = (s: string) => s.replaceAll(' ', '')
const singular = (s: string) => (s.length > 4 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s)

export const categoryOf = (b: Biomarker) => (b.household_id ? 'custom' : b.category)
export const categoryLabel = (c: string) => CATEGORY_LABELS[c] ?? c[0].toUpperCase() + c.slice(1)

interface Entry { b: Biomarker; names: string[]; synonyms: string[]; words: string[]; catWords: string[] }
export type SearchIndex = Entry[]

export function buildSearchIndex(biomarkers: Biomarker[], aliases: Alias[]): SearchIndex {
  const byMarker = new Map<string, string[]>()
  for (const a of aliases) {
    const arr = byMarker.get(a.biomarker_id)
    if (arr) arr.push(a.alias)
    else byMarker.set(a.biomarker_id, [a.alias])
  }
  return biomarkers.map((b) => {
    const names = [...new Set([b.name, b.short_name ?? '', ...(byMarker.get(b.id) ?? [])].map(norm).filter(Boolean))]
    const synonyms = SYNONYMS[familyOf(b)] ?? []
    return { b, names, synonyms, words: [...new Set([...names, ...synonyms].flatMap((n) => n.split(' ')))], catWords: norm(categoryLabel(categoryOf(b))).split(' ') }
  })
}

const starts = (words: string[], token: string) => words.some((w) => w.startsWith(token) || w.startsWith(singular(token)))

function textScore(text: string, q: string, tokens: string[]) {
  if (squish(text) === squish(q)) return 100
  if (text.startsWith(`${q} `)) return 85
  if (text.startsWith(q)) return 80
  const words = text.split(' ')
  if (tokens.every((t) => starts(words, t))) return 60
  return squish(q).length >= 4 && squish(text).includes(squish(q)) ? 40 : 0
}

function score(e: Entry, q: string, tokens: string[]) {
  const best = Math.max(...e.names.map((n) => textScore(n, q, tokens)), ...e.synonyms.map((n) => textScore(n, q, tokens) - 20))
  if (best > 0) return best
  // Words spread over the name and the category, such as "spectracell zinc".
  return tokens.every((t) => starts(e.words, t) || (t.length >= 3 && starts(e.catWords, t))) ? 20 : 0
}

function editDistance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}
/** Allows one typo in words of five letters or more, and two from eight. Shorter words must match as typed. */
const nearly = (words: string[], token: string) =>
  starts(words, token) || (token.length >= 5 && words.some((w) => editDistance(token, w) <= (token.length >= 8 ? 2 : 1)))

function categoryMatches(category: string, q: string, tokens: string[]) {
  if ((CATEGORY_WORDS[category] ?? []).some((w) => singular(w) === singular(q))) return true
  // Genova panels are searched by what they hold: "amino acids", not "Genova ION: amino acids".
  const words = norm(categoryLabel(category).replace(/^Genova ION: /, '')).split(' ')
  return q.length >= 4 && starts(words.slice(0, 1), tokens[0]) && tokens.every((t) => starts(words, t))
}

export interface SearchSection { key: string; title: string; markers: Biomarker[] }

/**
 * Best matches first. When the search names a category, all of that category's markers come first as their own section.
 * `rank` breaks ties between equally good matches; lower comes first.
 */
export function searchMarkers(index: SearchIndex, query: string, rank: (b: Biomarker) => number = () => 0): SearchSection[] {
  const q = norm(query)
  if (!q) return []
  const tokens = q.split(' ')
  const categories = new Set([...new Set(index.map((e) => categoryOf(e.b)))].filter((c) => categoryMatches(c, q, tokens)))
  const inCategory = (b: Biomarker) => categories.has(categoryOf(b))
  let hits = index.map((e) => ({ b: e.b, s: score(e, q, tokens) })).filter((h) => h.s > 0 || inCategory(h.b))
  const guessed = hits.length === 0
  if (guessed) hits = index.filter((e) => tokens.every((t) => nearly(e.words, t) || nearly(e.catWords, t))).map((e) => ({ b: e.b, s: 1 }))
  // Inside a named category a partial name match means little ("hormones" is also in SHBG's long name), so keep the usual order.
  for (const h of hits) if (inCategory(h.b) && h.s < 80) h.s = 0
  hits.sort((x, y) => y.s - x.s || rank(x.b) - rank(y.b) || x.b.sort_order - y.b.sort_order)
  const markers = hits.map((h) => h.b)
  const rest = markers.filter((b) => !inCategory(b))
  return [
    ...[...categories].map((c) => ({ key: c, title: categoryLabel(c), markers: markers.filter((b) => categoryOf(b) === c) })),
    { key: 'matches', title: guessed ? 'Closest matches' : categories.size ? 'Other matches' : 'Markers', markers: rest },
  ].filter((s) => s.markers.length)
}
