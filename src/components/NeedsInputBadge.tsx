import { Link } from 'react-router-dom'
import { CircleHelp } from 'lucide-react'
import { useReview } from '../lib/reviewContext'

/** Links to the open questions about these records. Shows nothing when there are none. */
export function NeedsInputBadge({ ids }: { ids: string[] }) {
  const { open } = useReview()
  const items = open.filter((i) => ids.includes(i.intervention?.id ?? i.event?.id ?? ''))
  if (!items.length) return null
  return (
    <Link className="badge badge-warning" to={`/needs-input?item=${encodeURIComponent(items[0].key)}`} title={items.map((i) => i.question).join('\n')}>
      <CircleHelp size={11} /> {items.length > 1 ? `${items.length} need input` : 'Needs input'}
    </Link>
  )
}
