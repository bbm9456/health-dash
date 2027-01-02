import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Session } from '@supabase/supabase-js'
import './index.css'
import { supabase } from './lib/supabase'
import { forgetGymUser, gymUser } from './lib/gymUser'
import { GymPage } from './pages/Gym'

const AuthPage = lazy(() => import('./pages/Auth').then((m) => ({ default: m.AuthPage })))
const MfaChallenge = lazy(() => import('./pages/Auth').then((m) => ({ default: m.MfaChallenge })))

export function GymRoot() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [needMfa, setNeedMfa] = useState(false)
  const [offline, setOffline] = useState(false)

  const checkMfa = async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setNeedMfa(!!data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2')
  }

  useEffect(() => {
    void supabase.auth.getSession().then(({ data, error }) => {
      setOffline(error?.name === 'AuthRetryableFetchError')
      setSession(data.session)
      if (data.session) void checkMfa()
    })
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'SIGNED_OUT') forgetGymUser()
      setSession(s)
      if (s) { setOffline(false); setTimeout(() => void checkMfa(), 0) }
      else setNeedMfa(false)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // Re-check auth when connectivity returns so offline gym sessions auto-sync without restarting the PWA.
  useEffect(() => {
    if (!offline || session) return
    const retry = () => {
      if (!navigator.onLine) return
      void supabase.auth.getSession().then(({ data, error }) => {
        if (!error) setOffline(false)
        if (data.session) { setSession(data.session); void checkMfa() }
      })
    }
    const onVisible = () => { if (document.visibilityState === 'visible') retry() }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [offline, session])

  // Open immediately from local phone storage without waiting for the login check.
  if (!needMfa) {
    const userId = session?.user.id ?? (session === undefined || offline ? gymUser() : null)
    if (userId) return <GymPage key={userId} userId={userId} session={session ?? null} />
  }
  if (session === undefined) {
    return (
      <div className="gym"><div className="gym-top gym-wait">
        <div className="spinner" aria-label="Loading" />
      </div></div>
    )
  }
  return (
    <Suspense fallback={<div className="auth-wrap"><div className="spinner" aria-label="Loading" /></div>}>
      {!session ? <AuthPage /> : <MfaChallenge onDone={() => void checkMfa()} />}
    </Suspense>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GymRoot />
  </StrictMode>,
)
