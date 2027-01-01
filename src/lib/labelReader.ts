import { today } from './app'
import { servingOf } from './dsld'
import type { Formula, Ingredient } from './formula'
import { supabase } from './supabase'

export const MAX_PHOTOS = 3
const LONG_EDGE = 2000 // enough for small print, and three photos stay under Vercel's 4.5 MB request limit

interface ReadRow {
  name: string; common_name: string; category: string; form: string | null
  amount: number | null; unit: string | null; less_than: boolean; depth: number
}
interface ReadLabel {
  name: string | null; brand: string | null; serving_quantity: number | null; serving_unit: string | null; serving_note: string | null
  ingredients: ReadRow[]; other_ingredients: string | null
}

async function shrink(file: File): Promise<string> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("That file couldn't be opened as a photo. Try a JPEG or PNG.") })
  const scale = Math.min(1, LONG_EDGE / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** Has photos of a Supplement Facts panel read, ready to check against the bottle. The photos aren't kept. */
export async function readLabelPhotos(files: File[]): Promise<{ formula: Formula; suggested: number }> {
  if (files.length > MAX_PHOTOS) throw new Error(`Pick up to ${MAX_PHOTOS} photos.`)
  return toFormula((await post('/api/read-label', { photos: await Promise.all(files.map(shrink)) })).label, 'photo', null)
}

/** Has the product's page on its maker's website found and read. Only the product's name and its ingredient names are sent. */
export async function readMakerPage(product: string, known: Formula | null): Promise<{ formula: Formula; suggested: number }> {
  const names = [...new Set(known?.ingredients.map((i) => i.group || i.name))]
  const { label, url } = await post('/api/find-label', { product, names })
  return toFormula(label, 'maker', url ?? null)
}

async function post(path: string, body: object): Promise<{ label: ReadLabel; url?: string }> {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` }, body: JSON.stringify(body),
  })
  const read = await res.json().catch(() => null) as { label?: ReadLabel; url?: string; error?: string } | null
  if (!res.ok || !read?.label) throw new Error(read?.error ?? "The label couldn't be read. Try again in a moment.")
  return { label: read.label, url: read.url }
}

function toFormula(l: ReadLabel, source: 'photo' | 'maker', page_url: string | null): { formula: Formula; suggested: number } {
  const serving = servingOf(l.serving_quantity && l.serving_quantity > 0 ? l.serving_quantity : 1, l.serving_unit || 'serving', l.serving_note)
  const ingredients: Ingredient[] = l.ingredients.map((r) => ({
    name: r.name, group: r.common_name || r.name, category: r.category, depth: Math.max(0, r.depth), form: r.form, note: null,
    amount: r.amount, unit: r.amount == null ? null : r.unit, below: r.amount != null && r.less_than,
  }))
  return {
    suggested: serving.quantity,
    formula: {
      source, page_url, label_id: null, label_date: null, off_market: false, name: l.name ?? '', brand: l.brand, upc: null,
      serving, ingredients, other: l.other_ingredients, edited: false, confirmed_on: today(),
    },
  }
}
