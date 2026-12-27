import { createClient } from '@supabase/supabase-js'
import type { Measurement, Variant } from './types'

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
)

/** Signs out this browser only. Supabase would otherwise end every login, so signing out on a computer would sign the phone out too. */
export const signOut = () => supabase.auth.signOut({ scope: 'local' })

const PAGE = 1000

/** Every measurement for a person, oldest first. Supabase returns at most 1000 rows per request, so read in pages. */
export async function fetchMeasurements(personId: string): Promise<Measurement[]> {
  const out: Measurement[] = []
  for (;;) {
    const { data, error } = await supabase.from('measurements').select('*').eq('person_id', personId)
      .order('measured_on').order('id').range(out.length, out.length + PAGE - 1)
    if (error) throw error
    out.push(...((data ?? []) as Measurement[]))
    if (!data || data.length < PAGE) return out
  }
}

/** Every DNA finding for a person, by gene. Read in pages for the same reason as measurements. */
export async function fetchVariants(personId: string): Promise<Variant[]> {
  const out: Variant[] = []
  for (;;) {
    const { data, error } = await supabase.from('genetic_variants').select('*').eq('person_id', personId)
      .order('gene').order('id').range(out.length, out.length + PAGE - 1)
    if (error) throw error
    out.push(...((data ?? []) as Variant[]))
    if (!data || data.length < PAGE) return out
  }
}
