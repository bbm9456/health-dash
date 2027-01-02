import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  Clock,
  Dna,
  Droplets,
  ExternalLink,
  HeartPulse,
  Layers,
  Leaf,
  Pencil,
  Pill,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  TestTube2,
  Upload,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getInterventions, getMeasurements, getTargets, getVariants, invalidatePerson } from '../lib/cache'
import { fmtNum, today, useApp } from '../lib/app'
import {
  classifySignificance,
  computeGeneticGaps,
  dbsnpUrl,
  domainOf,
  GENETIC_DOMAINS,
  matchInterventionsForVariant,
  relatedSlugsOf,
  SIGNIFICANCE_PRESETS,
  STARTER_PRESETS,
  type GeneticDomainKey,
  type GeneticPreset,
  type InterventionMatch,
  type SignificanceTier,
} from '../lib/genetics'
import { compareFindings, splitNote } from '../lib/geneticConflicts'
import { conditionsIn, findingMatcher, IMPACT_SECTIONS, impactOf, searchableFinding, type ImpactLevel } from '../lib/geneticImpact'
import { doseText, isOngoing } from '../lib/interventions'
import { latestRows, needsAttention, type Row } from '../lib/series'
import type { Biomarker, Intervention, Measurement, Target, Variant } from '../lib/types'
import { Modal } from '../components/Modal'
import { CardSkeleton } from '../components/Skeleton'
import { statusColor } from '../lib/charts'

type GroupMode = 'impact' | 'domain' | 'source' | 'significance' | 'alpha'
type TierFilter = 'all' | SignificanceTier

const DOMAIN_ICON: Record<GeneticDomainKey, ReactNode> = {
  heart: <HeartPulse size={15} />,
  methylation: <Leaf size={15} />,
  metabolic: <Droplets size={15} />,
  pharma: <Pill size={15} />,
  hereditary: <ShieldAlert size={15} />,
  longevity: <Brain size={15} />,
  other: <Dna size={15} />,
}

const IMPACT_ICON: Record<ImpactLevel, ReactNode> = {
  high: <AlertTriangle size={15} />,
  medium: <ShieldAlert size={15} />,
  low: <Dna size={15} />,
  unclear: <Search size={15} />,
  fine: <CheckCircle2 size={15} />,
}

const TIER_SECTIONS: { key: SignificanceTier; title: string; blurb: string }[] = [
  { key: 'risk', title: 'Risk & actionable', blurb: 'Variants associated with elevated risk or notable functional changes.' },
  { key: 'carrier', title: 'Carrier & drug response', blurb: 'Carrier status, pharmacogenomic traits, or uncertain findings.' },
  { key: 'typical', title: 'Typical & protective', blurb: 'Normal, benign, or favorable variants.' },
  { key: 'other', title: 'Uncategorized', blurb: 'Findings without a significance label yet.' },
]

export function GeneticsPage() {
  const { person, biomarkers, conversions } = useApp()
  const [rows, setRows] = useState<Variant[]>([])
  const [meas, setMeas] = useState<Measurement[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [loaded, setLoaded] = useState(false)
  const [edit, setEdit] = useState<{ variant: Variant | null; preset?: GeneticPreset } | null>(null)
  const [q, setQ] = useState('')
  const [groupBy, setGroupBy] = useState<GroupMode>('impact')
  const [tierFilter, setTierFilter] = useState<TierFilter>('all')
  const [sourceFilter, setSourceFilter] = useState('')
  const [allConditions, setAllConditions] = useState(false)
  const [allChecks, setAllChecks] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [err, setErr] = useState('')

  const load = useCallback(async (force = false) => {
    if (!person) return
    try {
      if (force) invalidatePerson(person.id, 'variants')
      const [v, m, tRes, iRes] = await Promise.all([
        getVariants(person.id),
        getMeasurements(person.id),
        getTargets(person.id),
        getInterventions(person.id),
      ])
      setRows(v)
      setMeas(m)
      setTargets(tRes)
      setInterventions(iRes)
      setErr('')
    } catch (e) {
      setErr((e as { message?: string }).message ?? 'Could not load genetics data.')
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

  const biomarkerBySlug = useMemo(() => new Map(biomarkers.map((b) => [b.slug, b])), [biomarkers])
  const labRows = useMemo(() => latestRows(meas, targets, biomarkers, conversions), [meas, targets, biomarkers, conversions])
  const labBySlug = useMemo(() => new Map(labRows.map((r) => [r.b.slug, r])), [labRows])
  const ongoing = useMemo(() => interventions.filter(isOngoing), [interventions])
  const gaps = useMemo(() => computeGeneticGaps(rows, labRows, biomarkers, ongoing, today()), [rows, labRows, biomarkers, ongoing])

  const relatedById = useMemo(() => {
    const m = new Map<string, { b: Biomarker; row: Row | undefined }[]>()
    for (const r of rows) {
      const list = relatedSlugsOf(r)
        .map((slug) => ({ b: biomarkerBySlug.get(slug), row: labBySlug.get(slug) }))
        .filter((x): x is { b: Biomarker; row: Row | undefined } => !!x.b)
      if (list.length) m.set(r.id, list)
    }
    return m
  }, [rows, biomarkerBySlug, labBySlug])
  const stackById = useMemo(() => {
    const m = new Map<string, ReturnType<typeof matchInterventionsForVariant>>()
    for (const r of rows) {
      const list = matchInterventionsForVariant(r, ongoing)
      if (list.length) m.set(r.id, list)
    }
    return m
  }, [rows, ongoing])
  const comparison = useMemo(() => compareFindings(rows), [rows])
  const conflictIds = useMemo(() => new Set(comparison.conflicts.flatMap((c) => c.ids)), [comparison])

  const sources = useMemo(
    () => [...new Set(rows.map((r) => r.source?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b)),
    [rows],
  )

  const counts = useMemo(() => {
    let risk = 0, carrier = 0, typical = 0
    for (const r of rows) {
      const t = classifySignificance(r.significance).tier
      if (t === 'risk') risk++
      else if (t === 'carrier') carrier++
      else if (t === 'typical') typical++
    }
    return { total: rows.length, risk, carrier, typical }
  }, [rows])

  const impact = useMemo(() => new Map(rows.map((r) => [r.id, impactOf(r, person?.sex)])), [rows, person])
  const findings = useMemo(() => rows.map(searchableFinding), [rows])
  const conditions = useMemo(() => conditionsIn(findings, impact), [findings, impact])
  const query = useDeferredValue(q)

  const filtered = useMemo(() => {
    const matches = findingMatcher(query)
    return findings.filter((f) => {
      const r = f.v
      if (tierFilter !== 'all' && classifySignificance(r.significance).tier !== tierFilter) return false
      if (sourceFilter && (r.source?.trim() ?? '') !== sourceFilter) return false
      return matches(f)
    }).map((f) => f.v)
  }, [findings, query, tierFilter, sourceFilter])

  const sortPriority = useCallback((list: Variant[]) =>
    [...list].sort((a, b) =>
      (impact.get(b.id)?.score ?? 0) - (impact.get(a.id)?.score ?? 0)
      || classifySignificance(a.significance).rank - classifySignificance(b.significance).rank
      || (a.gene ?? '').localeCompare(b.gene ?? '')
      || (a.rsid ?? '').localeCompare(b.rsid ?? ''),
    ), [impact])

  const groups = useMemo(() => {
    if (groupBy === 'impact') {
      return IMPACT_SECTIONS
        .map((sec) => ({ ...sec, icon: IMPACT_ICON[sec.key], items: sortPriority(filtered.filter((r) => impact.get(r.id)?.level === sec.key)) }))
        .filter((g) => g.items.length > 0)
    }
    if (groupBy === 'alpha') {
      const sorted = [...filtered].sort((a, b) => (a.gene ?? '').localeCompare(b.gene ?? '') || (a.rsid ?? '').localeCompare(b.rsid ?? ''))
      return sorted.length ? [{ key: 'all', title: 'All findings (A–Z)', blurb: '', icon: <Dna size={15} />, items: sorted }] : []
    }
    if (groupBy === 'source') {
      return [...new Set(filtered.map((r) => r.source?.trim() || ''))]
        .sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
        .map((src) => ({
          key: src || 'none',
          title: src || 'No source recorded',
          blurb: '',
          icon: <Layers size={15} />,
          items: sortPriority(filtered.filter((r) => (r.source?.trim() || '') === src)),
        }))
    }
    if (groupBy === 'significance') {
      return TIER_SECTIONS
        .map((sec) => ({
          key: sec.key,
          title: sec.title,
          blurb: sec.blurb,
          icon: sec.key === 'risk' ? <AlertTriangle size={15} /> : sec.key === 'carrier' ? <Pill size={15} /> : sec.key === 'typical' ? <CheckCircle2 size={15} /> : <Dna size={15} />,
          items: sortPriority(filtered.filter((r) => classifySignificance(r.significance).tier === sec.key)),
        }))
        .filter((g) => g.items.length > 0)
    }
    return GENETIC_DOMAINS
      .map((d) => ({
        key: d.key,
        title: d.title,
        blurb: d.blurb,
        icon: DOMAIN_ICON[d.key],
        items: sortPriority(filtered.filter((r) => domainOf(r) === d.key)),
      }))
      .filter((g) => g.items.length > 0)
  }, [filtered, groupBy, impact, sortPriority])

  if (!person) return null

  const toggleTier = (t: TierFilter) => setTierFilter((cur) => (cur === t ? 'all' : t))

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Genetics</h1>
          <div className="muted">DNA findings for {person.display_name}, connected to live biomarkers and active supplements.</div>
        </div>
        <div className="row">
          <Link to="/import"><button type="button"><Upload size={15} /> Import PDF</button></Link>
          <button type="button" className="primary" onClick={() => setEdit({ variant: null })}><Plus size={15} /> Add a finding</button>
        </div>
      </div>

      {err && <div className="err" style={{ marginBottom: 14 }}>Could not load genetics: {err}</div>}

      {!loaded ? (
        <CardSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <div className="card" style={{ padding: '28px 26px' }}>
          <div className="row between" style={{ gap: 16 }}>
            <div>
              <h2 style={{ marginBottom: 4 }}>No genetic findings recorded yet</h2>
              <p className="muted small" style={{ maxWidth: 560 }}>
                Import a genetic report PDF (23andMe, Invitae, clinical or longevity panel) to extract variants automatically, or pick a common starter marker below to enter it by hand.
              </p>
            </div>
            <div className="row">
              <Link to="/import"><button type="button" className="primary"><Upload size={15} /> Import report</button></Link>
              <button type="button" onClick={() => setEdit({ variant: null })}><Plus size={15} /> Custom finding</button>
            </div>
          </div>

          <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--grid)' }}>
            <div className="eyebrow">Quick-add common markers</div>
            <div className="preset-grid">
              {STARTER_PRESETS.map((p) => (
                <button
                  key={p.gene}
                  type="button"
                  className="preset-btn"
                  onClick={() => setEdit({ variant: null, preset: p })}
                >
                  <div className="row between" style={{ width: '100%', flexWrap: 'nowrap' }}>
                    <b style={{ fontFamily: 'var(--font-display)', fontSize: 14.5 }}>{p.gene}</b>
                    <span className="xs muted num">{p.rsid.split(' ')[0]}</span>
                  </div>
                  <span className="xs muted">{p.note}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="kpi-strip">
            <button type="button" className={`kpi-btn ${tierFilter === 'risk' ? 'active' : ''}`} onClick={() => toggleTier('risk')}>
              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: counts.risk > 0 ? 'var(--critical-bg)' : 'var(--surface-2)', color: counts.risk > 0 ? 'var(--critical-ink)' : 'var(--ink-3)' }}>
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <div className="eyebrow">Risk / Actionable</div>
                  <div className="kpi-val num">{counts.risk}</div>
                </div>
              </div>
            </button>

            <button type="button" className={`kpi-btn ${tierFilter === 'carrier' ? 'active' : ''}`} onClick={() => toggleTier('carrier')}>
              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: counts.carrier > 0 ? 'var(--moderate-bg)' : 'var(--surface-2)', color: counts.carrier > 0 ? 'var(--moderate-ink)' : 'var(--ink-3)' }}>
                  <Pill size={18} />
                </div>
                <div>
                  <div className="eyebrow">Carrier / Drug</div>
                  <div className="kpi-val num">{counts.carrier}</div>
                </div>
              </div>
            </button>

            <button type="button" className={`kpi-btn ${tierFilter === 'typical' ? 'active' : ''}`} onClick={() => toggleTier('typical')}>
              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: counts.typical > 0 ? 'var(--good-bg)' : 'var(--surface-2)', color: counts.typical > 0 ? 'var(--good-ink)' : 'var(--ink-3)' }}>
                  <CheckCircle2 size={18} />
                </div>
                <div>
                  <div className="eyebrow">Typical / Protective</div>
                  <div className="kpi-val num">{counts.typical}</div>
                </div>
              </div>
            </button>

            <button type="button" className={`kpi-btn ${tierFilter === 'all' ? 'active' : ''}`} onClick={() => setTierFilter('all')}>
              <div className="kpi-card">
                <div className="kpi-icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}>
                  <Layers size={18} />
                </div>
                <div>
                  <div className="eyebrow">All findings</div>
                  <div className="kpi-val num">{counts.total}</div>
                </div>
              </div>
            </button>
          </div>

          {gaps.length > 0 && (
            <div className="card">
              <div className="row between" style={{ marginBottom: 12 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Sparkles size={16} style={{ color: 'var(--accent)' }} />
                  <h2 style={{ margin: 0 }}>Actionable checks</h2>
                  <span className="badge badge-accent num">{gaps.length}</span>
                </div>
                <span className="xs muted">For discussion with your clinician — not medical advice</span>
              </div>
              <div className="gap-list">
                {(allChecks ? gaps : gaps.slice(0, 3)).map((g) => (
                  <div className="gap-item" key={g.key}>
                    <div className="row" style={{ gap: 10 }}>
                      <span
                        className={`badge ${
                          g.kind === 'caution' ? 'badge-critical'
                            : g.kind === 'off_range' ? 'badge-warning'
                              : g.kind === 'overdue' ? 'badge-moderate' : 'badge-accent'
                        }`}
                      >
                        {g.kind === 'caution' ? <AlertTriangle size={11} /> : g.kind === 'overdue' ? <Clock size={11} /> : <TestTube2 size={11} />}
                        {g.kind === 'caution' ? 'Check stack' : g.kind === 'off_range' ? 'Off range' : g.kind === 'overdue' ? 'Overdue' : 'Untested'}
                      </span>
                      <div>
                        <div className="small" style={{ fontWeight: 600 }}>{g.title}</div>
                        <div className="xs muted">{g.detail}</div>
                      </div>
                    </div>
                    {g.to && (
                      <Link to={g.to} className="row small" style={{ gap: 4, fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {g.cta} <ArrowRight size={13} />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
              {gaps.length > 3 && (
                <button type="button" className="link small" style={{ marginTop: 10 }} onClick={() => setAllChecks((x) => !x)}>
                  {allChecks ? 'Show fewer' : `Show all ${gaps.length} checks`}
                </button>
              )}
            </div>
          )}

          <div className="toolbar">
            <div className="input-icon" style={{ flex: '1 1 260px', maxWidth: 380 }}>
              <Search aria-hidden="true" />
              <input type="search" aria-label="Search genetic findings" placeholder="Search a condition, gene or keyword…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>

            <div className="row" style={{ gap: 6 }}>
              <button type="button" className={`chip ${groupBy === 'impact' ? 'on' : ''}`} onClick={() => setGroupBy('impact')}>Most impactful</button>
              <button type="button" className={`chip ${groupBy === 'domain' ? 'on' : ''}`} onClick={() => setGroupBy('domain')}>By health area</button>
              <button type="button" className={`chip ${groupBy === 'source' ? 'on' : ''}`} onClick={() => setGroupBy('source')}>By source</button>
              <button type="button" className={`chip ${groupBy === 'significance' ? 'on' : ''}`} onClick={() => setGroupBy('significance')}>By significance</button>
              <button type="button" className={`chip ${groupBy === 'alpha' ? 'on' : ''}`} onClick={() => setGroupBy('alpha')}>All A–Z</button>
            </div>

            {sources.length > 1 && (
              <select aria-label="Filter by source" style={{ width: 'auto', maxWidth: '100%', marginLeft: 'auto' }} value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
                <option value="">All sources ({sources.length})</option>
                {sources.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </div>

          {conditions.length > 0 && (
            <div className="row" style={{ gap: 6, marginBottom: 14 }}>
              <span className="xs muted">Conditions:</span>
              {(allConditions ? conditions : conditions.slice(0, 8)).map((c) => (
                <button key={c.label} type="button" className={`chip ${q === c.label ? 'on' : ''}`} aria-pressed={q === c.label} onClick={() => setQ(q === c.label ? '' : c.label)}>
                  {c.label} <span className="num">({c.count})</span>
                </button>
              ))}
              {conditions.length > 8 && (
                <button type="button" className="link small" onClick={() => setAllConditions((x) => !x)}>{allConditions ? 'Show fewer' : `${conditions.length - 8} more`}</button>
              )}
            </div>
          )}

          {(query.trim() || groupBy === 'impact') && (
            <p className="xs muted" style={{ marginBottom: 14 }} aria-live="polite">
              {query.trim() && <>{filtered.length} {filtered.length === 1 ? 'finding matches' : 'findings match'} “{query.trim()}”. </>}
              {groupBy === 'impact' && 'The order is an estimate from each finding\'s own wording: how serious the condition is, how big the effect is and how strong the evidence looks. It is not a medical risk score.'}
            </p>
          )}

          {groupBy === 'source' && groups.length > 1 && (
            <div className="row" style={{ gap: 6, marginBottom: 18 }}>
              <span className="xs muted">Jump to:</span>
              {groups.map((g, i) => (
                <button key={g.key} type="button" className="chip" onClick={() => document.getElementById(`source-${i}`)?.scrollIntoView({ behavior: 'smooth' })}>
                  {g.title} <span className="num">({g.items.length})</span>
                </button>
              ))}
            </div>
          )}

          {groupBy === 'source' && (sources.length > 1 || comparison.conflicts.length > 0) && (
            <div className="card">
              <div className="row" style={{ gap: 8, marginBottom: comparison.conflicts.length ? 12 : 0 }}>
                <h2 style={{ margin: 0 }}>Conflicts</h2>
                <span className="badge badge-accent num">{comparison.conflicts.length}</span>
                {comparison.sharedMarkers > 0 && !comparison.conflicts.some((c) => c.kind === 'genotype') && (
                  <span className="xs muted">
                    {comparison.sharedMarkers === 1 ? 'The 1 marker' : `All ${comparison.sharedMarkers} markers`} found in more than one source {comparison.sharedMarkers === 1 ? 'has' : 'have'} matching DNA letters.
                  </span>
                )}
              </div>
              {comparison.conflicts.length > 0 && (
                <div className="gap-list">
                  {comparison.conflicts.map((c) => (
                    <div className="gap-item" key={c.key}>
                      <div className="row" style={{ gap: 10 }}>
                        <span className={`badge ${c.kind === 'genotype' ? 'badge-critical' : 'badge-moderate'}`}>
                          {c.kind === 'genotype' ? 'Different reading' : c.kind === 'meaning' ? 'Mixed meaning' : 'Noted conflict'}
                        </span>
                        <div>
                          <div className="small" style={{ fontWeight: 600 }}>{c.title}</div>
                          <div className="xs muted">{c.detail}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {groups.length === 0 ? (
            <div className="card muted">
              No findings match your current filters.{' '}
              <button type="button" className="link" onClick={() => { setQ(''); setTierFilter('all'); setSourceFilter('') }}>Clear filters</button>
            </div>
          ) : (
            groups.map((g, i) => (
              <section className="card" key={g.key} id={`source-${i}`} style={{ scrollMarginTop: 72 }}>
                <div className="row between" style={{ marginBottom: 14 }}>
                  <div className="row" style={{ gap: 9 }}>
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        color: 'var(--accent)',
                        display: 'grid',
                        placeItems: 'center',
                        flex: 'none',
                      }}
                      aria-hidden="true"
                    >
                      {g.icon}
                    </span>
                    <div>
                      <h2 style={{ margin: 0 }}>{g.title}</h2>
                      {g.blurb && <div className="muted xs">{g.blurb}</div>}
                    </div>
                  </div>
                  <span className="xs muted num">{g.items.length} {g.items.length === 1 ? 'variant' : 'variants'}</span>
                </div>

                <div className="variant-list">
                  {(expandedGroups.has(g.key) ? g.items : g.items.slice(0, 40)).map((r) => (
                    <VariantCard
                      key={r.id}
                      v={r}
                      conflict={conflictIds.has(r.id)}
                      highImpact={groupBy !== 'impact' && impact.get(r.id)?.level === 'high'}
                      related={relatedById.get(r.id) ?? []}
                      matchedStack={stackById.get(r.id) ?? []}
                      onEdit={() => setEdit({ variant: r })}
                    />
                  ))}
                </div>
                {g.items.length > 40 && !expandedGroups.has(g.key) && (
                  <div style={{ textAlign: 'center', paddingTop: 12 }}>
                    <button type="button" onClick={() => setExpandedGroups((cur) => new Set(cur).add(g.key))}>
                      Show all {g.items.length} variants
                    </button>
                  </div>
                )}
              </section>
            ))
          )}
        </>
      )}

      {edit && (
        <VariantForm
          v={edit.variant}
          preset={edit.preset}
          personId={person.id}
          onClose={() => setEdit(null)}
          onSaved={() => void load(true)}
        />
      )}
    </div>
  )
}

function VariantCard({ v, conflict, highImpact, related, matchedStack, onEdit }: {
  v: Variant
  conflict: boolean
  highImpact: boolean
  related: { b: Biomarker; row: Row | undefined }[]
  matchedStack: InterventionMatch[]
  onEdit: () => void
}) {
  const sig = classifySignificance(v.significance)
  const snpUrl = dbsnpUrl(v.rsid)
  const { note, text } = splitNote(v.interpretation)

  return (
    <div
      className="variant-card"
      role="button"
      tabIndex={0}
      onClick={onEdit}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEdit() } }}
    >
      <div className="row between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="variant-gene">{v.gene || 'Unnamed gene'}</span>
          {v.genotype && <span className="badge badge-accent num" style={{ fontWeight: 600 }}>{v.genotype}</span>}
          {v.significance && <span className={`badge ${sig.badgeClass}`}>{v.significance}</span>}
          {highImpact && <span className="badge badge-critical">High impact</span>}
          {conflict && <span className="badge badge-moderate" title="Another finding disagrees. See By source.">Conflict</span>}
          {v.rsid && (
            snpUrl ? (
              <a
                href={snpUrl}
                target="_blank"
                rel="noreferrer"
                className="rsid-chip"
                onClick={(e) => e.stopPropagation()}
                title="View variant on NCBI dbSNP"
              >
                {v.rsid}
                <ExternalLink size={10} />
              </a>
            ) : (
              <span className="rsid-chip">{v.rsid}</span>
            )
          )}
        </div>
        <span className="xs muted row" style={{ gap: 4 }}>
          <Pencil size={12} aria-hidden="true" /> Edit
        </span>
      </div>

      {note && <div className="variant-body pre"><b>Conflict:</b> {note}</div>}
      {text && <div className="variant-body pre">{text}</div>}

      {(related.length > 0 || matchedStack.length > 0 || v.source) && (
        <div className="variant-links">
          {related.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <span className="xs muted row" style={{ gap: 4, minWidth: 84 }}>
                <TestTube2 size={12} aria-hidden="true" /> Live labs:
              </span>
              {related.map(({ b, row }) => {
                const tone = !row
                  ? ''
                  : needsAttention(row.status)
                    ? (row.status.level >= 3 ? 'lab-crit' : 'lab-warn')
                    : (row.status.status === 'on_target' ? 'lab-good' : '')
                return (
                  <Link
                    key={b.id}
                    to={`/biomarkers/${b.id}`}
                    className={`lab-link num ${tone}`}
                    onClick={(e) => e.stopPropagation()}
                    title={row ? `Latest ${b.name}: ${fmtNum(row.last.value)} ${b.canonical_unit ?? ''} (${row.last.m.measured_on})` : `No ${b.name} result yet — click to add`}
                  >
                    <i className="dot" style={{ width: 6, height: 6, background: row ? statusColor(row.status) : 'var(--axis)' }} />
                    <span>{b.short_name ?? b.name}</span>
                    {row ? (
                      <b>{fmtNum(row.last.value)}{b.canonical_unit ? ` ${b.canonical_unit}` : ''}</b>
                    ) : (
                      <span style={{ opacity: 0.7 }}>untested</span>
                    )}
                  </Link>
                )
              })}
            </div>
          )}

          {matchedStack.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <span className="xs muted row" style={{ gap: 4, minWidth: 84 }}>
                <Pill size={12} aria-hidden="true" /> In stack:
              </span>
              {matchedStack.map((m) => (
                <Link
                  key={m.item.id}
                  to="/supplements"
                  className={`lab-link ${m.caution ? 'lab-warn' : ''}`}
                  onClick={(e) => e.stopPropagation()}
                  title={m.reason}
                >
                  {m.caution && <AlertTriangle size={11} />}
                  <span>{m.item.name}</span>
                  {doseText(m.item) && <span style={{ opacity: 0.72 }}>{doseText(m.item)}</span>}
                </Link>
              ))}
            </div>
          )}

          {v.source && <div className="xs quiet">Source: {v.source}</div>}
        </div>
      )}
    </div>
  )
}

function VariantForm({ v, preset, personId, onClose, onSaved }: {
  v: Variant | null
  preset?: GeneticPreset
  personId: string
  onClose: () => void
  onSaved: () => void
}) {
  const [f, setF] = useState({
    gene: v?.gene ?? preset?.gene ?? '',
    rsid: v?.rsid ?? preset?.rsid ?? '',
    genotype: v?.genotype ?? '',
    significance: v?.significance ?? '',
    interpretation: v?.interpretation ?? '',
    source: v?.source ?? '',
  })
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    if (!f.gene.trim() && !f.rsid.trim()) return setErr('Enter at least a gene name or rsID.')
    const row = { person_id: personId, ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.trim() || null])) }
    const { error } = v ? await supabase.from('genetic_variants').update(row).eq('id', v.id) : await supabase.from('genetic_variants').insert(row)
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }
  const remove = async () => {
    if (!v || !confirm('Delete this finding?')) return
    const { error } = await supabase.from('genetic_variants').delete().eq('id', v.id)
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }

  return (
    <Modal title={v ? `Edit ${v.gene || 'finding'}` : preset ? `Add ${preset.gene} finding` : 'Add a genetic finding'} onClose={onClose}>
      <div className="grid3">
        <div className="field"><label>Gene</label><input value={f.gene} onChange={set('gene')} placeholder="APOE" autoFocus={!preset} /></div>
        <div className="field"><label>Variant (rsID)</label><input value={f.rsid} onChange={set('rsid')} placeholder="rs429358" /></div>
        <div className="field"><label>Genotype</label><input value={f.genotype} onChange={set('genotype')} placeholder={preset?.genotypeHint ?? 'e3/e4'} autoFocus={!!preset} /></div>
      </div>

      <div className="grid2">
        <div className="field">
          <label>Significance</label>
          <input list="sig-presets" value={f.significance} onChange={set('significance')} placeholder="Risk factor, carrier, typical…" />
          <datalist id="sig-presets">
            {SIGNIFICANCE_PRESETS.map((s) => <option key={s} value={s} />)}
          </datalist>
        </div>
        <div className="field"><label>Source</label><input value={f.source} onChange={set('source')} placeholder="23andMe, Invitae, clinical panel…" /></div>
      </div>

      <div className="row" style={{ gap: 6, marginBottom: 14, marginTop: -4 }}>
        {SIGNIFICANCE_PRESETS.slice(0, 6).map((s) => (
          <button
            key={s}
            type="button"
            className={`chip ${f.significance.toLowerCase() === s.toLowerCase() ? 'on' : ''}`}
            style={{ fontSize: 11.5, padding: '3px 9px' }}
            onClick={() => setF({ ...f, significance: s })}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="field"><label>What it means</label><textarea value={f.interpretation} onChange={set('interpretation')} placeholder="Plain-language summary of what this variant means and anything worth tracking…" /></div>
      {err && <div className="err">{err}</div>}
      <div className="row between" style={{ marginTop: 12 }}>
        <div>{v && <button type="button" className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" onClick={save}>Save</button>
        </div>
      </div>
    </Modal>
  )
}
