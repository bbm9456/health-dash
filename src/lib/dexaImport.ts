import type { DexaRegionKey } from './types.ts'

/** One body region as the document reader returns it: numbers as printed, with the units they were printed in. */
export interface ReadRegion {
  region: DexaRegionKey; mass_unit: 'lb' | 'kg' | 'g'; volume_unit: 'cm3' | 'in3'
  fat_mass: number | null; lean_mass: number | null; bone_mass: number | null; total_mass: number | null
  fat_pct: number | null; bmd_g_cm2: number | null; bone_area_cm2: number | null; volume: number | null
}
/** One row for the dexa_regions table. */
export interface RegionValues {
  region: DexaRegionKey
  fat_lb: number | null; lean_lb: number | null; bone_lb: number | null; total_lb: number | null; fat_pct: number | null
  bone_area_cm2: number | null; bmc_g: number | null; bmd_g_cm2: number | null; volume_cm3: number | null
}

export const REGION_LABELS: Record<DexaRegionKey, string> = {
  total: 'Whole body', arms: 'Arms', l_arm: 'Left arm', r_arm: 'Right arm', legs: 'Legs', l_leg: 'Left leg', r_leg: 'Right leg',
  trunk: 'Trunk', android: 'Waist (android)', gynoid: 'Hips (gynoid)', visceral: 'Visceral fat',
}
const ORDER = Object.keys(REGION_LABELS) as DexaRegionKey[]
const LB: Record<ReadRegion['mass_unit'], number> = { lb: 1, kg: 2.20462, g: 0.00220462 }
const round = (n: number, d: number) => +n.toFixed(d)
const sum = (a: number | null, b: number | null, d: number) => (a == null || b == null ? null : round(a + b, d))

/**
 * Turns what the reader returned into rows for the Body scans page: pounds, cm³, and fat % as a share of
 * total mass including bone. Some reports print fat % of soft tissue only, or add left and right together,
 * so a printed fat % that the masses contradict is recomputed from them.
 */
export function toRegions(read: ReadRegion[]): RegionValues[] {
  const by = new Map<DexaRegionKey, RegionValues>()
  for (const r of read) {
    if (!REGION_LABELS[r.region] || by.has(r.region)) continue
    const lb = (n: number | null) => (n == null ? null : r.mass_unit === 'lb' ? n : round(n * LB[r.mass_unit], 2))
    const row: RegionValues = {
      region: r.region, fat_lb: lb(r.fat_mass), lean_lb: lb(r.lean_mass), bone_lb: lb(r.bone_mass), total_lb: lb(r.total_mass),
      fat_pct: r.fat_pct, bone_area_cm2: r.bone_area_cm2, bmd_g_cm2: r.bmd_g_cm2,
      // Only a bone mass printed in grams is exact enough to keep as bone mineral content.
      bmc_g: r.mass_unit === 'g' ? r.bone_mass : null,
      volume_cm3: r.volume == null ? null : r.volume_unit === 'in3' ? round(r.volume * 16.387064, 1) : r.volume,
    }
    if (r.region === 'visceral') row.fat_pct = null
    else if (row.fat_lb != null && row.total_lb) {
      const calc = (100 * row.fat_lb) / row.total_lb
      if (row.fat_pct == null || Math.abs(calc - row.fat_pct) > 0.5) row.fat_pct = round(calc, 1)
    }
    if ([row.fat_lb, row.lean_lb, row.bone_lb, row.total_lb, row.fat_pct, row.bmd_g_cm2, row.volume_cm3].some((v) => v != null)) by.set(r.region, row)
  }
  for (const [both, left, right] of [['arms', 'l_arm', 'r_arm'], ['legs', 'l_leg', 'r_leg']] as const) {
    const l = by.get(left), r = by.get(right)
    if (by.has(both) || !l || !r) continue
    const fat_lb = sum(l.fat_lb, r.fat_lb, 2), total_lb = sum(l.total_lb, r.total_lb, 2)
    const area = sum(l.bone_area_cm2, r.bone_area_cm2, 2), bmc = sum(l.bmc_g, r.bmc_g, 2)
    by.set(both, {
      region: both, fat_lb, total_lb, lean_lb: sum(l.lean_lb, r.lean_lb, 2), bone_lb: sum(l.bone_lb, r.bone_lb, 2),
      fat_pct: fat_lb != null && total_lb ? round((100 * fat_lb) / total_lb, 1) : null,
      bone_area_cm2: area, bmc_g: bmc, bmd_g_cm2: area && bmc != null ? round(bmc / area, 3) : null, volume_cm3: null,
    })
  }
  return ORDER.flatMap((k) => by.get(k) ?? [])
}

/** True when fat, lean and bone do not add up to the total, which usually means a number was misread. */
export const partsMismatch = (r: RegionValues) =>
  r.fat_lb != null && r.lean_lb != null && r.bone_lb != null && r.total_lb != null &&
  Math.abs(r.fat_lb + r.lean_lb + r.bone_lb - r.total_lb) > 0.5

