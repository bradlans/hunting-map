// Runs inside the hunting map when it's open in the Hunt Mode app: hands the map's pins and sync
// settings to the app, and shows pins marked from the watch until you keep or delete them.
(function () {
  'use strict';
  if (window.top !== window || window.__huntBridge || !window.HuntApp) return;
  window.__huntBridge = true;
  const SYNC = 'mhm.sync.v1', say = o => window.HuntApp.postMessage(JSON.stringify(o));
  let temps = [], markers = [], at = 0, last = '', card = null, keeping = null, trails = [], laterPins = false, laterTrails = false;

  window.HuntApp.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.k === 'temps') { temps = m.list || []; laterPins = false; draw(); }
    if (m.k === 'trails') { trails = m.list || []; laterTrails = false; drawTrails(); show(); }
    if (m.k === 'setup') {
      localStorage.setItem(SYNC, JSON.stringify({ repo: m.repo, token: m.token, last: 0, error: '' }));
      say({ k: 'setupDone' }); location.reload();
    }
  };

  function push() {
    const M = window.MHM; if (!M || !M.pins) return;
    const d = M.pins.data, shown = new Set(d.folders.filter(f => f.visible !== false).map(f => f.id)), types = new Map(d.types.map(t => [t.id, t]));
    const pins = d.pins.filter(p => shown.has(p.folder)).map(p => { const t = types.get(p.type) || {}; return { id: p.id, n: p.name || t.name || 'Pin', b: t.badge || '', c: t.color || '#ffaa00', lat: +p.lat, lng: +p.lng }; });
    let cfg = {}; try { cfg = JSON.parse(localStorage.getItem(SYNC)) || {}; } catch (e) { /* none saved */ }
    const o = { k: 'pins', pins, repo: cfg.repo || '', token: cfg.token || '', me: (d.me && d.me.name) || '' }, s = JSON.stringify(o);
    if (s !== last) { last = s; say(o); }
  }

  const css = document.createElement('style');
  css.textContent = '.hm-temp{width:30px;height:30px;border-radius:50%;background:#ffb300;border:3px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.6),0 0 14px rgba(255,179,0,.9);color:#1b1b1b;font:800 18px/24px system-ui;text-align:center;box-sizing:border-box;cursor:pointer}' +
    '.hm-card{position:fixed;left:12px;right:12px;bottom:96px;max-width:440px;margin:0 auto;z-index:60;background:#17221a;color:#f2f5ef;border:1px solid #3d5743;border-radius:16px;padding:14px 16px;box-shadow:0 10px 30px rgba(0,0,0,.5);font:15px/1.4 system-ui}' +
    '.hm-card b{display:block;font-size:17px}.hm-card p{margin:4px 0 12px;color:#c3cfc2}.hm-row{display:flex;gap:8px}.hm-row button{flex:1;min-height:46px;border-radius:12px;border:1px solid #4d6b54;background:transparent;color:#f2f5ef;font:600 15px system-ui}.hm-row .go{background:#ffb300;border-color:#ffb300;color:#1b1b1b}';

  function draw() {
    const M = window.MHM; if (!M || !M.map || !window.maplibregl) return;
    markers.forEach(m => m.remove());
    markers = temps.map((t, i) => {
      const el = document.createElement('div'); el.className = 'hm-temp'; el.textContent = '+';
      el.addEventListener('click', e => { e.stopPropagation(); at = i; open(true); });
      return new window.maplibregl.Marker({ element: el }).setLngLat([t.lng, t.lat]).addTo(M.map);
    });
    if (at >= temps.length) at = 0;
    show();
  }
  // One card at a time: pins first, then trails.
  function show() {
    if (temps.length && !laterPins) open(false); else if (trails.length && !laterTrails) openTrail(false); else close();
  }
  function drawTrails() {
    const M = window.MHM; if (!M || !M.map) return;
    const d = { type: 'FeatureCollection', features: trails.map(t => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: t.pts } })) };
    const s = M.map.getSource('hm-trails'); if (s) { s.setData(d); return; }
    M.onLoad(() => {
      if (M.map.getSource('hm-trails')) { drawTrails(); return; }
      M.map.addSource('hm-trails', { type: 'geojson', data: d });
      const layout = { 'line-join': 'round', 'line-cap': 'round' };
      M.map.addLayer({ id: 'hm-trails-casing', type: 'line', source: 'hm-trails', layout, paint: { 'line-color': 'rgba(0,0,0,.6)', 'line-width': 7 } });
      M.map.addLayer({ id: 'hm-trails', type: 'line', source: 'hm-trails', layout, paint: { 'line-color': '#ffb300', 'line-width': 4 } });
    });
  }
  function openTrail(review) {
    close(); card = document.createElement('div'); card.className = 'hm-card';
    const h = document.createElement('b'), p = document.createElement('p'), row = document.createElement('div'); row.className = 'hm-row';
    const t = trails[0], day = new Date(t.from).toLocaleDateString([], { month: 'short', day: 'numeric' });
    const clock = x => new Date(x).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const long = t.yards < 1000 ? t.yards + ' yd' : (t.yards / 1760).toFixed(1) + ' mi';
    h.textContent = 'Hunt trail, ' + day + (trails.length > 1 ? ' (1 of ' + trails.length + ')' : '');
    p.textContent = 'About ' + long + ', ' + clock(t.from) + ' to ' + clock(t.to) + '.' + (review ? '' : ' Not saved to your map yet.');
    if (!review) { button(row, 'Later', '', () => { laterTrails = true; close(); }); button(row, 'Review', 'go', () => openTrail(true)); }
    else {
      const M = window.MHM, b = t.pts.reduce((q, c) => q.extend(c), new window.maplibregl.LngLatBounds(t.pts[0], t.pts[0]));
      M.map.fitBounds(b, { padding: { top: 130, bottom: 260, left: 50, right: 70 }, maxZoom: 17 });
      button(row, 'Delete', '', x => { if (x.dataset.sure) { say({ k: 'dropTrail', id: t.id }); return; } x.dataset.sure = 1; x.textContent = 'Tap again'; });
      // Cancel in the editor leaves the trail waiting. The short wait lets the map store the line first.
      button(row, 'Keep', 'go', () => {
        close(); M.pins.saveMeasured('line', t.pts, () => setTimeout(() => say({ k: 'dropTrail', id: t.id }), 500), 'Hunt ' + day, 'Hunt trail, ' + day + ', ' + clock(t.from) + ' to ' + clock(t.to) + '.');
      });
    }
    card.append(h, p, row); document.body.appendChild(card);
  }
  function close() { if (card) card.remove(); card = null; }
  function button(row, label, cls, fn) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = cls; b.addEventListener('click', () => fn(b)); row.appendChild(b); }
  function open(review) {
    close(); card = document.createElement('div'); card.className = 'hm-card';
    const h = document.createElement('b'), p = document.createElement('p'), row = document.createElement('div'); row.className = 'hm-row';
    const t = temps[at];
    if (!review) {
      h.textContent = temps.length + (temps.length === 1 ? ' pin' : ' pins') + ' from your watch';
      p.textContent = 'Temporary until you keep them.';
      button(row, 'Later', '', () => { laterPins = true; show(); }); button(row, 'Review', 'go', () => open(true));
    } else {
      const M = window.MHM; M.map.flyTo({ center: [t.lng, t.lat], zoom: Math.max(M.map.getZoom(), 16) });
      h.textContent = 'Watch pin ' + (at + 1) + ' of ' + temps.length;
      p.textContent = t.note + ' GPS within about ' + Math.max(1, t.acc) + ' yd.';
      button(row, 'Delete', '', b => { if (b.dataset.sure) { say({ k: 'drop', id: t.id }); return; } b.dataset.sure = 1; b.textContent = 'Tap again'; });
      if (temps.length > 1) button(row, 'Next', '', () => { at = (at + 1) % temps.length; open(true); });
      button(row, 'Keep', 'go', () => {
        close(); keeping = { id: t.id, n: M.pins.data.pins.length };
        M.pins.openEditor(null, { lng: +t.lng.toFixed(6), lat: +t.lat.toFixed(6) });
        document.getElementById('pinNote').value = t.note;
      });
    }
    card.append(h, p, row); document.body.appendChild(card);
  }

  function ready() {
    if (!window.MHM || !window.MHM.pins) { setTimeout(ready, 300); return; }
    document.head.appendChild(css);
    push(); setInterval(push, 3000);
    say({ k: 'ready' });
    // The temporary pin goes away only once the map really holds the new one.
    new MutationObserver(() => {
      if (!keeping || !document.getElementById('editorWrap').hidden) return;
      const k = keeping; keeping = null; push();
      if (window.MHM.pins.data.pins.length > k.n) say({ k: 'drop', id: k.id }); else draw();
    }).observe(document.getElementById('editorWrap'), { attributes: true, attributeFilter: ['hidden'] });
  }
  // Backing out of saving a trail brings its card back.
  window.addEventListener('load', () => new MutationObserver(() => { if (document.getElementById('shapeWrap').hidden) setTimeout(() => { if (!card) show(); }, 1500); })
    .observe(document.getElementById('shapeWrap'), { attributes: true, attributeFilter: ['hidden'] }));
  if (document.readyState === 'complete') ready(); else window.addEventListener('load', ready);
})();
