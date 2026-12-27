// Lets the gym app (/gym) open with no signal. Its scope is /gym, so the rest of Health Dash never goes through it.
const CACHE = 'hd-gym-1'
const PAGE = '/gym'

// Stores the page only after every script and style it names, so an offline start never finds a half-saved version.
async function keep(res) {
  const html = await res.clone().text()
  const cache = await caches.open(CACHE)
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
  const save = (f) => cache.match(f).then(async (r) => r || (await cache.add(f), cache.match(f)))
  await Promise.all(files.map(save))
  // The gym's typeface is named in the stylesheet, not the page.
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const css = await (await save(f)).text()
    const fonts = [...css.matchAll(/\/assets\/saira-[^)"']+\.woff2/g)].map((m) => m[0])
    await Promise.all(fonts.map(save))
    files.push(...fonts)
  }
  await cache.put(PAGE, res)
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname
    if (path.startsWith('/assets/') && !files.includes(path)) await cache.delete(req)
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(fetch(PAGE).then((r) => { if (!r.ok) throw new Error('offline copy failed'); return keep(r) }).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') {
    const fresh = fetch(e.request).then((r) => {
      if (r.ok) e.waitUntil(keep(r.clone()).catch(() => {}))
      return r
    })
    // Gym signal is often there but useless, so give the network three seconds.
    const slow = new Promise((done) => setTimeout(done, 3000)).then(() => caches.match(PAGE))
    e.respondWith(Promise.race([fresh, slow]).then((r) => r || fresh).catch(async () => await caches.match(PAGE) || Response.error()))
  } else if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)))
  }
})
