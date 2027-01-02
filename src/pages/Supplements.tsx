import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Dna, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getInterventions, getVariants, invalidatePerson } from '../lib/cache'
import { useReview } from '../lib/reviewContext'
import { fmtDate, today, useApp } from '../lib/app'
import { yearsBefore } from '../lib/dates'
import { genesForIntervention } from '../lib/genetics'
import { changeReason, changesOf, changeText, doseText, groupPeriods, isOngoing } from '../lib/interventions'
import { CATALOG_KINDS, KIND_LABELS, type CatalogItem, type Intervention, type InterventionKind, type Variant } from '../lib/types'
import { InterventionForm } from '../components/Forms'
import { DailyTotals, IngredientList } from '../components/Formula'
import { HistoryChart } from '../components/HistoryChart'
import { CardSkeleton } from '../components/Skeleton'
import { CatalogForm, ChangeDoseForm, IngredientsForm, StartForm, StopForm } from '../components/SupplementForms'

const RANGES = [{ label: '1 year', y: 1 }, { label: '3 years', y: 3 }, { label: '5 years', y: 5 }, { label: 'All', y: 0 }]
const LOG_PAGE = 25

type Dialog =
  | { type: 'start'; item?: CatalogItem } | { type: 'dose'; period: Intervention } | { type: 'stop'; periods: Intervention[] }
  | { type: 'edit' | 'ingredients'; period: Intervention } | { type: 'catalog'; item?: CatalogItem }

const KindBadge = ({ kind }: { kind: InterventionKind }) => kind === 'supplement' ? null : (
  <span className="badge" style={{ marginLeft: 8 }}>{kind === 'peptide' && <i className="dot" style={{ background: 'var(--s8)' }} />}{KIND_LABELS[kind]}</span>
)

/** How many findings a gene has, and each marker's result once, since several reports can cover the same one. */
const findingsText = (found: Variant[]) => {
  const results = [...new Set(found.map((v) => [v.rsid, v.genotype].filter(Boolean).join(' ')).filter(Boolean))]
  return `${found.length} ${found.length === 1 ? 'finding' : 'findings'}${results.length ? `: ${results.join(', ')}` : ''}`
}

export function SupplementsPage() {
  const { person } = useApp()
  const { refresh: refreshReview } = useReview()
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [periods, setPeriods] = useState<Intervention[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showHidden, setShowHidden] = useState(false)
  const [years, setYears] = useState(0)
  const [logLimit, setLogLimit] = useState(LOG_PAGE)

  const load = useCallback(async (force = false) => {
    if (!person) return
    try {
      if (force) invalidatePerson(person.id, 'interventions')
      const [c, allInts, v] = await Promise.all([
        supabase.from('intervention_catalog').select('*').eq('person_id', person.id).order('name'),
        getInterventions(person.id),
        getVariants(person.id).catch(() => []), // the page works without DNA findings
      ])
      if (c.error) throw c.error
      const meds = allInts.filter((x) => (CATALOG_KINDS as string[]).includes(x.kind)).sort((a, b) => a.started_on.localeCompare(b.started_on))
      setErr(''); setCatalog((c.data ?? []) as CatalogItem[]); setPeriods(meds); setVariants(v); setSelected(new Set())
    } catch (e) {
      setErr((e as { message?: string }).message ?? 'Could not load supplements.')
    } finally {
      setLoaded(true)
    }
  }, [person])
  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load(false) }
    void run()
    return () => { active = false }
  }, [load])
  const onMutated = useCallback(() => { void load(true); void refreshReview() }, [load, refreshReview])

  const itemById = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog])
  const current = useMemo(() => periods.filter(isOngoing).sort((a, b) => a.name.localeCompare(b.name)), [periods])
  const rows = useMemo(() => groupPeriods(periods), [periods])
  const changes = useMemo(() => changesOf(periods).sort((a, b) => b.date.localeCompare(a.date) || a.item.name.localeCompare(b.item.name)), [periods])

  const from = useMemo(() => {
    const now = today()
    if (years) return yearsBefore(now, years)
    const first = periods[0]?.started_on
    const fallback = yearsBefore(now, 1)
    return first && first < fallback ? first : fallback
  }, [periods, years])
  const lastPeriodByCatalog = useMemo(() => {
    const m = new Map<string, Intervention>()
    for (const p of periods) if (p.catalog_id) m.set(p.catalog_id, p)
    return m
  }, [periods])
  const visibleRows = rows.filter((r) => r.some((i) => isOngoing(i) || (i.stop_date_unknown ? i.started_on : i.stopped_on!) >= from))
  const visibleChanges = changes.filter((c) => c.date >= from)

  if (!person) return null
  if (err) return <div className="err">Couldn't load supplements: {err}</div>
  if (!loaded) return <CardSkeleton rows={6} />

  const lastPeriod = (c: CatalogItem) => lastPeriodByCatalog.get(c.id)
  const list = catalog.filter((c) => showHidden || !c.hidden)
  const hiddenCount = catalog.filter((c) => c.hidden).length
  const setHidden = async (c: CatalogItem, hidden: boolean) => {
    const { error } = await supabase.from('intervention_catalog').update({ hidden }).eq('id', c.id)
    if (error) return setErr(error.message)
    void load()
  }
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const statusBadge = (c: CatalogItem) => {
    const p = lastPeriod(c)
    if (!p) return <span className="muted small">Never taken</span>
    if (isOngoing(p)) return <span className="badge badge-good">Taking now</span>
    return <span className="muted small">{p.stop_date_unknown ? 'Stopped, date unknown' : `Stopped ${fmtDate(p.stopped_on)}`}</span>
  }
  const close = () => setDialog(null)

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Supplements</h1>
          <div className="muted">What {person.display_name} takes now, and every change over time. Medications and peptides are here too.</div>
        </div>
        <button type="button" className="primary" onClick={() => setDialog({ type: 'start' })}><Plus size={15} /> Add supplement</button>
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <h2 style={{ margin: 0 }}>Taking now</h2>
            <span className="badge badge-accent num">{current.length}</span>
          </div>
          {selected.size > 0 && <div className="row">
            <button type="button" className="link small" onClick={() => setSelected(new Set())}>Clear</button>
            <button type="button" className="danger" onClick={() => setDialog({ type: 'stop', periods: current.filter((p) => selected.has(p.id)) })}>Stop {selected.size} selected</button>
          </div>}
        </div>
        {current.length === 0 ? <p className="muted">Nothing right now. Add a supplement, or start one from your pick list below.</p> : (
          <div className="scroll"><table className="stack">
            <thead><tr>
              <th style={{ width: 34 }}><input type="checkbox" aria-label="Select all" checked={selected.size === current.length}
                onChange={(e) => setSelected(new Set(e.target.checked ? current.map((p) => p.id) : []))} /></th>
              <th>Name</th><th>Dose</th><th>At this dose since</th><th /></tr></thead>
            <tbody>{current.map((p) => (
              <tr key={p.id}>
                <td><input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} /></td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    <b>{p.name}</b>
                    <KindBadge kind={p.kind} />
                    {genesForIntervention(p, variants).map(({ gene, variants: found, caution, reason }) => (
                      <Link
                        key={gene}
                        to="/genetics"
                        className={`badge ${caution ? 'badge-warning' : 'badge-accent'}`}
                        style={{ textDecoration: 'none' }}
                        title={`${gene}: ${reason}. ${findingsText(found)}`}
                      >
                        {caution ? <AlertTriangle size={11} /> : <Dna size={11} />}
                        {gene}
                      </Link>
                    ))}
                  </div>
                  <div className="muted xs">{itemById.get(p.catalog_id ?? '')?.brand}</div>
                  {p.formula && <IngredientList formula={p.formula} perDay={p.units_per_day == null ? null : Number(p.units_per_day)} />}
                </td>
                <td>{doseText(p) || <span className="muted">Not recorded</span>}</td>
                <td className="num small" style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.started_on)}</td>
                <td><div className="row actions">
                  {p.kind === 'supplement' && p.catalog_id && <button type="button" className="link small" onClick={() => setDialog({ type: 'ingredients', period: p })}>{p.formula ? 'Ingredients' : 'Add ingredients'}</button>}
                  <button type="button" className="link small" onClick={() => setDialog({ type: 'dose', period: p })}>Change dose</button>
                  <button type="button" className="link small" onClick={() => setDialog({ type: 'stop', periods: [p] })}>Stop</button>
                  <button type="button" className="link small" onClick={() => setDialog({ type: 'edit', period: p })}>Edit</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <DailyTotals current={current} />

      {periods.length > 0 && (
        <div className="card">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>History</h2>
            <div className="row">{RANGES.map((r) => <button type="button" key={r.y} className={`chip ${years === r.y ? 'on' : ''}`} onClick={() => { setYears(r.y); setLogLimit(LOG_PAGE) }}>{r.label}</button>)}</div>
          </div>
          {visibleRows.length > 0
            ? <HistoryChart rows={visibleRows} from={from} onSelect={(period) => setDialog({ type: 'edit', period })} />
            : <p className="muted">Nothing taken in this period.</p>}
          <h3 style={{ margin: '22px 0 4px' }}>Changes</h3>
          {visibleChanges.length === 0 && <p className="muted small">No changes in this period.</p>}
          {visibleChanges.slice(0, logLimit).map((c) => (
            <div className="feed-item" key={c.key}>
              <div className="muted small num">{fmtDate(c.date)}</div>
              <div>
                <div className="row" style={{ gap: 8 }}><span>{changeText(c)}</span>
                  <button type="button" className="link xs" onClick={() => setDialog({ type: 'edit', period: c.item })}>Edit</button></div>
                {changeReason(c) && <div className="xs muted" style={{ marginTop: 2 }}>{changeReason(c)}</div>}
              </div>
            </div>
          ))}
          {visibleChanges.length > logLimit && <button type="button" style={{ marginTop: 12 }} onClick={() => setLogLimit((n) => n + LOG_PAGE)}>Show more ({visibleChanges.length - logLimit})</button>}
        </div>
      )}

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Pick list</h2>
          <div className="row">
            {hiddenCount > 0 && <label className="row small" style={{ margin: 0, gap: 6, cursor: 'pointer' }}><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden ({hiddenCount})</label>}
            <button type="button" onClick={() => setDialog({ type: 'catalog' })}><Plus size={14} /> Add to pick list</button>
          </div>
        </div>
        {list.length === 0 ? <p className="muted">Anything you add is saved here, ready to pick again.</p> : (
          <div className="scroll"><table className="stack">
            <thead><tr><th>Name</th><th>Usual dose</th><th>Status</th><th /></tr></thead>
            <tbody>{list.map((c) => {
              const last = lastPeriod(c)
              const taking = !!last && isOngoing(last)
              return (
                <tr key={c.id} style={{ opacity: c.hidden ? 0.55 : 1 }}>
                  <td><b>{c.name}</b><KindBadge kind={c.kind} /><div className="muted xs">{c.brand}</div></td>
                  <td className="small">{doseText({ dose: c.default_dose, frequency: c.default_frequency }) || <span className="muted">Not recorded</span>}</td>
                  <td>{statusBadge(c)}</td>
                  <td><div className="row actions">
                    {!taking && <button type="button" className="link small" onClick={() => setDialog({ type: 'start', item: c })}>{last ? 'Restart' : 'Start'}</button>}
                    <button type="button" className="link small" onClick={() => setDialog({ type: 'catalog', item: c })}>Edit</button>
                    {!taking && <button type="button" className="link small" onClick={() => setHidden(c, !c.hidden)}>{c.hidden ? 'Unhide' : 'Hide'}</button>}
                  </div></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </div>

      {dialog?.type === 'start' && <StartForm item={dialog.item} onClose={close} onSaved={onMutated} />}
      {dialog?.type === 'dose' && <ChangeDoseForm current={dialog.period} onClose={close} onSaved={onMutated} />}
      {dialog?.type === 'stop' && <StopForm items={dialog.periods} onClose={close} onSaved={onMutated} />}
      {dialog?.type === 'ingredients' && <IngredientsForm period={dialog.period} brand={itemById.get(dialog.period.catalog_id ?? '')?.brand ?? null} onClose={close} onSaved={onMutated} />}
      {dialog?.type === 'edit' && <InterventionForm item={dialog.period} onClose={close} onSaved={onMutated} />}
      {dialog?.type === 'catalog' && <CatalogForm item={dialog.item} used={!!dialog.item && !!lastPeriod(dialog.item)} onClose={close} onSaved={onMutated} />}
    </div>
  )
}
