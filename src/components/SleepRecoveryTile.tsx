import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { BedDouble, Link2, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { fmtDate, fmtNum } from '../lib/app'
import {
  compareToBaseline,
  fmtRelativeSync,
  fmtSigned,
  fmtSleepHours,
  withRollingAvg,
  type OuraConnection,
  type WearableDaily,
} from '../lib/wearables'
import { Sparkline } from './SeriesChart'

export function SleepRecoveryTile({
  connection,
  daily,
}: {
  connection: OuraConnection | null
  daily: WearableDaily[]
}) {
  const hrvRows = daily.filter((r) => r.metric_slug === 'oura_hrv')
  const hrRows = daily.filter((r) => r.metric_slug === 'oura_lowest_hr')
  const sleepRows = daily.filter((r) => r.metric_slug === 'oura_sleep_duration')

  const hrv = compareToBaseline(hrvRows)
  const lowestHr = compareToBaseline(hrRows)
  const sleep = compareToBaseline(sleepRows)
  const hrvRolling = withRollingAvg(hrvRows, 7).slice(-60)

  const hasData = hrv.recentAvg != null || lowestHr.recentAvg != null || sleep.recentAvg != null
  const accent = hasData ? 'var(--s7)' : 'var(--grid)'

  const title = (
    <div className="row between" style={{ flexWrap: 'nowrap', gap: 8 }}>
      <h2 className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 8,
            background: 'var(--surface-2)',
            color: hasData ? accent : 'var(--ink-3)',
            display: 'grid',
            placeItems: 'center',
            flex: 'none',
          }}
          aria-hidden="true"
        >
          <BedDouble size={15} />
        </span>
        <Link to="/sleep">Sleep &amp; recovery</Link>
      </h2>
      {connection && connection.status !== 'disconnected' ? (
        <span className="badge badge-accent">Oura</span>
      ) : null}
    </div>
  )

  if (!hasData) {
    return (
      <div className="card tile" style={{ '--tile-accent': accent } as CSSProperties}>
        {title}
        <div className="muted small" style={{ padding: '10px 0 4px' }}>
          {connection && connection.status !== 'disconnected'
            ? 'Connected — open the Oura app to sync sleep and recovery readings.'
            : 'Connect your Oura Ring to track nightly HRV, lowest heart rate, sleep stages, and recovery.'}
        </div>
        <div className="foot xs muted">
          <Link to="/sleep" className="over row" style={{ gap: 5, fontWeight: 500 }}>
            <Link2 size={12} /> {connection && connection.status !== 'disconnected' ? 'Open Sleep & recovery' : 'Connect Oura Ring'}
          </Link>
        </div>
      </div>
    )
  }

  const deltaLabel = (delta: number | null, suffix: string, digits = 1) => {
    if (delta == null) return null
    if (Math.abs(delta) < 0.05) {
      return (
        <span className="row muted small" style={{ gap: 4 }}>
          <Minus size={13} aria-hidden="true" /> In line with prior 60d
        </span>
      )
    }
    const up = delta > 0
    return (
      <span className="row muted small" style={{ gap: 5 }}>
        {up ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
        <span className="num">{fmtSigned(delta, digits)} {suffix}</span> vs prior 60d
      </span>
    )
  }

  return (
    <div className="card tile" style={{ '--tile-accent': accent } as CSSProperties}>
      {title}

      <div className="row between" style={{ flexWrap: 'nowrap', alignItems: 'flex-end', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <span className="small muted" style={{ fontWeight: 500, display: 'block', marginBottom: 3 }}>
            Nightly HRV (7d avg)
          </span>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' }}>
            <span className="big num">{hrv.recentAvg != null ? Math.round(hrv.recentAvg) : '–'}</span>
            <span className="muted small">ms</span>
          </div>
        </div>
        {hrvRolling.length > 1 && (
          <Sparkline
            values={hrvRolling.map((p) => p.avg7 ?? p.value)}
            height={46}
            color={accent}
          />
        )}
      </div>

      {deltaLabel(hrv.delta, 'ms', 0) ?? <span className="muted small">Building 60-day personal baseline</span>}

      <div className="row" style={{ gap: 8 }}>
        {lowestHr.recentAvg != null && (
          <span className="badge num">
            Lowest HR {fmtNum(lowestHr.recentAvg)} bpm
            {lowestHr.delta != null ? ` (${fmtSigned(lowestHr.delta, 1)})` : ''}
          </span>
        )}
        {sleep.recentAvg != null && (
          <span className="badge num">
            Sleep {fmtSleepHours(sleep.recentAvg)}
          </span>
        )}
      </div>

      <div className="foot xs muted">
        <div>
          Last night <span className="num">{fmtDate(hrv.latestDay ?? lowestHr.latestDay ?? sleep.latestDay)}</span>
          {connection?.last_synced_at ? <> · Synced {fmtRelativeSync(connection.last_synced_at)}</> : null}
        </div>
      </div>
    </div>
  )
}
