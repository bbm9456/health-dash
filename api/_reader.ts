// Shared by the functions that have a label read through OpenRouter. The underscore keeps Vercel from serving this file.
// OPENROUTER_MODEL picks the model for all of them.
const DEFAULT_MODEL = 'anthropic/claude-opus-5.6'

export const text = { type: ['string', 'null'] }
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['readable', 'name', 'brand', 'serving_quantity', 'serving_unit', 'serving_note', 'ingredients', 'other_ingredients'],
  properties: {
    readable: { type: 'boolean', description: 'False if the photos show no Supplement Facts panel or it is too blurred or cut off to copy reliably.' },
    name: { ...text, description: 'Product name, if it is in the photos.' },
    brand: { ...text, description: 'Brand, if it is in the photos.' },
    serving_quantity: { type: ['number', 'null'], description: 'The number in the serving size, such as 2 for "2 capsules".' },
    serving_unit: { ...text, description: 'What is counted in the serving size, singular and lower case: capsule, softgel, tablet, scoop, ml.' },
    serving_note: { ...text, description: 'Anything else the serving size says, such as "about 5 g".' },
    ingredients: {
      type: 'array',
      description: 'Every row of the panel in the order printed, without the other ingredients below it.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'common_name', 'category', 'form', 'amount', 'unit', 'less_than', 'depth'],
        properties: {
          name: { type: 'string', description: 'Name as printed, without the form in brackets.' },
          common_name: { type: 'string', description: 'The nutrient or ingredient it is a kind of: "Vitamin K" for K1 or MK-7, "Folate" for methylfolate, "Magnesium" for magnesium glycinate, "Omega-3" for total omega-3s, "EPA (Eicosapentaenoic Acid)", "DHA (Docosahexaenoic Acid)", "Coenzyme Q-10" for ubiquinol.' },
          category: { type: 'string', enum: ['vitamin', 'mineral', 'fatty acid', 'amino acid', 'botanical', 'enzyme', 'bacteria', 'blend', 'other'] },
          form: { ...text, description: 'The form in brackets after "as" or "from", such as "methylcobalamin".' },
          amount: { type: ['number', 'null'], description: 'Amount per serving as a number. Null if none is printed.' },
          unit: { ...text, description: 'Unit exactly as printed: mcg, mg, g, IU, mcg DFE, mcg RAE, mg NE, CFU.' },
          less_than: { type: 'boolean', description: 'True only if the amount is printed as less than a number.' },
          depth: { type: 'integer', description: '0 for a main row, 1 for a row indented under it as part of it, 2 for one below that.' },
        },
      },
    },
    other_ingredients: { ...text, description: 'The other ingredients list, if it is in the photos.' },
  },
}
export const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
export const fail = (error: string, status: number) => answer({ error }, status)

/** True if the caller is signed in and can see at least one person's record. */
export async function allowed(auth: string) {
  const url = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('Supabase settings are missing')
  const headers = { Authorization: auth, apikey: key }
  const user = await fetch(`${url}/auth/v1/user`, { headers })
  if (!user.ok) return false
  const people = await fetch(`${url}/rest/v1/people?select=id&limit=1`, { headers })
  return people.ok && ((await people.json()) as unknown[]).length > 0
}


interface Choice {
  finish_reason?: string; error?: unknown
  message?: { content?: string | null; tool_calls?: { function?: { name?: string; arguments?: string } }[] }
}
/** Asks the model, and hands back its answer or what to tell the person. `needs` says what a model that refuses may lack. */
export async function ask(request: object, needs: string, timeout: number): Promise<{ choice: Choice } | { problem: Response }> {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeout),
    // Only use providers that support everything asked for and don't keep the request for training.
    body: JSON.stringify({ model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL, max_tokens: 16000, provider: { require_parameters: true, data_collection: 'deny' }, ...request }),
  })
  if (!res.ok) {
    console.error('OpenRouter', res.status, (await res.text()).slice(0, 500))
    if (res.status === 401) return { problem: fail('OpenRouter rejected the API key.', 502) }
    if (res.status === 402) return { problem: fail('The OpenRouter account is out of credit.', 502) }
    if (res.status === 429) return { problem: fail('The reader is busy. Try again in a minute.', 429) }
    return { problem: fail(`The reader answered with an error (${res.status}). The model set in OPENROUTER_MODEL may not ${needs}.`, 502) }
  }
  const data = await res.json() as { choices?: Choice[] }
  return { choice: data.choices?.[0] ?? {} }
}

/** Answers with a plain message when something unexpected goes wrong. */
export async function guarded(run: () => Promise<Response>): Promise<Response> {
  try { return await run() } catch (e) {
    console.error(e)
    if (e instanceof Error && e.name === 'TimeoutError') return fail('Reading took too long. Try again.', 504)
    return fail('Unexpected error while reading the label.', 500)
  }
}
