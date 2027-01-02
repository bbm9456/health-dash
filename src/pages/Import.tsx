import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Plus, UploadCloud } from 'lucide-react'
import { fetchAllRows, supabase } from '../lib/supabase'
import { invalidatePerson } from '../lib/cache'
import { useReview } from '../lib/reviewContext'
import { fmtDate, today, useApp } from '../lib/app'
import { normName, parseNumber, parseRange, toCanonical, toISODate } from '../lib/match'
import { familyOf } from '../lib/series'
import { partsMismatch, REGION_LABELS, toRegions, type RegionValues } from '../lib/dexaImport'
import { CATEGORY_LABELS, EVENT_LABELS, type EventType } from '../lib/types'

const EMPTY_GRID: Grid = []
type DupeRow = { measured_on: string; raw_name: string; value: number | null }

interface Row {
  include: boolean; date: string; name: string; value: number | null; valueText: string | null; unit: string
  refLow: number | null; refHigh: number | null; refText: string | null; flag: string | null; loinc: string | null
  biomarkerId: string
  auto: boolean; dupe: boolean
}
interface Draft {
  source: string; documentId: string | null; eventType: EventType; date: string; title: string; lab: string
  practitioner: string; facility: string; summary: string; findings: string; impression: string
  modality: string; bodyPart: string; rows: Row[]; regions: RegionValues[]
  variants: { gene: string | null; rsid: string | null; genotype: string | null; significance: string | null; interpretation: string | null }[]
}
type Grid = unknown[][]

const DOC_TO_EVENT: Record<string, EventType> = {
  lab_report: 'lab_draw', dexa: 'dexa', imaging_report: 'imaging', visit_note: 'visit', genetic_report: 'genetic_test', other: 'other',
}
const REGION_COLS: [keyof Omit<RegionValues, 'region'>, string][] = [
  ['fat_pct', 'Fat %'], ['fat_lb', 'Fat (lb)'], ['lean_lb', 'Lean (lb)'], ['bone_lb', 'Bone (lb)'], ['total_lb', 'Total (lb)'],
  ['bmd_g_cm2', 'Bone density (g/cm²)'], ['volume_cm3', 'Volume (cm³)'],
]
const guess = (headers: string[], re: RegExp) => headers.findIndex((h) => re.test(h))

export function ImportPage() {
  const { person, household, matcher, biomarkers, conversions, practitioners, facilities, reload } = useApp()
  const { refresh: refreshReview } = useReview()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState('')
  const [dragging, setDragging] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const [existing, setExisting] = useState<DupeRow[]>([])
  const [scanDates, setScanDates] = useState<string[]>([])
  const [book, setBook] = useState<{ name: string; sheets: Record<string, Grid> } | null>(null)
  const [sheet, setSheet] = useState('')
  const [layout, setLayout] = useState<'long' | 'wide'>('long')
  const [map, setMap] = useState<Record<string, number>>({})
  const [sheetLab, setSheetLab] = useState('')

  useEffect(() => {
    if (!person) return
    let active = true
    void Promise.all([
      fetchAllRows<DupeRow>(() => supabase.from('measurements').select('measured_on, raw_name, value').eq('person_id', person.id).order('id')),
      supabase.from('events').select('occurred_on').eq('person_id', person.id).eq('event_type', 'dexa'),
    ]).then(([ex, ev]) => {
      if (!active) return
      setExisting(ex)
      if (!ev.error) setScanDates((ev.data ?? []).map((e) => e.occurred_on as string))
    }).catch(() => {})
    return () => { active = false }
  }, [person, done])

  const dupeKey = (date: string, name: string, value: number | null) => `${date}|${normName(name)}|${value}`
  const existingKeys = useMemo(() => new Set(existing.map((m) => dupeKey(m.measured_on, m.raw_name, m.value))), [existing])

  const mkRow = (r: Partial<Row> & { name: string; date: string }, lab: string): Row => {
    const b = matcher.match(r.name, lab || null, r.loinc ?? null)
    const dupe = existingKeys.has(dupeKey(r.date, r.name, r.value ?? null))
    return {
      include: !dupe, value: null, valueText: null, unit: '', refLow: null, refHigh: null, refText: null, flag: null, loinc: null,
      ...r, biomarkerId: b?.id ?? '', auto: !!b, dupe,
    }
  }

  const onFile = async (file: File) => {
    setErr(''); setDone(''); setDraft(null); setBook(null)
    if (!person) return
    const isSheet = /\.(xlsx|xls|csv|tsv)$/i.test(file.name)
    if (isSheet) {
      setBusy('Reading spreadsheet…')
      try {
        const XLSX = await import('xlsx')
        const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true })
        const sheets: Record<string, Grid> = {}
        for (const n of wb.SheetNames) sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) as Grid
        const first = wb.SheetNames.find((n) => sheets[n].length > 1) ?? wb.SheetNames[0]
        setBook({ name: file.name, sheets }); pickSheet(first, sheets[first])
      } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
      return
    }
    if (!/\.(pdf|png|jpe?g|webp)$/i.test(file.name)) return setErr('Use a PDF, an image, or a spreadsheet (xlsx, xls, csv).')
    try {
      setBusy('Uploading document…')
      const path = `${person.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, '_')}`
      const up = await supabase.storage.from('documents').upload(path, file, { contentType: file.type || 'application/pdf' })
      if (up.error) throw up.error
      const { data: doc, error } = await supabase.from('documents').insert({
        person_id: person.id, storage_path: path, filename: file.name, mime_type: file.type || 'application/pdf', size_bytes: file.size,
      }).select('id').single()
      if (error) throw error
      setBusy('Reading the document. This can take a minute…')
      const { data, error: fnErr } = await supabase.functions.invoke('extract-document', { body: { document_id: doc.id } })
      if (fnErr) {
        let msg = fnErr.message
        try { msg = (await (fnErr as { context?: Response }).context?.json())?.error ?? msg } catch { /* keep default */ }
        setErr(`${msg} The file is saved. You can fill in the details below by hand.`)
        setDraft(blankDraft(file.name, doc.id))
        return
      }
      const x = data.extracted
      const lab = x.lab_provider ?? ''
      const date = toISODate(x.date) ?? today()
      setDraft({
        source: file.name, documentId: doc.id, eventType: DOC_TO_EVENT[x.document_type] ?? 'other', date, title: x.title ?? file.name, lab,
        practitioner: x.practitioner ?? '', facility: x.facility ?? '', summary: x.summary ?? '', findings: x.findings ?? '', impression: x.impression ?? '',
        modality: x.imaging_modality ?? '', bodyPart: x.body_part ?? '', variants: x.variants ?? [], regions: toRegions(x.dexa_regions ?? []),
        rows: (x.results ?? []).map((r: Record<string, never>) => mkRow({
          name: r.name, date: toISODate(r.date) ?? date, value: r.value, valueText: r.value_text, unit: r.unit ?? '',
          refLow: r.ref_low, refHigh: r.ref_high, refText: r.ref_text, flag: r.flag, loinc: r.loinc,
        }, lab)),
      })
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }
  const blankDraft = (source: string, documentId: string | null): Draft => ({
    source, documentId, eventType: 'lab_draw', date: today(), title: '', lab: '', practitioner: '', facility: '',
    summary: '', findings: '', impression: '', modality: '', bodyPart: '', rows: [], variants: [], regions: [],
  })

  const grid = book ? book.sheets[sheet] ?? EMPTY_GRID : EMPTY_GRID
  const headerIdx = useMemo(() => grid.findIndex((r) => r.filter((c) => c != null && c !== '').length >= 2), [grid])
  const headers = useMemo(() => (grid[headerIdx] ?? []).map((h) => (h instanceof Date ? toISODate(h)! : String(h ?? ''))), [grid, headerIdx])
  const dateCols = useMemo(() => (grid[headerIdx] ?? []).map((h, i) => (toISODate(h) ? i : -1)).filter((i) => i >= 0), [grid, headerIdx])

  function pickSheet(name: string, g: Grid) {
    setSheet(name)
    const hi = g.findIndex((r) => r.filter((c) => c != null && c !== '').length >= 2)
    const raw = g[hi] ?? []
    const hs = raw.map((h) => String(h ?? ''))
    const wide = raw.filter((h) => toISODate(h)).length >= 2
    setLayout(wide ? 'wide' : 'long')
    setMap({
      date: guess(hs, /date|collected|drawn|when/i),
      name: Math.max(0, guess(hs, /test|marker|analyte|name|biomarker|component|measure|metric/i)),
      value: guess(hs, /value|result|level/i),
      unit: guess(hs, /unit/i),
      range: guess(hs, /range|reference|ref\b|normal/i),
      low: guess(hs, /\b(low|min)/i),
      high: guess(hs, /\b(high|max)/i),
      lab: guess(hs, /lab|provider|source/i),
    })
  }
  const cell = (r: unknown[], i: number | undefined) => (i == null || i < 0 ? null : r[i])

  const buildFromSheet = () => {
    if (!book) return
    const body = grid.slice(headerIdx + 1).filter((r) => r.some((c) => c != null && c !== ''))
    const rows: Row[] = []
    for (const r of body) {
      const name = String(cell(r, map.name) ?? '').trim()
      if (!name) continue
      const rng = map.range >= 0 ? parseRange(cell(r, map.range)) : { low: null, high: null }
      const base = {
        name, unit: String(cell(r, map.unit) ?? '').trim(),
        refLow: parseNumber(cell(r, map.low)) ?? rng.low, refHigh: parseNumber(cell(r, map.high)) ?? rng.high,
        refText: map.range >= 0 && cell(r, map.range) != null ? String(cell(r, map.range)) : null,
      }
      if (layout === 'wide') {
        for (const c of dateCols) {
          const v = r[c]
          if (v == null || v === '') continue
          const n = parseNumber(v)
          rows.push(mkRow({ ...base, date: toISODate(grid[headerIdx][c])!, value: n, valueText: n == null || String(v).match(/[<>]/) ? String(v) : null }, sheetLab))
        }
      } else {
        const date = toISODate(cell(r, map.date))
        const v = cell(r, map.value)
        if (!date || v == null || v === '') continue
        const n = parseNumber(v)
        const lab = String(cell(r, map.lab) ?? '').trim() || sheetLab
        rows.push({ ...mkRow({ ...base, date, value: n, valueText: n == null || String(v).match(/[<>]/) ? String(v) : null }, lab), ...(lab ? { rowLab: lab } : {}) } as Row)
      }
    }
    if (!rows.length) return setErr('No results found with that column mapping. Check the columns and try again.')
    setErr('')
    setDraft({ ...blankDraft(book.name, null), lab: sheetLab, title: 'Lab results', rows })
    setBook(null)
  }

  const setRow = (i: number, patch: Partial<Row>) => setDraft((d) => d && { ...d, rows: d.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) })
  const setRegion = (i: number, patch: Partial<RegionValues>) => setDraft((d) => d && { ...d, regions: d.regions.map((r, k) => (k === i ? { ...r, ...patch } : r)) })
  const regions = draft?.eventType === 'dexa' ? draft.regions : []
  const included = draft?.rows.filter((r) => r.include) ?? []
  const unmatched = included.filter((r) => !r.biomarkerId).length

  const save = async () => {
    if (!draft || !person || !household) return
    setBusy('Saving…'); setErr('')
    try {
      const findOrCreate = async (table: 'practitioners' | 'facilities', list: { id: string; name: string }[], name: string) => {
        const n = name.trim()
        if (!n) return null
        const hit = list.find((x) => normName(x.name) === normName(n))
        if (hit) return hit.id
        const { data, error } = await supabase.from(table).insert({ household_id: household.id, name: n }).select('id').single()
        if (error) throw error
        return data.id as string
      }
      const [practitioner_id, facility_id] = await Promise.all([
        findOrCreate('practitioners', practitioners, draft.practitioner),
        findOrCreate('facilities', facilities, draft.facility),
      ])

      const created = new Map<string, string>()
      const newBiomarkerRows: { slug: string; name: string; category: string; canonical_unit: string | null; household_id: string; sort_order: number }[] = []
      const newBiomarkerKeys: string[] = []
      for (const r of included.filter((x) => x.biomarkerId === '__new')) {
        const key = normName(r.name)
        if (newBiomarkerKeys.includes(key)) continue
        newBiomarkerKeys.push(key)
        const suffix = crypto.randomUUID().slice(0, 6)
        newBiomarkerRows.push({
          slug: `custom_${household.id.slice(0, 8)}_${key.slice(0, 52)}_${suffix}`, name: r.name, category: 'custom',
          canonical_unit: r.unit || null, household_id: household.id, sort_order: 1000,
        })
      }
      if (newBiomarkerRows.length) {
        const { data, error } = await supabase.from('biomarkers').insert(newBiomarkerRows).select('id')
        if (error) throw error
        data.forEach((row, idx) => created.set(newBiomarkerKeys[idx], row.id as string))
      }
      const bmById = new Map(biomarkers.map((b) => [b.id, b]))

      const dates = [...new Set(included.map((r) => r.date))]
      if (!dates.length || (regions.length && !dates.includes(draft.date))) dates.push(draft.date)
      const eventRows = dates.map((d) => {
        const main = d === draft.date || dates.length === 1
        return {
          person_id: person.id, event_type: draft.eventType, occurred_on: d,
          title: draft.title.trim() || [draft.modality, draft.bodyPart].filter(Boolean).join(' ') || EVENT_LABELS[draft.eventType],
          practitioner_id, facility_id,
          summary: main ? draft.summary || null : null, findings: main ? draft.findings || null : null, impression: main ? draft.impression || null : null,
          details: { ...(draft.lab ? { lab_provider: draft.lab } : {}), ...(draft.eventType === 'imaging' ? { modality: draft.modality, body_part: draft.bodyPart } : {}), source: draft.source },
          document_id: draft.documentId,
        }
      })
      const { data: insertedEvents, error: evErr } = await supabase.from('events').insert(eventRows).select('id')
      if (evErr) throw evErr
      const eventIds = new Map<string, string>(dates.map((d, idx) => [d, insertedEvents[idx].id as string]))

      const meas = included.map((r) => {
        const lab = (r as Row & { rowLab?: string }).rowLab ?? draft.lab
        const bid = r.biomarkerId === '__new' ? created.get(normName(r.name))! : r.biomarkerId || null
        const b = bid ? bmById.get(bid) : null
        return {
          person_id: person.id, event_id: eventIds.get(r.date), biomarker_id: bid, measured_on: r.date, raw_name: r.name,
          lab_provider: lab || null, value: r.value, value_text: r.valueText, unit: r.unit || null,
          value_canonical: r.biomarkerId === '__new' ? r.value : toCanonical(r.value, r.unit, b, conversions),
          ref_low: r.refLow, ref_high: r.refHigh, ref_text: r.refText, flag: r.flag, document_id: draft.documentId,
        }
      })

      const familyCounts = new Map<string, number>()
      for (const b of biomarkers) { const f = familyOf(b); familyCounts.set(f, (familyCounts.get(f) ?? 0) + 1) }
      const isSplit = (id: string) => { const f = bmById.get(id); return !!f && (familyCounts.get(familyOf(f)) ?? 0) > 1 }
      const learned = new Map<string, { biomarker_id: string; alias: string; lab_provider: string | null; household_id: string }>()
      for (const r of included) {
        if (r.auto || !r.biomarkerId || r.biomarkerId === '__new') continue
        // A split marker's name means different tests at different labs, so remember which lab this was.
        const lab = isSplit(r.biomarkerId) ? (r as Row & { rowLab?: string }).rowLab || draft.lab || null : null
        learned.set(`${lab ?? ''}|${normName(r.name)}`, { biomarker_id: r.biomarkerId, alias: r.name, lab_provider: lab, household_id: household.id })
      }
      const learnedRows = [...learned.values()]

      const ops: Promise<void>[] = []
      if (meas.length) ops.push(Promise.resolve(supabase.from('measurements').insert(meas)).then(({ error }) => { if (error) throw error }))
      if (regions.length) ops.push(Promise.resolve(supabase.from('dexa_regions').insert(regions.map((r) => ({ ...r, person_id: person.id, event_id: eventIds.get(draft.date) })))).then(({ error }) => { if (error) throw error }))
      if (learnedRows.length) ops.push(Promise.resolve(supabase.from('biomarker_aliases').insert(learnedRows)).then(() => {}))
      if (draft.variants.length) ops.push(Promise.resolve(supabase.from('genetic_variants').insert(draft.variants.map((v) => ({ ...v, person_id: person.id, source: draft.lab || draft.source, document_id: draft.documentId })))).then(({ error }) => { if (error) throw error }))
      if (draft.documentId) ops.push(Promise.resolve(supabase.from('documents').update({ status: 'imported' }).eq('id', draft.documentId)).then(({ error }) => { if (error) throw error }))
      await Promise.all(ops)

      invalidatePerson(person.id, 'events', 'measurements', 'variants')
      await Promise.all([reload(), refreshReview()])
      setDone(`Saved ${meas.length} result${meas.length === 1 ? '' : 's'}${regions.length ? `, ${regions.length} body regions` : ''}${draft.variants.length ? `, ${draft.variants.length} genetic findings` : ''} and ${dates.length} timeline event${dates.length === 1 ? '' : 's'} for ${person.display_name}.`)
      setDraft(null)
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }

  const markerOptions = useMemo(() => {
    const byCat = new Map<string, typeof biomarkers>()
    for (const b of biomarkers) {
      const c = b.household_id ? 'custom' : b.category
      const arr = byCat.get(c)
      if (arr) arr.push(b)
      else byCat.set(c, [b])
    }
    return [...byCat.entries()].map(([c, list]) => (
      <optgroup key={c} label={CATEGORY_LABELS[c] ?? c}>
        {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </optgroup>
    ))
  }, [biomarkers])

  if (!person) return null
  const colSelect = (key: string, label: string, optional = true) => (
    <div className="field"><label>{label}</label>
      <select value={map[key] ?? -1} onChange={(e) => setMap({ ...map, [key]: Number(e.target.value) })}>
        {optional && <option value={-1}>Not in this file</option>}
        {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select></div>
  )

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Import</h1>
          <div className="muted">Add a lab report, DEXA report, imaging report, visit summary, or spreadsheet for <b>{person.display_name}</b>. Nothing is saved until you review it.</div>
        </div>
      </div>

      {!draft && !book && (
        <div className="card">
          <label
            htmlFor="file"
            className={`dropzone ${dragging ? 'drag' : ''}`}
            onDragEnter={(e) => { e.preventDefault(); setDragging(true) }}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) void onFile(f) }}
          >
            <div className="dropzone-icon">
              {busy ? <div className="spinner" /> : <UploadCloud size={22} />}
            </div>
            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{busy || 'Drop a report or spreadsheet here, or click to browse'}</div>
            <div className="muted small">PDF or photo of a report (extracted automatically), or Excel / CSV (.xlsx, .xls, .csv)</div>
          </label>
          <input id="file" type="file" hidden disabled={!!busy} accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.tsv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f) }} />
          <div className="row between" style={{ marginTop: 14 }}>
            <button type="button" className="link small" onClick={() => setDraft(blankDraft('Entered by hand', null))}>Or enter results by hand →</button>
          </div>
          {done && <div className="ok" style={{ marginTop: 12 }}>{done} <Link to="/biomarkers">See biomarkers</Link> or the <Link to="/timeline">timeline</Link>.</div>}
          {err && <div className="err">{err}</div>}
        </div>
      )}

      {book && (
        <div className="card">
          <h2>Match the columns in {book.name}</h2>
          <div className="grid3">
            {Object.keys(book.sheets).length > 1 && <div className="field"><label>Sheet</label>
              <select value={sheet} onChange={(e) => pickSheet(e.target.value, book.sheets[e.target.value])}>{Object.keys(book.sheets).map((n) => <option key={n}>{n}</option>)}</select></div>}
            <div className="field"><label>Layout</label>
              <select value={layout} onChange={(e) => setLayout(e.target.value as 'long' | 'wide')}>
                <option value="long">One result per row (date, test, value)</option>
                <option value="wide">One test per row, one column per date</option>
              </select></div>
            <div className="field"><label>Lab (if the same for all rows)</label><input value={sheetLab} onChange={(e) => setSheetLab(e.target.value)} placeholder="Labcorp, Quest…" /></div>
          </div>
          <div className="grid3">
            {colSelect('name', 'Test name', false)}
            {layout === 'long' && colSelect('date', 'Date', false)}
            {layout === 'long' && colSelect('value', 'Value', false)}
            {colSelect('unit', 'Unit')}
            {colSelect('range', 'Reference range (e.g. "65-99")')}
            {colSelect('low', 'Range low')}
            {colSelect('high', 'Range high')}
            {layout === 'long' && colSelect('lab', 'Lab')}
          </div>
          {layout === 'wide' && <p className="muted small">{dateCols.length} date column{dateCols.length === 1 ? '' : 's'} found: {dateCols.slice(0, 6).map((c) => fmtDate(toISODate(grid[headerIdx][c]))).join(', ')}{dateCols.length > 6 ? '…' : ''}</p>}
          <div style={{ overflow: 'auto', maxHeight: 200, border: '1px solid var(--grid)', borderRadius: 10, marginBottom: 12 }}>
            <table><thead><tr>{headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
              <tbody>{grid.slice(headerIdx + 1, headerIdx + 5).map((r, i) => <tr key={i}>{headers.map((_, c) => <td key={c} className="small">{r[c] instanceof Date ? toISODate(r[c]) : String(r[c] ?? '')}</td>)}</tr>)}</tbody></table>
          </div>
          {err && <div className="err">{err}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" onClick={() => setBook(null)}>Cancel</button><button type="button" className="primary" onClick={buildFromSheet}>Continue to review</button></div>
        </div>
      )}

      {draft && (
        <>
          <div className="card">
            <h2>Review: {draft.source}</h2>
            <div className="grid3">
              <div className="field"><label>What is this?</label>
                <select value={draft.eventType} onChange={(e) => setDraft({ ...draft, eventType: e.target.value as EventType })}>{Object.entries(EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label>Date</label><input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value, rows: draft.rows.map((r) => (r.date === draft.date ? { ...r, date: e.target.value } : r)) })} /></div>
              <div className="field"><label>Title</label><input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></div>
              <div className="field"><label>Lab company</label><input list="labs" value={draft.lab} onChange={(e) => setDraft({ ...draft, lab: e.target.value })} /><datalist id="labs"><option value="Labcorp" /><option value="Quest Diagnostics" /></datalist></div>
              <div className="field"><label>Doctor</label><input list="pracs" value={draft.practitioner} onChange={(e) => setDraft({ ...draft, practitioner: e.target.value })} /><datalist id="pracs">{practitioners.map((p) => <option key={p.id} value={p.name} />)}</datalist></div>
              <div className="field"><label>Facility</label><input list="facs" value={draft.facility} onChange={(e) => setDraft({ ...draft, facility: e.target.value })} /><datalist id="facs">{facilities.map((p) => <option key={p.id} value={p.name} />)}</datalist></div>
            </div>
            {draft.eventType === 'dexa' && scanDates.includes(draft.date) && (
              <div className="row small" style={{ margin: '0 0 12px', gap: 8 }}>
                <span className="badge badge-warning"><AlertCircle size={12} /> Already saved</span>
                <span className="muted">{person.display_name} already has a DEXA scan on {fmtDate(draft.date)}. Saving this adds a second one.</span>
              </div>
            )}
            {draft.eventType === 'imaging' && <div className="grid2">
              <div className="field"><label>Imaging type</label><input value={draft.modality} onChange={(e) => setDraft({ ...draft, modality: e.target.value })} /></div>
              <div className="field"><label>Body part</label><input value={draft.bodyPart} onChange={(e) => setDraft({ ...draft, bodyPart: e.target.value })} /></div></div>}
            {(draft.eventType !== 'lab_draw' || draft.summary || draft.findings || draft.impression) && <>
              <div className="field"><label>Notes</label><textarea value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} /></div>
              <div className="grid2">
                <div className="field"><label>Findings</label><textarea value={draft.findings} onChange={(e) => setDraft({ ...draft, findings: e.target.value })} /></div>
                <div className="field"><label>Impression or diagnosis</label><textarea value={draft.impression} onChange={(e) => setDraft({ ...draft, impression: e.target.value })} /></div>
              </div></>}
          </div>

          <div className="card">
            <div className="row between" style={{ marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>Results ({included.length} of {draft.rows.length} selected)</h2>
              <button type="button" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { include: true, date: draft.date, name: '', value: null, valueText: null, unit: '', refLow: null, refHigh: null, refText: null, flag: null, loinc: null, biomarkerId: '', auto: false, dupe: false }] })}>
                <Plus size={14} /> Add a row
              </button>
            </div>
            {unmatched > 0 && (
              <div className="row small" style={{ margin: '0 0 12px', gap: 8 }}>
                <span className="badge badge-warning"><AlertCircle size={12} /> {unmatched} not matched</span>
                <span className="muted">Pick the marker each one belongs to. Your choice is remembered next time.</span>
              </div>
            )}
            {draft.rows.length === 0 ? <p className="muted small">No measured results. That's expected for imaging reports and visit notes.</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th /><th>Name on report</th><th>Marker</th><th>Value</th><th>Unit</th><th>Low</th><th>High</th><th>Date</th></tr></thead>
                  <tbody>
                    {draft.rows.map((r, i) => (
                      <tr key={i} style={r.include ? undefined : { opacity: 0.45 }}>
                        <td><input type="checkbox" checked={r.include} onChange={(e) => setRow(i, { include: e.target.checked })} aria-label="Include" /></td>
                        <td style={{ minWidth: 165 }}><input value={r.name} onChange={(e) => { const b = matcher.match(e.target.value, draft.lab); setRow(i, { name: e.target.value, biomarkerId: b?.id ?? r.biomarkerId, auto: !!b }) }} />
                          {r.dupe && <div className="muted xs" style={{ marginTop: 2 }}>Already saved</div>}</td>
                        <td style={{ minWidth: 195 }}>
                          <select value={r.biomarkerId} onChange={(e) => setRow(i, { biomarkerId: e.target.value, auto: false })} style={r.include && !r.biomarkerId ? { borderColor: 'var(--warning)' } : undefined}>
                            <option value="">Not matched (keep lab's name)</option>
                            <option value="__new">Create a new marker for this</option>
                            {markerOptions}
                          </select></td>
                        <td style={{ width: 88 }}><input className="num" value={r.valueText ?? (r.value ?? '')} onChange={(e) => { const n = parseNumber(e.target.value); setRow(i, { value: n, valueText: String(n) === e.target.value.trim() ? null : e.target.value }) }} /></td>
                        <td style={{ width: 88 }}><input value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })} /></td>
                        <td style={{ width: 78 }}><input className="num" value={r.refLow ?? ''} onChange={(e) => setRow(i, { refLow: e.target.value === '' ? null : parseNumber(e.target.value) })} /></td>
                        <td style={{ width: 78 }}><input className="num" value={r.refHigh ?? ''} onChange={(e) => setRow(i, { refHigh: e.target.value === '' ? null : parseNumber(e.target.value) })} /></td>
                        <td style={{ width: 142 }}><input type="date" value={r.date} onChange={(e) => setRow(i, { date: e.target.value })} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {regions.length > 0 && <>
              <h2 style={{ margin: '22px 0 4px' }}>Body regions ({regions.length})</h2>
              <p className="muted small" style={{ margin: '0 0 10px' }}>These go to the Body scans page. Fat % is the share of total weight, including bone.</p>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th>Region</th>{REGION_COLS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                  <tbody>
                    {draft.regions.map((r, i) => (
                      <tr key={r.region}>
                        <td style={{ minWidth: 130 }}>{REGION_LABELS[r.region]}
                          {partsMismatch(r) && <div className="xs" style={{ marginTop: 2, color: 'var(--warning-ink)' }}>Fat, lean and bone don't add up to the total</div>}</td>
                        {REGION_COLS.map(([k, l]) => (
                          <td key={k} style={{ minWidth: 84 }}><input className="num" type="number" step="any" aria-label={`${REGION_LABELS[r.region]} ${l}`} value={r[k] ?? ''}
                            onChange={(e) => setRegion(i, { [k]: e.target.value === '' ? null : Number(e.target.value) })} /></td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>}
            {draft.variants.length > 0 && <p className="small" style={{ marginTop: 10 }}>{draft.variants.length} genetic finding{draft.variants.length === 1 ? '' : 's'} will be added to the Genetics page: {draft.variants.slice(0, 8).map((v) => v.gene ?? v.rsid).join(', ')}</p>}
            {err && <div className="err">{err}</div>}
          </div>

          <div className="sticky-bar">
            <div className="small muted">
              Ready to save <b style={{ color: 'var(--ink)' }}>{included.length}</b> result{included.length === 1 ? '' : 's'}{regions.length ? ` and ${regions.length} body regions` : ''} for <b style={{ color: 'var(--ink)' }}>{person.display_name}</b>
            </div>
            <div className="row">
              <button type="button" onClick={() => { setDraft(null); setErr('') }}>Discard</button>
              <button type="button" className="primary" disabled={!!busy || included.some((r) => !r.name.trim())} onClick={save}>
                {busy || `Save to ${person.display_name}'s record`}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
