// Reads an uploaded lab / DEXA / imaging / visit / genetics document with Claude and returns
// structured data for the user to review. Nothing is saved to health tables here.
// Runs with the caller's own login, so row level security decides which documents it can read.
import Anthropic from 'npm:@anthropic-ai/sdk'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { encodeBase64 } from 'jsr:@std/encoding/base64'

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') || '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SUPPORTED_IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// The API rejects a schema with more than 16 fields that can be null. So text fields that are
// absent come back as "" (turned into null by blankToNull), and only numbers can be null.
const str = { type: 'string' }
const num = { type: ['number', 'null'] }
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['document_type', 'date', 'title', 'lab_provider', 'practitioner', 'facility', 'summary', 'findings', 'impression', 'imaging_modality', 'body_part', 'results', 'dexa_regions', 'variants'],
  properties: {
    document_type: { type: 'string', enum: ['lab_report', 'dexa', 'imaging_report', 'visit_note', 'genetic_report', 'other'] },
    date: { ...str, description: 'Collection, scan or visit date as YYYY-MM-DD. Not the report-printed date when a collection date exists.' },
    title: { type: 'string', description: 'Short title, e.g. "Lipid panel and CMP", "MRI left knee", "Cardiology follow-up".' },
    lab_provider: { ...str, description: 'Lab company that ran the tests, e.g. Labcorp, Quest Diagnostics. For a DEXA report, the scan company, e.g. BodySpec.' },
    practitioner: { ...str, description: 'Ordering or treating clinician name.' },
    facility: { ...str, description: 'Clinic, hospital or imaging center where it was done.' },
    summary: { ...str, description: 'Visit notes, reason for exam, plan. Plain text.' },
    findings: { ...str, description: 'Findings section of an imaging report or exam, verbatim where practical.' },
    impression: { ...str, description: 'Impression, conclusion, assessment or diagnosis, verbatim where practical.' },
    imaging_modality: { ...str, description: 'MRI, CT, X-ray, Ultrasound, etc. Imaging reports only.' },
    body_part: { ...str, description: 'Body part imaged. Imaging reports only.' },
    results: {
      type: 'array',
      description: 'Every measured result: each lab analyte, each whole-body DEXA metric, vitals.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'value', 'value_text', 'unit', 'ref_low', 'ref_high', 'ref_text', 'flag', 'loinc', 'date'],
        properties: {
          name: { type: 'string', description: 'Test name exactly as printed.' },
          value: { ...num, description: 'Numeric value. For "<0.5" use 0.5 and put "<0.5" in value_text.' },
          value_text: { ...str, description: 'Original text when not a plain number (Negative, <0.5, See note).' },
          unit: str,
          ref_low: num,
          ref_high: num,
          ref_text: { ...str, description: 'Reference range exactly as printed.' },
          flag: { ...str, description: 'H, L, or A as printed; empty if none.' },
          loinc: { ...str, description: 'LOINC code only if printed on the document.' },
          date: { ...str, description: 'YYYY-MM-DD only when this result has a different date from the document date.' },
        },
      },
    },
    dexa_regions: {
      type: 'array',
      description: 'DEXA reports only, otherwise empty. One entry for each body region the report gives numbers for.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['region', 'mass_unit', 'fat_mass', 'lean_mass', 'bone_mass', 'total_mass', 'fat_pct', 'bmd_g_cm2', 'bone_area_cm2', 'volume', 'volume_unit'],
        properties: {
          region: { type: 'string', enum: ['total', 'arms', 'l_arm', 'r_arm', 'legs', 'l_leg', 'r_leg', 'trunk', 'android', 'gynoid', 'visceral'] },
          mass_unit: { type: 'string', enum: ['lb', 'kg', 'g'], description: 'Unit that all masses in this entry are in.' },
          fat_mass: num,
          lean_mass: { ...num, description: 'Lean tissue without bone.' },
          bone_mass: { ...num, description: 'Bone mineral content (BMC).' },
          total_mass: num,
          fat_pct: { ...num, description: 'Fat as a share of total mass including bone. If the report prints two slightly different fat percentages for a region, use the lower one.' },
          bmd_g_cm2: num,
          bone_area_cm2: num,
          volume: { ...num, description: 'Visceral fat only.' },
          volume_unit: { type: 'string', enum: ['cm3', 'in3'] },
        },
      },
    },
    variants: {
      type: 'array',
      description: 'Genetic findings. Empty for non-genetic documents.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['gene', 'rsid', 'genotype', 'significance', 'interpretation'],
        properties: { gene: str, rsid: str, genotype: str, significance: str, interpretation: str },
      },
    },
  },
}

const SYSTEM = `You transcribe medical documents into structured data for the patient's own health record.
Copy what the document says. Do not interpret, diagnose, or add values that are not printed.
If a text field is not present in the document, return an empty string. If a number is not present, return null. If a list has nothing in it, return an empty array. Capture every result row, including ones within range.
Keep each lab's own test names, units and reference ranges exactly as printed, because different labs use different names and ranges.
For a DEXA report, return only the scan the report is for, and leave out earlier scans shown for comparison.
Put whole-body results in results, and every body region (whole body, arms, legs, each side, trunk, android, gynoid, visceral fat) in dexa_regions, gathering each region's numbers from all pages. Copy masses in the unit printed.
Also put in results the numbers that have no place in dexa_regions, such as resting metabolic rate and the bone density of the head, ribs, spine and pelvis ("Ribs BMD").
Name the whole-body DEXA results as follows, whatever the report calls them: Total Body Fat %, Total Mass, Fat Mass, Lean Mass, VAT Mass, Total BMD, Total T-score, Total Z-score, ALMI, A/G Ratio. Write pounds as "lb".`

/** Absent text comes back as an empty string; the app expects null. */
const blankToNull = (v: unknown): unknown => {
  if (typeof v === 'string') return v.trim() === '' ? null : v
  if (Array.isArray(v)) return v.map(blankToNull)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blankToNull(x)]))
  return v
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try {
    const auth = req.headers.get('Authorization')
    if (!auth) return json({ error: 'Not signed in' }, 401)
    if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ error: 'PDF reading is not set up yet: the ANTHROPIC_API_KEY secret is missing.' }, 503)

    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
    })
    const { data: userData, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401)

    const body = await req.json().catch(() => null) as { document_id?: unknown } | null
    const document_id = typeof body?.document_id === 'string' ? body.document_id : ''
    if (!UUID_RE.test(document_id)) return json({ error: 'Valid document_id is required.' }, 400)

    const { data: doc, error: docErr } = await supabase.from('documents').select('*').eq('id', document_id).single()
    if (docErr || !doc) return json({ error: 'Document not found' }, 404)

    // Verify edit permission under RLS BEFORE downloading files or invoking Anthropic.
    const { data: claimed, error: claimErr } = await supabase
      .from('documents')
      .update({ status: 'extracting', extraction_error: null })
      .eq('id', doc.id)
      .select('id')
      .maybeSingle()
    if (claimErr || !claimed) {
      return json({ error: 'You do not have edit access to extract documents for this profile.' }, 403)
    }

    const { data: file, error: dlErr } = await supabase.storage.from('documents').download(doc.storage_path)
    if (dlErr || !file) return json({ error: 'Could not read the file' }, 400)

    const mime = doc.mime_type || file.type || 'application/pdf'
    const isImage = SUPPORTED_IMAGES.has(mime)
    if (!isImage && mime !== 'application/pdf') return json({ error: 'Only PDF, PNG, JPEG, GIF, and WebP files can be read.' }, 415)
    const maxBytes = isImage ? 5 * 1024 * 1024 : 30 * 1024 * 1024
    if (file.size > maxBytes) {
      return json({ error: isImage ? 'Image is larger than 5 MB. Use a smaller photo.' : 'File is larger than 30 MB. Split it and upload the parts.' }, 413)
    }

    const data = encodeBase64(new Uint8Array(await file.arrayBuffer()))
    const source = isImage
      ? { type: 'image' as const, source: { type: 'base64' as const, media_type: mime as SupportedImageMime, data } }
      : { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }

    const client = new Anthropic()
    const stream = client.beta.messages.stream({
      model: 'claude-opus-5-5',
      max_tokens: 64000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: [source, { type: 'text', text: `Transcribe this document (${doc.filename}).` }] }],
    })
    const message = await stream.finalMessage().catch(async (e) => {
      const reason = e instanceof Error ? e.message : String(e)
      await supabase.from('documents').update({ status: 'failed', extraction_error: reason }).eq('id', doc.id)
      throw e
    })

    const fail = async (msg: string, status = 502) => {
      await supabase.from('documents').update({ status: 'failed', extraction_error: msg }).eq('id', doc.id)
      return json({ error: msg }, status)
    }
    if (message.stop_reason === 'refusal') return await fail('The document could not be read automatically. Enter it by hand instead.', 422)
    if (message.stop_reason === 'max_tokens') return await fail('The document is too long to read in one pass. Split it and upload the parts.', 422)
    const text = message.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') return await fail('No data came back from the reader.')
    let extracted: unknown
    try { extracted = blankToNull(JSON.parse(text.text)) } catch { return await fail('The reader returned data that could not be parsed.') }

    await supabase.from('documents').update({ status: 'needs_review', extracted }).eq('id', doc.id)
    return json({ extracted })
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'The Anthropic API key was rejected.' }, 502)
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'The reader is busy. Try again in a minute.' }, 429)
    if (e instanceof Anthropic.BadRequestError) return json({ error: 'The reader could not process this document format or size.' }, 400)
    if (e instanceof Anthropic.APIError) return json({ error: `Reader error ${e.status}` }, 502)
    console.error(e)
    return json({ error: 'Unexpected error while reading the document.' }, 500)
  }
})
