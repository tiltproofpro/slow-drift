// Slow Drift offline helper. The page itself saves the big files (see shell.js); this only hands them back.
// The page: newest from the network, saved copy when offline or slow. Everything else has its fingerprint in the name, so the saved copy is always right.
const CACHE = 'slowdrift';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const slow = ms => new Promise((_, no) => setTimeout(() => no(new Error('slow network')), ms));
// A new page is only set aside as "next". shell.js makes it the saved one after every file it needs is on the phone, so a half-finished update never breaks offline play.
async function page(req) {
  const c = await caches.open(CACHE), key = new URL('./', self.registration.scope).href, old = await c.match(key);
  if (old && new URL(req.url).searchParams.has('saved')) return old;
  try {
    const net = fetch(req.url, { cache: 'no-cache' }).then(async r => { if (r.ok && !r.redirected) await c.put(key + 'next', r.clone()); return r; });
    const r = await (old ? Promise.race([net, slow(4000)]) : net);
    return r.ok || !old ? r : old;
  } catch (err) { if (old) return old; throw err; }
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (e.request.mode === 'navigate') { e.respondWith(page(e.request)); return; }
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
