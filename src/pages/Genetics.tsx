import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import type { Variant } from '../lib/types'
import { Modal } from '../components/Modal'

export function GeneticsPage() {
  const { person } = useApp()
  const [rows, setRows] = useState<Variant[]>([])
  const [edit, setEdit] = useState<Variant | 'new' | null>(null)
  const [q, setQ] = useState('')
  const load = useCallback(async () => {
    if (!person) return
    const { data } = await supabase.from('genetic_variants').select('*').eq('person_id', person.id).order('gene')
    setRows((data ?? []) as Variant[])
  }, [person])
  useEffect(() => { void load() }, [load])
  if (!person) return null
  const shown = rows.filter((r) => !q || `${r.gene} ${r.rsid} ${r.interpretation}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div><h1>Genetics</h1><div className="muted">Notable DNA findings for {person.display_name}, such as APOE, MTHFR or Lp(a) variants.</div></div>
        <button className="primary" onClick={() => setEdit('new')}>Add a finding</button>
      </div>
      <div className="card">
        {rows.length > 5 && <input style={{ maxWidth: 260, marginBottom: 10 }} placeholder="Search gene or rsID" value={q} onChange={(e) => setQ(e.target.value)} />}
        {rows.length === 0 ? <p className="muted">No findings recorded yet. Add them by hand here, or import a genetic report PDF from the import page.</p> : (
          <table>
            <thead><tr><th>Gene</th><th>Variant</th><th>Genotype</th><th>What it means</th><th>Source</th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id} className="click" onClick={() => setEdit(r)}>
                <td><b>{r.gene}</b></td><td className="num small">{r.rsid}</td><td className="num">{r.genotype}</td>
                <td className="small">{r.significance ? <span className="badge" style={{ marginRight: 6 }}>{r.significance}</span> : null}{r.interpretation}</td>
                <td className="muted small">{r.source}</td>
              </tr>))}</tbody>
          </table>
        )}
      </div>
      {edit && <VariantForm v={edit === 'new' ? null : edit} personId={person.id} onClose={() => setEdit(null)} onSaved={load} />}
    </div>
  )
}

function VariantForm({ v, personId, onClose, onSaved }: { v: Variant | null; personId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ gene: v?.gene ?? '', rsid: v?.rsid ?? '', genotype: v?.genotype ?? '', significance: v?.significance ?? '', interpretation: v?.interpretation ?? '', source: v?.source ?? '' })
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    const row = { person_id: personId, ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x || null])) }
    const { error } = v ? await supabase.from('genetic_variants').update(row).eq('id', v.id) : await supabase.from('genetic_variants').insert(row)
    if (error) return setErr(error.message)
    onSaved(); onClose()
  }
  const remove = async () => { if (v && confirm('Delete this finding?')) { await supabase.from('genetic_variants').delete().eq('id', v.id); onSaved(); onClose() } }
  return (
    <Modal title={v ? 'Edit finding' : 'Add a genetic finding'} onClose={onClose}>
      <div className="grid3">
        <div className="field"><label>Gene</label><input value={f.gene} onChange={set('gene')} placeholder="APOE" autoFocus /></div>
        <div className="field"><label>Variant (rsID)</label><input value={f.rsid} onChange={set('rsid')} placeholder="rs429358" /></div>
        <div className="field"><label>Genotype</label><input value={f.genotype} onChange={set('genotype')} placeholder="e3/e4" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label>Significance</label><input value={f.significance} onChange={set('significance')} placeholder="Risk factor, carrier, benign…" /></div>
        <div className="field"><label>Source</label><input value={f.source} onChange={set('source')} placeholder="23andMe, clinical panel…" /></div>
      </div>
      <div className="field"><label>What it means</label><textarea value={f.interpretation} onChange={set('interpretation')} /></div>
      {err && <div className="err">{err}</div>}
      <div className="row between"><div>{v && <button className="danger" onClick={remove}>Delete</button>}</div>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div></div>
    </Modal>
  )
}
