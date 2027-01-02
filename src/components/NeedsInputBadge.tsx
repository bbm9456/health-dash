import { Link } from 'react-router-dom'
import { CircleHelp } from 'lucide-react'
import { useReview } from '../lib/reviewContext'

/** Links to the open questions about these records. Shows nothing when there are none. */
export function NeedsInputBadge({ ids }: { ids: string[] }) {
  const { byRecordId } = useReview()
  const items = ids.flatMap((id) => byRecordId.get(id) ?? [])
  if (!items.length) return null
  return (
    <Link className="badge badge-warning" to={`/needs-input?item=${encodeURIComponent(items[0].key)}`} title={items.map((i) => i.question).join('\n')}>
      <CircleHelp size={11} /> {items.length > 1 ? `${items.length} need input` : 'Needs input'}
    </Link>
  )
}
