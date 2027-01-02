import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { today, useApp } from './app'
import { fetchReview, reviewItems, type ReviewItem, type ReviewRow } from './review'

interface ReviewState {
  items: ReviewItem[]      // still to answer, including what was put off
  open: ReviewItem[]       // to answer now
  done: ReviewRow[]        // answered or dismissed, newest first
  recordIds: Set<string>   // events and interventions with something to answer now
  byRecordId: Map<string, ReviewItem[]>
  loaded: boolean; failed: boolean
  refresh: () => Promise<void>
}
const Ctx = createContext<ReviewState | null>(null)
export const useReview = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('ReviewProvider missing')
  return v
}

export function ReviewProvider({ children }: { children: ReactNode }) {
  const { person } = useApp()
  const personId = person?.id
  const [data, setData] = useState<{ personId: string } & Awaited<ReturnType<typeof fetchReview>> | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)

  const load = useCallback(async (force: boolean) => {
    if (!personId) return
    const request = ++latest.current
    try {
      const next = await fetchReview(personId, force)
      if (request === latest.current) { setData({ personId, ...next }); setFailed(false) }
    } catch {
      if (request === latest.current) setFailed(true)
    }
  }, [personId])

  const refresh = useCallback(() => load(true), [load])

  useEffect(() => {
    let active = true
    const run = async () => { if (active) await load(false) }
    void run()
    return () => { active = false }
  }, [load])

  const current = data?.personId === personId ? data : null
  const value = useMemo<ReviewState>(() => {
    const items = current ? reviewItems(current.rows, current.interventions, current.events, today()) : []
    const open = items.filter((i) => !i.later)
    const byRecordId = new Map<string, ReviewItem[]>()
    for (const item of open) {
      const rid = item.intervention?.id ?? item.event?.id
      if (!rid) continue
      const arr = byRecordId.get(rid)
      if (arr) arr.push(item)
      else byRecordId.set(rid, [item])
    }
    return {
      items, open, refresh, failed, loaded: !!current,
      done: (current?.rows ?? []).filter((r) => r.status === 'answered' || r.status === 'unknowable').sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
      recordIds: new Set(byRecordId.keys()),
      byRecordId,
    }
  }, [current, failed, refresh])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
