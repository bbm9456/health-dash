import type { Alias, Biomarker, Conversion } from './types.ts'

export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, '')
export const normUnit = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().replace(/\s+/g, '').replace(/[µμ]/g, 'u').replace(/mcg/g, 'ug')
    .replace(/^iu\//, 'u/').replace(/²/g, '2').replace(/thous(and)?\/(ul|mcl)/, 'x10^3/ul')
    .replace(/mill(ion)?\/(ul|mcl)/, 'x10^6/ul').replace(/x10e3/g, 'x10^3').replace(/x10e6/g, 'x10^6')

/** One spelling per lab: "Quest Diagnostics" and "Quest" are the same lab, and so are "Labcorp" and "LabCorp". */
export const labKey = (s: string | null | undefined) => {
  const k = normName(s ?? '')
  return k.includes('quest') ? 'quest' : /lab(oratory)?corp/.test(k) ? 'labcorp' : k
}

export interface Matcher {
  match: (rawName: string, lab?: string | null, loinc?: string | null) => Biomarker | null
}

export function buildMatcher(biomarkers: Biomarker[], aliases: Alias[]): Matcher {
  const byId = new Map(biomarkers.map((b) => [b.id, b]))
  const byLoinc = new Map<string, Biomarker>()
  const generic = new Map<string, Biomarker>()
  const specific = new Map<string, Biomarker>() // household or lab-specific aliases win
  for (const b of biomarkers) {
    for (const l of b.loinc_codes ?? []) byLoinc.set(l, b)
    generic.set(normName(b.name), b)
    if (b.short_name) generic.set(normName(b.short_name), b)
  }
  for (const a of aliases) {
    const b = byId.get(a.biomarker_id)
    if (!b) continue
    const key = normName(a.alias)
    if (a.lab_provider) specific.set(`${labKey(a.lab_provider)}|${key}`, b)
    else if (a.household_id) specific.set(`|${key}`, b)
    else generic.set(key, b)
  }
  return {
    match(rawName, lab, loinc) {
      const key = normName(rawName)
      const byLab = lab && specific.get(`${labKey(lab)}|${key}`)
      if (byLab) return byLab
      const byName = specific.get(`|${key}`) ?? generic.get(key) ?? null
      const byCode = loinc ? byLoinc.get(loinc) : undefined
      // One LOINC code can cover methods kept as separate markers, so a name that says which method wins within the family.
      if (byCode && byName && (byName.method_of ?? byName.slug) === (byCode.method_of ?? byCode.slug)) return byName
      return byCode ?? byName
    },
  }
}

/** Convert a value into the biomarker's canonical unit. Returns null when the unit is unknown. */
export function toCanonical(
  value: number | null, unit: string | null, b: Biomarker | null | undefined, conversions: Conversion[],
): number | null {
  if (value == null || !b) return null
  const u = normUnit(unit)
  if (!u || !b.canonical_unit || u === normUnit(b.canonical_unit)) return value
  const c = conversions.find((x) => x.biomarker_id === b.id && normUnit(x.from_unit) === u)
  if (!c) return null
  return +(value * Number(c.factor) + Number(c.offset)).toPrecision(6)
}

/** Parse things like "<0.5", "1,234", "12.3 H". */
export function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (v == null) return null
  const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}

/** Parse a reference range such as "65-99", "<100", ">39", ">= 60", "0.45 - 4.5". */
export function parseRange(s: unknown): { low: number | null; high: number | null } {
  if (s == null) return { low: null, high: null }
  const t = String(s).replace(/,/g, '').trim()
  let m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)/i)
  if (m) return { low: Number(m[1]), high: Number(m[2]) }
  m = t.match(/(?:<|<=|≤|less than)\s*(-?\d+(?:\.\d+)?)/i)
  if (m) return { low: null, high: Number(m[1]) }
  m = t.match(/(?:>|>=|≥|greater than|> OR =)\s*(-?\d+(?:\.\d+)?)/i)
  if (m) return { low: Number(m[1]), high: null }
  return { low: null, high: null }
}

export function toISODate(v: unknown): string | null {
  if (v == null || v === '') return null
  if (v instanceof Date && !isNaN(+v)) {
    // SheetJS constructs local-time Date instances; reading local parts prevents UTC+ off-by-1-day shifts.
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Excel serial date
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
  }
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) {
    const y = m[3].length === 2 ? (Number(m[3]) >= 70 ? `19${m[3]}` : `20${m[3]}`) : m[3]
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  }
  if (/[a-z]{3}/i.test(s) && /\d{4}/.test(s)) {
    const d = new Date(s)
    if (!isNaN(+d)) return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)
  }
  return null
}
