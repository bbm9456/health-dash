import { normUnit, toCanonical } from './match'
import type { Biomarker, Conversion, Measurement, Target } from './types'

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
export function statusOf(p: Pt, target: Target | null): Status {
  if (target) {
    const ok = (target.target_low == null || p.value >= target.target_low) && (target.target_high == null || p.value <= target.target_high)
    return ok ? 'on_target' : 'off_target'
  }
  if (p.refLow == null && p.refHigh == null) return 'none'
  return (p.refLow != null && p.value < p.refLow) || (p.refHigh != null && p.value > p.refHigh) ? 'out_of_range' : 'in_range'
}
export const STATUS_LABEL: Record<Status, { text: string; icon: string; color: string }> = {
  on_target: { text: 'On target', icon: '✓', color: 'var(--good)' },
  off_target: { text: 'Off target', icon: '!', color: 'var(--warning)' },
  in_range: { text: 'In lab range', icon: '✓', color: 'var(--ink-2)' },
  out_of_range: { text: 'Outside lab range', icon: '▲', color: 'var(--critical)' },
  none: { text: 'No range', icon: '·', color: 'var(--axis)' },
}
export const rangeText = (low: number | null, high: number | null, fmt: (n: number) => string) =>
  low != null && high != null ? `${fmt(low)}–${fmt(high)}` : high != null ? `under ${fmt(high)}` : low != null ? `over ${fmt(low)}` : ''
