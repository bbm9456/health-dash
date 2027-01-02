import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtDate, today, useApp } from '../lib/app'
import type { DexaRegion, DexaRegionKey, HealthEvent, Note } from '../lib/types'
import { CardSkeleton } from '../components/Skeleton'
import { TrendChart } from '../components/TrendChart'

type MetricKey = 'fat_pct' | 'fat_lb' | 'lean_lb' | 'bmd_g_cm2' | 'volume_cm3'
const METRICS: Record<MetricKey, { label: string; unit: string; color: string; digits: number; lowerIsBetter?: boolean }> = {
  fat_pct: { label: 'Fat %', unit: '%', color: 'var(--s2)', digits: 1, lowerIsBetter: true },
  fat_lb: { label: 'Fat mass', unit: 'lb', color: 'var(--s2)', digits: 1, lowerIsBetter: true },
  lean_lb: { label: 'Lean mass', unit: 'lb', color: 'var(--s1)', digits: 1 },
  bmd_g_cm2: { label: 'Bone density', unit: 'g/cm²', color: 'var(--s7)', digits: 3 },
  volume_cm3: { label: 'Volume', unit: 'cm³', color: 'var(--s2)', digits: 0, lowerIsBetter: true },
}
type SectionKey = 'total' | 'arms' | 'legs' | 'trunk' | 'android' | 'gynoid' | 'visceral'
const SECTIONS: { key: SectionKey; title: string; blurb: string; sides?: [DexaRegionKey, DexaRegionKey]; metrics: MetricKey[] }[] = [
  { key: 'total', title: 'Whole body', blurb: 'Everything, including the head.', metrics: ['fat_pct', 'fat_lb', 'lean_lb', 'bmd_g_cm2'] },
  { key: 'arms', title: 'Arms', blurb: 'Both arms together, or one side at a time.', sides: ['l_arm', 'r_arm'], metrics: ['fat_pct', 'fat_lb', 'lean_lb', 'bmd_g_cm2'] },
  { key: 'legs', title: 'Legs', blurb: 'Both legs together, or one side at a time.', sides: ['l_leg', 'r_leg'], metrics: ['fat_pct', 'fat_lb', 'lean_lb', 'bmd_g_cm2'] },
  { key: 'trunk', title: 'Trunk', blurb: 'Chest, back, abdomen and pelvis.', metrics: ['fat_pct', 'fat_lb', 'lean_lb', 'bmd_g_cm2'] },
  { key: 'android', title: 'Waist', blurb: 'The "android" region around the belly. Part of the trunk.', metrics: ['fat_pct', 'fat_lb', 'lean_lb'] },
  { key: 'gynoid', title: 'Hips', blurb: 'The "gynoid" region, hips and upper thighs. Overlaps the trunk and legs.', metrics: ['fat_pct', 'fat_lb', 'lean_lb'] },
  { key: 'visceral', title: 'Visceral fat', blurb: 'Fat around the organs, inside the abdomen.', metrics: ['fat_lb', 'volume_cm3'] },
]
const PERCENTILE: Partial<Record<SectionKey, Partial<Record<MetricKey, string>>>> = {
  total: { fat_pct: 'fat_pct', bmd_g_cm2: 'bmd' }, visceral: { fat_lb: 'vat_kg' },
}
const OVERVIEW: { key: DexaRegionKey; label: string; section: SectionKey }[] = [
  { key: 'l_arm', label: 'Left arm', section: 'arms' }, { key: 'r_arm', label: 'Right arm', section: 'arms' },
  { key: 'l_leg', label: 'Left leg', section: 'legs' }, { key: 'r_leg', label: 'Right leg', section: 'legs' },
  { key: 'trunk', label: 'Trunk', section: 'trunk' },
]

const digitsFor = (region: SectionKey, k: MetricKey) => (region === 'visceral' && k === 'fat_lb' ? 2 : METRICS[k].digits)
const signed = (d: number, digits: number) => {
  const s = Math.abs(d).toFixed(digits)
  return Number(s) === 0 ? 'No change' : `${d > 0 ? '+' : '−'}${s}`
}
const ordinal = (n: number) => {
  const r = n % 100
  return `${n}${r >= 11 && r <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}
type Scan = { event: HealthEvent; regions: Map<DexaRegionKey, DexaRegion> }
interface ScanDetails { reference_ages?: [number, number]; percentiles?: Record<string, number> }

export function BodyScansPage() {
  const { person } = useApp()
  const [events, setEvents] = useState<HealthEvent[]>([])
  const [regions, setRegions] = useState<DexaRegion[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [picked, setPicked] = useState<{ from: string; to: string } | null>(null)
  const [activeRegion, setActiveRegion] = useState<SectionKey>('total')

  const load = useCallback(async () => {
    if (!person) return
    const [e, r, n] = await Promise.all([
      supabase.from('events').select('*').eq('person_id', person.id).eq('event_type', 'dexa').order('occurred_on'),
      supabase.from('dexa_regions').select('*').eq('person_id', person.id),
      supabase.from('notes').select('*').eq('person_id', person.id).not('dexa_region', 'is', null).order('created_at', { ascending: false }),
    ])
    setErr((e.error ?? r.error ?? n.error)?.message ?? '')
    setEvents((e.data ?? []) as HealthEvent[]); setRegions((r.data ?? []) as DexaRegion[]); setNotes((n.data ?? []) as Note[])
    setLoaded(true)
  }, [person])
  useEffect(() => { void load() }, [load])

  const scans = useMemo<Scan[]>(() => events.map((event) => ({
    event, regions: new Map(regions.filter((r) => r.event_id === event.id).map((r) => [r.region, r])),
  }))
    .filter((s) => s.regions.size > 0)
    .sort((a, b) => a.event.occurred_on.localeCompare(b.event.occurred_on)), [events, regions])

  useEffect(() => {
    if (!loaded || !scans.length) return
    const els = SECTIONS.map((s) => document.getElementById(s.key)).filter((el): el is HTMLElement => !!el)
    if (!els.length) return
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (vis[0]?.target.id) setActiveRegion(vis[0].target.id as SectionKey)
      },
      { rootMargin: '-120px 0px -55% 0px', threshold: 0.05 },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [loaded, scans.length])

  if (!person) return null
  if (!loaded) return <CardSkeleton rows={6} />
  if (!scans.length) return (
    <div>
      <div className="page-head"><div><h1>Body scans</h1></div></div>
      {err ? <div className="err">Could not load scans: {err}</div>
        : <div className="card" style={{ padding: '28px 24px', textAlign: 'center' }}><h2>No scans yet</h2><p className="muted">DEXA scans with a body-region breakdown for {person.display_name} will show up here.</p></div>}
    </div>
  )

  const first = scans[0], last = scans[scans.length - 1], prev = scans[Math.max(0, scans.length - 2)]
  const byId = (id: string | undefined) => scans.find((s) => s.event.id === id)
  let from = byId(picked?.from) ?? prev, to = byId(picked?.to) ?? last
  if (from.event.occurred_on > to.event.occurred_on) [from, to] = [to, from]
  const compare = (a: Scan, b: Scan) => setPicked({ from: a.event.id, to: b.event.id })
  const isPair = (a: Scan, b: Scan) => from === a && to === b
  const options = [...scans].reverse().map((s) => <option key={s.event.id} value={s.event.id}>{fmtDate(s.event.occurred_on)}</option>)

  return (
    <div>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div>
          <h1>Body scans</h1>
          <div className="muted">{scans.length} DEXA {scans.length === 1 ? 'scan' : 'scans'} for {person.display_name}, {fmtDate(first.event.occurred_on)}{scans.length > 1 ? ` to ${fmtDate(last.event.occurred_on)}` : ''}.</div>
        </div>
      </div>

      <div className="comparebar">
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="small muted">Compare</span>
          <select aria-label="Earlier scan" value={from.event.id} onChange={(e) => compare(byId(e.target.value)!, to)}>{options}</select>
          <span className="small muted">with</span>
          <select aria-label="Later scan" value={to.event.id} onChange={(e) => compare(from, byId(e.target.value)!)}>{options}</select>
          {scans.length > 1 && <button type="button" className={`chip ${isPair(prev, last) ? 'on' : ''}`} onClick={() => compare(prev, last)}>Last two scans</button>}
          {scans.length > 2 && <button type="button" className={`chip ${isPair(first, last) ? 'on' : ''}`} onClick={() => compare(first, last)}>First to latest</button>}
        </div>
        <nav className="regionnav" aria-label="Body regions">
          {SECTIONS.map((s) => (
            <a key={s.key} href={`#${s.key}`} className={activeRegion === s.key ? 'active' : undefined} onClick={() => setActiveRegion(s.key)}>
              {s.title}
            </a>
          ))}
        </nav>
      </div>

      {from !== to && <Overview from={from} to={to} />}
      {SECTIONS.map((s) => (
        <Section key={s.key} section={s} scans={scans} from={from} to={to} personId={person.id} sex={person.sex}
          notes={notes.filter((n) => n.dexa_region === s.key)} reload={load} />
      ))}
    </div>
  )
}

function Overview({ from, to }: { from: Scan; to: Scan }) {
  const rows = OVERVIEW.map((o) => {
    const a = from.regions.get(o.key), b = to.regions.get(o.key)
    const diff = (k: 'fat_lb' | 'lean_lb') => (a?.[k] != null && b?.[k] != null ? b[k]! - a[k]! : null)
    return { ...o, fat: diff('fat_lb'), lean: diff('lean_lb') }
  })
  const max = Math.max(0.1, ...rows.flatMap((r) => [Math.abs(r.fat ?? 0), Math.abs(r.lean ?? 0)]))
  const bar = (d: number | null, color: string) => {
    if (d == null) return <span className="muted">–</span>
    const width = (Math.abs(d) / max) * 50
    return (
      <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
        <svg width="100%" height="16" style={{ flex: 1, minWidth: 36 }} aria-hidden="true">
          <rect x="0" y="6" width="100%" height="4" rx="2" fill="var(--surface-2)" />
          <line x1="50%" x2="50%" y1="0" y2="16" stroke="var(--axis)" />
          <rect x={`${d < 0 ? 50 - width : 50}%`} width={`${width}%`} y="3" height="10" rx="3" fill={color} />
        </svg>
        <span className="num small" style={{ width: 70, textAlign: 'right', fontWeight: 500 }}>
          {signed(d, 1)}{Number(d.toFixed(1)) === 0 ? '' : ' lb'}
        </span>
      </div>
    )
  }
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 4 }}>
        <h2 style={{ margin: 0 }}>Where it changed</h2>
        <span className="xs muted num">{fmtDate(from.event.occurred_on)} → {fmtDate(to.event.occurred_on)}</span>
      </div>
      <div className="muted xs" style={{ marginBottom: 10 }}>Bars to the right are gains; bars to the left are losses.</div>
      <div className="scroll">
        <table>
          <thead><tr><th style={{ width: 92 }}>Region</th>
            <th><i className="dot" style={{ background: 'var(--s2)', marginRight: 5 }} /> Fat</th>
            <th><i className="dot" style={{ background: 'var(--s1)', marginRight: 5 }} /> Lean mass</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}><td><a href={`#${r.section}`} style={{ fontWeight: 500 }}>{r.label}</a></td><td>{bar(r.fat, 'var(--s2)')}</td><td>{bar(r.lean, 'var(--s1)')}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Section({ section, scans, from, to, notes, personId, sex, reload }: {
  section: (typeof SECTIONS)[number]; scans: Scan[]; from: Scan; to: Scan; notes: Note[]
  personId: string; sex: string | null; reload: () => Promise<void>
}) {
  const [side, setSide] = useState<DexaRegionKey>(section.key)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [open, setOpen] = useState<'none' | 'table' | 'notes'>('none')
  const same = from === to
  const val = (s: Scan, k: MetricKey, r: DexaRegionKey = side) => s.regions.get(r)?.[k] ?? null
  const details = (to.event.details ?? {}) as ScanDetails
  const ages = details.reference_ages
  const group = sex === 'male' ? 'men' : sex === 'female' ? 'women' : 'people'

  return (
    <section className="card region" id={section.key}>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h2 style={{ margin: 0 }}>{section.title}</h2><div className="muted xs">{section.blurb}</div></div>
        {section.sides && (
          <div className="row" style={{ gap: 6 }}>
            {([[section.key, 'Both'], [section.sides[0], 'Left'], [section.sides[1], 'Right']] as [DexaRegionKey, string][]).map(([k, l]) => (
              <button type="button" key={k} className={`chip ${side === k ? 'on' : ''}`} aria-pressed={side === k} onClick={() => setSide(k)}>{l}</button>
            ))}
          </div>
        )}
      </div>

      <div className="metrics">
        {section.metrics.map((k) => {
          const M = METRICS[k], digits = digitsFor(section.key, k)
          const a = val(from, k), b = val(to, k)
          const pk = PERCENTILE[section.key]?.[k]
          const pct = pk ? details.percentiles?.[pk] : undefined
          const diff = !same && a != null && b != null ? b - a : null
          const diffZero = diff != null && Number(Math.abs(diff).toFixed(digits)) === 0
          const goodDelta = diff != null && !diffZero && (M.lowerIsBetter ? diff < 0 : diff > 0)
          return (
            <div className="metric" key={k}>
              <div className="eyebrow">{M.label}</div>
              <div style={{ marginTop: 4 }}><span className="big num">{b == null ? '–' : b.toFixed(digits)}</span> <span className="muted small">{M.unit}</span></div>
              <div className="xs num" style={{ minHeight: 24, marginTop: 4, marginBottom: 4 }}>
                {diff != null && (
                  <span className="row" style={{ gap: 6 }}>
                    <span className={`badge ${diffZero ? '' : goodDelta ? 'badge-good' : 'badge-warning'}`} style={{ padding: '1px 7px', fontSize: 11.5 }}>
                      {signed(diff, digits)}
                    </span>
                    <span className="muted">from {a!.toFixed(digits)}</span>
                  </span>
                )}
              </div>
              <TrendChart label={`${section.title} ${M.label}`} unit={M.unit} color={M.color} fmt={(n) => n.toFixed(digits)}
                fromId={from.event.id} toId={to.event.id} hoverId={hoverId} onHover={setHoverId}
                points={scans.flatMap((s) => { const v = val(s, k); return v == null ? [] : [{ id: s.event.id, date: s.event.occurred_on, value: v }] })} />
              {pct != null && ages && <div className="muted xs" style={{ marginTop: 4 }}>{ordinal(pct)} percentile for {group} {ages[0]}–{ages[1]}</div>}
            </div>
          )
        })}
      </div>

      {section.sides && (
        <div className="scroll" style={{ marginTop: 16 }}>
          <table>
            <thead><tr><th>Left and right · {fmtDate(to.event.occurred_on)}</th>{section.metrics.map((k) => <th key={k}>{METRICS[k].label}{METRICS[k].unit === '%' ? '' : ` (${METRICS[k].unit})`}</th>)}</tr></thead>
            <tbody>
              {section.sides.map((r, i) => (
                <tr key={r}><td><b>{i ? 'Right' : 'Left'}</b></td>{section.metrics.map((k) => <td key={k} className="num">{val(to, k, r)?.toFixed(METRICS[k].digits) ?? '–'}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <button type="button" className={`chip ${open === 'table' ? 'on' : ''}`} aria-expanded={open === 'table'} onClick={() => setOpen(open === 'table' ? 'none' : 'table')}>All scans</button>
        <button type="button" className={`chip ${open === 'notes' ? 'on' : ''}`} aria-expanded={open === 'notes'} onClick={() => setOpen(open === 'notes' ? 'none' : 'notes')}>Notes{notes.length ? ` (${notes.length})` : ''}</button>
      </div>
      {open === 'table' && (
        <div className="scroll" style={{ marginTop: 10 }}>
          <table>
            <thead><tr><th>Scan</th>{section.metrics.map((k) => <th key={k}>{METRICS[k].label}{METRICS[k].unit === '%' ? '' : ` (${METRICS[k].unit})`}</th>)}</tr></thead>
            <tbody>
              {[...scans].reverse().map((s) => (
                <tr key={s.event.id} style={s === from || s === to ? { background: 'var(--accent-soft)' } : undefined}>
                  <td className="small num">{fmtDate(s.event.occurred_on)}</td>
                  {section.metrics.map((k) => <td key={k} className="num">{val(s, k)?.toFixed(digitsFor(section.key, k)) ?? '–'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open === 'notes' && <RegionNotes region={section.key} title={section.title} notes={notes} scans={scans} to={to} personId={personId} reload={reload} />}
    </section>
  )
}

function RegionNotes({ region, title, notes, scans, to, personId, reload }: {
  region: SectionKey; title: string; notes: Note[]; scans: Scan[]; to: Scan; personId: string; reload: () => Promise<void>
}) {
  const [body, setBody] = useState('')
  const [onScan, setOnScan] = useState(false)
  const [err, setErr] = useState('')
  const add = async () => {
    const { error } = await supabase.from('notes').insert({
      person_id: personId, dexa_region: region, event_id: onScan ? to.event.id : null,
      noted_on: onScan ? to.event.occurred_on : today(), body: body.trim(),
    })
    if (error) return setErr(error.message)
    setBody(''); setErr(''); void reload()
  }
  const remove = async (n: Note) => {
    const { error } = await supabase.from('notes').delete().eq('id', n.id)
    if (error) return setErr(error.message)
    void reload()
  }
  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <button type="button" className={`chip ${onScan ? '' : 'on'}`} onClick={() => setOnScan(false)}>In general</button>
        <button type="button" className={`chip ${onScan ? 'on' : ''}`} onClick={() => setOnScan(true)}>About the {fmtDate(to.event.occurred_on)} scan</button>
      </div>
      <textarea aria-label={`Note about ${title}`} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What was going on around this scan?" />
      <div className="row" style={{ marginTop: 8 }}><button type="button" className="primary" disabled={!body.trim()} onClick={add}>Add note</button></div>
      {err && <div className="err">{err}</div>}
      {notes.map((n) => {
        const scan = scans.find((s) => s.event.id === n.event_id)
        return (
          <div key={n.id} style={{ padding: '10px 0', borderTop: '1px solid var(--grid)', marginTop: 8 }}>
            <div className="row between">
              <span className="muted xs">{scan ? `On the ${fmtDate(scan.event.occurred_on)} scan` : `General · ${fmtDate(n.noted_on)}`}</span>
              <button type="button" className="link xs danger" onClick={() => remove(n)}>Delete</button>
            </div>
            <div className="pre small" style={{ marginTop: 3 }}>{n.body}</div>
          </div>
        )
      })}
    </div>
  )
}
