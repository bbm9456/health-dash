import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { fetchAllRows, supabase } from './supabase'
import { buildMatcher, type Matcher } from './match'
import { fmtDate, fmtNum, today } from './dates'
import type { Alias, Biomarker, Conversion, Facility, Household, Person, Practitioner } from './types'

export { fmtDate, fmtNum, today }

interface AppState {
  session: Session
  household: Household | null
  isAdmin: boolean
  people: Person[]
  person: Person | null
  setPersonId: (id: string) => void
  biomarkers: Biomarker[]
  biomarkerById: Map<string, Biomarker>
  aliases: Alias[]
  conversions: Conversion[]
  matcher: Matcher
  practitioners: Practitioner[]
  facilities: Facility[]
  reload: () => Promise<void>
  loading: boolean
  error: string | null
}

const Ctx = createContext<AppState | null>(null)
export const useApp = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider missing')
  return v
}

function readStoredPerson(): string | null {
  try { return localStorage.getItem('hd.person') } catch { return null }
}

export function AppProvider({ session, children }: { session: Session; children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [household, setHousehold] = useState<Household | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  const [personId, setPersonIdRaw] = useState<string | null>(readStoredPerson)
  const [biomarkers, setBiomarkers] = useState<Biomarker[]>([])
  const [aliases, setAliases] = useState<Alias[]>([])
  const [conversions, setConversions] = useState<Conversion[]>([])
  const [practitioners, setPractitioners] = useState<Practitioner[]>([])
  const [facilities, setFacilities] = useState<Facility[]>([])

  const reload = useCallback(async () => {
    try {
      const [hm, pe, bm, al, cv, pr, fa] = await Promise.all([
        supabase.from('household_members').select('role, households(id, name)').eq('user_id', session.user.id).order('created_at'),
        supabase.from('people').select('*').order('created_at'),
        fetchAllRows<Biomarker>(() => supabase.from('biomarkers').select('*').order('sort_order').order('id')),
        fetchAllRows<Alias>(() => supabase.from('biomarker_aliases').select('*').order('id')),
        fetchAllRows<Conversion>(() => supabase.from('unit_conversions').select('*').order('id')),
        supabase.from('practitioners').select('*').order('name'),
        supabase.from('facilities').select('*').order('name'),
      ])
      const err = hm.error ?? pe.error ?? pr.error ?? fa.error
      if (err) throw err
      const memberships = (hm.data ?? []) as unknown as { role: string; households: Household }[]
      // Prefer a household where the user is an admin, falling back to oldest membership.
      const first = memberships.find((m) => m.role === 'admin') ?? memberships[0]
      setHousehold(first?.households ?? null)
      setIsAdmin(first?.role === 'admin')
      setPeople((pe.data ?? []) as Person[])
      setBiomarkers(bm)
      setAliases(al)
      setConversions(cv)
      setPractitioners((pr.data ?? []) as Practitioner[])
      setFacilities((fa.data ?? []) as Facility[])
      setError(null)
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Could not load your health record.')
    } finally {
      setLoading(false)
    }
  }, [session.user.id])

  useEffect(() => {
    let active = true
    const run = async () => { if (active) await reload() }
    void run()
    return () => { active = false }
  }, [reload])

  const setPersonId = useCallback((id: string) => {
    try { localStorage.setItem('hd.person', id) } catch { /* ignore */ }
    setPersonIdRaw(id)
  }, [])
  const person = useMemo(() => people.find((p) => p.id === personId) ?? people[0] ?? null, [people, personId])
  const matcher = useMemo(() => buildMatcher(biomarkers, aliases), [biomarkers, aliases])
  const biomarkerById = useMemo(() => new Map(biomarkers.map((b) => [b.id, b])), [biomarkers])

  const value = useMemo<AppState>(() => ({
    session, household, isAdmin, people, person, setPersonId, biomarkers, biomarkerById, aliases,
    conversions, matcher, practitioners, facilities, reload, loading, error,
  }), [session, household, isAdmin, people, person, setPersonId, biomarkers, biomarkerById, aliases, conversions, matcher, practitioners, facilities, reload, loading, error])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
