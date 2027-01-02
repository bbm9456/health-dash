import { useLayoutEffect, useRef, useState } from 'react'
import { labKey } from './match'
import type { Assessment } from './series'
import type { EventType } from './types'

/** Measures a chart container's width via ResizeObserver. */
export function useChartWidth(initial = 720, min = 300) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(min, e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [min])
  return [ref, width] as const
}

/** Parses an ISO date string (YYYY-MM-DD...) to UTC midnight milliseconds. */
export const t = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function niceTicks(min: number, max: number, n = 5) {
  const span = max - min || Math.abs(max) || 1
  const step0 = span / n
  const mag = 10 ** Math.floor(Math.log10(step0))
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= step0) ?? step0
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const out: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toPrecision(10))
  return out
}

/** Year labels for long spans, month labels for short ones. */
export function timeTicks(x0: number, x1: number, most = 8) {
  const out: { ms: number; label: string }[] = []
  const years = (x1 - x0) / (365.25 * 86400000)
  const d = new Date(x0)
  if (years > 2.5) {
    const stepY = Math.ceil(years / most)
    for (let y = d.getUTCFullYear() + 1; Date.UTC(y, 0, 1) < x1; y += stepY) out.push({ ms: Date.UTC(y, 0, 1), label: String(y) })
    return out
  }
  const stepM = years > 1.2 ? 3 : years > 0.5 ? 2 : 1
  const y = d.getUTCFullYear()
  for (let mo = Math.ceil((d.getUTCMonth() + 1) / stepM) * stepM; ; mo += stepM) {
    const ms = Date.UTC(y, mo, 1)
    if (ms >= x1) return out
    out.push({ ms, label: new Date(ms).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
  }
}

/** Positions in a dated list of results where the lab is not the one before. An unnamed lab counts as unknown, not as a change. */
export const labChanges = (labs: (string | null)[]) =>
  new Set(labs.flatMap((lab, i) => (i && lab && labs[i - 1] && labKey(lab) !== labKey(labs[i - 1]) ? [i] : [])))

export function outOfRange(p: { value: number; refLow: number | null; refHigh: number | null }) {
  return (p.refLow != null && p.value < p.refLow) || (p.refHigh != null && p.value > p.refHigh)
}

export const LEVEL_COLOR = ['var(--critical)', 'var(--warning)', 'var(--moderate)', 'var(--critical)']

export function statusColor(a: Assessment): string {
  if (a.status === 'none') return 'var(--axis)'
  if (a.side) return LEVEL_COLOR[a.level]
  return a.status === 'on_target' ? 'var(--good)' : 'var(--accent)'
}

export function badgeTone(a: Pick<Assessment, 'status' | 'side' | 'level'>): string {
  if (a.status === 'none') return ''
  if (a.side) return ['', 'badge-warning', 'badge-moderate', 'badge-critical'][a.level] || 'badge-critical'
  return a.status === 'on_target' ? 'badge-good' : 'badge-inrange'
}

export const LANES: { key: string; label: string; color: string; types: EventType[] }[] = [
  { key: 'visit', label: 'Visits', color: 'var(--s1)', types: ['visit'] },
  { key: 'lab', label: 'Labs', color: 'var(--s2)', types: ['lab_draw'] },
  { key: 'imaging', label: 'Imaging', color: 'var(--s3)', types: ['imaging'] },
  { key: 'dexa', label: 'DEXA', color: 'var(--s4)', types: ['dexa'] },
  { key: 'dx', label: 'Diagnoses & procedures', color: 'var(--s5)', types: ['procedure', 'diagnosis', 'vaccination', 'hospitalization', 'genetic_test', 'other'] },
]

export const laneFor = (type: EventType) => LANES.find((l) => l.types.includes(type)) ?? LANES[4]
