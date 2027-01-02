import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Clock, Droplets, Flame, HeartPulse, Leaf, Minus, Scale, TrendingDown, TrendingUp } from 'lucide-react'
import { fmtDate, fmtNum } from '../lib/app'
import type { Area, AreaSummary } from '../lib/areas'
import { rangeText, type Row } from '../lib/series'
import { Sparkline } from './SeriesChart'
import { StatusBadge } from './StatusBadge'
import { statusColor } from '../lib/charts'

const nameOf = (r: Row) => r.b.short_name ?? r.b.name
const year = (r: Row) => r.last.m.measured_on.slice(0, 4)

const AREA_ICON: Record<string, ReactNode> = {
  metabolic: <Flame size={15} />,
  heart: <HeartPulse size={15} />,
  body: <Scale size={15} />,
  blood: <Droplets size={15} />,
  nutrients: <Leaf size={15} />,
  fitness: <Activity size={15} />,
}

function Trend({ r }: { r: Row }) {
  const prev = r.series.at(-2)
  if (!prev || r.delta == null) return <span className="muted small">Only one result so far</span>
  if (r.delta === 0) {
    return (
      <span className="row muted small" style={{ gap: 5 }}>
        <Minus size={13} aria-hidden="true" /> No change since {fmtDate(prev.m.measured_on)}
      </span>
    )
  }
  const up = r.delta > 0
  return (
    <span className="row muted small" style={{ gap: 5 }}>
      {up ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
      <span className="num">{fmtNum(Math.abs(r.delta))}</span> {up ? 'up' : 'down'} since {fmtDate(prev.m.measured_on)}
    </span>
  )
}

export function AreaTile({
  area,
  summary,
  onSetRange,
  extra,
}: {
  area: Area
  summary: AreaSummary
  onSetRange: (r: Row) => void
  extra?: ReactNode
}) {
  const { lead, others, older, overdue } = summary
  const accent = lead ? statusColor(lead.status) : 'var(--grid)'

  const title = (
    <div className="row between" style={{ flexWrap: 'nowrap', gap: 8 }}>
      <h2 className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 8,
            background: 'var(--surface-2)',
            color: lead ? accent : 'var(--ink-3)',
            display: 'grid',
            placeItems: 'center',
            flex: 'none',
          }}
          aria-hidden="true"
        >
          {AREA_ICON[area.key] ?? <Activity size={15} />}
        </span>
        <Link to={area.to}>{area.title}</Link>
      </h2>
      {overdue.length > 0 && (
        <span className="badge badge-warning">
          <Clock size={11} aria-hidden="true" /> Overdue
        </span>
      )}
    </div>
  )

  if (!lead) {
    return (
      <div className="card tile" style={{ '--tile-accent': extra ? 'var(--accent)' : 'var(--grid)' } as CSSProperties}>
        {title}
        {extra ? (
          <div style={{ paddingTop: 4 }}>{extra}</div>
        ) : (
          <div className="muted small" style={{ padding: '14px 0 6px' }}>No results recorded yet.</div>
        )}
      </div>
    )
  }

  const own = lead.target && { low: lead.target.target_low, high: lead.target.target_high }
  const lab = { low: lead.last.refLow, high: lead.last.refHigh }
  const range = own
    ? `Yours ${rangeText(own.low, own.high, fmtNum)}`
    : rangeText(lab.low, lab.high, fmtNum) && `Lab ${rangeText(lab.low, lab.high, fmtNum)}`

  return (
    <div className="card tile" style={{ '--tile-accent': accent } as CSSProperties}>
      {title}

      <div className="row between" style={{ flexWrap: 'nowrap', alignItems: 'flex-end', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <Link className="over small muted" style={{ fontWeight: 500, display: 'block', marginBottom: 3 }} to={`/biomarkers/${lead.b.id}`}>
            {lead.b.name}
          </Link>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' }}>
            <span className="big num">{fmtNum(lead.last.value)}</span>
            {lead.b.canonical_unit && <span className="muted small">{lead.b.canonical_unit}</span>}
          </div>
        </div>
        <Sparkline values={lead.series.map((p) => p.value)} lab={lab} own={own} height={46} color={accent} />
      </div>

      <Trend r={lead} />

      <div className="row" style={{ gap: 8 }}>
        <StatusBadge a={lead.status} />
        {range ? (
          <span className="muted xs num">{range}</span>
        ) : (
          <button
            type="button"
            className="link small over"
            onClick={() => onSetRange(lead)}
            aria-label={`Set your range for ${lead.b.name}`}
          >
            Set your range
          </button>
        )}
      </div>

      <div className="foot xs muted">
        <div>Last tested <span className="num">{fmtDate(lead.last.m.measured_on)}</span></div>
        {others.length > 0 && (
          <div className="row" style={{ gap: 5 }}>
            <span>Also off:</span>
            {others.map((r) => (
              <Link key={r.b.id} className="over tile-tag" to={`/biomarkers/${r.b.id}`}>{nameOf(r)}</Link>
            ))}
          </div>
        )}
        {older.length > 0 && (
          <div>Older off-range: {older.map((r) => `${nameOf(r)} (${year(r)})`).join(', ')}</div>
        )}
        {overdue.length > 0 && (
          <div>Over a year old: {overdue.map((r) => `${nameOf(r)} (${year(r)})`).join(', ')}</div>
        )}
        {extra}
      </div>
    </div>
  )
}
