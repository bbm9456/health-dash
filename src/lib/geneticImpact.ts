import { domainOf, GENETIC_DOMAINS } from './genetics'
import { splitNote } from './geneticConflicts'
import type { Variant } from './types'

interface Condition {
  key: string
  label: string
  /** How serious the condition is, from 6 (a drug to avoid) and 5 (life-threatening) down to 1 (a nuisance). */
  weight: number
  /** Finds the condition in a finding's text. */
  pattern: RegExp
  /** Other names for the whole group. The label always works. Names for one member, such as gout, go in SAME_THING. */
  words: string[]
  /** Set when the condition mostly or only affects one sex. */
  sex?: 'female' | 'male'
}

/** Weights and synonyms are hand-written estimates. */
const CONDITIONS: Condition[] = [
  { key: 'alzheimers', label: "Alzheimer's", weight: 5, pattern: /alzheimer|dementia/i, words: ['dementia'] },
  { key: 'heart', label: 'Heart disease', weight: 5, pattern: /coronary|heart (disease|attack)|myocardial|\bCAD\b|\bCHD\b|\bMI risk|cardiovascular disease|heart failure|cardiomyopath/i, words: ['heart', 'coronary artery disease', 'cad', 'cardiac', 'cardiovascular'] },
  { key: 'stroke', label: 'Stroke & aneurysm', weight: 5, pattern: /\bstroke|aneurysm/i, words: [] },
  { key: 'clotting', label: 'Blood clots', weight: 5, pattern: /thrombo(sis|embol|phil)|clotting|blood clot|factor v leiden/i, words: ['clots', 'clotting', 'thrombosis', 'dvt'] },
  { key: 'prostate', label: 'Prostate cancer', weight: 5, pattern: /prostate/i, words: ['prostate'], sex: 'male' },
  { key: 'breast', label: 'Breast & ovarian cancer', weight: 5, pattern: /(breast|ovarian|endometrial|cervical)[^.]{0,30}(cancer|carcinoma)/i, words: [], sex: 'female' },
  { key: 'skincancer', label: 'Skin cancer', weight: 4, pattern: /skin cancer|melanoma|basal cell/i, words: [] },
  { key: 'cancer', label: 'Cancer', weight: 5, pattern: /(?<!skin )cancer|(?<!basal cell )carcinoma|leuk(a)?emia|lymphoma|glioma|myeloma|tumou?r|neuroblastoma/i, words: ['cancers', 'tumor', 'tumour', 'oncology'] },
  { key: 'parkinsons', label: "Parkinson's", weight: 5, pattern: /parkinson/i, words: [] },
  { key: 'als', label: 'ALS', weight: 5, pattern: /\bALS\b|amyotrophic/, words: ['lou gehrig', 'amyotrophic lateral sclerosis'] },
  { key: 'reaction', label: 'Severe drug reactions', weight: 6, pattern: /hypersensitivity|severe (skin )?reaction|malignant hyperthermia|clopidogrel/i, words: ['drug allergy', 'hypersensitivity'] },
  { key: 'diabetes', label: 'Diabetes', weight: 4, pattern: /diabet|\bT[12]D\b|NIDDM/i, words: [] },
  { key: 'afib', label: 'Atrial fibrillation', weight: 4, pattern: /atrial fib|arrhythmia|long QT|QT interval/i, words: ['afib', 'a fib', 'irregular heartbeat', 'arrhythmia'] },
  { key: 'fh', label: 'Inherited high cholesterol', weight: 5, pattern: /inherited high cholesterol|familial hypercholesterol/i, words: ['familial hypercholesterolemia', 'fh'] },
  { key: 'cholesterol', label: 'High cholesterol', weight: 3, pattern: /cholesterol|\bLDL\b|blood lipids|lipoprotein|hyperlipid|triglycerid/i, words: ['cholesterol', 'lipids'] },
  { key: 'pressure', label: 'High blood pressure', weight: 4, pattern: /hypertension|blood pressure/i, words: ['hypertension', 'blood pressure', 'bp'] },
  { key: 'kidney', label: 'Kidney disease', weight: 4, pattern: /kidney|renal|nephro|creatinine/i, words: ['kidney', 'renal'] },
  { key: 'liver', label: 'Liver disease', weight: 4, pattern: /\bliver (disease|fat|cirrh)|fatty liver|cirrhosis|hepatitis|cholangitis/i, words: ['liver'] },
  { key: 'autoimmune', label: 'Autoimmune disease', weight: 4, pattern: /autoimmune|\blupus\b|\bSLE\b|rheumatoid|multiple sclerosis|\bMS\b|sj[oö]gren|systemic sclerosis|scleroderma|biliary cirrhosis|graves|ankylosing|myasthenia/i, words: ['autoimmune'] },
  { key: 'bowel', label: "Crohn's & colitis", weight: 4, pattern: /crohn|colitis|inflammatory bowel|\bIBD\b/i, words: ['ibd', 'inflammatory bowel disease', 'gut'] },
  { key: 'mental', label: 'Mental health', weight: 3, pattern: /schizo|bipolar|depress|psychosis|anxiety|\bpanic\b|manic|\bADHD\b|autis|\bOCD\b|suicid/i, words: ['psychiatric', 'mood'] },
  { key: 'eyes', label: 'Eye disease', weight: 3, pattern: /macular|glaucoma|\bAMD\b|\bARMD\b|cataract|myopia/i, words: ['eyes', 'vision'] },
  { key: 'lungs', label: 'Lung disease', weight: 3, pattern: /\bCOPD\b|asthma|emphysema|lung (disease|decline|function)|respiratory distress|pulmonary fibrosis/i, words: ['lungs', 'breathing'] },
  { key: 'iron', label: 'Iron overload', weight: 4, pattern: /h(a)?emochromatosis|iron overload/i, words: ['hemochromatosis', 'iron'] },
  { key: 'infection', label: 'Infections', weight: 3, pattern: /covid|sars|\bHIV\b|viral load|norovirus|malaria|tubercul|sepsis/i, words: ['virus', 'immunity'] },
  { key: 'obesity', label: 'Obesity', weight: 3, pattern: /obes|higher weight|weight gain|\bBMI\b|waist/i, words: ['weight', 'overweight', 'fat gain'] },
  { key: 'homocysteine', label: 'Homocysteine', weight: 3, pattern: /homocyst/i, words: [] },
  { key: 'glucose', label: 'Blood sugar', weight: 2.5, pattern: /glucose|insulin/i, words: ['sugar'] },
  { key: 'celiac', label: 'Celiac disease', weight: 3, pattern: /c(o)?eliac/i, words: ['gluten', 'coeliac'] },
  { key: 'bone', label: 'Bone & joint', weight: 2.5, pattern: /osteo|bone (mineral|density)|ligament|tendin|tendon|\bgout\b|arthritis|fracture/i, words: ['bones', 'joints'] },
  { key: 'skin', label: 'Skin', weight: 2, pattern: /psoriasis|eczema|dermatitis|acne|sunburn|burns more|sun sensitivity|vitiligo/i, words: [] },
  { key: 'drugs', label: 'Medication response', weight: 3, pattern: /codeine|warfarin|statin|metaboli[sz]er|antidepressant|abacavir|the drug may|drugs|chemotherapy|acetylator|gilbert/i, words: ['medication', 'medications', 'medicine', 'drug response', 'pharmacogenomics'] },
  { key: 'addiction', label: 'Alcohol & addiction', weight: 2.5, pattern: /alcohol|nicotine|heroin|addict|smok/i, words: ['addiction'] },
  { key: 'migraine', label: 'Migraine', weight: 2, pattern: /migraine|headache/i, words: ['headache'] },
  { key: 'sleep', label: 'Sleep & caffeine', weight: 1.5, pattern: /sleep|caffeine|coffee|restless leg|insomnia|narcolep|morning preference/i, words: [] },
  { key: 'vitamins', label: 'Vitamins & nutrients', weight: 1.5, pattern: /vitamin|\bB12\b|folate|choline|beta-carotene|omega-3|lactose|\bPUFA\b/i, words: ['nutrients', 'nutrition'] },
  { key: 'fitness', label: 'Fitness & muscle', weight: 1, pattern: /muscle|endurance|athlet|VO2|sprint|strength|exercise|training/i, words: ['fitness', 'exercise', 'athletic'] },
  { key: 'aging', label: 'Aging', weight: 2, pattern: /lifespan|longevity|telomere|live to 100|mental decline/i, words: ['ageing', 'longevity'] },
]

export type ImpactLevel = 'high' | 'medium' | 'low' | 'unclear' | 'fine'
export interface Impact { level: ImpactLevel; score: number }

export const IMPACT_SECTIONS: { key: ImpactLevel; title: string; blurb: string }[] = [
  { key: 'high', title: 'High impact', blurb: 'Raised risk of a serious condition, or a drug warning, with the strongest wording or evidence.' },
  { key: 'medium', title: 'Medium impact', blurb: 'Serious conditions with a smaller effect or weaker evidence, and milder conditions with a clear effect.' },
  { key: 'low', title: 'Lower impact', blurb: 'Small effects, everyday traits, and results another finding contradicts.' },
  { key: 'unclear', title: 'No clear good or bad', blurb: 'The source does not say whether the result helps or harms.' },
  { key: 'fine', title: 'Typical & favorable', blurb: 'Normal results and ones linked to lower risk.' },
]

/** Stock sentences the imports add. They say nothing about the finding. */
const BOILERPLATE = /The report's wording, not checked separately\.|Not a diagnosis\.|Report (suggests|says to avoid):[^.]*\.|Many people with one copy[^.]*\./g
const bodyOf = (v: Variant) => splitNote(v.interpretation).text.replace(BOILERPLATE, ' ').replace(/\s+/g, ' ').trim()

const FINE_START = /^(no\b|none\b|normal|typical|average|not detected|less likely to|lower risk)/i
const FINE = /variant not found|none of the|(reduced|decreased|lower|less)( \w+)?( risk| odds)|normal (risk|lifespan|plasma)|protective|(higher|increased?|extended) (hdl|lifespan)|better|less mental decline|more efficient|decreased inflammation|resistance to \w+ infection|benign/i
const BAD = /(increas|high|elevat|rais|greater)\w*( \w+){0,3} (risk|odds)|risk (for|of)|\brisk\b|elevated|impair|decreas|reduc|poor|harmful|deficien|susceptib|shorter|intoleran|hypersens|lower|less|slow|more likely|prone|disrupt|affected|hyper\w+emia|burns|may need more|relevant to homocyst/i
/** Something you would rather have less of, going up. */
const BAD_RISE = /(higher|increased|elevated)( \S+){0,4} (likelihood|ldl|cholesterol|triglyceride|glucose|blood pressure|bp\b|viral load|body mass|anxiety)|glucose level higher/i
/** A plain claim of raised risk. It wins over a "good" rating or the word "normal" elsewhere in the text. */
const RAISED = /(increased?|higher|greater|elevated)[^.;]{0,30}\b(risk|odds|likelihood)|\b(?!1\.0)[1-9][\d.]*x risk/i

/** The largest "2x", "1.5-3x" or "2.8-fold" rise in the text, or "60% increased", as a multiple of the usual risk. */
function multiple(text: string): number | null {
  const xs = [...text.matchAll(/([\d.]+)(?:\s?-\s?([\d.]+))?(?:\s?x\b|[ -]fold| times)(?!\)? (?:less|lower|reduced|decreased))/gi)].map((m) => Number(m[1]))
  const pct = text.match(/([\d.]+)% increased/i)
  if (pct) xs.push(1 + Number(pct[1]) / 100)
  const ok = xs.filter((x) => x > 0 && x < 100)
  return ok.length ? Math.max(...ok) : null
}

/**
 * Estimates how much a finding matters from its own words: how serious the condition is, how big the effect is, and
 * how good the evidence looks. It only decides the order on the page. It is not a medical risk score.
 */
export function impactOf(v: Variant, sex: string | null | undefined): Impact {
  const body = bodyOf(v)
  const sig = (v.significance ?? '').toLowerCase()
  const rated = body.match(/Rated (good|bad)/)?.[1]
  const stars = Number(body.match(/importance ([\d.]+) out of 10/i)?.[1] ?? NaN)
  const claim = body.replace(/(Rated (good|bad), i|I)mportance [^.]*(\.\d[^.]*)*\./g, '')
  // Later sentences are background, often about other people or other genotypes.
  const head = claim.split(/(?<=[a-z)%][.])\s+(?=[A-Z])/).slice(0, 2).join(' ')

  const severe = /\b(pathogenic|high risk|affected|poor metabolizer)\b/.test(sig) && !/benign/.test(sig)
  const checked = severe || /risk|drug|pharmaco|metabolizer|carrier|uncertain|vus/.test(sig)
  if (/^(typical|normal|benign|likely benign|protective|favorable|negative|not detected)/.test(sig)) return { level: 'fine', score: 0 }
  if (!checked) {
    const raised = RAISED.test(head)
    if (!raised && (rated === 'good' || (!rated && (FINE_START.test(head) || (FINE.test(head) && !/but (higher|increased)/i.test(head)))))) return { level: 'fine', score: 0 }
    if (!raised && (sig === 'neutral' || (!rated && !BAD.test(head) && !BAD_RISE.test(head)))) return { level: 'unclear', score: 0 }
  }

  const other = sex === 'male' ? 'female' : sex === 'female' ? 'male' : null
  // Drop what only concerns the other sex first, so "breast cancer" does not count as cancer for a man.
  const [mine, theirs] = other === 'female' ? [/\b(men|males?)\b/i, /\b(women|females?)\b/i] : [/\b(women|females?)\b/i, /\b(men|males?)\b/i]
  let text = other ? head.split(';').filter((part) => !theirs.test(part) || mine.test(part)).join(';') : head
  for (const c of CONDITIONS) if (c.sex && c.sex === other) text = text.replace(new RegExp(c.pattern.source + '(\\s+cancer)?', 'gi'), ' ')
  const weight = Math.max(0.5, ...CONDITIONS.filter((c) => c.pattern.test(text)).map((c) => c.weight))

  let score = weight
  const x = multiple(text)
  if (x !== null) score += x >= 3 ? 2.5 : x >= 2 ? 2 : x >= 1.5 ? 1 : x > 1 ? 0 : -2
  if (/slight|somewhat|modest|small|mild|possible|possibly|may /i.test(head)) score -= 1
  if (/two copies/i.test(head)) score += 0.5
  if (severe) score += 4
  else if (checked) score += 2.5
  else if (!Number.isNaN(stars)) score += stars - 2
  else score -= 0.5
  if (/evidence conflicts|very little medical research|not reliable|preliminary|not well validated|gives no explanation/i.test(body)) score -= 2
  if (Number(body.match(/seen in ([\d.]+)% of people/i)?.[1]) >= 60) score -= 1 // most people have it
  if (splitNote(v.interpretation).note) score -= 3
  score = Math.max(0.1, score)
  return { level: score >= 6.5 ? 'high' : score >= 3.5 ? 'medium' : 'low', score }
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const AREA = new Map(GENETIC_DOMAINS.map((d) => [d.key, d.title]))

/** Different names for one thing, so that searching for any of them finds all of them. */
const SAME_THING = [
  ['heart attack', 'myocardial infarction', 'mi'],
  ['type 2 diabetes', 't2d', 'type ii diabetes', 'niddm'],
  ['type 1 diabetes', 't1d', 'type i diabetes'],
  ['lupus', 'sle'],
  ['multiple sclerosis', 'ms'],
  ['rheumatoid arthritis', 'ra'],
  ['macular degeneration', 'amd', 'armd'],
  ['chronic obstructive pulmonary disease', 'copd', 'emphysema'],
  ['schizophrenia', 'schizophrenic'],
  ['depression', 'depressive', 'mdd'],
  ['kidney stones', 'nephrolithiasis'],
  ['baldness', 'hair loss', 'alopecia'],
  ['bmi', 'body mass index'],
  ['clopidogrel', 'plavix'],
  ['gout', 'uric acid', 'urate'],
]

export interface SearchableFinding { v: Variant; text: string; conditions: Set<string> }

export function searchableFinding(v: Variant): SearchableFinding {
  const words = [v.gene, v.rsid, v.genotype, v.significance, (v.interpretation ?? '').replace(BOILERPLATE, ' '), v.source, AREA.get(domainOf(v))]
  const body = bodyOf(v)
  return {
    v,
    text: ` ${norm(words.filter(Boolean).join(' '))} `,
    conditions: new Set(CONDITIONS.filter((c) => c.pattern.test(body)).map((c) => c.key)),
  }
}

/**
 * Every word has to start a word in the finding, in any order. Other names for the same thing count too,
 * so "heart attack" finds "myocardial infarction".
 */
export function findingMatcher(query: string): (f: SearchableFinding) => boolean {
  const q = norm(query)
  if (!q) return () => true
  // Short names such as "MI" and "ALS" would otherwise match the start of many ordinary words.
  const named = CONDITIONS.filter((c) => [c.label, ...c.words].some((w) => norm(w) === q)).map((c) => c.key)
  const tokens = q.split(' ').map((t) => (t.length <= 2 || (named.length && t.length <= 3) ? ` ${t} ` : ` ${t}`))
  const others = (SAME_THING.find((g) => g.includes(q)) ?? []).map((w) => ` ${w} `)
  return (f) => tokens.every((t) => f.text.includes(t)) || others.some((w) => f.text.includes(w)) || named.some((k) => f.conditions.has(k))
}

/** Conditions named by findings that are not good news, most serious first. `count` is what searching for the label finds. */
export function conditionsIn(findings: SearchableFinding[], impact: Map<string, Impact>): { label: string; count: number }[] {
  const topByCond = new Map<string, number>()
  const countByCond = new Map<string, number>()
  for (const f of findings) {
    const score = impact.get(f.v.id)?.score ?? 0
    for (const k of f.conditions) {
      countByCond.set(k, (countByCond.get(k) ?? 0) + 1)
      if (score > (topByCond.get(k) ?? 0)) topByCond.set(k, score)
    }
  }
  return CONDITIONS
    .filter((c) => (topByCond.get(c.key) ?? 0) > 0)
    .map((c) => ({
      label: c.label,
      weight: c.weight,
      count: countByCond.get(c.key) ?? 0,
    }))
    .sort((a, b) => b.weight - a.weight || b.count - a.count)
    .map(({ label, count }) => ({ label, count }))
}
