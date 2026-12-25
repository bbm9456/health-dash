import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { fmtDate, fmtNum, useApp } from '../lib/app'
import { markerGroup } from '../lib/health'
import { buildSearchIndex, categoryLabel, categoryOf, searchMarkers } from '../lib/markerSearch'
import { latestRows } from '../lib/series'
import { fetchMeasurements, supabase } from '../lib/supabase'
import type { Biomarker, Measurement, Target } from '../lib/types'
import { StatusBadge } from './StatusBadge'

const SUGGESTIONS = ['Hormones', 'Thyroid', 'Lipids', 'Metabolic', 'Vitamins', 'Inflammation', 'Liver', 'Kidney']
const LIMIT = 60
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)

/** Oura data is daily and lives on its own page, so those markers open there. */
const isWearable = (b: Biomarker) => b.category.startsWith('wearable_')
const pathOf = (b: Biomarker) => (isWearable(b) ? '/sleep' : `/biomarkers/${b.id}`)

export function SearchButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="search-open" onClick={onClick} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">
      <Search size={15} aria-hidden="true" />
      <span>Search biomarkers…</span>
      <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  )
}

export function MarkerSearch({ onClose }: { onClose: () => void }) {
  const { person, biomarkers, aliases, conversions } = useApp()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [data, setData] = useState<{ meas: Measurement[]; targets: Target[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const personId = person?.id

  useEffect(() => {
    if (!personId) return
    let live = true
    Promise.all([fetchMeasurements(personId), supabase.from('targets').select('*').eq('person_id', personId)])
      .then(([meas, t]) => { if (t.error) throw t.error; if (live) setData({ meas, targets: (t.data ?? []) as Target[] }) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [personId])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    input.current?.focus()
    return () => { document.body.style.overflow = overflow; before?.focus() }
  }, [])

  const index = useMemo(() => buildSearchIndex(biomarkers, aliases), [biomarkers, aliases])
  const rows = useMemo(
    () => new Map((data ? latestRows(data.meas, data.targets, biomarkers, conversions) : []).map((r) => [r.b.id, r])),
    [data, biomarkers, conversions],
  )
  // Measurements arrive oldest first, so the last one written per marker is the latest.
  const latest = useMemo(() => new Map((data?.meas ?? []).map((m) => [m.biomarker_id, m])), [data])

  const { sections, total } = useMemo(() => {
    const found = searchMarkers(index, q, (b) => (data && !latest.has(b.id) ? 2 : 0) + (markerGroup(b) === 'specialty' ? 1 : 0))
    let at = 0
    return {
      total: found.reduce((n, s) => n + s.markers.length, 0),
      sections: found.map((s) => {
        const start = at, shown = s.markers.slice(0, Math.max(0, LIMIT - start))
        at += shown.length
        return { ...s, count: s.markers.length, markers: shown, start }
      }).filter((s) => s.markers.length),
    }
  }, [index, q, data, latest])
  const flat = sections.flatMap((s) => s.markers)
  const current = Math.min(active, flat.length - 1)

  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [current, sections])

  const search = (text: string) => { setQ(text); setActive(0); list.current?.scrollTo(0, 0) }
  const open = (b: Biomarker) => { onClose(); navigate(pathOf(b)) }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown' && flat.length) { e.preventDefault(); setActive((current + 1) % flat.length) }
    else if (e.key === 'ArrowUp' && flat.length) { e.preventDefault(); setActive((current - 1 + flat.length) % flat.length) }
    else if (e.key === 'Enter' && e.target === input.current && flat[current]) { e.preventDefault(); open(flat[current]) }
    else if (e.key === 'Tab') {
      // Keep focus inside the dialog.
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button')]
      const edge = e.shiftKey ? stops[0] : stops.at(-1)
      if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? stops.at(-1) : stops[0])?.focus() }
    }
  }

  const result = (b: Biomarker): ReactNode => {
    if (isWearable(b)) return <span className="muted xs">Daily data in Sleep &amp; recovery</span>
    if (failed) return null
    if (!data) return <span className="quiet xs">Loading…</span>
    const row = rows.get(b.id), m = latest.get(b.id)
    // A newer result in words ("not detected") must not be passed over for an older number.
    if (row && (!m || m.measured_on <= row.last.m.measured_on)) {
      return (
        <>
          <span className="search-value num"><b>{fmtNum(row.last.value)}</b> <span className="muted xs">{b.canonical_unit}</span><span className="muted xs">{fmtDate(row.last.m.measured_on)}</span></span>
          <StatusBadge a={row.status} />
        </>
      )
    }
    if (m) {
      const printed = m.value_text ?? (m.value == null ? 'No value' : `${fmtNum(m.value)} ${m.unit ?? ''}`)
      return <span className="search-value num"><b>{printed}</b><span className="muted xs">{fmtDate(m.measured_on)}</span></span>
    }
    return <span className="quiet xs">No results yet</span>
  }

  return (
    <div className="modal-bg search-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search biomarkers" onKeyDown={onKeyDown}>
        <div className="search-head">
          <Search size={17} aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-label="Search biomarkers"
            aria-expanded={flat.length > 0}
            aria-controls="marker-results"
            aria-activedescendant={flat.length ? `marker-option-${current}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Testosterone, hormones, sugar…"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search"><X size={16} /></button>
        </div>

        <div className="search-list" ref={list}>
          {failed && <div className="err" style={{ margin: 10 }}>Latest values couldn't be loaded. You can still open a marker.</div>}
          {!q.trim() && (
            <div className="search-empty">
              <div className="muted small">Type a marker, a lab's name for it, or a category.</div>
              <div className="row" style={{ gap: 7, marginTop: 10 }}>
                {SUGGESTIONS.map((s) => <button key={s} type="button" className="chip" onClick={() => { search(s); input.current?.focus() }}>{s}</button>)}
              </div>
            </div>
          )}
          {q.trim() && !flat.length && <div className="search-empty muted small">No marker matches "{q.trim()}".</div>}
          <div id="marker-results" role="listbox" aria-label="Biomarkers">
            {sections.map((s) => (
              <div key={s.key} role="group" aria-label={s.title}>
                <div className="search-group"><span>{s.title}</span><span className="num">{s.count}</span></div>
                {s.markers.map((b, i) => {
                  const n = s.start + i
                  return (
                    <div
                      key={b.id}
                      id={`marker-option-${n}`}
                      role="option"
                      aria-selected={n === current}
                      className="search-row"
                      onMouseMove={() => { if (n !== current) setActive(n) }}
                      onClick={() => open(b)}
                    >
                      <div className="search-name">
                        <b>{b.name}</b>
                        <div className="muted xs">
                          {[b.short_name !== b.name && b.short_name, s.key === 'matches' && categoryLabel(categoryOf(b))].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <div className="search-result">{result(b)}</div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
          {total > flat.length && <div className="search-empty muted xs">Showing the first {flat.length} of {total}. Keep typing to narrow it down.</div>}
        </div>
        <div className="search-foot muted xs" aria-hidden="true"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
      </div>
    </div>
  )
}
