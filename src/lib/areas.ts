import { familyOf, needsAttention, type Row } from './series'
import type { Biomarker } from './types'

export interface Area {
  key: string; title: string; to: string
  /** Markers that can lead the tile, most important first. The order decides when nothing is outside its range. */
  lead: string[]
  /** Markers flagged when the latest result is more than a year old. */
  yearly: string[]
  /** Whole categories that belong to the area on the Biomarkers page, beyond the lead markers. */
  categories: string[]
}
const area = (key: string, title: string, lead: string[], yearly: string[], categories: string[], to = `/biomarkers?area=${key}`): Area =>
  ({ key, title, to, lead, yearly, categories })

export const AREAS: Area[] = [
  area('metabolic', 'Metabolic', ['hba1c', 'glucose', 'insulin', 'uric_acid'], ['hba1c', 'glucose', 'insulin'], ['metabolic']),
  area('heart', 'Heart & lipids', ['ldl_c', 'apob', 'ldl_p', 'non_hdl_c', 'triglycerides', 'hdl_c', 'lpa', 'bp_systolic', 'bp_diastolic'], ['ldl_c', 'apob'], ['lipids']),
  area('body', 'Body composition', ['dexa_body_fat_pct', 'dexa_vat', 'dexa_lean_mass', 'dexa_almi', 'dexa_bmd_total', 'weight'], ['dexa_body_fat_pct'], ['body_composition'], '/body'),
  area('blood', 'Inflammation & blood', ['hs_crp', 'homocysteine', 'ferritin', 'hemoglobin', 'wbc', 'platelets', 'fibrinogen'], ['hs_crp', 'homocysteine', 'ferritin', 'hemoglobin'], ['inflammation', 'cbc', 'iron']),
  area('nutrients', 'Nutrients', ['vitamin_d', 'vitamin_b12', 'folate', 'omega3_index', 'magnesium', 'zinc', 'copper', 'vitamin_b6'], ['vitamin_d', 'vitamin_b12'], ['vitamins', 'minerals', 'fatty_acids']),
  area('fitness', 'Fitness', ['vo2max', 'resting_hr'], ['vo2max'], []),
]

export const inArea = (a: Area, b: Biomarker) => a.lead.includes(familyOf(b)) || a.categories.includes(b.category)

const yearsBefore = (iso: string, n: number) => `${Number(iso.slice(0, 4)) - n}${iso.slice(4, 10)}`
export const isOverdue = (r: Row, today: string) => r.last.m.measured_on < yearsBefore(today, 1)

export interface AreaSummary {
  lead: Row | null
  others: Row[]    // also outside range, about as recent as the area's latest test
  older: Row[]     // outside range when last tested, but long before the area's latest test
  overdue: Row[]
}

/**
 * The lead marker is the one furthest outside its range. Only results within two years of the area's latest test
 * compete, so one odd result from long ago can't speak for the area today; those are listed separately as older.
 */
export function summarize(a: Area, rows: Row[], today: string): AreaSummary {
  // A marker split by test method is represented by whichever version was tested last.
  const mine = a.lead.flatMap((slug) => rows.filter((r) => familyOf(r.b) === slug)
    .sort((x, y) => y.last.m.measured_on.localeCompare(x.last.m.measured_on)).slice(0, 1))
  if (!mine.length) return { lead: null, others: [], older: [], overdue: [] }
  const latest = mine.map((r) => r.last.m.measured_on).sort().at(-1)!
  const isRecent = (r: Row) => r.last.m.measured_on >= yearsBefore(latest, 2)
  // Stable sort: ties keep the area's own order.
  const off = mine.filter((r) => needsAttention(r.status))
    .sort((x, y) => y.status.level - x.status.level || y.status.excess - x.status.excess)
  const recentOff = off.filter(isRecent)
  const recent = mine.filter(isRecent)
  const lead = recentOff[0] ?? recent[0]
  return {
    lead,
    others: recentOff.filter((r) => r !== lead),
    older: off.filter((r) => !isRecent(r)),
    overdue: mine.filter((r) => a.yearly.includes(familyOf(r.b)) && isOverdue(r, today)),
  }
}
