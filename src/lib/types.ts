import type { Formula } from './formula.ts'

export type EventType =
  | 'visit' | 'lab_draw' | 'imaging' | 'dexa' | 'procedure' | 'diagnosis'
  | 'vaccination' | 'hospitalization' | 'genetic_test' | 'other'
/** What can be on the pick list; the other kinds are routines. */
export type CatalogKind = 'supplement' | 'medication' | 'peptide'
export type InterventionKind = CatalogKind | 'exercise' | 'diet' | 'sleep' | 'other'

export interface Household { id: string; name: string }
export interface Person {
  id: string; household_id: string; display_name: string
  birth_date: string | null; sex: string | null; notes: string | null
}
export interface Facility { id: string; household_id: string; name: string; kind: string | null; address: string | null }
export interface Practitioner {
  id: string; household_id: string; name: string; specialty: string | null; facility_id: string | null
}
export interface Biomarker {
  id: string; slug: string; name: string; short_name: string | null; category: string
  canonical_unit: string | null; loinc_codes: string[]; sort_order: number; household_id: string | null
  method_of: string | null // slug of the general marker, when this is one method's version of it
  method: string | null
  description?: string | null
}
export interface Alias { id: string; biomarker_id: string; alias: string; lab_provider: string | null; household_id: string | null }
export interface Conversion { biomarker_id: string; from_unit: string; factor: number; offset: number }
export interface HealthEvent {
  id: string; person_id: string; event_type: EventType; occurred_on: string; ended_on: string | null
  title: string; practitioner_id: string | null; facility_id: string | null
  summary: string | null; findings: string | null; impression: string | null
  details: Record<string, unknown>; document_id: string | null
}
export interface Measurement {
  id: string; person_id: string; event_id: string | null; biomarker_id: string | null
  measured_on: string; raw_name: string; lab_provider: string | null
  value: number | null; value_text: string | null; unit: string | null; value_canonical: number | null
  ref_low: number | null; ref_high: number | null; ref_text: string | null; flag: string | null
  document_id: string | null
}
export interface Target {
  id: string; person_id: string; biomarker_id: string
  target_low: number | null; target_high: number | null; effective_from: string; note: string | null
}
export interface Note {
  id: string; person_id: string; measurement_id: string | null; biomarker_id: string | null
  event_id: string | null; dexa_region: string | null; noted_on: string; body: string; created_at: string
}
export type DexaRegionKey =
  | 'total' | 'arms' | 'l_arm' | 'r_arm' | 'legs' | 'l_leg' | 'r_leg' | 'trunk' | 'android' | 'gynoid' | 'visceral'
export interface DexaRegion {
  id: string; person_id: string; event_id: string; region: DexaRegionKey
  fat_lb: number | null; lean_lb: number | null; bone_lb: number | null; total_lb: number | null
  fat_pct: number | null; bmd_g_cm2: number | null; volume_cm3: number | null
}
export interface Intervention {
  id: string; person_id: string; kind: InterventionKind; name: string; dose: string | null
  frequency: string | null; details: string | null; started_on: string; stopped_on: string | null
  reason: string | null; practitioner_id: string | null
  catalog_id: string | null; stop_date_unknown: boolean; stop_reason: string | null
  formula: Formula | null; units_per_day: number | null // how many are taken a day, in the formula's unit
}
/** A supplement, medication or peptide on a person's pick list. */
export interface CatalogItem {
  id: string; person_id: string; kind: CatalogKind; name: string; brand: string | null
  default_dose: string | null; default_frequency: string | null; notes: string | null; hidden: boolean; formula: Formula | null
}
export interface Variant {
  id: string; person_id: string; rsid: string | null; gene: string | null; genotype: string | null
  interpretation: string | null; significance: string | null; source: string | null
}
export interface DocumentRow {
  id: string; person_id: string; storage_path: string; filename: string; mime_type: string | null
  status: string; created_at: string
}

export const EVENT_LABELS: Record<EventType, string> = {
  visit: 'Doctor visit', lab_draw: 'Lab draw', imaging: 'Imaging', dexa: 'DEXA scan',
  procedure: 'Procedure', diagnosis: 'Diagnosis', vaccination: 'Vaccination',
  hospitalization: 'Hospitalization', genetic_test: 'Genetic test', other: 'Other',
}
export const CATALOG_KINDS: CatalogKind[] = ['supplement', 'medication', 'peptide']
export const KIND_LABELS: Record<InterventionKind, string> = {
  supplement: 'Supplement', medication: 'Medication', peptide: 'Peptide', exercise: 'Exercise routine',
  diet: 'Diet', sleep: 'Sleep', other: 'Other',
}
export const CATEGORY_LABELS: Record<string, string> = {
  lipids: 'Lipids', metabolic: 'Metabolic', kidney: 'Kidney', liver: 'Liver',
  electrolytes: 'Electrolytes & minerals', cbc: 'Blood count', iron: 'Iron',
  minerals: 'Minerals', fatty_acids: 'Fatty acids', inflammation: 'Inflammation', thyroid: 'Thyroid', hormones: 'Hormones', vitamins: 'Vitamins & nutrients',
  body_composition: 'Body composition (DEXA)', vitals: 'Vitals & fitness',
  wearable_sleep: 'Sleep & recovery (Oura)', wearable_activity: 'Activity & fitness (Oura)', custom: 'Custom',
}
