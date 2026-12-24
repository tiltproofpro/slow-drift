// Slow Drift web shell: fetches and keeps the files, starts the engine, and looks after iPhone habits (sound, sizes, rotation, sleep).
// The game talks to it through window.SlowDrift (see World in world.gd).
(() => {
  'use strict';
  const B = window.BUILD, $ = id => document.getElementById(id), CACHE = 'slowdrift';
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const app = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  const touch = navigator.maxTouchPoints > 0, note = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };

  // ---- files: saved copy first, else the network, with a byte count for the bar ----
  const store = () => ('caches' in window ? caches.open(CACHE).catch(() => null) : Promise.resolve(null));
  async function file(f, tick) { // f = { url, size }
    const c = await store();
    if (c) {
      const hit = await c.match(f.url).catch(() => null);
      if (hit) { const b = await hit.arrayBuffer(); if (b.byteLength === f.size) { tick(f.size); return b; } await c.delete(f.url); }
    }
    let r;
    const stop = new AbortController(); let quiet; const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => stop.abort(), 25000); }; alive(); // nothing for 25 s counts as no signal
    try { r = await fetch(f.url, { signal: stop.signal, cache: 'no-store' }); } catch (e) { clearTimeout(quiet); throw new Error('offline'); }
    if (!r.ok) clearTimeout(quiet); if (!r.ok) throw new Error('missing ' + f.url + ' ' + r.status);
    const out = new Uint8Array(f.size); let n = 0; const rd = r.body.getReader();
    for (;;) { let q; try { q = await rd.read(); } catch (e) { clearTimeout(quiet); throw new Error('offline'); } alive(); const { done, value } = q; if (done) break; if (n + value.length > f.size) throw new Error('wrong size ' + f.url); out.set(value, n); n += value.length; tick(n); }
    clearTimeout(quiet); if (n !== f.size) throw new Error('cut off ' + f.url);
    if (c) await c.put(f.url, new Response(out, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(n) } })).catch(e => console.warn('not saved', e)); // storage full: still playable
    return out.buffer;
  }
  async function join(parts, tick) { // one file, or several pieces where a host limits file size
    const got = parts.map(() => 0), all = parts.reduce((s, p) => s + p.size, 0);
    const bufs = []; for (let i = 0; i < parts.length; i++) bufs.push(await file(parts[i], n => { got[i] = n; tick(got.reduce((a, b) => a + b, 0)); }));
    if (bufs.length === 1) return bufs[0];
    const o = new Uint8Array(all); let at = 0; for (const b of bufs) { o.set(new Uint8Array(b), at); at += b.byteLength; } return o.buffer;
  }
  const bar = (el, f) => { el.firstElementChild.style.width = Math.round(Math.min(1, f) * 100) + '%'; };
  const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);

  // ---- canvas: we size it, so a 3x screen does not draw 9 pixels for one ----
  const canvas = $('canvas'), room = $('room');
  let ratio = Math.min(window.devicePixelRatio || 1, 2), real_ = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio'); const dpr = () => (real_ && real_.get ? real_.get.call(window) : real_ ? real_.value : 1) || 1;
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => ratio }); // the game measures buttons with this, so it must match the picture we really draw
  function fit() {
    const w = room.clientWidth, h = room.clientHeight; if (!w || !h) return;
    const up = touch && h > w && Math.min(w, h) < 500; $('turn').hidden = !up;
    if (up && canvas.width > 300) return; // keep the sideways picture while the phone is upright
    const d = ratio = Math.min(dpr(), 2, Math.max(1, Math.sqrt(2.2e6 / (w * h))));
    const cw = Math.round(w * d), ch = Math.round(h * d); if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }
  new ResizeObserver(fit).observe(room); addEventListener('orientationchange', () => setTimeout(fit, 350)); fit();

  // full screen for the whole page, not the canvas alone: a canvas on its own would cover the cards. iPhones are already full screen from the Home Screen.
  const wide = () => { const d = document.documentElement; return ios || app || !d.requestFullscreen ? Promise.resolve() : d.requestFullscreen(); };
  canvas.requestFullscreen = wide; canvas.webkitRequestFullscreen = wide; canvas.mozRequestFullScreen = wide;

  // ---- sound: iPhones start silent until a tap, and go quiet again after a call or a trip to another app ----
  const ctxs = [], AC = window.AudioContext || window.webkitAudioContext;
  if (AC) { const Kept = class extends AC { constructor(...a) { super(...a); ctxs.push(this); } }; window.AudioContext = Kept; if (window.webkitAudioContext) window.webkitAudioContext = Kept; }
  const wake = () => ctxs.forEach(c => { if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); });
  for (const n of ['touchend', 'pointerup', 'click', 'keydown']) addEventListener(n, wake, { capture: true, passive: true });

  // ---- no zooming, scrolling or text menus ----
  for (const n of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu', 'selectstart']) document.addEventListener(n, e => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });

  // ---- keep the screen on while playing, and quieten down in the background ----
  let lock = null, playing = false;
  const stayOn = async () => { if (playing && !document.hidden && navigator.wakeLock) try { lock = await navigator.wakeLock.request('screen'); } catch (e) { lock = null; } };
  document.addEventListener('visibilitychange', () => { if (document.hidden) ctxs.forEach(c => { if (c.state === 'running') c.suspend().catch(() => {}); }); else { wake(); stayOn(); fit(); } });
  canvas.addEventListener('webglcontextlost', e => { // iOS took the graphics memory back
    e.preventDefault(); e.stopImmediatePropagation(); wait('The picture was put away while you were gone. Your fish are saved.', false, () => location.reload(), null, 'Come back');
  }, true);

  // ---- the card over the game while a river comes in ----
  function wait(text, showBar, again, stay, label) {
    $('wait').hidden = false; $('wsay').textContent = text; $('wbar').hidden = !showBar; $('wrow').hidden = !again; $('stay').hidden = !stay; $('again').textContent = label || 'Try again'; $('again').onclick = again; $('stay').onclick = stay;
  }
  let engine = null; const held = [], state = {}; // river files inside the engine now, newest last
  function put(n, buf) { engine.copyToFS('/rivers/' + n + '.bin', new Uint8Array(buf)); const i = held.indexOf(n); if (i >= 0) held.splice(i, 1); held.push(n); }
  async function river(n) {
    const f = B.rivers[n]; state[n] = 0; if (!f) { state[n] = -1; return; }
    const late = setTimeout(() => wait('Getting the river', true), 250);
    try {
      const buf = await join(f, got => bar($('wbar'), got / f.reduce((s, p) => s + p.size, 0))); clearTimeout(late); put(n, buf); state[n] = 1; $('wait').hidden = true;
    } catch (e) {
      clearTimeout(late); console.warn('river', n, e.message);
      wait(e.message === 'offline' ? 'No signal, and this river is not saved on your phone yet.' : 'The river did not come through.', false, () => river(n), () => { $('wait').hidden = true; state[n] = -1; });
    }
  }

  // what the game may call
  window.SlowDrift = {
    river(n) { if (state[n] !== 0) river(n); },            // ask for a river; then watch ready()
    ready(n) { return state[n] === undefined ? 0 : state[n]; }, // 0 on its way, 1 here, -1 the player chose to stay
    here(n) { const i = held.indexOf(n); if (i >= 0) held.push(held.splice(i, 1)[0]); if (!n.startsWith('shop')) note('sd_river', n); }, // remembered, so the next visit loads this one first
    drop() { return held.length > 3 ? held.shift() : ''; },  // the oldest river file the game may delete
    lighter(b, ctx) { // songs longer than 30 s kept at half the sample rate
      if (b.duration < 30 || b.sampleRate < 40000) return b;
      const n = b.length >> 1, o = ctx.createBuffer(b.numberOfChannels, n, b.sampleRate / 2);
      for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c), y = o.getChannelData(c), L = x.length; for (let i = 0; i < n; i++) { const k = 2 * i, g = d => x[(k + d + L) % L]; y[i] = .5 * x[k] + .3 * (g(-1) + g(1)) - .05 * (g(-3) + g(3)); } }
      return o;
    },
    loop(src, smp) { if (smp.loopMode !== 'forward') return; src.loop = true; const r = smp.sampleRate || 44100; if (smp.loopEnd > smp.loopBegin) { src.loopStart = smp.loopBegin / r; src.loopEnd = smp.loopEnd / r; } },
    phone() { return touch && Math.min(screen.width, screen.height) < 500; }, touch: () => touch, ios: () => ios, app: () => app,
    async saved() { const c = await store(); let n = 0; if (c) for (const k in B.rivers) if ((await Promise.all(B.rivers[k].map(p => c.match(p.url)))).every(Boolean)) n++; return n; },
    async saveAll(tick) { const ks = Object.keys(B.rivers); let i = 0; for (const k of ks) { await join(B.rivers[k], () => {}); if (tick) tick(++i, ks.length); } },
  };

  // ---- start ----
  const base = u => new URL(u, location.href.split('?')[0]).href, mine = async r => !!r && (await r.clone().text()).includes('"id":"' + B.id + '"');
  async function tidy() { // once all of this version is on the phone, make it the saved one and drop older files
    const c = await store(); if (!c) return;
    const small = await Promise.all(B.small.map(async u => { if (await c.match(base(u))) return true; const r = await fetch(u); if (!r.ok) return false; await c.put(base(u), new Response(await r.arrayBuffer(), { headers: { 'content-type': r.headers.get('content-type') || '' } })); return true; })); if (small.includes(false)) return;
    for (const p of [...B.wasm, ...B.pck]) if (!await c.match(base(p.url))) return;
    let live = await c.match(base('./'));
    if (!await mine(live)) {
      let r = await c.match(base('./next')); if (!await mine(r)) r = await fetch('index.html', { cache: 'no-store' }); if (!r.ok || r.redirected || !await mine(r)) return;
      await c.put(base('./'), r);
    }
    const keep = new Set([base('./'), base('./next'), ...B.small.map(base), ...[...B.wasm, ...B.pck, ...Object.values(B.rivers).flat()].map(p => base(p.url))]);
    for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
    window.SD_SAVED = true;
  }
  async function older() { // is a complete earlier version saved here?
    const c = await store(), r = c && await c.match(base('./')).catch(() => null); return !!r && !await mine(r) && !!navigator.serviceWorker && !!navigator.serviceWorker.controller;
  }
  const script = u => new Promise((ok, no) => { const s = document.createElement('script'); s.src = u; s.onload = ok; s.onerror = () => no(new Error('offline')); document.body.append(s); });
  async function boot() {
    $('bar').hidden = false; $('go').hidden = true; $('say').textContent = 'Getting ready';
    const last = note('sd_river'), first = B.rivers[last] ? last : B.first, sets = [B.wasm, B.pck, B.rivers[first]], total = sets.flat().reduce((s, p) => s + p.size, 0), got = [0, 0, 0];
    const show = () => { const n = got[0] + got[1] + got[2]; bar($('bar'), n / total * .92); $('say').textContent = n < total ? 'Loading ' + mb(n) + ' of ' + mb(total) + ' MB' : 'Tying on a fly'; };
    if (!window.WebAssembly || !window.DecompressionStream || !document.createElement('canvas').getContext('webgl2')) throw new Error('old');
    const [, wasm, pck, riv] = await Promise.all([window.Engine ? 0 : script(B.engine), ...sets.map((s, i) => join(s, n => { got[i] = n; show(); }))]);
    const real = window.fetch; // hand the engine the file we already have, unpacked on the way in
    window.fetch = (u, o) => String(u.url || u).endsWith('slowdrift.wasm') ? Promise.resolve(new Response(new Response(wasm).body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'content-type': 'application/wasm' } })) : real(u, o);
    engine = new Engine({ canvas, executable: B.base, canvasResizePolicy: 0, focusCanvas: true, args: ['--main-pack', 'slowdrift.pck'], fileSizes: {}, onPrintError: (...a) => { console.error(...a); }, onExit: () => location.reload() });
    await engine.init(B.base); window.fetch = real;
    engine.copyToFS('slowdrift.pck', new Uint8Array(pck)); put(first, riv); state[first] = 1; note('sd_river', first);
    await Promise.race([tidy().catch(e => console.warn('tidy', e)), new Promise(r => setTimeout(r, 4000))]); // before the game starts and keeps the phone busy
    bar($('bar'), 1); $('bar').hidden = true; $('say').textContent = ''; $('go').hidden = false;
    offerAll().catch(() => {});
    if (ios && !app && !note('sd_nohome')) $('home').hidden = false;
  }
  async function offerAll() { // for days without signal: every river and season on the phone
    if (ios && !app) return; const all = Object.keys(B.rivers).length, b = $('all'), have = await window.SlowDrift.saved(); if (have >= all || !await store()) return;
    const left = Object.values(B.rivers).flat().reduce((s, p) => s + p.size, 0) * (all - have) / all; b.textContent = 'Save every river for offline, ' + mb(left) + ' MB'; b.hidden = false;
    b.onclick = async () => { b.disabled = true; try { await window.SlowDrift.saveAll((i, n) => { b.textContent = 'Saving rivers, ' + i + ' of ' + n; }); b.textContent = await window.SlowDrift.saved() >= all ? 'Every river is saved' : 'Not enough room for every river'; } catch (e) { b.textContent = 'Lost signal. Tap to go on'; b.disabled = false; } };
  }
  $('nohome').onclick = () => { note('sd_nohome', '1'); $('home').hidden = true; };
  let up = false;
  $('go').onclick = async () => {
    if (!engine || up) { if (!up) location.reload(); return; }
    up = true; $('go').hidden = true; $('home').hidden = true; $('say').textContent = 'Walking down to the water';
    if (AC && !ctxs.length) try { const c = new window.AudioContext(); c.resume(); setTimeout(() => { c.close(); ctxs.splice(ctxs.indexOf(c), 1); }, 1500); } catch (e) { /* silent */ } // this tap is what lets the sound on
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    playing = true; stayOn(); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
    try { await engine.start(); } catch (e) { fail(e); return; }
    canvas.focus(); let n = 0; const seen = () => { if (++n < 6) requestAnimationFrame(seen); else { $('start').classList.add('gone'); setTimeout(() => { $('start').hidden = true; }, 800); window.SD_UP = true; } }; requestAnimationFrame(seen);
  };
  function fail(e) {
    console.error(e); engine = null; up = false; $('bar').hidden = true;
    $('say').textContent = e.message === 'old' ? 'Slow Drift needs a newer browser. On iPhone that means iOS 16.4 or later.' : e.message === 'offline' ? 'No signal. Connect once so the game can be saved to your phone.' : 'Something went wrong while loading.';
    $('go').textContent = 'Try again'; $('go').hidden = e.message === 'old';
  }
  // ---- "?check": two pretend players say hello through the friends service, to tell a network problem from a game problem ----
  async function check() {
    const say = t => { $('say').innerHTML += t + '<br>'; }; $('bar').hidden = true; $('go').hidden = true; $('say').textContent = '';
    const code = 'CHK' + Math.random().toString(36).slice(2, 8), topic = 'realtime:sd1-' + code, t0 = performance.now(), ms = () => Math.round(performance.now() - t0) + ' ms';
    const player = n => new Promise((ok, no) => {
      const w = new WebSocket(B.net[0] + '?apikey=' + B.net[1] + '&vsn=1.0.0'), p = { w, got: [], n: 0, send: (event, payload, to) => w.send(JSON.stringify({ topic: to || topic, event, payload, ref: String(++p.n), join_ref: to ? null : '1' })) };
      w.onopen = () => { say(n + ' connected, ' + ms()); p.send('phx_join', { config: { private: false, broadcast: { ack: false, self: false }, presence: { enabled: true, key: n }, postgres_changes: [] } }); };
      w.onmessage = e => { const m = JSON.parse(e.data); p.got.push(m); if (p.on) p.on(m); if (m.event === 'phx_reply' && m.payload.status === 'error') no(new Error(JSON.stringify(m.payload))); if (m.event === 'presence_state') ok(p); };
      w.onclose = e => { say(n + ' closed ' + e.code + ' ' + e.reason); no(new Error('closed')); }; setTimeout(() => no(new Error(n + ' timed out')), 12000);
    });
    const until = (p, f, what) => new Promise((ok, no) => { p.on = m => { if (f(m)) { p.on = null; ok(m); } }; setTimeout(() => no(new Error('never got ' + what)), 9000); });
    try {
      const a = await player('one'); a.send('presence', { type: 'presence', event: 'track', payload: { v: 1, name: 'Walt', at: 1.5, trip: { river: 'tellico' } } }); await new Promise(r => setTimeout(r, 1200));
      const joins = until(a, m => m.event === 'presence_diff' && m.payload.joins.two, 'the second player arriving'), b = await player('two'); const st = b.got.find(m => m.event === 'presence_state').payload; say('two sees who is here: ' + JSON.stringify(st).slice(0, 220));
      b.send('presence', { type: 'presence', event: 'track', payload: { v: 1, name: 'Wes', at: 2.5 } }); say('one sees two arrive: ' + JSON.stringify((await joins).payload).slice(0, 200));
      const lag = []; for (let i = 0; i < 12; i++) { const t = performance.now(), g = until(b, m => m.event === 'broadcast' && m.payload.payload.n === i, 'a message'); a.send('broadcast', { type: 'broadcast', event: 'm', payload: { i: 'one', n: i, s: Array(220).fill(123456) } }); await g; lag.push(performance.now() - t); await new Promise(r => setTimeout(r, 400)); }
      say('12 of 12 messages through, ' + Math.round(Math.min(...lag)) + ' to ' + Math.round(Math.max(...lag)) + ' ms each');
      const beat = until(a, m => m.event === 'phx_reply' && m.topic === 'phoenix', 'the heartbeat'); a.send('heartbeat', {}, 'phoenix'); await beat; say('heartbeat answered');
      const gone = until(a, m => m.event === 'presence_diff' && m.payload.leaves.two, 'the goodbye'); b.w.onclose = null; b.send('phx_leave', {}); b.w.close(); await gone; say('one sees two leave'); a.w.onclose = null; a.w.close(); say('ALL GOOD, ' + ms());
    } catch (e) { say('PROBLEM: ' + e.message); }
  }
  if (location.search === '?check') { check(); return; }
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(e => console.warn('no offline', e));
  boot().catch(async e => { if (!location.search.includes('saved') && e.message !== 'old' && await older()) location.replace('./?saved'); else fail(e); }); // an update that did not come through: play the version already here
})();
