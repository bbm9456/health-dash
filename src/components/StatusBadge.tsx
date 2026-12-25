import { Check, Minus } from 'lucide-react'
import { deviationText, statusText, type Assessment, type Level } from '../lib/series'

const LEVEL_COLOR = ['var(--critical)', 'var(--warning)', 'var(--moderate)', 'var(--critical)']

export function statusColor(a: Assessment): string {
  if (a.status === 'none') return 'var(--axis)'
  if (a.side) return LEVEL_COLOR[a.level]
  return a.status === 'on_target' ? 'var(--good)' : 'var(--accent)'
}

function badgeTone(a: Assessment): string {
  if (a.status === 'none') return ''
  if (a.side) return ['', 'badge-warning', 'badge-moderate', 'badge-critical'][a.level] || 'badge-critical'
  return a.status === 'on_target' ? 'badge-good' : 'badge-inrange'
}

/** Three bars that fill up with distance from the range. The words beside it carry the same meaning. */
export function SeverityBars({ level }: { level: Level }) {
  return (
    <svg width="14" height="12" aria-hidden="true" style={{ flex: 'none' }}>
      {[1, 2, 3].map((n) => (
        <rect
          key={n}
          x={(n - 1) * 5}
          y={12 - n * 4}
          width="3.5"
          height={n * 4}
          rx="1"
          fill={n <= (level || 3) ? LEVEL_COLOR[level] : 'var(--axis)'}
          fillOpacity={n <= (level || 3) ? 1 : 0.45}
        />
      ))}
    </svg>
  )
}

export function StatusBadge({ a, big }: { a: Assessment; big?: boolean }) {
  const alsoLab = a.status === 'on_target' || a.status === 'off_target' ? a.lab : null
  const cls = `badge ${badgeTone(a)}${big ? ' badge-big' : ''}`
  return (
    <div>
      <span className={cls}>
        {a.side ? (
          <SeverityBars level={a.level} />
        ) : a.status === 'none' ? (
          <Minus size={big ? 14 : 12} strokeWidth={2.5} aria-hidden="true" />
        ) : (
          <Check size={big ? 14 : 12} strokeWidth={2.75} aria-hidden="true" />
        )}
        {statusText(a)}
      </span>
      {alsoLab?.side && (
        <div className="muted" style={{ fontSize: 11.75, fontWeight: 400, marginTop: 3 }}>
          {deviationText(alsoLab)} lab range
        </div>
      )}
    </div>
  )
}
