// Working with no signal: the installable app (service worker, sw.js) and Extras > Offline maps,
// which saves USGS Topo and Hybrid base map tiles for the area on screen. Saved tiles live in the
// browser's Cache Storage ('mhm-tiles-v1'); the service worker hands them to the map first. The list
// of saved areas is kept in this device's storage. Esri satellite imagery can't be saved (its terms).

(function () {
  'use strict';
  const { map, esc, $, toast } = window.MHM;
  const TILES = 'mhm-tiles-v1', KEY = 'mhm.offline.v1';
  const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/';
  const LAYERS = { topo: { name: 'Topo', url: USGS + 'USGSTopo/MapServer/tile/', kb: 18 }, hybrid: { name: 'Hybrid', url: USGS + 'USGSImageryOnly/MapServer/tile/', kb: 32 } };
  const MAX_Z = 16, MAX_TILES = 8000;
  const canCache = 'caches' in window;

  // ---- The app: service worker, signal, install ------------------------------------------------------
  if ('serviceWorker' in navigator && /^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('Offline app:', err.message));
  }
  const say = () => toast(navigator.onLine ? 'Signal is back.' : 'No signal: showing your saved map, pins and public land. Live wind, weather and radar wait for signal.');
  window.addEventListener('offline', say);
  window.addEventListener('online', say);
  if (!navigator.onLine) setTimeout(say, 1500);
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; paintInstall(); });
  window.addEventListener('appinstalled', () => { installEvt = null; paintInstall(); toast('Installed. Open it from your home screen.'); });
  const standalone = () => window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;

  // ---- Saved areas -------------------------------------------------------------------------------------------
  const load = () => { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  const save = list => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* storage blocked */ } };
  let areas = load();
  const lon2x = (lng, z) => Math.floor((lng + 180) / 360 * Math.pow(2, z));
  const lat2y = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Math.pow(2, z)); };
  // Every tile an area needs: its own zooms, plus a coarse overview so zooming out still shows something.
  function tileList(a) {
    const out = [], [w, s, e, n] = a.bounds;
    for (let z = a.minZ - 3; z <= a.maxZ; z++) {
      if (z < 6) continue;
      const x0 = lon2x(w, z), x1 = lon2x(e, z), y0 = lat2y(n, z), y1 = lat2y(s, z);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) a.layers.forEach(l => out.push(LAYERS[l].url + z + '/' + y + '/' + x));
    }
    return out;
  }
  // What saving the area on screen would take. Map zoom 14 shows 256-px tiles from level 15.
  function plan() {
    const b = map.getBounds(), layers = ['topo', 'hybrid'].filter(l => $('offL-' + l) && $('offL-' + l).checked);
    // From two steps farther out than now, down to full detail (map zoom 14 shows tiles from level 15).
    const maxZ = +($('offMax') ? $('offMax').value : MAX_Z), minZ = Math.min(maxZ, Math.max(8, Math.round(map.getZoom()) + 1 - 2));
    const a = { bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], minZ, maxZ, layers };
    const urls = layers.length ? tileList(a) : [];
    const kb = urls.reduce((t, u) => t + (u.indexOf('Imagery') > 0 ? LAYERS.hybrid.kb : LAYERS.topo.kb), 0);
    return { a, urls, mb: kb / 1024 };
  }
  const mb = n => (n >= 1024 ? (n / 1024).toFixed(1) + ' GB' : n >= 10 ? Math.round(n) + ' MB' : n.toFixed(1) + ' MB');

  // ---- Panel (Extras > Offline maps) ------------------------------------------------------------------------
  const box = $('offlineBox');
  if (!box) return; // an older cached page without this section
  box.innerHTML =
    '<p class="small">Save the base map for the area on screen so it shows with no signal. Your pins, public land and this page already work offline once the map has been opened with signal. Offline, Hybrid shows the aerial imagery; its road and place names need signal.</p>' +
    '<div class="off-row"><label><input type="checkbox" id="offL-topo" checked> Topo</label><label><input type="checkbox" id="offL-hybrid" checked> Hybrid</label>' +
    '<label>Detail <select id="offMax"><option value="15">Good</option><option value="16" selected>Most</option></select></label></div>' +
    '<p class="small" id="offPlan"></p>' +
    '<div class="off-row"><button class="btn primary" type="button" id="offSave">Save this area</button><button class="btn ghost" type="button" id="offCancel" hidden>Cancel</button></div>' +
    '<div class="off-prog" id="offProgWrap" hidden><div id="offProg"></div></div><p class="small" id="offStatus"></p>' +
    '<ul class="off-list" id="offList"></ul><p class="small" id="offStore"></p>' +
    '<button class="btn" type="button" id="offInstall" hidden>Install as an app</button><p class="small" id="offInstallNote"></p>';
  function paintPlan() {
    if (!canCache) { $('offPlan').textContent = 'This browser can’t save maps.'; $('offSave').disabled = true; return; }
    const p = plan();
    $('offPlan').textContent = !p.a.layers.length ? 'Pick Topo, Hybrid or both.' : p.urls.length > MAX_TILES ? 'Too big to save at once (' + p.urls.length.toLocaleString() + ' tiles). Zoom in, or pick less detail.'
      : 'About ' + p.urls.length.toLocaleString() + ' tiles, roughly ' + mb(p.mb) + ', for the area on screen, from a little farther out than now down to ' + (p.a.maxZ === 16 ? 'full' : 'good') + ' detail.';
    $('offSave').disabled = busy || !p.a.layers.length || p.urls.length > MAX_TILES;
  }
  async function paintStore() {
    if (!navigator.storage || !navigator.storage.estimate) { $('offStore').textContent = ''; return; }
    const est = await navigator.storage.estimate(), persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    $('offStore').textContent = 'This browser is using ' + mb((est.usage || 0) / 1048576) + ' of about ' + mb((est.quota || 0) / 1048576) + '. ' + (persisted ? 'Saved maps are kept until you delete them.' : 'The browser may clear saved maps if the phone runs low on space.');
  }
  function paintList() {
    $('offList').innerHTML = areas.length ? areas.map(a => '<li data-area="' + a.id + '"><span class="t">' + esc(a.name) + '<small>' + a.layers.map(l => LAYERS[l].name).join(' + ') + ' · ' + a.tiles.toLocaleString() + ' tiles · ' + mb(a.bytes / 1048576) + ' · ' + new Date(a.at).toLocaleDateString([], { month: 'short', day: 'numeric' }) + '</small></span>' +
      '<button class="btn ghost" type="button" data-show>Show</button><button class="btn ghost" type="button" data-del>Delete</button></li>').join('') : '<li class="empty">No saved areas yet.</li>';
  }
  function paintInstall() {
    const b = $('offInstall'); if (!b) return;
    b.hidden = !installEvt || standalone();
    $('offInstallNote').textContent = standalone() ? 'Running as an installed app.' : installEvt ? '' : 'To install: open the browser menu and choose Install app or Add to Home Screen.';
  }
  $('offInstall').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => null); installEvt = null; paintInstall(); });

  // ---- Saving -------------------------------------------------------------------------------------------------------
  let busy = false, cancel = false;
  async function saveArea() {
    const p = plan(); if (!p.urls.length || p.urls.length > MAX_TILES) return;
    busy = true; cancel = false; paintPlan();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => null);
    $('offCancel').hidden = false; $('offProgWrap').hidden = false; $('offStatus').textContent = 'Saving…';
    const cache = await caches.open(TILES), have = new Set((await cache.keys()).map(r => r.url));
    let done = 0, bytes = 0, missing = 0, failed = 0, i = 0;
    async function worker() {
      while (i < p.urls.length && !cancel) {
        const u = p.urls[i++];
        try {
          if (have.has(u)) { const r = await cache.match(u); if (r) bytes += +(r.headers.get('content-length') || 0) || 20000; }
          else {
            const res = await fetch(u, { mode: 'cors' });
            if (res.ok) { const blob = await res.clone().blob(); bytes += blob.size; await cache.put(u, res); }
            else if (res.status === 404) missing++; else failed++;
          }
        } catch (e) { failed++; }
        done++;
        if (done % 20 === 0 || done === p.urls.length) { $('offProg').style.width = (done / p.urls.length * 100) + '%'; $('offStatus').textContent = 'Saved ' + done.toLocaleString() + ' of ' + p.urls.length.toLocaleString() + ' tiles (' + mb(bytes / 1048576) + ')…'; }
      }
    }
    await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
    $('offCancel').hidden = true; $('offProgWrap').hidden = true; busy = false;
    if (cancel) { $('offStatus').textContent = 'Stopped. Tiles saved so far stay until you delete an area that covers them.'; paintPlan(); return; }
    const c = map.getCenter();
    const area = Object.assign({ id: 'a' + Date.now().toString(36), name: 'Near ' + c.lat.toFixed(3) + ', ' + c.lng.toFixed(3), tiles: p.urls.length - missing - failed, bytes, at: Date.now() }, p.a);
    areas.unshift(area); save(areas);
    $('offStatus').textContent = 'Saved ' + area.tiles.toLocaleString() + ' tiles (' + mb(bytes / 1048576) + ').' + (failed ? ' ' + failed + ' could not be saved (no signal?); save again to fill them in.' : '') + (missing ? ' Some Hybrid tiles don’t exist out here; Topo covers it.' : '');
    paintList(); paintPlan(); paintStore();
    toast('Offline map saved: ' + area.name);
  }
  $('offSave').addEventListener('click', saveArea);
  $('offCancel').addEventListener('click', () => { cancel = true; });
  box.addEventListener('change', e => { if (e.target.id === 'offMax' || /^offL-/.test(e.target.id)) paintPlan(); });

  // ---- Show and delete -----------------------------------------------------------------------------------------
  const SRC = 'offline-areas';
  function outline(a) {
    const [w, s, e, n] = a.bounds, data = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } };
    if (!map.getSource(SRC)) {
      map.addSource(SRC, { type: 'geojson', data });
      map.addLayer({ id: SRC, type: 'line', source: SRC, paint: { 'line-color': '#e2571c', 'line-width': 3, 'line-dasharray': [2, 1.5] } });
    } else map.getSource(SRC).setData(data);
    clearTimeout(outline.t); outline.t = setTimeout(() => { if (map.getSource(SRC)) map.getSource(SRC).setData({ type: 'FeatureCollection', features: [] }); }, 8000);
  }
  async function deleteArea(id) {
    const a = areas.find(x => x.id === id); if (!a) return;
    const keep = new Set(); areas.filter(x => x.id !== id).forEach(x => tileList(x).forEach(u => keep.add(u)));
    const cache = await caches.open(TILES); let n = 0;
    for (const u of tileList(a)) if (!keep.has(u)) { if (await cache.delete(u)) n++; }
    areas = areas.filter(x => x.id !== id); save(areas);
    paintList(); paintStore(); toast('Deleted ' + a.name + ' (' + n.toLocaleString() + ' tiles freed).');
  }
  $('offList').addEventListener('click', e => {
    const li = e.target.closest('[data-area]'); if (!li) return;
    const a = areas.find(x => x.id === li.dataset.area); if (!a) return;
    if (e.target.matches('[data-show]')) { const [w, s, ea, n] = a.bounds; map.fitBounds([[w, s], [ea, n]], { padding: 40, duration: 700 }); outline(a); }
    if (e.target.matches('[data-del]')) {
      if (e.target.dataset.armed) deleteArea(a.id);
      else { e.target.dataset.armed = '1'; e.target.textContent = 'Tap again to delete'; setTimeout(() => { if (e.target.isConnected) { delete e.target.dataset.armed; e.target.textContent = 'Delete'; } }, 4000); }
    }
  });

  let planTimer = 0;
  map.on('moveend', () => { clearTimeout(planTimer); planTimer = setTimeout(paintPlan, 300); });
  paintPlan(); paintList(); paintStore(); paintInstall();
  window.MHM.offline = { areas: () => areas.slice(), plan: () => { const p = plan(); return { tiles: p.urls.length, mb: +p.mb.toFixed(1), a: p.a }; }, save: saveArea, remove: deleteArea, tileList };
})();
