import { classifySignificance, geneKeyOf } from './genetics'
import type { Variant } from './types'

export interface FindingConflict {
  key: string
  /**
   * genotype: two entries read the same marker differently. meaning: entries for one gene point different ways.
   * noted: someone wrote the conflict down on the finding itself.
   */
  kind: 'genotype' | 'meaning' | 'noted'
  title: string
  detail: string
  ids: string[]
}

export interface FindingComparison {
  /** Markers that more than one source gives a readable genotype for. */
  sharedMarkers: number
  conflicts: FindingConflict[]
}

const PAIR: Record<string, string> = { A: 'T', T: 'A', C: 'G', G: 'C' }
/** rs429358 and rs7412 letters behind each APOE type. */
const APOE_TYPE: Record<string, [string, string]> = { e2: ['T', 'T'], e3: ['T', 'C'], e4: ['C', 'C'] }
const GENE_ALIAS: Record<string, string> = { BCO1: 'BCMO1' }

/**
 * Splits off a hand-written conflict note. It is the first line of the interpretation, starting with "CONFLICT:",
 * or the first sentence when everything is on one line.
 */
export function splitNote(interpretation: string | null): { note: string | null; text: string } {
  const full = (interpretation ?? '').trim()
  const m = full.match(/^CONFLICT:\s*([\s\S]*)$/)
  if (!m) return { note: null, text: full }
  const [, note, text] = m[1].match(m[1].includes('\n') ? /^([^\n]*)\n([\s\S]*)$/ : /^(.*?[.!?])\s+(?=[A-Z])(.*)$/) ?? [null, m[1], '']
  return { note: note.trim(), text: text.trim() }
}
const textOf = (v: Variant) => splitNote(v.interpretation).text

const markersOf = (v: Variant) => (v.rsid ?? '').split(',').map((s) => s.trim().match(/\b(rs|i)\d+\b/i)?.[0].toLowerCase() ?? '')
const sorted = (letters: string[]) => [...letters].sort().join('')

/** Marker → its two letters. Leaves out markers whose genotype is not written as letters, such as *2/*17. */
function genotypesOf(v: Variant): Map<string, string> {
  const out = new Map<string, string>()
  const markers = markersOf(v)
  const text = (v.genotype ?? '').trim()
  const apoe = text.toLowerCase().match(/^[eε]([234])\s*\/\s*[eε]([234])$/)
  if (apoe) {
    const [a, b] = [APOE_TYPE[`e${apoe[1]}`], APOE_TYPE[`e${apoe[2]}`]]
    if (markers.includes('rs429358')) out.set('rs429358', sorted([a[0], b[0]]))
    if (markers.includes('rs7412')) out.set('rs7412', sorted([a[1], b[1]]))
    return out
  }
  const parts = text.split(',').map((s) => s.trim().toUpperCase().match(/^([ACGT])\s*[/;]?\s*([ACGT])$/))
  if (parts.length !== markers.length) return out
  markers.forEach((m, i) => { const p = parts[i]; if (m && p) out.set(m, sorted([p[1], p[2]])) })
  return out
}

/**
 * Reports may read either DNA strand, so A/G and C/T can be the same result.
 * For A/T and C/G markers a strand switch looks the same as a real difference, so those are not flagged.
 */
const sameGenotype = (a: string, b: string) => a === b || sorted([...a].map((c) => PAIR[c])) === b

/** The opening sentence carries the finding; report boilerplate such as ratings follows it. */
const headline = (v: Variant) => textOf(v).split(/(?<=\.)\s/)[0].replace(/\.$/, '')

/** Everyday words that don't say what a finding is about. */
const FILLER = new Set(('about after also associated average better copy copies decreased developing diagnosis effect from gene genetic genotype have higher '
  + 'increased less level levels lower marker more much normal possible possibly reduced report response risk separately slight slightly than that their this '
  + 'typical variant when with wording checked').split(' '))
const topicOf = (v: Variant) =>
  new Set(headline(v).toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !FILLER.has(w)))

const saysNormal = (v: Variant) => /^(no|normal|typical)\b/i.test(textOf(v))

/**
 * Entries for one gene where one says normal and another doesn't, about the same thing.
 * Two entries for the same marker need one topic word in common. Different markers in a gene often cover
 * different conditions, so there every topic word of the shorter entry has to match.
 */
function disagree(a: Variant, b: Variant): boolean {
  const [normal, other] = saysNormal(a) ? [a, b] : [b, a]
  if (!saysNormal(normal) || saysNormal(other)) return false
  if (classifySignificance(normal.significance).tier === 'risk') return true
  if (classifySignificance(other.significance).tier === 'typical') return false
  const markers = markersOf(normal).filter(Boolean)
  const [x, y] = [topicOf(normal), topicOf(other)]
  const shared = [...x].filter((w) => y.has(w)).length
  if (markersOf(other).some((m) => markers.includes(m))) return shared >= 1
  return shared >= 2 && shared === Math.min(x.size, y.size)
}

const label = (v: Variant) => `${v.rsid ?? v.gene ?? 'Variant'}: ${headline(v) || v.significance || ''}`

export function compareFindings(variants: Variant[]): FindingComparison {
  const conflicts: FindingConflict[] = []
  const readings = new Map<string, { v: Variant; g: string }[]>()
  for (const v of variants) {
    for (const [m, g] of genotypesOf(v)) {
      const arr = readings.get(m)
      if (arr) arr.push({ v, g })
      else readings.set(m, [{ v, g }])
    }
  }

  for (const v of variants) {
    const { note } = splitNote(v.interpretation)
    if (note) conflicts.push({ key: `noted:${v.id}`, kind: 'noted', title: [v.gene, v.rsid].filter(Boolean).join(' '), detail: `${note} (${v.source ?? 'no source'})`, ids: [v.id] })
  }

  let sharedMarkers = 0
  for (const [marker, list] of readings) {
    if (new Set(list.map((x) => x.v.source?.trim() ?? '')).size > 1) sharedMarkers++
    if (list.every((x) => sameGenotype(list[0].g, x.g))) continue
    conflicts.push({
      key: `genotype:${marker}`,
      kind: 'genotype',
      title: `${list[0].v.gene ?? marker}: different readings of ${marker}`,
      detail: list.map((x) => `${[...x.g].join('/')} (${x.v.source ?? 'no source'})`).join(' · '),
      ids: list.map((x) => x.v.id),
    })
  }

  const byGene = new Map<string, Variant[]>()
  for (const v of variants) {
    const g = geneKeyOf(v.gene)
    if (!g) continue
    const k = GENE_ALIAS[g] ?? g
    const arr = byGene.get(k)
    if (arr) arr.push(v)
    else byGene.set(k, [v])
  }
  for (const [gene, list] of byGene) {
    if (list.some((v) => splitNote(v.interpretation).note)) continue // already explained by hand
    const hit = new Set<Variant>()
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => { if (disagree(a, b)) { hit.add(a); hit.add(b) } }))
    if (!hit.size) continue
    conflicts.push({
      key: `meaning:${gene}`,
      kind: 'meaning',
      title: `${gene}: findings point different ways`,
      detail: [...hit].map(label).join(' · '),
      ids: [...hit].map((v) => v.id),
    })
  }
  return { sharedMarkers, conflicts }
}
