import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useApp } from './app'
import { toSeries, type Pt } from './series'
import type { Biomarker, Conversion, Measurement } from './types'

export interface MarkerGroup { key: string; name: string; biomarkerIds: string[]; custom: boolean }
interface SavedGroup { id: string; name: string; biomarker_ids: string[] }

const READY_MADE: { key: string; name: string; slugs: string[] }[] = [
  { key: 'sex-hormones', name: 'Sex hormones', slugs: ['testosterone_total', 'testosterone_free', 'shbg', 'estradiol', 'lh', 'fsh'] },
  { key: 'thyroid', name: 'Thyroid', slugs: ['tsh', 'free_t4', 'free_t3', 'reverse_t3', 'total_t4', 'total_t3'] },
  { key: 'blood-sugar', name: 'Blood sugar', slugs: ['glucose', 'insulin', 'hba1c'] },
  { key: 'cholesterol', name: 'Cholesterol', slugs: ['ldl_c', 'apob', 'ldl_p', 'hdl_c', 'triglycerides', 'lpa'] },
  { key: 'iron', name: 'Iron', slugs: ['ferritin', 'iron', 'tibc', 'transferrin_sat', 'hemoglobin'] },
]

/**
 * Markers whose labs use methods that give very different numbers, so one line or scale would mislead.
 * Free testosterone: Quest's range is 35-155 pg/mL, LabCorp's direct test about 7-25 pg/mL.
 */
const SPLIT_BY_LAB = new Set(['testosterone_free'])

/** The ready-made groups, then the person's own. */
export function useMarkerGroups() {
  const { person, biomarkers } = useApp()
  const personId = person?.id
  const [saved, setSaved] = useState<SavedGroup[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const reload = useCallback(async () => {
    if (!personId) return
    const { data, error } = await supabase.from('marker_groups').select('id, name, biomarker_ids').eq('person_id', personId).order('created_at')
    if (data) setSaved(data as SavedGroup[])
    setFailed(!!error); setLoaded(true)
  }, [personId])
  useEffect(() => { void reload() }, [reload])

  const bySlug = new Map(biomarkers.map((b) => [b.slug, b.id]))
  const groups: MarkerGroup[] = [
    ...READY_MADE.map((g) => ({ key: g.key, name: g.name, custom: false, biomarkerIds: g.slugs.flatMap((s) => bySlug.get(s) ?? []) })),
    ...saved.map((g) => ({ key: g.id, name: g.name, custom: true, biomarkerIds: g.biomarker_ids })),
  ]
  return { groups, loaded, failed, reload }
}

/** Ready-made groups only show once at least two of their markers have results. A person's own groups always show. */
export const groupsWithResults = (groups: MarkerGroup[], has: Set<string>) =>
  groups.filter((g) => g.custom || g.biomarkerIds.filter((id) => has.has(id)).length > 1)

/** One marker in a group, or one lab's share of it when labs can't share a scale. */
export interface Panel { key: string; b: Biomarker; lab: string | null; results: Measurement[]; series: Pt[] }

export function panelsOf(biomarkerIds: string[], byId: Map<string, Biomarker>, meas: Measurement[], conversions: Conversion[]): Panel[] {
  return biomarkerIds.flatMap((id): Panel[] => {
    const b = byId.get(id)
    if (!b) return []
    const mine = meas.filter((m) => m.biomarker_id === id)
    const panel = (lab: string | null, results: Measurement[]): Panel =>
      ({ key: lab == null ? id : `${id}:${lab}`, b, lab, results, series: toSeries(results, b, conversions) })
    // Newest first, so the lab in use now leads.
    const labs = [...new Set([...mine].sort((x, y) => y.measured_on.localeCompare(x.measured_on)).map((m) => m.lab_provider ?? 'Unknown lab'))]
    if (!SPLIT_BY_LAB.has(b.slug) || labs.length < 2) return [panel(null, mine)]
    return labs.map((lab) => panel(lab, mine.filter((m) => (m.lab_provider ?? 'Unknown lab') === lab)))
  })
}
