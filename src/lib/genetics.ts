import { yearsBefore } from './dates'
import { familyOf, needsAttention, type Row } from './series'
import type { Biomarker, Intervention, Variant } from './types'

export type GeneticDomainKey = 'heart' | 'methylation' | 'metabolic' | 'pharma' | 'hereditary' | 'longevity' | 'other'

export interface GeneticDomain {
  key: GeneticDomainKey
  title: string
  blurb: string
}

export const GENETIC_DOMAINS: GeneticDomain[] = [
  { key: 'heart', title: 'Heart & lipids', blurb: 'Cholesterol transport, Lp(a), and vascular health.' },
  { key: 'methylation', title: 'Methylation & nutrients', blurb: 'Folate, B-vitamins, vitamin D, and fatty acid metabolism.' },
  { key: 'metabolic', title: 'Metabolic & blood', blurb: 'Iron storage, glucose regulation, clotting, and liver fat.' },
  { key: 'pharma', title: 'Medications (Pharmacogenomics)', blurb: 'How your body activates or clears specific drugs.' },
  { key: 'hereditary', title: 'Hereditary & clinical risk', blurb: 'Clinically actionable hereditary screening genes.' },
  { key: 'longevity', title: 'Brain, sleep & longevity', blurb: 'Neurotransmitters, circadian rhythm, caffeine, and aging.' },
  { key: 'other', title: 'Other findings', blurb: 'Additional genetic variants and traits.' },
]

const GENE_DOMAIN: Record<string, GeneticDomainKey> = {
  // Heart & lipids
  APOE: 'heart', LPA: 'heart', PCSK9: 'heart', LDLR: 'heart', APOB: 'heart',
  ABCG8: 'heart', ABCG5: 'heart', '9P21': 'heart', 'CDKN2B-AS1': 'heart',
  CETP: 'heart', LPL: 'heart', SORT1: 'heart', NOS3: 'heart', ACE: 'heart', AGT: 'heart', APOA5: 'heart',
  // Methylation & nutrients
  MTHFR: 'methylation', MTR: 'methylation', MTRR: 'methylation', BHMT: 'methylation',
  CBS: 'methylation', COMT: 'methylation', VDR: 'methylation', GC: 'methylation',
  CYP2R1: 'methylation', DHCR7: 'methylation', FADS1: 'methylation', FADS2: 'methylation',
  BCMO1: 'methylation', FUT2: 'methylation', TCN2: 'methylation', PEMT: 'methylation',
  // Metabolic & blood
  HFE: 'metabolic', TMPRSS6: 'metabolic', TCF7L2: 'metabolic', PPARG: 'metabolic',
  FTO: 'metabolic', SLC30A8: 'metabolic', KCNJ11: 'metabolic', GCKR: 'metabolic',
  PNPLA3: 'metabolic', F5: 'metabolic', F2: 'metabolic', SLC2A9: 'metabolic', ABCG2: 'metabolic',
  // Pharmacogenomics
  CYP2C19: 'pharma', CYP2D6: 'pharma', CYP2C9: 'pharma', CYP3A4: 'pharma', CYP3A5: 'pharma',
  SLCO1B1: 'pharma', VKORC1: 'pharma', UGT1A1: 'pharma', DPYD: 'pharma', TPMT: 'pharma',
  NUDT15: 'pharma', 'HLA-B': 'pharma', OPRM1: 'pharma', NAT2: 'pharma',
  // Hereditary & clinical risk
  BRCA1: 'hereditary', BRCA2: 'hereditary', CHEK2: 'hereditary', ATM: 'hereditary',
  PALB2: 'hereditary', MUTYH: 'hereditary', MLH1: 'hereditary', MSH2: 'hereditary',
  MSH6: 'hereditary', PMS2: 'hereditary', APC: 'hereditary', TP53: 'hereditary',
  PTEN: 'hereditary', RET: 'hereditary', MYBPC3: 'hereditary', MYH7: 'hereditary',
  SCN5A: 'hereditary', KCNQ1: 'hereditary', RYR1: 'hereditary', SERPINA1: 'hereditary',
  // Brain, sleep & longevity
  BDNF: 'longevity', FOXO3: 'longevity', CLOCK: 'longevity', PER2: 'longevity',
  PER3: 'longevity', ADORA2A: 'longevity', CYP1A2: 'longevity', DRD2: 'longevity',
  SLC6A4: 'longevity', OXTR: 'longevity', ACTN3: 'longevity', PPARGC1A: 'longevity',
  TERT: 'longevity', KL: 'longevity',
}

/** Canonical biomarker slugs relevant to well-known genes (most important first). */
const GENE_BIOMARKERS: Record<string, string[]> = {
  APOE: ['apob', 'ldl_c', 'triglycerides', 'hs_crp'],
  LPA: ['lpa', 'apob'],
  PCSK9: ['ldl_c', 'apob'],
  LDLR: ['ldl_c', 'apob'],
  APOB: ['apob', 'ldl_c'],
  CETP: ['hdl_c', 'ldl_c'],
  LPL: ['triglycerides', 'hdl_c'],
  SLCO1B1: ['ldl_c', 'apob'],
  MTHFR: ['homocysteine', 'folate', 'vitamin_b12'],
  MTR: ['homocysteine', 'vitamin_b12', 'folate'],
  MTRR: ['homocysteine', 'vitamin_b12'],
  FUT2: ['vitamin_b12'],
  TCN2: ['vitamin_b12'],
  VDR: ['vitamin_d'],
  GC: ['vitamin_d'],
  CYP2R1: ['vitamin_d'],
  FADS1: ['omega3_index'],
  FADS2: ['omega3_index'],
  HFE: ['ferritin', 'hemoglobin'],
  TMPRSS6: ['ferritin', 'hemoglobin'],
  TCF7L2: ['hba1c', 'glucose', 'insulin'],
  PPARG: ['hba1c', 'insulin', 'triglycerides'],
  FTO: ['hba1c', 'insulin', 'dexa_body_fat_pct'],
  SLC2A9: ['uric_acid'],
  ABCG2: ['uric_acid'],
  PNPLA3: ['alt', 'ast'],
}

const GENE_BIOMARKER_SET = new Set(Object.values(GENE_BIOMARKERS).flat())
/** True if any tracked gene links to this canonical biomarker family slug. */
export const hasGeneForBiomarker = (slug: string) => GENE_BIOMARKER_SET.has(slug)

interface InterventionRule {
  pattern: RegExp
  caution?: boolean
  reason: string
}

const GENE_INTERVENTIONS: Record<string, InterventionRule[]> = {
  APOE: [
    { pattern: /omega-?3|fish oil|epa|dha|krill|psyllium|fiber|berberine|bergamot|statin|rosuvastatin|atorvastatin|pravastatin|ezetimibe|repatha|praluent/i, reason: 'Lipid & cardiometabolic pathway' },
  ],
  LPA: [
    { pattern: /omega-?3|fish oil|epa|dha|niacin|statin|rosuvastatin|atorvastatin|ezetimibe|repatha|praluent|aspirin|coq10/i, reason: 'Lp(a) & vascular pathway' },
  ],
  PCSK9: [
    { pattern: /statin|rosuvastatin|atorvastatin|ezetimibe|repatha|praluent|psyllium|fiber|bergamot|berberine|omega-?3/i, reason: 'LDL / ApoB clearance pathway' },
  ],
  LDLR: [
    { pattern: /statin|rosuvastatin|atorvastatin|ezetimibe|repatha|praluent|psyllium|fiber|bergamot|berberine/i, reason: 'LDL receptor pathway' },
  ],
  APOB: [
    { pattern: /statin|rosuvastatin|atorvastatin|ezetimibe|repatha|praluent|psyllium|fiber|bergamot|berberine|omega-?3/i, reason: 'ApoB lipid pathway' },
  ],
  MTHFR: [
    { pattern: /methylfolate|5-mthf|folate|folic|b12|cobalamin|b-?complex|riboflavin|vitamin b2|\bb2\b|tmg|betaine|choline|nac/i, reason: 'Methylation & homocysteine support' },
  ],
  MTR: [
    { pattern: /b12|cobalamin|methylfolate|folate|b-?complex|tmg|betaine/i, reason: 'Methylation & B12 pathway' },
  ],
  MTRR: [
    { pattern: /b12|cobalamin|methylfolate|folate|b-?complex/i, reason: 'B12 recycling pathway' },
  ],
  FUT2: [
    { pattern: /b12|cobalamin|b-?complex/i, reason: 'B12 absorption pathway' },
  ],
  TCN2: [
    { pattern: /b12|cobalamin|b-?complex/i, reason: 'B12 cellular transport' },
  ],
  VDR: [
    { pattern: /vitamin d|vit d|\bd3\b|cholecalciferol|k2|magnesium/i, reason: 'Vitamin D receptor pathway' },
  ],
  GC: [
    { pattern: /vitamin d|vit d|\bd3\b|cholecalciferol|k2|magnesium/i, reason: 'Vitamin D transport pathway' },
  ],
  CYP2R1: [
    { pattern: /vitamin d|vit d|\bd3\b|cholecalciferol|magnesium/i, reason: 'Vitamin D activation pathway' },
  ],
  FADS1: [
    { pattern: /omega-?3|fish oil|epa|dha|krill|algae/i, reason: 'Direct EPA/DHA bypasses FADS conversion' },
  ],
  FADS2: [
    { pattern: /omega-?3|fish oil|epa|dha|krill|algae/i, reason: 'Direct EPA/DHA bypasses FADS conversion' },
  ],
  BCMO1: [
    { pattern: /vitamin a|retinol|cod liver/i, reason: 'Preformed vitamin A pathway' },
  ],
  PEMT: [
    { pattern: /choline|phosphatidylcholine|alpha-?gpc|cdp-?choline|lecithin/i, reason: 'Choline synthesis pathway' },
  ],
  COMT: [
    { pattern: /magnesium|methylfolate|sam-?e|\bb6\b|p5p|l-?theanine|green tea|egcg/i, reason: 'COMT & catecholamine pathway' },
  ],
  TCF7L2: [
    { pattern: /berberine|metformin|inositol|magnesium|alpha lipoic|\bala\b|semaglutide|tirzepatide|fiber|psyllium/i, reason: 'Glucose & insulin pathway' },
  ],
  PPARG: [
    { pattern: /berberine|metformin|omega-?3|magnesium|fiber|psyllium|inositol/i, reason: 'Insulin sensitivity pathway' },
  ],
  HFE: [
    { pattern: /\biron\b|ferrous|ferric|heme iron/i, caution: true, reason: 'Iron overload gene — discuss iron supplements with your doctor' },
  ],
  SLCO1B1: [
    { pattern: /simvastatin|atorvastatin|rosuvastatin|pravastatin|lovastatin|pitavastatin|statin/i, caution: true, reason: 'Affects statin muscle clearance — discuss dose/agent with your doctor' },
  ],
  CYP2C19: [
    { pattern: /clopidogrel|plavix|omeprazole|pantoprazole|esomeprazole|lansoprazole|citalopram|escitalopram|sertraline|voriconazole/i, caution: true, reason: 'CYP2C19 metabolizes this medication — review with your clinician' },
  ],
  CYP2D6: [
    { pattern: /codeine|tramadol|tamoxifen|metoprolol|fluoxetine|paroxetine|venlafaxine|atomoxetine|ondansetron/i, caution: true, reason: 'CYP2D6 metabolizes this medication — review with your clinician' },
  ],
  CYP2C9: [
    { pattern: /warfarin|coumadin|celecoxib|ibuprofen|meloxicam|losartan/i, caution: true, reason: 'CYP2C9 affects clearance — review dosing with your clinician' },
  ],
  VKORC1: [
    { pattern: /warfarin|coumadin|vitamin k|\bk2\b/i, caution: true, reason: 'Affects vitamin K / warfarin sensitivity — review with your clinician' },
  ],
}

export function geneKeyOf(gene: string | null | undefined): string {
  if (!gene) return ''
  const raw = gene.trim()
  if (/LP\(?A\)?/i.test(raw)) return 'LPA'
  const compact = raw.toUpperCase().replace(/\s+/g, '').replace(/[()]/g, '')
  if (GENE_DOMAIN[compact] || GENE_BIOMARKERS[compact] || GENE_INTERVENTIONS[compact]) return compact
  const first = raw.toUpperCase().split(/[\s/(]/)[0]
  return first
}

export function domainOf(v: Variant): GeneticDomainKey {
  const g = geneKeyOf(v.gene)
  if (g && GENE_DOMAIN[g]) return GENE_DOMAIN[g]
  const text = `${v.significance ?? ''} ${v.interpretation ?? ''}`.toLowerCase()
  if (/\b(statin|warfarin|clopidogrel|metabolizer|pharmacogen|drug|medication|ssri)\b/.test(text)) return 'pharma'
  if (/\b(cholesterol|ldl|apob|lp\(a\)|lipoprotein|cardio|heart|artery|vascular|blood pressure)\b/.test(text)) return 'heart'
  if (/\b(methylat|folate|homocysteine|vitamin d|b12|omega-?3|choline|nutrient)\b/.test(text)) return 'methylation'
  if (/\b(iron|ferritin|hemochromatosis|glucose|insulin|diabetes|clot|thrombo|uric|liver|fatty)\b/.test(text)) return 'metabolic'
  if (/\b(cancer|brca|lynch|hereditary|tumor|cardiomyopathy|arrhythmia)\b/.test(text)) return 'hereditary'
  if (/\b(caffeine|sleep|circadian|longevity|dopamine|serotonin|neuro|muscle|endurance)\b/.test(text)) return 'longevity'
  return 'other'
}

export function relatedSlugsOf(v: Variant): string[] {
  const g = geneKeyOf(v.gene)
  return (g && GENE_BIOMARKERS[g]) ? GENE_BIOMARKERS[g] : []
}

export type SignificanceTier = 'risk' | 'carrier' | 'typical' | 'other'

export interface SignificanceInfo {
  tier: SignificanceTier
  rank: number
  badgeClass: string
  tierLabel: string
}

export function classifySignificance(sig: string | null | undefined): SignificanceInfo {
  const s = (sig ?? '').trim().toLowerCase()
  if (!s) return { tier: 'other', rank: 4, badgeClass: '', tierLabel: 'Uncategorized' }

  if (/\b(benign|normal|typical|protective|favorable|low risk|negative|not detected|wild|extensive metabolizer)\b/.test(s)) {
    const protective = /\b(protective|favorable)\b/.test(s)
    return { tier: 'typical', rank: 3, badgeClass: protective ? 'badge-good' : 'badge-inrange', tierLabel: 'Typical / Protective' }
  }
  if (/\b(pathogenic|high risk|affected|homozygous risk|poor metabolizer)\b/.test(s)) {
    return { tier: 'risk', rank: 0, badgeClass: 'badge-critical', tierLabel: 'Risk / Actionable' }
  }
  if (/\b(risk|elevated|increased|abnormal|reduced|decreased|impaired|deficien|positive|actionable)\b/.test(s)) {
    return { tier: 'risk', rank: 1, badgeClass: 'badge-warning', tierLabel: 'Risk / Actionable' }
  }
  if (/\b(carrier|heterozygous|pharmacogen|drug|metabolizer|intermediate|response|sensitiv|vus|uncertain|moderate)\b/.test(s)) {
    return { tier: 'carrier', rank: 2, badgeClass: 'badge-moderate', tierLabel: 'Carrier / Drug response' }
  }
  // Reports use this for anything worth a look, so list it above typical results.
  if (/\bnoteworthy\b/.test(s)) return { tier: 'other', rank: 2.5, badgeClass: '', tierLabel: 'Noteworthy' }
  return { tier: 'other', rank: 4, badgeClass: '', tierLabel: 'Other' }
}

export interface InterventionMatch {
  item: Intervention
  caution: boolean
  reason: string
}

/** Match active supplements/medications to a genetic variant. */
export function matchInterventionsForVariant(v: Variant, ongoing: Intervention[]): InterventionMatch[] {
  const g = geneKeyOf(v.gene)
  const rules = g ? GENE_INTERVENTIONS[g] : undefined
  if (!rules?.length) return []
  const sig = classifySignificance(v.significance)
  const isTypical = sig.tier === 'typical'
  const out: InterventionMatch[] = []
  const seen = new Set<string>()
  for (const item of ongoing) {
    for (const rule of rules) {
      if (rule.pattern.test(item.name) && !seen.has(item.id)) {
        seen.add(item.id)
        out.push({ item, caution: !!rule.caution && !isTypical, reason: rule.reason })
      }
    }
  }
  return out
}

/** Reverse lookup: which recorded genetic variants relate to a given biomarker slug? */
export function variantsForBiomarker(slug: string, variants: Variant[]): Variant[] {
  return variants
    .filter((v) => relatedSlugsOf(v).includes(slug))
    .sort((a, b) => classifySignificance(a.significance).rank - classifySignificance(b.significance).rank)
}

export interface GeneMatch { gene: string; variants: Variant[]; caution: boolean; reason: string }

/**
 * Reverse lookup: which genes with recorded findings relate to a given supplement or medication? One entry per gene, with every
 * finding on it, the most serious first. It is a caution if any of its findings is.
 */
export function genesForIntervention(item: Intervention, variants: Variant[]): GeneMatch[] {
  const byGene = new Map<string, GeneMatch>()
  for (const v of variants) {
    const g = geneKeyOf(v.gene)
    const rules = g ? GENE_INTERVENTIONS[g] : undefined
    if (!rules?.length) continue
    const sig = classifySignificance(v.significance)
    for (const rule of rules) {
      if (rule.pattern.test(item.name)) {
        const match = byGene.get(g) ?? { gene: g, variants: [], caution: false, reason: rule.reason }
        match.variants.push(v)
        match.caution ||= !!rule.caution && sig.tier !== 'typical'
        byGene.set(g, match)
        break
      }
    }
  }
  const rank = (v: Variant) => classifySignificance(v.significance).rank
  for (const m of byGene.values()) m.variants.sort((a, b) => rank(a) - rank(b))
  return [...byGene.values()].sort((a, b) => Number(b.caution) - Number(a.caution) || rank(a.variants[0]) - rank(b.variants[0]))
}

export interface GeneticGap {
  key: string
  kind: 'caution' | 'off_range' | 'untested' | 'overdue'
  gene: string
  title: string
  detail: string
  to?: string
  cta?: string
}

const oneYearBefore = (iso: string) => yearsBefore(iso, 1)

/** Compute concrete, non-prescriptive action prompts linking DNA findings to live labs & stack. */
export function computeGeneticGaps(
  variants: Variant[],
  rows: Row[],
  biomarkers: Biomarker[],
  ongoing: Intervention[],
  todayIso: string,
): GeneticGap[] {
  const gaps: GeneticGap[] = []
  // A marker split by test method is represented by whichever version was tested last.
  const rowBySlug = new Map([...rows].sort((a, b) => a.last.m.measured_on.localeCompare(b.last.m.measured_on)).map((r) => [familyOf(r.b), r]))
  const bmBySlug = new Map(biomarkers.map((b) => [b.slug, b]))
  const yearAgo = oneYearBefore(todayIso)
  const seen = new Set<string>()

  const ordered = [...variants].sort((a, b) => classifySignificance(a.significance).rank - classifySignificance(b.significance).rank)

  for (const v of ordered) {
    const sig = classifySignificance(v.significance)
    const geneLabel = v.gene || v.rsid || 'Variant'
    const actionable = sig.tier === 'risk' || sig.tier === 'carrier' || sig.tier === 'other'

    // 1. Medication / supplement caution checks
    if (sig.tier === 'risk' || sig.tier === 'carrier') {
      for (const m of matchInterventionsForVariant(v, ongoing)) {
        if (!m.caution) continue
        const key = `caution:${geneKeyOf(v.gene)}:${m.item.id}`
        if (seen.has(key)) continue
        seen.add(key)
        gaps.push({
          key,
          kind: 'caution',
          gene: geneLabel,
          title: `Review ${m.item.name} alongside ${geneLabel}`,
          detail: m.reason,
          to: '/supplements',
          cta: 'View stack',
        })
      }
    }

    if (!actionable) continue
    const slugs = relatedSlugsOf(v)
    if (!slugs.length) continue

    // 2. Off-range labs linked to this gene
    let flaggedAny = false
    for (const slug of slugs) {
      const r = rowBySlug.get(slug)
      if (r && needsAttention(r.status)) {
        flaggedAny = true
        const key = `off:${geneKeyOf(v.gene)}:${slug}`
        if (seen.has(key)) continue
        seen.add(key)
        gaps.push({
          key,
          kind: 'off_range',
          gene: geneLabel,
          title: `${r.b.short_name ?? r.b.name} is outside range`,
          detail: `Linked to ${geneLabel}${v.genotype ? ` (${v.genotype})` : ''} — worth tracking closely or setting a personal target.`,
          to: `/biomarkers/${r.b.id}`,
          cta: 'Open chart',
        })
      }
    }

    // 3. Untested or overdue primary lab for risk variants
    if (sig.tier === 'risk' && !flaggedAny) {
      const primarySlug = slugs[0]
      const primaryRow = rowBySlug.get(primarySlug)
      const primaryBm = bmBySlug.get(primarySlug)
      if (!primaryRow && primaryBm) {
        const key = `untested:${geneKeyOf(v.gene)}:${primarySlug}`
        if (!seen.has(key)) {
          seen.add(key)
          gaps.push({
            key,
            kind: 'untested',
            gene: geneLabel,
            title: `No ${primaryBm.short_name ?? primaryBm.name} result on file`,
            detail: `Recommended baseline lab to pair with your ${geneLabel}${v.genotype ? ` (${v.genotype})` : ''} finding.`,
            to: `/biomarkers/${primaryBm.id}`,
            cta: 'Add result',
          })
        }
      } else if (primaryRow && primaryRow.last.m.measured_on < yearAgo) {
        const key = `overdue:${geneKeyOf(v.gene)}:${primarySlug}`
        if (!seen.has(key)) {
          seen.add(key)
          gaps.push({
            key,
            kind: 'overdue',
            gene: geneLabel,
            title: `${primaryRow.b.short_name ?? primaryRow.b.name} hasn't been checked in over a year`,
            detail: `Last tested ${primaryRow.last.m.measured_on} — relevant to ${geneLabel}.`,
            to: `/biomarkers/${primaryRow.b.id}`,
            cta: 'Open chart',
          })
        }
      }
    }
  }

  return gaps
}

export function dbsnpUrl(rsid: string | null | undefined): string | null {
  if (!rsid) return null
  const m = rsid.trim().match(/\b(rs\d+)\b/i)
  return m ? `https://www.ncbi.nlm.nih.gov/snp/${m[1].toLowerCase()}` : null
}

export const SIGNIFICANCE_PRESETS = [
  'Risk factor',
  'Pathogenic',
  'Increased risk',
  'Carrier',
  'Pharmacogenomic',
  'Uncertain (VUS)',
  'Typical / Normal',
  'Protective',
]

export interface GeneticPreset {
  gene: string
  rsid: string
  genotypeHint: string
  note: string
}

export const STARTER_PRESETS: GeneticPreset[] = [
  { gene: 'APOE', rsid: 'rs429358 / rs7412', genotypeHint: 'e3/e4', note: 'Lipids & neurovascular risk' },
  { gene: 'MTHFR', rsid: 'rs1801133', genotypeHint: 'C/T', note: 'C677T folate & homocysteine' },
  { gene: 'LPA', rsid: 'rs10455872', genotypeHint: 'A/G', note: 'Lipoprotein(a) levels' },
  { gene: 'HFE', rsid: 'rs1800562', genotypeHint: 'G/A', note: 'C282Y iron absorption' },
  { gene: 'VDR', rsid: 'rs2228570', genotypeHint: 'T/C', note: 'FokI vitamin D receptor' },
  { gene: 'CYP2C19', rsid: 'rs4244285', genotypeHint: '*1/*2', note: 'Medication metabolism' },
  { gene: 'SLCO1B1', rsid: 'rs4149056', genotypeHint: 'T/C', note: 'Statin muscle tolerance' },
  { gene: 'F5', rsid: 'rs6025', genotypeHint: 'G/A', note: 'Factor V Leiden clotting' },
]
