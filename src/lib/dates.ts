/** Local calendar date in YYYY-MM-DD format. */
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Formats either a date-only ISO string (YYYY-MM-DD) as a local calendar date,
 * or a full ISO timestamp (with time/offset) in the user's local timezone.
 */
export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  if (iso.length > 10 && (iso[10] === 'T' || iso[10] === ' ')) {
    const d = new Date(iso)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    }
  }
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export const fmtNum = (n: number | null | undefined) => {
  if (n == null) return '–'
  const a = Math.abs(n)
  return a >= 100 ? n.toFixed(0) : a >= 10 ? (+n.toFixed(1)).toString() : a >= 1 ? (+n.toFixed(2)).toString() : (+n.toFixed(3)).toString()
}

/** Subtracts `years` from a YYYY-MM-DD date, clamping Feb 29 to Feb 28 on non-leap target years. */
export const yearsBefore = (iso: string, years: number): string => {
  const y = Number(iso.slice(0, 4)) - years
  const md = iso.slice(4, 10)
  if (md === '-02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) return `${y}-02-28`
  return `${y}${md}`
}

/** Pure UTC calendar day shift (immune to local DST/timezone drift). */
export const shiftIsoDays = (iso: string, deltaDays: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}
