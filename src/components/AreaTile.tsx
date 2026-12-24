import { Link } from 'react-router-dom'
import { fmtDate, fmtNum } from '../lib/app'
import type { Area, AreaSummary } from '../lib/areas'
import { rangeText, type Assessment, type Row } from '../lib/series'
import { Sparkline } from './SeriesChart'
import { StatusBadge } from './StatusBadge'

const nameOf = (r: Row) => r.b.short_name ?? r.b.name
const year = (r: Row) => r.last.m.measured_on.slice(0, 4)
const dotColor = (a: Assessment) =>
  a.status === 'none' ? 'var(--axis)' : a.side ? ['var(--critical)', 'var(--warning)', 'var(--s2)', 'var(--critical)'][a.level] : 'var(--good)'

function Trend({ r }: { r: Row }) {
  const prev = r.series.at(-2)
  if (!prev || r.delta == null) return <>Only one result so far</>
  if (r.delta === 0) return <>→ No change since {fmtDate(prev.m.measured_on)}</>
  return <>{r.delta > 0 ? '↑' : '↓'} {fmtNum(Math.abs(r.delta))} {r.delta > 0 ? 'up' : 'down'} since {fmtDate(prev.m.measured_on)}</>
}

export function AreaTile({ area, summary, onSetRange }: { area: Area; summary: AreaSummary; onSetRange: (r: Row) => void }) {
  const { lead, others, older, overdue } = summary
  const title = (color: string) => (
    <div className="row between" style={{ flexWrap: 'nowrap' }}>
      <h2 className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><i className="dot" style={{ background: color, width: 10, height: 10 }} /><Link to={area.to}>{area.title}</Link></h2>
      {overdue.length > 0 && <span className="badge">Overdue</span>}
    </div>
  )
  if (!lead) return <div className="card tile">{title('var(--axis)')}<div className="muted small">No results yet.</div></div>

  const own = lead.target && { low: lead.target.target_low, high: lead.target.target_high }
  const lab = { low: lead.last.refLow, high: lead.last.refHigh }
  const range = own ? `Yours ${rangeText(own.low, own.high, fmtNum)}` : rangeText(lab.low, lab.high, fmtNum) && `Lab ${rangeText(lab.low, lab.high, fmtNum)}`
  return (
    <div className="card tile">
      {title(dotColor(lead.status))}
      <div className="row between" style={{ flexWrap: 'nowrap', alignItems: 'flex-end' }}>
        <div>
          <Link className="over small" to={`/biomarkers/${lead.b.id}`}>{lead.b.name}</Link>
          <div><span className="big">{fmtNum(lead.last.value)}</span> <span className="muted small">{lead.b.canonical_unit}</span></div>
        </div>
        <Sparkline values={lead.series.map((p) => p.value)} lab={lab} own={own} height={44} />
      </div>
      <div className="muted small"><Trend r={lead} /></div>
      <div className="row" style={{ gap: 8 }}>
        <StatusBadge a={lead.status} />
        {range ? <span className="muted small">{range}</span>
          : <button className="link small over" onClick={() => onSetRange(lead)} aria-label={`Set your range for ${lead.b.name}`}>Set your range</button>}
      </div>
      <div className="foot small muted">
        <div>Last tested {fmtDate(lead.last.m.measured_on)}</div>
        {others.length > 0 && <div>Also outside range: {others.map(nameOf).join(', ')}</div>}
        {older.length > 0 && <div>Outside range when last tested: {older.map((r) => `${nameOf(r)} (${year(r)})`).join(', ')}</div>}
        {overdue.length > 0 && <div>Over a year old: {overdue.map((r) => `${nameOf(r)} (${year(r)})`).join(', ')}</div>}
      </div>
    </div>
  )
}
