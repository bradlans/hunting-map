// Service worker: makes the map work with no signal.
// - The page, its scripts and the public land data are saved on install. With signal they're always
//   fetched fresh (so an update shows up at once); with none, the saved copies are used.
// - Base map tiles saved under Extras > Offline maps (USGS Topo and Hybrid) are served from the
//   phone first; other tiles come from the network as usual.
// - The map library, fonts and label glyphs are saved the first time they're used.
// - Live data (wind, weather, radar, forecasts, GitHub sync) always goes to the network.
// Pins live in the browser's own storage (pins.js), so they're there with or without signal.

const VERSION = '20261130l';
const SHELL = 'mhm-shell-' + VERSION;
const RUNTIME = 'mhm-runtime-v1';
const TILES = 'mhm-tiles-v1'; // written by offline.js
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'app.js', 'icons.js', 'pins.js', 'hap.js', 'cf.js', 'parcels.js', 'compass.js', 'measure.js', 'friends.js',
  'route.js', 'wx.js', 'radar.js', 'quick.js', 'timebar.js', 'offline.js',
  'trees.js', 'crops.js', 'windflow.js', 'thermals.js', 'sim.js', 'simengine.js',
  'data/public_land.js', 'data/public_land_wv.js',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
];
const BIG = /\/data\/public_land/;
const LIBS = /^https:\/\/(unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|protomaps\.github\.io)\//;
const USGS_TILE = /^https:\/\/basemap\.nationalmap\.gov\/arcgis\/rest\/services\/(USGSTopo|USGSImageryOnly)\/MapServer\/tile\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(CORE.map(u =>
    c.add(new Request(u, { cache: 'reload' })).catch(err => console.warn('Offline copy skipped:', u, err.message))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('mhm-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first (fresh when there's signal), the saved copy when there isn't.
async function networkFirst(req, cacheName) {
  try {
    const res = await fetch(req);
    if (res && res.ok) { const c = await caches.open(cacheName); c.put(stripSearch(req), res.clone()); }
    return res;
  } catch (err) {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') { const page = await caches.match('index.html', { ignoreSearch: true }); if (page) return page; }
    throw err;
  }
}
// The big public land files: answer from the phone at once, refresh in the background.
async function staleWhileRevalidate(req, cacheName) {
  const c = await caches.open(cacheName), hit = await c.match(req, { ignoreSearch: true });
  const fresh = fetch(req).then(res => { if (res && res.ok) c.put(stripSearch(req), res.clone()); return res; }).catch(() => null);
  return hit || (await fresh) || Response.error();
}
async function cacheFirst(req, cacheName, store) {
  const hit = await caches.match(req, cacheName === TILES ? { cacheName: TILES, ignoreVary: true } : { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (store && res && (res.ok || res.type === 'opaque')) { const c = await caches.open(cacheName); c.put(req, res.clone()); }
  return res;
}
function stripSearch(req) { const u = new URL(req.url); if (u.origin !== self.location.origin) return req; u.search = ''; return new Request(u.href); }

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = req.url;
  if (USGS_TILE.test(url)) { e.respondWith(cacheFirst(req, TILES, false)); return; }
  if (LIBS.test(url)) { e.respondWith(cacheFirst(req, RUNTIME, true)); return; }
  if (new URL(url).origin !== self.location.origin) return; // live data: straight to the network
  if (BIG.test(url)) { e.respondWith(staleWhileRevalidate(req, SHELL)); return; }
  e.respondWith(networkFirst(req, SHELL));
});
