import { fetchAllRows, supabase } from './supabase'
import type { HealthEvent, Intervention, Measurement, Target, Variant } from './types'
import { fetchOuraConnection, type OuraConnection } from './wearables'

export type PersonResource =
  | 'measurements'
  | 'targets'
  | 'events'
  | 'interventions'
  | 'variants'
  | 'review_items'
  | 'oura_connection'

interface Entry<T> {
  data?: T
  ts: number
  inflight?: Promise<T>
}

const DEFAULT_TTL = 60_000
const store = new Map<string, Entry<unknown>>()

function keyOf(personId: string, resource: PersonResource) {
  return `${personId}:${resource}`
}

/**
 * Person-scoped in-memory cache with in-flight promise deduplication.
 * Concurrent callers (e.g. OverviewPage + ReviewProvider) share one Supabase request.
 */
function cached<T>(personId: string, resource: PersonResource, load: () => Promise<T>, ttlMs = DEFAULT_TTL): Promise<T> {
  const k = keyOf(personId, resource)
  const hit = store.get(k) as Entry<T> | undefined
  if (hit) {
    if (hit.data !== undefined && Date.now() - hit.ts < ttlMs) return Promise.resolve(hit.data)
    if (hit.inflight) return hit.inflight
  }
  const promise = load().then(
    (data) => {
      store.set(k, { data, ts: Date.now() })
      return data
    },
    (err) => {
      const cur = store.get(k) as Entry<T> | undefined
      if (cur?.inflight === promise) {
        if (cur.data !== undefined) store.set(k, { data: cur.data, ts: cur.ts })
        else store.delete(k)
      }
      throw err
    },
  )
  store.set(k, { data: hit?.data, ts: hit?.ts ?? 0, inflight: promise })
  return promise
}

export function invalidatePerson(personId: string, ...resources: PersonResource[]) {
  if (!resources.length) {
    const prefix = `${personId}:`
    for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k)
    return
  }
  for (const r of resources) store.delete(keyOf(personId, r))
}

export function clearCache() {
  store.clear()
}

export function getMeasurements(personId: string): Promise<Measurement[]> {
  return cached(personId, 'measurements', () =>
    fetchAllRows<Measurement>(() =>
      supabase.from('measurements').select('*').eq('person_id', personId).order('measured_on').order('id'),
    ),
  )
}

export function getTargets(personId: string): Promise<Target[]> {
  return cached(personId, 'targets', () =>
    fetchAllRows<Target>(() =>
      supabase.from('targets').select('*').eq('person_id', personId).order('effective_from').order('id'),
    ),
  )
}

export function getEvents(personId: string): Promise<HealthEvent[]> {
  return cached(personId, 'events', () =>
    fetchAllRows<HealthEvent>(() =>
      supabase.from('events').select('*').eq('person_id', personId).order('occurred_on', { ascending: false }).order('id'),
    ),
  )
}

export function getInterventions(personId: string): Promise<Intervention[]> {
  return cached(personId, 'interventions', () =>
    fetchAllRows<Intervention>(() =>
      supabase.from('interventions').select('*').eq('person_id', personId).order('started_on', { ascending: false }).order('id'),
    ),
  )
}

export function getVariants(personId: string): Promise<Variant[]> {
  return cached(personId, 'variants', () =>
    fetchAllRows<Variant>(() =>
      supabase.from('genetic_variants').select('*').eq('person_id', personId).order('gene').order('id'),
    ),
  )
}

export function getReviewRows<T>(personId: string): Promise<T[]> {
  return cached(personId, 'review_items', () =>
    fetchAllRows<T>(() =>
      supabase.from('review_items').select('*').eq('person_id', personId).order('id'),
    ),
  )
}

export function getOuraConnection(personId: string): Promise<OuraConnection | null> {
  return cached(personId, 'oura_connection', () => fetchOuraConnection(personId))
}
