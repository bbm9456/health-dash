import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtDate, today, useApp } from '../lib/app'
import { CLIENT_COLUMNS, fetchHealthData, newKey, SERVER_URL, type AiClient, type AiLogRow } from '../lib/aiAccess'
import { AREAS, summarize, toMarkdown, withoutSensitive, type Area, type HealthData, type SensitiveItem, type SensitiveKind } from '../lib/health'
import { Modal } from '../components/Modal'

const ALL_AREAS = Object.keys(AREAS) as Area[]
const KINDS: Record<SensitiveKind, string> = {
  genetic_variant: 'DNA finding', biomarker: 'Biomarker (all results)', event: 'Event', note: 'Note',
  supplement: 'Supplement, medication or peptide', routine: 'Routine',
}
const KIND_KEYS = Object.keys(KINDS) as SensitiveKind[]
const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const stateOf = (c: AiClient) => (c.revoked_at ? 'Revoked' : new Date(c.expires_at) <= new Date() ? 'Expired' : 'Active')

/** Everything of one kind that can be marked sensitive, with a readable name. */
function choices(d: HealthData, kind: SensitiveKind): { id: string; name: string }[] {
  const list = {
    genetic_variant: () => d.variants.map((v) => ({ id: v.id, name: [v.gene, v.rsid].filter(Boolean).join(' ') })),
    biomarker: () => d.biomarkers.filter((b) => b.category.startsWith('wearable') || d.measurements.some((m) => m.biomarker_id === b.id)).map((b) => ({ id: b.id, name: b.name })),
    event: () => d.events.map((e) => ({ id: e.id, name: `${e.occurred_on} ${e.title}` })),
    note: () => d.notes.map((n) => ({ id: n.id, name: `${n.noted_on} ${n.body.slice(0, 60)}` })),
    supplement: () => [...new Map(d.interventions.filter((i) => i.catalog_id).map((i) => [i.catalog_id!, i.name]))].map(([id, name]) => ({ id, name })),
    routine: () => d.interventions.filter((i) => !i.catalog_id).map((i) => ({ id: i.id, name: `${i.started_on} ${i.name}` })),
  }[kind]()
  return list.sort((a, b) => a.name.localeCompare(b.name))
}

export function AiAccessPage() {
  const { person, people, isAdmin, biomarkers, conversions, practitioners, facilities } = useApp()
  const [clients, setClients] = useState<AiClient[]>([])
  const [record, setRecord] = useState<{ data: HealthData; sensitive: SensitiveItem[] } | null>(null)
  const [adding, setAdding] = useState(false)
  const [logFor, setLogFor] = useState<AiClient | null>(null)
  const [err, setErr] = useState('')

  const loadClients = useCallback(async () => {
    const { data, error } = await supabase.from('ai_clients').select(CLIENT_COLUMNS).order('created_at', { ascending: false })
    if (error) setErr(error.message); else setClients(data as unknown as AiClient[])
  }, [])
  const loadRecord = useCallback(async () => {
    if (!person) return
    try { setRecord(await fetchHealthData(person, { biomarkers, conversions, practitioners, facilities })) } catch (e) { setErr((e as Error).message) }
  }, [person, biomarkers, conversions, practitioners, facilities])
  useEffect(() => { if (isAdmin) void loadClients() }, [isAdmin, loadClients])
  useEffect(() => { void loadRecord() }, [loadRecord])

  const revoke = async (c: AiClient) => {
    if (!confirm(`Revoke "${c.name}"? It stops working right away and cannot be turned back on.`)) return
    const { error } = await supabase.from('ai_clients').update({ revoked_at: new Date().toISOString() }).eq('id', c.id)
    if (error) setErr(error.message)
    void loadClients()
  }

  if (!person) return null
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>AI access</h1>
          <div className="muted">Let an AI tool read this record. AI tools can never change it.</div>
        </div>
      </div>
      {err && <div className="err" style={{ marginBottom: 12 }}>{err}</div>}

      {isAdmin && (
        <div className="card">
          <div className="row between"><h2 style={{ margin: 0 }}>Connected tools</h2><button className="primary" onClick={() => setAdding(true)}>Create a key</button></div>
          {clients.length === 0 ? <p className="muted">No keys yet. Create one for each AI tool, so you can see and stop each one separately.</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Tool</th><th>Can see</th><th>Expires</th><th>Last used</th><th>Status</th><th /></tr></thead>
              <tbody>{clients.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b><div className="muted small">Key ending {c.key_hint}</div></td>
                  <td className="small">
                    {c.person_ids.map((id) => people.find((p) => p.id === id)?.display_name ?? 'Removed person').join(', ')}
                    <div className="muted">{c.categories.length === ALL_AREAS.length ? 'Everything' : c.categories.map((a) => AREAS[a]).join(', ')}{c.allow_sensitive ? ', including sensitive items' : ', without sensitive items'}</div>
                  </td>
                  <td className="small">{fmtDate(c.expires_at)}</td>
                  <td className="small">{c.last_used_at ? fmtTime(c.last_used_at) : 'Never'}</td>
                  <td className="small">
                    <span className={`badge ${stateOf(c) === 'Active' ? 'badge-good' : stateOf(c) === 'Revoked' ? 'badge-critical' : 'badge-warning'}`}>
                      {stateOf(c)}
                    </span>
                  </td>
                  <td><div className="row actions"><button className="link small" onClick={() => setLogFor(c)}>Activity</button>
                    {stateOf(c) === 'Active' && <button className="link small danger" onClick={() => void revoke(c)}>Revoke</button>}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          <h3 style={{ marginTop: 16 }}>Connect Claude</h3>
          <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>Create a key above and copy it.</li>
            <li>In Claude, open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors</a>, then Add, then Add custom connector.</li>
            <li>Enter this address: <code style={{ overflowWrap: 'anywhere' }}>{SERVER_URL}</code></li>
            <li>For sign-in choose API key and paste the key. If you only see Request headers, add <code>authorization</code> with the value <code>Bearer</code>, a space, then the key.</li>
          </ol>
        </div>
      )}

      {record && <SensitiveCard personId={person.id} name={person.display_name} record={record} onChange={loadRecord} />}
      {record && <DownloadCard record={record} />}
      {adding && <KeyForm onClose={() => { setAdding(false); void loadClients() }} />}
      {logFor && <Activity client={logFor} onClose={() => setLogFor(null)} />}
    </div>
  )
}

function SensitiveCard({ personId, name, record: { data, sensitive }, onChange }: {
  personId: string; name: string; record: { data: HealthData; sensitive: SensitiveItem[] }; onChange: () => Promise<void>
}) {
  const [kind, setKind] = useState<SensitiveKind>('genetic_variant')
  const [err, setErr] = useState('')
  const names = useMemo(() => new Map(KIND_KEYS.flatMap((k) => choices(data, k).map((c) => [`${k}:${c.id}`, c.name] as const))), [data])
  const marked = sensitive.filter((s) => names.has(`${s.kind}:${s.item_id}`))
  const open = choices(data, kind).filter((c) => !marked.some((s) => s.kind === kind && s.item_id === c.id))
  const add = async (item_id: string) => {
    const { error } = await supabase.from('sensitive_items').insert({ person_id: personId, kind, item_id })
    setErr(error?.message ?? ''); await onChange()
  }
  const remove = async (s: SensitiveItem) => {
    const { error } = await supabase.from('sensitive_items').delete().match({ person_id: personId, kind: s.kind, item_id: s.item_id })
    setErr(error?.message ?? ''); await onChange()
  }
  return (
    <div className="card">
      <h2>Sensitive items for {name}</h2>
      <p className="muted small">AI tools are told how many items were left out, but not what they are. This does not search inside text, so a note or finding that mentions the same thing needs marking too.</p>
      {marked.length === 0 ? <p className="muted">Nothing is marked.</p> : (
        <table><tbody>{marked.map((s) => (
          <tr key={`${s.kind}:${s.item_id}`}><td>{names.get(`${s.kind}:${s.item_id}`)}</td><td className="muted small">{KINDS[s.kind]}</td>
            <td><div className="row actions"><button className="link small" onClick={() => void remove(s)}>Unmark</button></div></td></tr>
        ))}</tbody></table>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <select aria-label="Kind of item" style={{ width: 'auto' }} value={kind} onChange={(e) => setKind(e.target.value as SensitiveKind)}>
          {KIND_KEYS.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
        </select>
        <select aria-label="Item to mark" style={{ width: 'auto', maxWidth: 360 }} value="" onChange={(e) => void add(e.target.value)}>
          <option value="" disabled>{open.length ? 'Choose one to mark…' : 'None to mark'}</option>
          {open.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}

function DownloadCard({ record: { data, sensitive } }: { record: { data: HealthData; sensitive: SensitiveItem[] } }) {
  const [all, setAll] = useState(false)
  const download = (format: 'md' | 'json') => {
    const s = summarize(all ? data : withoutSensitive(data, sensitive), today())
    const url = URL.createObjectURL(new Blob([format === 'md' ? toMarkdown(s) : JSON.stringify(s, null, 2)], { type: format === 'md' ? 'text/markdown' : 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `health-summary-${today()}.${format}` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="card">
      <h2>Download for AI</h2>
      <p className="muted small">The same health summary a connected tool reads, as a file for tools that cannot connect. It has age and sex but no name or birth date.</p>
      <label className="row" style={{ marginBottom: 12 }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Include sensitive items</label>
      <div className="row"><button className="primary" onClick={() => download('md')}>Download summary</button><button onClick={() => download('json')}>Download as JSON</button></div>
    </div>
  )
}

function KeyForm({ onClose }: { onClose: () => void }) {
  const { household, people, person } = useApp()
  const [name, setName] = useState('Claude')
  const [who, setWho] = useState<string[]>(person ? [person.id] : [])
  const [areas, setAreas] = useState<Area[]>(ALL_AREAS)
  const [sensitive, setSensitive] = useState(false)
  const [days, setDays] = useState(180)
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])

  const create = async () => {
    if (!household) return
    setBusy(true); setErr('')
    const k = await newKey()
    const { error } = await supabase.from('ai_clients').insert({
      household_id: household.id, name: name.trim(), key_hash: k.hash, key_hint: k.hint, person_ids: who, categories: areas,
      allow_sensitive: sensitive, expires_at: new Date(Date.now() + days * 86400000).toISOString(),
    })
    setBusy(false)
    if (error) setErr(error.message); else setKey(k.key)
  }
  if (key) return (
    <Modal title="Copy your key" onClose={onClose}>
      <p>This is the only time the key is shown. Anyone who has it can read what you chose, so paste it only into {name.trim()}.</p>
      <p><code style={{ overflowWrap: 'anywhere' }}>{key}</code></p>
      <div className="row"><button className="primary" onClick={() => void navigator.clipboard.writeText(key).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy key'}</button><button onClick={onClose}>Done</button></div>
    </Modal>
  )
  return (
    <Modal title="Create a key" onClose={onClose}>
      <div className="field"><label htmlFor="ai-name">Which AI tool is it for?</label><input id="ai-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>People it can see</label>
        {people.map((p) => <label key={p.id} className="row" style={{ color: 'var(--ink)' }}><input type="checkbox" checked={who.includes(p.id)} onChange={() => setWho(toggle(who, p.id))} /> {p.display_name}</label>)}</div>
      <div className="field"><label>Data it can see</label>
        {ALL_AREAS.map((a) => <label key={a} className="row" style={{ color: 'var(--ink)' }}><input type="checkbox" checked={areas.includes(a)} onChange={() => setAreas(toggle(areas, a))} /> {AREAS[a]}</label>)}</div>
      <div className="field"><label className="row" style={{ color: 'var(--ink)' }}><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} /> Include items marked sensitive</label></div>
      <div className="field"><label htmlFor="ai-days">Stops working after</label>
        <select id="ai-days" value={days} onChange={(e) => setDays(+e.target.value)}><option value={30}>30 days</option><option value={90}>90 days</option><option value={180}>180 days</option><option value={365}>1 year</option></select></div>
      {err && <div className="err">{err}</div>}
      <button className="primary" disabled={busy || !name.trim() || !who.length || !areas.length} onClick={() => void create()}>Create key</button>
    </Modal>
  )
}

function Activity({ client, onClose }: { client: AiClient; onClose: () => void }) {
  const { people } = useApp()
  const [rows, setRows] = useState<AiLogRow[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void supabase.from('ai_access_log').select('id, tool, person_id, request, row_count, ok, created_at').eq('client_id', client.id)
      .order('created_at', { ascending: false }).limit(100).then(({ data, error }) => { setErr(error?.message ?? ''); setRows((data ?? []) as AiLogRow[]) })
  }, [client.id])
  return (
    <Modal title={`Activity for ${client.name}`} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      {rows?.length === 0 && !err && <p className="muted">This key has not been used.</p>}
      {!!rows?.length && <><p className="muted small">The latest {rows.length === 100 ? '100 ' : ''}requests, newest first.</p>
        <div className="scroll"><table><thead><tr><th>When</th><th>Asked for</th><th>Records</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td className="small num">{fmtTime(r.created_at)}</td>
              <td className="small"><b>{r.tool}</b>{r.person_id && ` for ${people.find((p) => p.id === r.person_id)?.display_name ?? 'someone'}`}
                {Object.keys(r.request).length > 0 && <div className="muted" style={{ overflowWrap: 'anywhere' }}>{Object.entries(r.request).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('; ')}</div>}</td>
              <td className="small">{r.ok ? r.row_count : 'Refused or failed'}</td></tr>
          ))}</tbody></table></div></>}
    </Modal>
  )
}
