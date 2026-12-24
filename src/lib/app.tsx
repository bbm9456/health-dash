import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { buildMatcher, type Matcher } from './match'
import type { Alias, Biomarker, Conversion, Facility, Household, Person, Practitioner } from './types'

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
}

const Ctx = createContext<AppState | null>(null)
export const useApp = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider missing')
  return v
}

export function AppProvider({ session, children }: { session: Session; children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [household, setHousehold] = useState<Household | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  const [personId, setPersonIdRaw] = useState<string | null>(localStorage.getItem('hd.person'))
  const [biomarkers, setBiomarkers] = useState<Biomarker[]>([])
  const [aliases, setAliases] = useState<Alias[]>([])
  const [conversions, setConversions] = useState<Conversion[]>([])
  const [practitioners, setPractitioners] = useState<Practitioner[]>([])
  const [facilities, setFacilities] = useState<Facility[]>([])

  const reload = useCallback(async () => {
    const [hm, pe, bm, al, cv, pr, fa] = await Promise.all([
      supabase.from('household_members').select('role, households(id, name)').eq('user_id', session.user.id),
      supabase.from('people').select('*').order('created_at'),
      supabase.from('biomarkers').select('*').order('sort_order'),
      supabase.from('biomarker_aliases').select('*'),
      supabase.from('unit_conversions').select('*'),
      supabase.from('practitioners').select('*').order('name'),
      supabase.from('facilities').select('*').order('name'),
    ])
    const first = (hm.data ?? [])[0] as unknown as { role: string; households: Household } | undefined
    setHousehold(first?.households ?? null)
    setIsAdmin(first?.role === 'admin')
    setPeople((pe.data ?? []) as Person[])
    setBiomarkers((bm.data ?? []) as Biomarker[])
    setAliases((al.data ?? []) as Alias[])
    setConversions((cv.data ?? []) as Conversion[])
    setPractitioners((pr.data ?? []) as Practitioner[])
    setFacilities((fa.data ?? []) as Facility[])
    setLoading(false)
  }, [session.user.id])

  useEffect(() => { void reload() }, [reload])

  const setPersonId = (id: string) => {
    localStorage.setItem('hd.person', id)
    setPersonIdRaw(id)
  }
  const person = people.find((p) => p.id === personId) ?? people[0] ?? null
  const matcher = useMemo(() => buildMatcher(biomarkers, aliases), [biomarkers, aliases])
  const biomarkerById = useMemo(() => new Map(biomarkers.map((b) => [b.id, b])), [biomarkers])

  return (
    <Ctx.Provider value={{
      session, household, isAdmin, people, person, setPersonId, biomarkers, biomarkerById, aliases,
      conversions, matcher, practitioners, facilities, reload, loading,
    }}>
      {children}
    </Ctx.Provider>
  )
}

export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}
export const fmtNum = (n: number | null | undefined) => {
  if (n == null) return '–'
  const a = Math.abs(n)
  return a >= 100 ? n.toFixed(0) : a >= 10 ? (+n.toFixed(1)).toString() : a >= 1 ? (+n.toFixed(2)).toString() : (+n.toFixed(3)).toString()
}
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
