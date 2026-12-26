import { fetchMeasurements, supabase } from './supabase'
import { today } from './app'
import type { Area, HealthData, SensitiveItem } from './health'
import type { Biomarker, Conversion, Facility, Person, Practitioner } from './types'

export const SERVER_URL = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/health-mcp`

export interface AiClient {
  id: string; name: string; key_hint: string; person_ids: string[]; categories: Area[]; allow_sensitive: boolean
  expires_at: string; revoked_at: string | null; last_used_at: string | null; created_at: string
}
export interface AiLogRow { id: number; tool: string; person_id: string | null; request: Record<string, unknown>; row_count: number | null; ok: boolean; created_at: string }
export const CLIENT_COLUMNS = 'id, name, key_hint, person_ids, categories, allow_sensitive, expires_at, revoked_at, last_used_at, created_at'

/** Make a key in the browser. Only its hash is ever sent to the database. */
export async function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const key = `hdk_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return { key, hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''), hint: key.slice(-4) }
}

function ageOn(birth: string | null, on: string) {
  if (!birth) return null
  return +on.slice(0, 4) - +birth.slice(0, 4) - (on.slice(5) < birth.slice(5, 10) ? 1 : 0)
}

/** Everything about one person, read with the signed-in user's own access. */
export async function fetchHealthData(person: Person, shared: {
  biomarkers: Biomarker[]; conversions: Conversion[]; practitioners: Practitioner[]; facilities: Facility[]
}): Promise<{ data: HealthData; sensitive: SensitiveItem[] }> {
  const all = async <T>(table: string) => {
    const { data, error } = await supabase.from(table).select('*').eq('person_id', person.id)
    if (error) throw error
    return (data ?? []) as T[]
  }
  const [measurements, targets, events, regions, interventions, variants, notes, sensitive] = await Promise.all([
    fetchMeasurements(person.id), all<HealthData['targets'][number]>('targets'), all<HealthData['events'][number]>('events'),
    all<HealthData['regions'][number]>('dexa_regions'), all<HealthData['interventions'][number]>('interventions'),
    all<HealthData['variants'][number]>('genetic_variants'), all<HealthData['notes'][number]>('notes'), all<SensitiveItem>('sensitive_items'),
  ])
  return {
    sensitive,
    data: { ...shared, age: ageOn(person.birth_date, today()), sex: person.sex, withheld: 0, notShared: [], measurements, targets, events, regions, interventions, variants, notes, wearables: [] },
  }
}
