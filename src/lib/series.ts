import { normUnit, toCanonical } from './match.ts'
import type { Biomarker, Conversion, Measurement, Target } from './types.ts'

export interface Pt {
  m: Measurement
  value: number
  refLow: number | null
  refHigh: number | null
  converted: boolean
}

/** Put one biomarker's results on a single scale (the canonical unit), converting each lab's range with it. */
export function toSeries(ms: Measurement[], b: Biomarker | undefined, conversions: Conversion[]): Pt[] {
  const out: Pt[] = []
  for (const m of ms) {
    const value = m.value_canonical ?? toCanonical(m.value, m.unit, b, conversions) ?? (b?.canonical_unit ? null : m.value)
    if (value == null) continue
    const converted = !!b?.canonical_unit && !!m.unit && normUnit(m.unit) !== normUnit(b.canonical_unit)
    const conv = (v: number | null) => (v == null ? null : converted ? toCanonical(v, m.unit, b, conversions) : v)
    out.push({ m, value, refLow: conv(m.ref_low), refHigh: conv(m.ref_high), converted })
  }
  return out.sort((a, c) => a.m.measured_on.localeCompare(c.m.measured_on))
}

export const currentTarget = (targets: Target[], biomarkerId: string, on?: string) =>
  targets.filter((t) => t.biomarker_id === biomarkerId && (!on || t.effective_from <= on))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null

export type Status = 'on_target' | 'off_target' | 'in_range' | 'out_of_range' | 'none'
/** 1 slight, 2 moderate, 3 far. 0 when the value is inside the range, or when distance can't be graded. */
export type Level = 0 | 1 | 2 | 3
export interface Deviation { side: 'above' | 'below' | null; excess: number; level: Level }

/**
 * How far a value sits outside a range, as the larger of its distance relative to the limit it crossed and relative to
 * the width of the range. Width alone understates lows on wide ranges (ferritin 20 against 30-400); the limit alone
 * understates tightly controlled markers (sodium, A1c).
 * This is distance only, not a clinical judgement.
 */
export function deviation(value: number, low: number | null, high: number | null): Deviation {
  const above = high != null && value > high
  const below = low != null && value < low
  if (!above && !below) return { side: null, excess: 0, level: 0 }
  const limit = (above ? high : low)!
  const scales = [Math.abs(limit), low != null && high != null ? high - low : 0].filter((x) => x > 0)
  const side = above ? 'above' as const : 'below' as const
  if (!scales.length) return { side, excess: 0, level: 0 }
  const excess = Math.abs(value - limit) / Math.min(...scales)
  return { side, excess, level: excess < 0.15 ? 1 : excess < 0.5 ? 2 : 3 }
}

export interface Assessment extends Deviation { status: Status; lab: Deviation }
/** A personal range decides the status when there is one; the lab's own range is always assessed as well. */
export function assess(p: Pt, target: Target | null): Assessment {
  const lab = deviation(p.value, p.refLow, p.refHigh)
  if (target) {
    const own = deviation(p.value, target.target_low, target.target_high)
    return { ...own, status: own.side ? 'off_target' : 'on_target', lab }
  }
  if (p.refLow == null && p.refHigh == null) return { ...lab, status: 'none', lab }
  return { ...lab, status: lab.side ? 'out_of_range' : 'in_range', lab }
}

const LEVEL_WORD = ['', 'Slightly ', 'Moderately ', 'Far ']
const cap = (x: string) => x[0].toUpperCase() + x.slice(1)
/** "Slightly above", "Far below"; plain "Above" when the distance can't be graded. */
export const deviationText = (d: Deviation) => (d.side ? cap(`${LEVEL_WORD[d.level]}${d.side}`) : '')
export function statusText(a: Assessment) {
  if (a.status === 'none') return 'No range'
  const range = a.status === 'on_target' || a.status === 'off_target' ? 'your range' : 'lab range'
  return a.side ? `${deviationText(a)} ${range}` : `In ${range}`
}
export const needsAttention = (a: Assessment | null) => a?.status === 'off_target' || a?.status === 'out_of_range'

/** Percent change from the previous result, or null when there is nothing to compare with. */
export const pctChange = (value: number, prev: number | undefined) => (prev == null || prev === 0 ? null : ((value - prev) / Math.abs(prev)) * 100)

export const rangeText = (low: number | null, high: number | null, fmt: (n: number) => string) =>
  low != null && high != null ? `${fmt(low)}–${fmt(high)}` : high != null ? `under ${fmt(high)}` : low != null ? `over ${fmt(low)}` : ''

export interface Row { b: Biomarker; series: Pt[]; last: Pt; delta: number | null; pct: number | null; target: Target | null; status: Assessment }
/** One row per biomarker that has a numeric result: its whole series, latest value, change and status. */
export function latestRows(meas: Measurement[], targets: Target[], biomarkers: Biomarker[], conversions: Conversion[]): Row[] {
  const by = new Map<string, Measurement[]>()
  for (const m of meas) if (m.biomarker_id) by.set(m.biomarker_id, [...(by.get(m.biomarker_id) ?? []), m])
  return biomarkers.filter((b) => by.has(b.id)).flatMap((b): Row[] => {
    const series = toSeries(by.get(b.id)!, b, conversions)
    const last = series.at(-1), prev = series.at(-2)
    if (!last) return []
    const target = currentTarget(targets, b.id)
    return [{
      b, series, last, target, delta: prev ? last.value - prev.value : null,
      pct: pctChange(last.value, prev?.value), status: assess(last, target),
    }]
  })
}
