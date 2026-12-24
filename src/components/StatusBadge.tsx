import { deviationText, statusText, type Assessment, type Level, type Status } from '../lib/series'

const ICON: Record<Status, { icon: string; color: string }> = {
  on_target: { icon: '✓', color: 'var(--good)' },
  off_target: { icon: '', color: '' },
  in_range: { icon: '✓', color: 'var(--ink-2)' },
  out_of_range: { icon: '', color: '' },
  none: { icon: '·', color: 'var(--axis)' },
}
const LEVEL_COLOR = ['var(--critical)', 'var(--warning)', 'var(--s2)', 'var(--critical)']

/** Three bars that fill up with distance from the range. The words beside it carry the same meaning. */
export function SeverityBars({ level }: { level: Level }) {
  return (
    <svg width="14" height="12" aria-hidden="true" style={{ flex: 'none' }}>
      {[1, 2, 3].map((n) => (
        <rect key={n} x={(n - 1) * 5} y={12 - n * 4} width="4" height={n * 4} rx="1" fill={n <= (level || 3) ? LEVEL_COLOR[level] : 'var(--axis)'} />
      ))}
    </svg>
  )
}

export function StatusBadge({ a, big }: { a: Assessment; big?: boolean }) {
  const st = ICON[a.status]
  const alsoLab = a.status === 'on_target' || a.status === 'off_target' ? a.lab : null
  return (
    <div>
      <span className={big ? 'row' : 'badge'} style={big ? { gap: 8 } : undefined}>
        {a.side ? <SeverityBars level={a.level} /> : <b style={{ color: st.color }}>{st.icon}</b>}{statusText(a)}
      </span>
      {alsoLab?.side && <div className="muted" style={{ fontSize: 12, fontWeight: 400, marginTop: 2 }}>{deviationText(alsoLab)} lab range</div>}
    </div>
  )
}
