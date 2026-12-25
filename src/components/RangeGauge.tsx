import type { Assessment } from '../lib/series'
import { statusColor } from './StatusBadge'

interface Range { low: number | null; high: number | null }

/** Compact horizontal range gauge showing where a value sits against lab and personal ranges. */
export function RangeGauge({ value, lab, own, status }: {
  value: number
  lab?: Range | null
  own?: Range | null
  status: Assessment
}) {
  const hasLab = lab && (lab.low != null || lab.high != null)
  const hasOwn = own && (own.low != null || own.high != null)
  if (!hasLab && !hasOwn) return null

  const nums = [value, lab?.low, lab?.high, own?.low, own?.high].filter((n): n is number => n != null)
  let lo = Math.min(...nums)
  let hi = Math.max(...nums)
  const span = hi - lo || Math.abs(hi) * 0.4 || 1
  const pad = span * 0.16
  lo -= pad
  hi += pad
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100))

  const bandStyle = (r: Range | null | undefined) => {
    if (!r || (r.low == null && r.high == null)) return null
    const left = r.low == null ? 0 : pct(r.low)
    const right = r.high == null ? 100 : pct(r.high)
    return { left: `${left}%`, width: `${Math.max(3, right - left)}%` }
  }

  const labStyle = bandStyle(lab)
  const ownStyle = bandStyle(own)

  return (
    <div className="gauge-bar" aria-hidden="true">
      {labStyle && <span className="gauge-lab" style={labStyle} />}
      {ownStyle && <span className="gauge-target" style={ownStyle} />}
      <span className="gauge-dot" style={{ left: `${pct(value)}%`, background: statusColor(status) }} />
    </div>
  )
}
