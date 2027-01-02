import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import type { Biomarker } from '../lib/types'
import type { MarkerGroup } from '../lib/markerGroups'
import { buildSearchIndex, categoryLabel, categoryOf, searchMarkers } from '../lib/markerSearch'
import { Modal } from './Modal'

/** Make a group, or change or delete one of the person's own. Starting from a ready-made group saves a copy. */
export function GroupForm({ markers, start, onClose, onSaved, onDeleted }: {
  /** The markers offered: those with results. */
  markers: Biomarker[]; start?: MarkerGroup; onClose: () => void; onSaved: (id: string) => void; onDeleted?: () => void
}) {
  const { person, aliases, biomarkerById } = useApp()
  const own = start?.custom ? start : null
  const [name, setName] = useState(own?.name ?? (start ? `My ${start.name.toLowerCase()}` : ''))
  const [picked, setPicked] = useState<string[]>((start?.biomarkerIds ?? []).filter((id) => biomarkerById.has(id)))
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const index = useMemo(() => buildSearchIndex(markers, aliases), [markers, aliases])
  const list = useMemo(() => (q.trim() ? searchMarkers(index, q).flatMap((s) => s.markers) : markers), [index, markers, q])
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const label = (b: Biomarker) => b.short_name ?? b.name

  const save = async () => {
    if (!person) return
    if (!name.trim()) return setErr('Give the group a name.')
    if (picked.length < 2) return setErr('Pick at least two markers.')
    setBusy(true)
    const row = { person_id: person.id, name: name.trim(), biomarker_ids: picked }
    const { data, error } = await (own
      ? supabase.from('marker_groups').update(row).eq('id', own.key)
      : supabase.from('marker_groups').insert(row)).select('id')
    setBusy(false)
    if (error?.code === '23505') return setErr('You already have a group with that name.')
    if (error?.code === '42501' || (!error && !data?.length)) return setErr('You can view this person but not change their groups.')
    if (error) return setErr(error.message)
    onSaved(data![0].id as string); onClose()
  }
  const remove = async () => {
    if (!own || !confirm(`Delete the group "${own.name}"? Its results are not affected.`)) return
    const { data, error } = await supabase.from('marker_groups').delete().eq('id', own.key).select('id')
    if (error) return setErr(error.message)
    if (!data?.length) return setErr('You can view this person but not change their groups.')
    onDeleted?.()
  }

  return (
    <Modal title={own ? 'Edit group' : 'New group'} onClose={onClose}>
      <div className="field">
        <label htmlFor="group-name">Name</label>
        <input id="group-name" value={name} autoFocus maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Stress and recovery" />
      </div>
      <div className="field">
        <label htmlFor="group-filter">Markers, in the order you pick them</label>
        {picked.length > 0 && (
          <div className="row" style={{ gap: 6, marginBottom: 8 }}>
            {picked.map((id) => {
              const b = biomarkerById.get(id)!
              return (
                <button key={id} type="button" className="chip" aria-label={`Remove ${label(b)}`} onClick={() => toggle(id)}>
                  {label(b)} <X size={11} aria-hidden="true" />
                </button>
              )
            })}
          </div>
        )}
        <input id="group-filter" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a marker…" style={{ marginBottom: 8 }} />
        <div className="group-picks">
          {list.map((b) => (
            <label key={b.id}>
              <input type="checkbox" checked={picked.includes(b.id)} onChange={() => toggle(b.id)} />
              <span>{b.name} <span className="muted xs">{categoryLabel(categoryOf(b))}</span></span>
            </label>
          ))}
          {list.length === 0 && <div className="muted small" style={{ padding: '6px 0' }}>No marker with results matches.</div>}
        </div>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="row between">
        {own ? <button type="button" className="link danger" onClick={remove}>Delete group</button> : <span />}
        <div className="row">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy} onClick={save}>Save group</button>
        </div>
      </div>
    </Modal>
  )
}
