import { useEffect, useState } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { AppProvider, useApp } from './lib/app'
import { AuthPage, MfaChallenge } from './pages/Auth'
import { Onboarding } from './pages/Onboarding'
import { OverviewPage } from './pages/Overview'
import { TimelinePage } from './pages/Timeline'
import { BiomarkersPage } from './pages/Biomarkers'
import { BiomarkerDetailPage } from './pages/BiomarkerDetail'
import { BodyScansPage } from './pages/BodyScans'
import { SupplementsPage } from './pages/Supplements'
import { ImportPage } from './pages/Import'
import { FamilyPage } from './pages/Family'
import { ProvidersPage } from './pages/Providers'
import { GeneticsPage } from './pages/Genetics'
import { SettingsPage } from './pages/Settings'
import { AiAccessPage } from './pages/AiAccess'

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [needMfa, setNeedMfa] = useState(false)
  const checkMfa = async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setNeedMfa(!!data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2')
  }
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); if (data.session) void checkMfa() })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); if (s) setTimeout(() => void checkMfa(), 0); else setNeedMfa(false) })
    return () => sub.subscription.unsubscribe()
  }, [])
  if (session === undefined) return null
  if (!session) return <AuthPage />
  if (needMfa) return <MfaChallenge onDone={() => void checkMfa()} />
  return <AppProvider session={session}><BrowserRouter><Shell /></BrowserRouter></AppProvider>
}

function Shell() {
  const { loading, household, people, person, setPersonId } = useApp()
  if (loading) return null
  if (!household || people.length === 0) return <Onboarding />
  const nav = (to: string, label: string) => <NavLink to={to} end={to === '/'} className={({ isActive }) => `nav ${isActive ? 'active' : ''}`}>{label}</NavLink>
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">Health Dash</div>
        <div style={{ padding: '0 6px 10px' }}>
          <select value={person?.id} onChange={(e) => setPersonId(e.target.value)} aria-label="Person">
            {people.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        </div>
        {nav('/', 'Overview')}
        {nav('/timeline', 'Timeline')}
        {nav('/biomarkers', 'Biomarkers')}
        {nav('/body', 'Body scans')}
        {nav('/supplements', 'Supplements')}
        {nav('/genetics', 'Genetics')}
        {nav('/import', 'Import')}
        <div className="spacer" />
        {nav('/providers', 'Doctors')}
        {nav('/family', 'Family')}
        {nav('/ai', 'AI access')}
        {nav('/settings', 'Settings')}
        <button className="link small" style={{ textAlign: 'left', padding: '8px 10px' }} onClick={() => supabase.auth.signOut()}>Sign out</button>
      </aside>
      <main className="main" key={person?.id}>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/timeline" element={<TimelinePage />} />
          <Route path="/biomarkers" element={<BiomarkersPage />} />
          <Route path="/biomarkers/:id" element={<BiomarkerDetailPage />} />
          <Route path="/body" element={<BodyScansPage />} />
          <Route path="/supplements" element={<SupplementsPage />} />
          <Route path="/genetics" element={<GeneticsPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/providers" element={<ProvidersPage />} />
          <Route path="/family" element={<FamilyPage />} />
          <Route path="/ai" element={<AiAccessPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}
