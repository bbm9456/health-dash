import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Layers, Plus } from 'lucide-react'
import { groupsWithResults, useMarkerGroups } from '../lib/markerGroups'
import type { Row } from '../lib/series'
import { GroupForm } from './GroupForm'

/** Opens a page that shows a group of related markers together. */
export function GroupLinks({ rows }: { rows: Row[] }) {
  const nav = useNavigate()
  const { groups, failed } = useMarkerGroups()
  const [adding, setAdding] = useState(false)
  const shown = groupsWithResults(groups, new Set(rows.map((r) => r.b.id)))
  const open = (key: string) => nav(`/biomarkers/groups/${key}`)
  return (
    <div className="group-links">
      <span className="row small muted" style={{ gap: 6 }}><Layers size={14} aria-hidden="true" /> See together</span>
      {shown.map((g) => <button key={g.key} type="button" className="chip" onClick={() => open(g.key)}>{g.name}</button>)}
      <button type="button" className="link small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setAdding(true)}>
        <Plus size={13} aria-hidden="true" /> New group
      </button>
      {failed && <span className="muted xs">Your saved groups couldn't be loaded.</span>}
      {adding && <GroupForm markers={rows.map((r) => r.b)} onClose={() => setAdding(false)} onSaved={open} />}
    </div>
  )
}
