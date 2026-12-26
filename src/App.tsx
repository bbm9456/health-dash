import { useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import {
  BedDouble,
  CalendarRange,
  CircleHelp,
  Dna,
  Dumbbell,
  LayoutGrid,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Pill,
  ScanLine,
  Search,
  Settings,
  Sparkles,
  Stethoscope,
  Sun,
  TestTube2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { BrandMark } from './components/BrandMark'
import { MarkerSearch, SearchButton } from './components/MarkerSearch'
import { supabase } from './lib/supabase'
import { AppProvider, useApp } from './lib/app'
import { ReviewProvider, useReview } from './lib/reviewContext'
import { useTheme, type ThemeMode } from './lib/theme'
import { AuthPage, MfaChallenge } from './pages/Auth'
import { Onboarding } from './pages/Onboarding'
import { OverviewPage } from './pages/Overview'
import { TimelinePage } from './pages/Timeline'
import { BiomarkersPage } from './pages/Biomarkers'
import { BiomarkerDetailPage } from './pages/BiomarkerDetail'
import { MarkerGroupPage } from './pages/MarkerGroup'
import { BodyScansPage } from './pages/BodyScans'
import { SupplementsPage } from './pages/Supplements'
import { ImportPage } from './pages/Import'
import { NeedsInputPage } from './pages/NeedsInput'
import { FamilyPage } from './pages/Family'
import { ProvidersPage } from './pages/Providers'
import { GeneticsPage } from './pages/Genetics'
import { SettingsPage } from './pages/Settings'
import { AiAccessPage } from './pages/AiAccess'
import { SleepPage } from './pages/Sleep'
import { OuraCallbackPage } from './pages/OuraCallback'
import { PrivacyPage } from './pages/Privacy'
import { GymPage } from './pages/Gym'
import { forgetGymUser, gymUser } from './lib/gymUser'

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [needMfa, setNeedMfa] = useState(false)
  const [offline, setOffline] = useState(false) // signed in before, but the login could not be renewed for lack of signal
  const checkMfa = async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setNeedMfa(!!data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2')
  }
  useEffect(() => {
    void supabase.auth.getSession().then(({ data, error }) => { setOffline(error?.name === 'AuthRetryableFetchError'); setSession(data.session); if (data.session) void checkMfa() })
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => { if (e === 'SIGNED_OUT') forgetGymUser(); setSession(s); if (s) setTimeout(() => void checkMfa(), 0); else setNeedMfa(false) })
    return () => sub.subscription.unsubscribe()
  }, [])
  if (window.location.pathname === '/privacy') {
    return <BrowserRouter><PrivacyPage /></BrowserRouter>
  }
  // The gym page opens from what is saved on the phone, without waiting for the login check.
  if (/^\/gym\/?$/.test(window.location.pathname) && !needMfa) {
    const userId = session?.user.id ?? (session === undefined || offline ? gymUser() : null)
    if (userId) return <GymPage key={userId} userId={userId} session={session ?? null} />
  }
  if (session === undefined) {
    return (
      <div className="auth-wrap">
        <div className="spinner" aria-label="Loading" />
      </div>
    )
  }
  if (!session) return <AuthPage />
  if (needMfa) return <MfaChallenge onDone={() => void checkMfa()} />
  return <AppProvider session={session}><BrowserRouter><ReviewProvider><Shell /></ReviewProvider></BrowserRouter></AppProvider>
}

function initialsOf(name: string | undefined) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function Shell() {
  const { loading, household, people, person, setPersonId } = useApp()
  const { open: needsInput } = useReview()
  const { mode, setMode } = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const loc = useLocation()

  useEffect(() => { setMenuOpen(false) }, [loc.pathname, loc.search])

  const ready = !loading && !!household && people.length > 0
  useEffect(() => {
    if (!ready) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      // Leave an open form alone, so a half-typed entry isn't lost by jumping to another page.
      if (!document.querySelector('.modal-bg:not(.search-bg)')) setSearchOpen((o) => !o)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ready])

  if (loading) {
    return (
      <div className="auth-wrap">
        <div className="spinner" aria-label="Loading your health record" />
      </div>
    )
  }
  if (!household || people.length === 0) return <Onboarding />

  const nav = (to: string, label: string, icon: ReactNode, count = 0) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => `nav ${isActive ? 'active' : ''}`}>
      {icon}
      <span>{label}</span>
      {count > 0 && <span className="nav-count num" aria-label={`${count} open`}>{count}</span>}
    </NavLink>
  )

  const themes: { id: ThemeMode; label: string; icon: ReactNode }[] = [
    { id: 'light', label: 'Light', icon: <Sun size={12} /> },
    { id: 'dark', label: 'Dark', icon: <Moon size={12} /> },
    { id: 'system', label: 'Auto', icon: <Monitor size={12} /> },
  ]

  return (
    <div className="shell">
      <header className="mobile-bar">
        <div className="row" style={{ gap: 9 }}>
          <button type="button" className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu">
            <Menu size={18} />
          </button>
          <div className="row" style={{ gap: 8 }}>
            <BrandMark size={28} />
            <b style={{ fontFamily: 'var(--font-display)', fontSize: 15 }}>Health Dash</b>
          </div>
        </div>
        <div className="row" style={{ gap: 7, flexWrap: 'nowrap' }}>
          <button type="button" className="icon-btn" onClick={() => setSearchOpen(true)} aria-label="Search biomarkers">
            <Search size={18} />
          </button>
          <span className="avatar" style={{ width: 26, height: 26, fontSize: 11 }}>{initialsOf(person?.display_name)}</span>
          <span className="small" style={{ fontWeight: 600 }}>{person?.display_name}</span>
        </div>
      </header>

      <div className={`drawer-bg ${menuOpen ? 'open' : ''}`} onClick={() => setMenuOpen(false)} />

      <aside className={`side ${menuOpen ? 'open' : ''}`}>
        <div className="row between" style={{ flexWrap: 'nowrap', paddingRight: 2 }}>
          <div className="brand">
            <BrandMark size={34} />
            <span>Health Dash</span>
          </div>
          {menuOpen && (
            <button type="button" className="icon-btn" onClick={() => setMenuOpen(false)} aria-label="Close menu" style={{ marginBottom: 12 }}>
              <X size={16} />
            </button>
          )}
        </div>

        <div className="profile-box">
          <span className="avatar" aria-hidden="true">{initialsOf(person?.display_name)}</span>
          <select className="profile-select" value={person?.id} onChange={(e) => setPersonId(e.target.value)} aria-label="Person">
            {people.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        </div>

        <div className="nav-section">Health Record</div>
        {nav('/', 'Overview', <LayoutGrid />)}
        {nav('/timeline', 'Timeline', <CalendarRange />)}
        {nav('/sleep', 'Sleep & recovery', <BedDouble />)}
        {/* A plain link, because the gym page loads on its own, without the rest of the record. */}
        <a href="/gym" className="nav"><Dumbbell /><span>Workouts</span></a>
        {nav('/biomarkers', 'Biomarkers', <TestTube2 />)}
        {nav('/body', 'Body scans', <ScanLine />)}
        {nav('/supplements', 'Supplements', <Pill />)}
        {nav('/genetics', 'Genetics', <Dna />)}
        {nav('/needs-input', 'Needs input', <CircleHelp />, needsInput.length)}
        {nav('/import', 'Import', <Upload />)}

        <div className="spacer" />

        <div className="nav-section">Household & Tools</div>
        {nav('/providers', 'Doctors', <Stethoscope />)}
        {nav('/family', 'Family', <Users />)}
        {nav('/ai', 'AI access', <Sparkles />)}
        {nav('/settings', 'Settings', <Settings />)}

        <div className="side-footer">
          <div className="theme-seg" role="group" aria-label="Color theme">
            {themes.map((t) => (
              <button key={t.id} type="button" className={mode === t.id ? 'on' : ''} onClick={() => setMode(t.id)} aria-pressed={mode === t.id}>
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="signout-btn" onClick={() => supabase.auth.signOut()}>
            <LogOut size={15} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="main" key={person?.id}>
        <SearchButton onClick={() => setSearchOpen(true)} />
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/timeline" element={<TimelinePage />} />
          <Route path="/sleep" element={<SleepPage />} />
          <Route path="/oura/callback" element={<OuraCallbackPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/biomarkers" element={<BiomarkersPage />} />
          <Route path="/biomarkers/:id" element={<BiomarkerDetailPage />} />
          <Route path="/biomarkers/groups/:key" element={<MarkerGroupPage />} />
          <Route path="/body" element={<BodyScansPage />} />
          <Route path="/supplements" element={<SupplementsPage />} />
          <Route path="/genetics" element={<GeneticsPage />} />
          <Route path="/needs-input" element={<NeedsInputPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/providers" element={<ProvidersPage />} />
          <Route path="/family" element={<FamilyPage />} />
          <Route path="/ai" element={<AiAccessPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {searchOpen && <MarkerSearch onClose={() => setSearchOpen(false)} />}
    </div>
  )
}
