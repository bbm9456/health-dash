import { Shield } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'

export function PrivacyPage() {
  return (
    <div style={{ maxWidth: 720, margin: '36px auto', padding: '0 20px 64px' }}>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div className="row" style={{ gap: 10 }}>
          <BrandMark size={32} />
          <b style={{ fontFamily: 'var(--font-display)', fontSize: 17 }}>Health Dash</b>
        </div>
        <a href="/" className="small">Back to app</a>
      </div>

      <div className="card" style={{ padding: '26px 28px' }}>
        <div className="row" style={{ gap: 8, marginBottom: 12 }}>
          <Shield size={18} style={{ color: 'var(--accent)' }} />
          <h1 style={{ margin: 0, fontSize: 22 }}>Privacy Policy</h1>
        </div>
        <p className="muted small" style={{ marginBottom: 18 }}>
          Effective December 2026 · Private family health dashboard
        </p>

        <h2>1. What Health Dash is</h2>
        <p className="small">
          Health Dash is a private, invitation-only personal and family health record application. It is not a public commercial service, does not sell or advertise against your data, and is not shared with third-party data brokers.
        </p>

        <h2 style={{ marginTop: 18 }}>2. Oura Ring data we collect</h2>
        <p className="small">
          When you explicitly connect your Oura Ring via OAuth 2.0, Health Dash stores only the data scopes you approve (such as sleep periods, daily sleep, readiness, activity, SpO2, stress, resilience, workouts, sessions, tags, rest mode, ring metadata, and basic profile metrics) in a private database scoped to your household profile.
        </p>

        <h2 style={{ marginTop: 18 }}>3. How data is stored &amp; protected</h2>
        <p className="small">
          Oura access and refresh tokens are encrypted at rest in a private server-only database schema and are never exposed to web browsers. Access to your wearable records is enforced by Postgres row-level security policies matching your household sharing rules. Wearable data is kept separate from lab measurements and is only shared with read-only AI access keys when you explicitly include the Wearables area for a key.
        </p>

        <h2 style={{ marginTop: 18 }}>4. Data retention &amp; deletion</h2>
        <p className="small">
          Data is kept only while your profile remains connected. You can disconnect your Oura Ring at any time from Settings or the Sleep &amp; recovery page and immediately delete all synced Oura records and tokens (fulfilled instantly, well within 72 hours). You may also revoke access from your Oura Cloud account settings.
        </p>

        <h2 style={{ marginTop: 18 }}>5. Medical disclaimer</h2>
        <p className="small">
          Health Dash displays personal trends and comparisons against your own historical baseline for informational purposes only. It does not provide medical advice, diagnosis, or treatment.
        </p>
      </div>
    </div>
  )
}
