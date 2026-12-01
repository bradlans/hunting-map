// Extras > Hunting simulator (beta). Loaded only when switched on (app.js); off() removes everything.
// Setup uses your own pins (stands, parking, bedding, food) and asks for anything missing; the land
// is real terrain (AWS Terrain Tiles, as Thermals uses) and real forecast wind and cloud (Open-Meteo).
// The deer engine is simengine.js; every deer-behavior number in it is a placeholder until research.
// The simulator runs its own clock (minute by minute), so the main time bar is hidden while it's on.

(function () {
  'use strict';
  const { map, esc, $, toast } = window.MHM;
  const VER = (document.currentScript && document.currentScript.src.split('?')[1]) || '';
  const KEY = 'mhm.sim.v1';
  const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
  const D2R = Math.PI / 180, YD = 1.0936;
  const prefs = (() => { try { return Object.assign({ sit: 240, weapon: 'bow' }, JSON.parse(localStorage.getItem(KEY))); } catch (e) { return { sit: 240, weapon: 'bow' }; } })();
  const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(Object.assign({}, prefs, { on: on }))); } catch (e) { /* storage blocked */ } };
  let on = false, SE = null;

  // ---- Styles (only while the simulator is loaded) ----------------------------------------------------
  const css = document.createElement('style');
  css.textContent = `
.sim-panel { position: absolute; z-index: 6; background: var(--bg); color: var(--fg); box-shadow: var(--shadow); display: flex; flex-direction: column; overflow: hidden;
  top: calc(64px + env(safe-area-inset-top, 0px)); left: 10px; bottom: 30px; width: 340px; border-radius: 12px; }
@media (max-width: 799px) { .sim-panel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 58%; border-radius: 16px 16px 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); } }
.sim-panel header { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px 14px; border-bottom: 1px solid var(--line); }
.sim-panel header b { flex: 1; font: 600 16px/1.1 var(--f-display); text-transform: uppercase; letter-spacing: .03em; }
.sim-panel header .beta { font: 600 10px/1 var(--f-body); background: var(--blaze); color: var(--blaze-ink); border-radius: 6px; padding: 3px 5px; }
.sim-panel .x { border: 0; background: none; color: var(--muted); font-size: 22px; cursor: pointer; padding: 0 4px; }
.sim-tabs { display: flex; gap: 4px; padding: 8px 12px 0; flex-wrap: wrap; }
.sim-tabs button { border: 1px solid var(--line); background: var(--bg); color: var(--fg); border-radius: 999px; padding: 6px 10px; font: 600 12.5px/1 var(--f-body); cursor: pointer; }
.sim-tabs button[aria-current="true"] { background: var(--blaze); border-color: var(--blaze); color: var(--blaze-ink); }
.sim-body { overflow: auto; padding: 8px 14px 14px; font-size: 13.5px; }
.sim-q { border-top: 1px solid var(--line); padding: 9px 0; }
.sim-q:first-child { border-top: 0; }
.sim-q h4 { margin: 0 0 6px; font-size: 13.5px; display: flex; gap: 6px; align-items: center; }
.sim-q h4 i { font-style: normal; display: inline-grid; place-items: center; width: 19px; height: 19px; border-radius: 50%; background: var(--chip); font-size: 11px; flex: none; }
.sim-q.done h4 i { background: #2e7d32; color: #fff; }
.sim-q.locked { opacity: .45; pointer-events: none; }
.sim-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.sim-row .btn { padding: 6px 9px; font-size: 12.5px; }
.sim-row .btn.on { background: var(--blaze); border-color: var(--blaze); color: var(--blaze-ink); }
.sim-body .small { font-size: 12px; color: var(--muted); margin: 5px 0 0; }
.sim-body .chosen { font-size: 12.5px; margin-top: 5px; } .sim-body .chosen b { color: var(--blaze); }
.sim-body label.f { display: grid; gap: 2px; font-size: 11.5px; color: var(--muted); }
.sim-body input, .sim-body select { font: 13.5px var(--f-body); color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 5px 7px; }
.sim-body input[type="range"] { padding: 0; accent-color: var(--blaze); width: 100%; }
.sim-go { width: 100%; margin-top: 8px; padding: 10px; font-size: 14px; background: var(--blaze) !important; border-color: var(--blaze) !important; color: var(--blaze-ink) !important; }
.sim-go:disabled { opacity: .45; }
.sim-grade { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 10px; border: 1px solid var(--line); margin-top: 6px; }
.sim-grade .g { font: 800 28px/1 var(--f-body); width: 48px; height: 48px; border-radius: 10px; display: grid; place-items: center; color: #fff; flex: none; }
.sim-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 8px 0; }
.sim-cards div { border: 1px solid var(--line); border-radius: 9px; padding: 6px 8px; font-size: 11.5px; color: var(--muted); }
.sim-cards b { display: block; font-size: 16px; color: var(--fg); }
.sim-notes { margin: 6px 0 0; padding-left: 17px; } .sim-notes li { margin: 3px 0; }
.sim-notes .bad { color: #c62828; } .sim-notes .warn { color: #b26a00; } .sim-notes .good { color: #2e7d32; }
.sim-log { max-height: 190px; overflow: auto; font-size: 12px; border: 1px solid var(--line); border-radius: 8px; padding: 5px 7px; margin-top: 8px; }
.sim-log div { padding: 2px 0; border-bottom: 1px dashed var(--line); } .sim-log div:last-child { border: 0; }
.sim-log .t { color: var(--muted); margin-right: 5px; font-variant-numeric: tabular-nums; }
.sim-log .sim-ev-enc { color: #2e7d32; font-weight: 600; } .sim-log .sim-ev-bust { color: #c62828; }
.sim-bars { margin-top: 6px; } .sim-bar { display: grid; grid-template-columns: 92px 1fr 40px; gap: 6px; align-items: center; font-size: 12px; margin: 3px 0; }
.sim-bar .tr { height: 11px; background: var(--chip); border-radius: 6px; overflow: hidden; } .sim-bar .fl { height: 100%; background: var(--blaze); } .sim-bar .fl.b { background: #6d4c41; }
.sim-prog { height: 5px; background: var(--chip); border-radius: 3px; overflow: hidden; margin-top: 6px; } .sim-prog div { height: 100%; width: 0; background: var(--blaze); }
.sim-ph { display: inline-block; font: 600 10px/1 var(--f-body); background: #7b5ea7; color: #fff; border-radius: 5px; padding: 3px 5px; vertical-align: 1px; }
.sim-clock { position: absolute; z-index: 4; left: 50%; transform: translateX(-50%); bottom: calc(14px + env(safe-area-inset-bottom, 0px)); display: flex; gap: 6px; pointer-events: none; }
.sim-clock span { background: rgba(20,24,22,.85); color: #fff; border-radius: 8px; padding: 5px 9px; font: 600 12.5px/1.2 var(--f-body); white-space: nowrap; }
.sim-clock .c { font-size: 15px; font-variant-numeric: tabular-nums; }
@media (max-width: 799px) { .sim-clock { bottom: calc(58% + 8px); } }
body.sim-on .timebar { display: none; }
body.sim-on .maplibregl-ctrl-bottom-right, body.sim-on .maplibregl-ctrl-bottom-left { bottom: env(safe-area-inset-bottom, 0px); }
#simEnc[hidden] { display: none; }
#simEnc { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; background: rgba(8,10,9,.72); overflow: hidden; }
#simEnc .rings { position: absolute; width: 180vmax; height: 180vmax; border-radius: 50%; background: repeating-conic-gradient(from 0deg, rgba(226,87,28,.9) 0 9deg, rgba(255,236,190,.9) 9deg 18deg);
  -webkit-mask: radial-gradient(circle, transparent 0 18vmin, #000 19vmin 60vmax, transparent 61vmax); mask: radial-gradient(circle, transparent 0 18vmin, #000 19vmin 60vmax, transparent 61vmax); animation: simSpin 2.4s linear infinite, simRings .9s ease-out both; opacity: .5; }
#simEnc .flash { position: absolute; inset: 0; background: #fff; animation: simFlash .45s ease-out both; pointer-events: none; }
#simEnc .ecard { position: relative; width: min(360px, calc(100vw - 32px)); background: var(--bg); color: var(--fg); border-radius: 18px; box-shadow: 0 18px 60px rgba(0,0,0,.5); padding: 16px; text-align: center; border: 4px solid var(--blaze); animation: simSpiral 1.15s cubic-bezier(.2,.85,.25,1) both; }
#simEnc .ecard.doe { border-color: #b08a5a; }
#simEnc .ex { position: absolute; top: 6px; right: 8px; width: 34px; height: 34px; border: 0; border-radius: 50%; background: var(--chip); color: var(--fg); font: 700 20px/1 var(--f-body); cursor: pointer; }
#simEnc .who { font: 900 28px/1 var(--f-display); letter-spacing: .04em; text-transform: uppercase; color: var(--blaze); margin: 4px 0 2px; }
#simEnc .ecard.doe .who { color: #9b7444; }
#simEnc .sub { color: var(--muted); font-size: 13px; }
#simEnc svg { width: 210px; height: 140px; display: block; margin: 6px auto; }
#simEnc dl { display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; text-align: left; font-size: 13px; margin: 8px 0; }
#simEnc dt { color: var(--muted); } #simEnc dd { margin: 0; }
@keyframes simSpin { to { transform: rotate(360deg); } }
@keyframes simRings { from { transform: scale(.2); opacity: 0; } to { opacity: .5; } }
@keyframes simFlash { from { opacity: .85; } to { opacity: 0; } }
@keyframes simSpiral { 0% { transform: rotate(-1080deg) scale(.04); opacity: 0; } 55% { opacity: 1; } 85% { transform: rotate(12deg) scale(1.05); } 100% { transform: none; } }
@media (prefers-reduced-motion: reduce) { #simEnc .rings, #simEnc .ecard, #simEnc .flash { animation: none; } }`;
  document.head.appendChild(css);

  const panel = document.createElement('aside');
  panel.className = 'sim-panel'; panel.hidden = true; panel.setAttribute('aria-label', 'Hunting simulator');
  panel.innerHTML = '<header><b>Hunting simulator</b><span class="beta">BETA</span><button type="button" class="x" id="simClose" aria-label="Close the simulator">&times;</button></header><div class="sim-tabs" id="simTabs"></div><div class="sim-body" id="simBody"></div>';
  document.body.appendChild(panel);
  const clockEl = document.createElement('div'); clockEl.className = 'sim-clock'; clockEl.hidden = true; document.body.appendChild(clockEl);
  const encEl = document.createElement('div'); encEl.id = 'simEnc'; encEl.hidden = true; document.body.appendChild(encEl);

  // ---- State ------------------------------------------------------------------------------------------------
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const S = { stand: null, park: null, routeMode: null, drawLL: [], date: today(), arrival: null, sit: prefs.sit, weapon: prefs.weapon,
    bedTaps: [], foodTaps: [], world: null, hourly: null, wxErr: '', manual: { dir: 270, mph: 6, cloud: 30 }, tab: 'setup', seed: 7, route: null, loading: false, report: null };
  let pick = null; // 'stand' | 'park' | 'route' | 'bed' | 'food'
  const fmt = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return (h % 12 || 12) + ':' + pad(m % 60) + (h < 12 ? ' AM' : ' PM'); };
  const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = d => COMPASS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
  const meters = (a, b) => { const x = (b.lng - a.lng) * Math.cos((a.lat + b.lat) / 2 * D2R) * 111320, y = (b.lat - a.lat) * 110540; return Math.hypot(x, y); };

  // ---- Your pins --------------------------------------------------------------------------------------------
  const pdata = () => (window.MHM.pins && window.MHM.pins.data) || { pins: [], types: [] };
  const typeName = p => ((pdata().types.find(t => t.id === p.type) || {}).name || '');
  const isStand = p => (window.MHM.pins.coneFor ? window.MHM.pins.coneFor(p) : /stand|blind/i.test(typeName(p)));
  const isPark = p => p.type === 'parking' || /park/i.test(typeName(p));
  const isBed = p => p.type === 'bed' || /bed/i.test(typeName(p));
  const FOOD = /food|plot|field|corn|clover|bean|soy|apple|acorn|oak|crop|alfalfa|brassica|turnip|orchard|wheat|rye|ag\b/i;
  const isFood = p => FOOD.test(typeName(p)) || FOOD.test(p.name || '');
  const label = p => p.name || typeName(p) || 'Pin';
  const pinsNear = (test, c, m) => pdata().pins.filter(p => test(p) && meters(c, p) <= m).sort((a, b) => meters(c, a) - meters(c, b));
  function bedsAndFoods() {
    if (!S.stand) return { beds: [], foods: [] };
    const beds = pinsNear(isBed, S.stand, 1500).slice(0, 6).map(p => ({ lng: p.lng, lat: p.lat, name: label(p) })).concat(S.bedTaps);
    const foods = pinsNear(isFood, S.stand, 1500).slice(0, 6).map(p => ({ lng: p.lng, lat: p.lat, name: label(p) })).concat(S.foodTaps);
    return { beds, foods };
  }

  // ---- Map layers ------------------------------------------------------------------------------------------------
  const EMPTY = { type: 'FeatureCollection', features: [] };
  let heatCv = null, plumeCv = null;
  function ensureLayers() {
    if (map.getSource('sim-pts')) return;
    ['sim-pts', 'sim-route', 'sim-deer', 'sim-hunter', 'sim-ring', 'sim-veil'].forEach(id => map.addSource(id, { type: 'geojson', data: EMPTY }));
    map.addLayer({ id: 'sim-veil', type: 'fill', source: 'sim-veil', paint: { 'fill-color': '#0b0f0d', 'fill-opacity': 0.5 } });
    map.addLayer({ id: 'sim-route', type: 'line', source: 'sim-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7b1fa2', 'line-width': 4, 'line-dasharray': [2, 1.5] } });
    map.addLayer({ id: 'sim-ring', type: 'line', source: 'sim-ring', paint: { 'line-color': '#2e7d32', 'line-width': 2, 'line-dasharray': [2, 2] } });
    map.addLayer({ id: 'sim-pts', type: 'circle', source: 'sim-pts', paint: { 'circle-radius': 8, 'circle-color': ['match', ['get', 'k'], 'bed', '#6a4c93', 'food', '#c9a227', 'stand', '#2e7d32', 'park', '#1565c0', '#555'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'sim-pts-label', type: 'symbol', source: 'sim-pts', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': 11.5, 'text-offset': [0, 1.2], 'text-anchor': 'top' }, paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.4 } });
    map.addLayer({ id: 'sim-hunter', type: 'circle', source: 'sim-hunter', paint: { 'circle-radius': 7, 'circle-color': '#e2571c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'sim-deer', type: 'circle', source: 'sim-deer', paint: {
      'circle-radius': ['case', ['==', ['get', 'k'], 'buck'], 7, ['+', 4.5, ['*', 0.7, ['get', 's']]]],
      'circle-color': ['case', ['==', ['get', 'k'], 'buck'], '#5d3a1a', '#c29a5b'],
      'circle-stroke-color': ['case', ['==', ['get', 'b'], 1], '#e53935', '#ffffff'], 'circle-stroke-width': ['case', ['==', ['get', 'b'], 1], 3, 1.5] } });
  }
  // The scent and deer-traffic overlays are images placed on the map (an image source), not a live
  // canvas texture: some phones draw canvas textures as a black screen (seen with Thermals).
  let gridCoords = null;
  const imgBusy = {}, imgNext = {}, lastData = {};
  function gridLayers() {
    const w = S.world; if (!w) return;
    gridCoords = [w.toLngLat(0, 0), w.toLngLat(w.W, 0), w.toLngLat(w.W, w.H), w.toLngLat(0, w.H)];
    ['sim-heat', 'sim-plume'].forEach(id => { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); imgBusy[id] = false; imgNext[id] = null; lastData[id] = undefined; });
    heatCv = document.createElement('canvas'); plumeCv = document.createElement('canvas');
    heatCv.width = plumeCv.width = w.W; heatCv.height = plumeCv.height = w.H;
  }
  function setImage(id, url) {
    if (!gridCoords) return;
    if (imgBusy[id]) { imgNext[id] = url; return; }
    imgBusy[id] = true;
    const done = () => { map.off('sourcedata', onData); clearTimeout(tm); imgBusy[id] = false; const n = imgNext[id]; imgNext[id] = null; if (n && on) setImage(id, n); };
    const onData = e => { if (e.sourceId === id && map.getSource(id) && map.isSourceLoaded(id)) done(); };
    const tm = setTimeout(done, 2500);
    map.on('sourcedata', onData);
    const src = map.getSource(id);
    if (src) src.updateImage({ url, coordinates: gridCoords });
    else {
      map.addSource(id, { type: 'image', url, coordinates: gridCoords });
      const before = map.getLayer('sim-veil') ? 'sim-veil' : undefined;
      // Heat first, so the plume draws on top of it.
      const beforeId = id === 'sim-heat' && map.getLayer('sim-plume') ? 'sim-plume' : before;
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, beforeId);
    }
  }
  function paintGrid(id, cv, data, rgb, alphaK, cut) {
    if (!cv || lastData[id] === data) return; // the same scent grid again (plumes are cached per hour)
    lastData[id] = data;
    const g = cv.getContext('2d'), img = g.createImageData(cv.width, cv.height), d = img.data;
    if (data) {
      let mx = 0; if (alphaK === 'heat') for (let i = 0; i < data.length; i++) mx = Math.max(mx, data[i]);
      for (let i = 0; i < data.length; i++) {
        const v = alphaK === 'heat' ? (mx ? Math.min(1, Math.sqrt(data[i] / mx) * 1.3) : 0) : data[i];
        if (v > cut) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = Math.round(Math.min(0.75, v * 0.8) * 255); }
      }
    }
    g.putImageData(img, 0, 0);
    setImage(id, cv.toDataURL('image/png'));
  }
  const showHeat = h => paintGrid('sim-heat', heatCv, h, [40, 90, 220], 'heat', 0.02);
  const showPlume = p => paintGrid('sim-plume', plumeCv, p, [255, 110, 20], 'plume', 0.04);
  function circle(lng, lat, m, n) { const pts = []; for (let i = 0; i <= (n || 48); i++) { const a = i / (n || 48) * 2 * Math.PI; pts.push([lng + Math.sin(a) * m / (111320 * Math.cos(lat * D2R)), lat + Math.cos(a) * m / 110540]); } return pts; }
  function drawPts() {
    if (!map.getSource('sim-pts')) return;
    const f = [], add = (p, k, name) => f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { k, name } });
    if (S.stand && S.stand.custom) add(S.stand, 'stand', S.stand.name);
    if (S.park && S.park.custom) add(S.park, 'park', S.park.name);
    S.bedTaps.forEach(p => add(p, 'bed', p.name)); S.foodTaps.forEach(p => add(p, 'food', p.name));
    map.getSource('sim-pts').setData({ type: 'FeatureCollection', features: f });
    const routeLL = S.route && S.world ? S.route.map(c => S.world.toLngLat(c[0], c[1])) : S.drawLL.length ? [[S.park.lng, S.park.lat]].concat(S.drawLL) : null;
    map.getSource('sim-route').setData(routeLL && routeLL.length > 1 ? { type: 'Feature', geometry: { type: 'LineString', coordinates: routeLL }, properties: {} } : EMPTY);
  }
  // Keep the hunt in the part of the map the panel doesn't cover.
  function viewPad() {
    const phone = window.innerWidth < 800, h = panel.getBoundingClientRect().height;
    // Leave at least ~140 px of map between the top bar and the sheet, or fitBounds can't fit anything.
    return phone ? { top: 110, bottom: Math.max(0, Math.min(h + 12, window.innerHeight - 110 - 140)), left: 16, right: 56 } : { top: 80, bottom: 40, left: Math.min(370, Math.max(0, window.innerWidth - 300)), right: 70 };
  }
  function frameLand() {
    const w = S.world; if (!w) return;
    const a = w.toLngLat(0, 0), b = w.toLngLat(w.W, w.H);
    try { map.fitBounds([[a[0], b[1]], [b[0], a[1]]], { padding: viewPad(), duration: 600, maxZoom: 16 }); } catch (e) { /* tiny screens */ }
  }
  function frameStand() {
    const w = S.world; if (!w) return;
    try { map.easeTo({ center: w.toLngLat(w.stand.x + 0.5, w.stand.y + 0.5), zoom: 16, padding: viewPad(), duration: 600 }); } catch (e) { /* tiny screens */ }
  }
  function removeLayers() {
    ['sim-deer', 'sim-hunter', 'sim-pts-label', 'sim-pts', 'sim-ring', 'sim-route', 'sim-veil', 'sim-plume', 'sim-heat'].forEach(id => { if (map.getLayer(id)) map.removeLayer(id); });
    ['sim-deer', 'sim-hunter', 'sim-pts', 'sim-ring', 'sim-route', 'sim-veil', 'sim-plume', 'sim-heat'].forEach(id => { if (map.getSource(id)) map.removeSource(id); });
  }

  // ---- Map taps while picking ---------------------------------------------------------------------------------
  window.MHM.simClick = e => {
    if (!on || !pick) return false;
    const ll = { lng: +e.lngLat.lng.toFixed(6), lat: +e.lngLat.lat.toFixed(6) };
    // A tap on one of your pins picks that pin.
    const hit = map.getLayer('pins') ? map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 30], [e.point.x + 14, e.point.y + 6]], { layers: ['pins'] })[0] : null;
    const pin = hit && pdata().pins.find(p => p.id === hit.properties.id);
    if (pick === 'stand') { S.stand = pin ? Object.assign({}, pin, { name: label(pin) }) : Object.assign({ name: 'My spot', custom: true }, ll); resetLand(); pick = null; }
    else if (pick === 'park') { S.park = pin ? Object.assign({}, pin, { name: label(pin) }) : Object.assign({ name: 'My parking', custom: true }, ll); resetLand(); pick = null; }
    else if (pick === 'route') { S.drawLL.push([ll.lng, ll.lat]); }
    else if (pick === 'bed') { S.bedTaps.push(Object.assign({ name: 'Bedding ' + (S.bedTaps.length + 1) }, ll)); resetLand(); }
    else if (pick === 'food') { S.foodTaps.push(Object.assign({ name: 'Food ' + (S.foodTaps.length + 1) }, ll)); resetLand(); }
    drawPts(); render();
    return true;
  };
  function resetLand() { stopAnim(); S.world = null; S.route = null; S.report = null; if (S.tab !== 'setup') S.tab = 'setup'; showHeat(null); showPlume(null); }
  const setPick = p => { pick = pick === p ? null : p; if (pick) window.MHM.setPanel(false); render(); };

  // ---- Weather and sun ----------------------------------------------------------------------------------------
  const sunNow = () => { const c = S.stand || map.getCenter(); return SE.sunTimes(S.date, c.lat, c.lng); };
  const isAm = () => toMin(S.arrival) < 12 * 60;
  function defaultArrival() { const s = sunNow(); const m = Math.round((s.rise - 45) / 5) * 5; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  async function fetchWeather() {
    S.hourly = null; S.wxErr = '';
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + S.stand.lat.toFixed(3) + '&longitude=' + S.stand.lng.toFixed(3) +
      '&hourly=wind_speed_10m,wind_direction_10m,cloud_cover&wind_speed_unit=mph&timezone=auto&start_date=' + S.date + '&end_date=' + S.date;
    try {
      const res = await fetch(url); if (!res.ok) throw new Error('answered ' + res.status);
      const H = (await res.json()).hourly;
      S.hourly = H.time.map((t, i) => ({ dir: H.wind_direction_10m[i], mph: H.wind_speed_10m[i], cloud: H.cloud_cover[i] }));
      if (S.hourly.some(h => h.dir == null)) throw new Error('no forecast for that date');
    } catch (err) { S.hourly = null; S.wxErr = 'No forecast for ' + S.date + ' (Open-Meteo covers about 2 weeks ahead). Set the weather yourself below.'; }
  }
  function wxFn() {
    if (S.hourly) { const h = S.hourly; return t => h[Math.max(0, Math.min(23, Math.floor(((t % 1440) + 1440) % 1440 / 60)))]; }
    const m = { dir: S.manual.dir, mph: S.manual.mph, cloud: S.manual.cloud }; return () => m;
  }

  // ---- Building the land -------------------------------------------------------------------------------------
  async function loadTerrain(lng0, lat0, lng1, lat1) {
    const z = 14, n = Math.pow(2, z);
    const X = lng => (lng + 180) / 360 * n * 256, Y = lat => { const s = Math.sin(lat * D2R); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n * 256; };
    const tx0 = Math.floor(X(lng0) / 256), tx1 = Math.floor(X(lng1) / 256), ty0 = Math.floor(Y(lat0) / 256), ty1 = Math.floor(Y(lat1) / 256);
    const tiles = new Map();
    await Promise.all([].concat(...Array.from({ length: tx1 - tx0 + 1 }, (_, i) => Array.from({ length: ty1 - ty0 + 1 }, (_, j) => [tx0 + i, ty0 + j]))).map(async ([x, y]) => {
      const res = await fetch(DEM + z + '/' + x + '/' + y + '.png'); if (!res.ok) throw new Error('terrain ' + res.status);
      const bmp = await createImageBitmap(await res.blob()), c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); if (bmp.close) bmp.close();
      const px = g.getImageData(0, 0, 256, 256).data, e = new Float32Array(65536);
      for (let i = 0, k = 0; k < 65536; i += 4, k++) e[k] = px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;
      tiles.set(x + '/' + y, e);
    }));
    const at = (gx, gy) => { const t = tiles.get(Math.floor(gx / 256) + '/' + Math.floor(gy / 256)); if (!t) return 0; return t[(Math.floor(gy) & 255) * 256 + (Math.floor(gx) & 255)]; };
    return (lng, lat) => { const gx = X(lng) - 0.5, gy = Y(lat) - 0.5, ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
      return at(ix, iy) * (1 - fx) * (1 - fy) + at(ix + 1, iy) * fx * (1 - fy) + at(ix, iy + 1) * (1 - fx) * fy + at(ix + 1, iy + 1) * fx * fy; };
  }
  async function buildLand() {
    S.loading = true; render();
    try {
      const bf = bedsAndFoods(), parks = pdata().pins.filter(isPark).map(p => ({ lng: p.lng, lat: p.lat, name: label(p) }));
      if (S.park.custom || !parks.some(p => p.lng === S.park.lng && p.lat === S.park.lat)) parks.push({ lng: S.park.lng, lat: S.park.lat, name: S.park.name });
      // The area: everything in the hunt plus a margin, at least 1.6 km across, at most 3.2 km.
      const c = S.stand, mPerLng = 111320 * Math.cos(c.lat * D2R), mPerLat = 110540;
      const pts = [S.stand, S.park].concat(bf.beds, bf.foods).filter(p => meters(c, p) <= 1500);
      let minX = -800, maxX = 800, minY = -800, maxY = 800;
      pts.forEach(p => { const x = (p.lng - c.lng) * mPerLng, y = (c.lat - p.lat) * mPerLat; minX = Math.min(minX, x - 300); maxX = Math.max(maxX, x + 300); minY = Math.min(minY, y - 300); maxY = Math.max(maxY, y + 300); });
      minX = Math.max(minX, -1600); maxX = Math.min(maxX, 1600); minY = Math.max(minY, -1600); maxY = Math.min(maxY, 1600);
      const W = Math.ceil((maxX - minX) / SE.CELL), H = Math.ceil((maxY - minY) / SE.CELL);
      const lng0 = c.lng + minX / mPerLng, lat0 = c.lat - minY / mPerLat, lng1 = c.lng + maxX / mPerLng, lat1 = c.lat - maxY / mPerLat;
      const [sample] = await Promise.all([loadTerrain(lng0, lat0, lng1, lat1), fetchWeather()]);
      const elev = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) elev[y * W + x] = sample(lng0 + (x + 0.5) * SE.CELL / mPerLng, lat0 - (y + 0.5) * SE.CELL / mPerLat);
      const inside = p => { const x = (p.lng - lng0) * mPerLng, y = (lat0 - p.lat) * mPerLat; return x > 12 && y > 12 && x < W * 12 - 12 && y < H * 12 - 12; };
      const w = SE.makeWorld({ lng0, lat0, W, H, elev, beds: bf.beds.filter(inside), foods: bf.foods.filter(inside), parks: parks.filter(inside) });
      if (!w.beds.length || !w.foods.length) throw new Error('Bedding and food need to be within about a mile of the stand.');
      const st = w.toCell(S.stand.lng, S.stand.lat), pk = w.toCell(S.park.lng, S.park.lat);
      w.stand = { x: Math.round(st[0]), y: Math.round(st[1]) }; w.park = { x: Math.round(pk[0]), y: Math.round(pk[1]) };
      if (S.routeMode === 'draw' && S.drawLL.length) {
        const ptsC = [[w.park.x + 0.5, w.park.y + 0.5]].concat(S.drawLL.map(p => w.toCell(p[0], p[1]))).concat([[w.stand.x + 0.5, w.stand.y + 0.5]]), dense = [];
        for (let i = 1; i < ptsC.length; i++) { const n = Math.max(1, Math.ceil(Math.hypot(ptsC[i][0] - ptsC[i - 1][0], ptsC[i][1] - ptsC[i - 1][1]))); for (let k = 0; k < n; k++) dense.push([ptsC[i - 1][0] + (ptsC[i][0] - ptsC[i - 1][0]) * k / n, ptsC[i - 1][1] + (ptsC[i][1] - ptsC[i - 1][1]) * k / n]); }
        dense.push(ptsC[ptsC.length - 1]); S.route = dense;
      } else S.route = SE.hunterRoute(w, w.park.x, w.park.y, w.stand.x, w.stand.y);
      S.world = w; S.tab = 'check';
      gridLayers(); drawPts(); runCheck(); frameLand();
    } catch (err) {
      console.warn('Simulator:', err);
      toast(err.message && err.message.indexOf('Bedding') === 0 ? err.message : 'Could not load the land for the simulator. Check your connection.');
    } finally { S.loading = false; render(); }
  }
  const baseOpts = extra => Object.assign({ am: isAm(), sun: sunNow(), rut: SE.rutPhase(S.date), arrival: toMin(S.arrival), sit: S.sit, stand: S.world.stand, route: S.route, wx: wxFn(), seed: S.seed, range: (S.weapon === 'bow' ? 35 : 150) / YD / SE.CELL }, extra || {});

  // ---- Check: scent and entry -------------------------------------------------------------------------------
  let slots = [];
  function runCheck() {
    const w = S.world, sun = sunNow(), am = isAm(), wx = wxFn(), arr = toMin(S.arrival), bedR = w.P.bedRadiusM / SE.CELL;
    slots = []; const all = new Float32Array(w.N); let overBed = 0; const hitBeds = new Set();
    for (let t = arr; t <= arr + S.sit; t += 15) {
      const wv = wx(t), ts = SE.thermalSign(t, sun, wv.cloud, am), pl = SE.plume(w, w.stand.x, w.stand.y, wv, ts);
      slots.push({ t, w: wv, ts, pl });
      for (let i = 0; i < w.N; i++) if (pl[i] > all[i]) all[i] = pl[i];
      let hit = false;
      w.beds.forEach((b, bi) => { let c = 0; for (let y = Math.max(0, Math.floor(b.y - bedR)); y <= Math.min(w.H - 1, b.y + bedR); y++) for (let x = Math.max(0, Math.floor(b.x - bedR)); x <= Math.min(w.W - 1, b.x + bedR); x++) if (Math.hypot(x - b.x, y - b.y) <= bedR && pl[y * w.W + x] > 0.2) c++; if (c > 3) { hit = true; hitBeds.add(b.name); } });
      if (hit) overBed++;
    }
    const heat = SE.corridorHeat(w, baseOpts(), 24); let hmax = 0; for (let i = 0; i < w.N; i++) hmax = Math.max(hmax, heat[i]);
    let cross = 0, inside = false, minBed = 1e9;
    S.route.forEach(p => { const i = Math.min(w.H - 1, Math.max(0, Math.floor(p[1]))) * w.W + Math.min(w.W - 1, Math.max(0, Math.floor(p[0]))), hot = heat[i] > hmax * 0.18; if (hot && !inside) cross++; inside = hot; w.beds.forEach(b => { minBed = Math.min(minBed, Math.max(0, Math.hypot(p[0] - b.x, p[1] - b.y) - bedR)); }); });
    const walkYd = Math.round(SE.pathLen(S.route) * SE.CELL * YD), walkMin = Math.round(SE.pathLen(S.route) * SE.CELL / w.P.walkMpm), start = arr - walkMin;
    let score = 100; const notes = [], pct = Math.round(overBed / slots.length * 100);
    if (pct) { score -= Math.min(40, pct * 0.6); notes.push(['bad', 'Your scent reaches bedding ' + pct + '% of your sit (' + [...hitBeds].join(', ') + ').']); } else notes.push(['good', 'Your scent stays off the bedding for the whole sit.']);
    if (cross) { score -= Math.min(30, cross * 9); notes.push([cross > 2 ? 'bad' : 'warn', 'Your walk in crosses ' + cross + ' deer travel route' + (cross > 1 ? 's' : '') + ' (blue).']); } else notes.push(['good', 'Your walk in stays off the main deer travel routes.']);
    const bedYd = Math.round(minBed * SE.CELL * YD);
    if (bedYd < 110) { score -= 20; notes.push(['bad', 'You pass within ' + bedYd + ' yd of bedding on the way in.']); } else notes.push(['good', 'Closest you walk to bedding: ' + bedYd + ' yd.']);
    if (am && start > sun.rise - 60) { score -= 12; notes.push(['warn', 'You leave the truck at ' + fmt(start) + ', while deer are still heading to bed. Earlier is quieter.']); }
    if (!am && arr + S.sit < sun.set + 20) notes.push(['warn', 'You leave before the last half hour of light.']);
    const up = slots.find(s => s.ts > 0), dn = slots.find(s => s.ts < 0);
    if (!up && !dn) notes.push(['', 'Heavy cloud: thermals stay weak all sit, so the wind decides where your scent goes.']);
    else notes.push(['', am ? (up ? 'Thermals turn uphill about ' + fmt(up.t) + '; before that they drain downhill.' : 'Thermals drain downhill all sit.') : (dn ? 'Thermals turn downhill about ' + fmt(dn.t) + '.' : 'Thermals rise uphill all sit.')]);
    score = Math.round(Math.max(0, Math.min(100, score)));
    S.report = { score, notes, pct, walkYd, start };
    showHeat(heat); showPlume(all);
  }

  // ---- Watch and Hunt -------------------------------------------------------------------------------------------
  let anim = null;
  function stopAnim() { if (anim && anim.timer) clearInterval(anim.timer); if (anim) anim.timer = null; clockEl.hidden = true; }
  function startAnim(game) {
    stopAnim();
    const w = S.world, res = SE.simulate(w, baseOpts({ record: true }));
    anim = { res, i: 0, timer: null, speed: anim ? anim.speed : 2, game, log: [] };
    showPlume(null); showHeat(game ? null : SE.corridorHeat(w, baseOpts(), 16));
    const st = w.toLngLat(w.stand.x + 0.5, w.stand.y + 0.5), sightM = 160 / YD;
    map.getSource('sim-ring').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: circle(st[0], st[1], (S.weapon === 'bow' ? 35 : 150) / YD) }, properties: {} });
    map.getSource('sim-veil').setData(game ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[w.toLngLat(0, 0), w.toLngLat(w.W, 0), w.toLngLat(w.W, w.H), w.toLngLat(0, w.H), w.toLngLat(0, 0)], circle(st[0], st[1], sightM).reverse()] } } : EMPTY);
    anim.timer = setInterval(tick, 70);
    render();
  }
  function describe(ev) {
    if (ev.type === 'bust') return '<span class="sim-ev-bust">' + esc(ev.d.age) + ' ' + ev.why + ' at ' + ev.dist + ' yd</span>';
    if (ev.type === 'dark') return esc(ev.d.age) + ' passed ' + ev.dist + ' yd away before legal light';
    return '<span class="sim-ev-enc">' + esc(ev.d.age) + ' walked by at ' + ev.dist + ' yd</span>';
  }
  function tick() {
    const a = anim; if (!a) return;
    for (let s = 0; s < a.speed; s++) {
      if (a.i >= a.res.frames.length - 1) { stopAnim(); a.done = true; render(); return; }
      a.i++;
      const f = a.res.frames[a.i];
      for (const ev of a.res.events) if (ev.t === f.t) {
        a.log.unshift('<div><span class="t">' + fmt(ev.t) + '</span>' + describe(ev) + '</div>');
        if (a.game && ev.type === 'enc') { stopAnim(); showEncounter(ev); }
      }
      if (!a.timer && a.game) break;
    }
    drawFrame();
  }
  function drawFrame() {
    const a = anim, w = S.world, f = a.res.frames[a.i], sun = sunNow(), wv = wxFn()(f.t);
    const st = w.stand, sight = 160 / YD / SE.CELL;
    map.getSource('sim-deer').setData({ type: 'FeatureCollection', features: f.deer.map((d, k) => {
      if (d[2] === 'gone') return null;
      if (a.game && Math.hypot(d[0] - st.x, d[1] - st.y) > sight) return null;
      return { type: 'Feature', geometry: { type: 'Point', coordinates: w.toLngLat(d[0], d[1]) }, properties: { k: a.res.herd[k].kind, s: a.res.herd[k].size, b: d[3] } };
    }).filter(Boolean) });
    map.getSource('sim-hunter').setData(f.h ? { type: 'Feature', geometry: { type: 'Point', coordinates: w.toLngLat(f.h[0], f.h[1]) }, properties: {} } : EMPTY);
    if (a.game) showPlume(f.h && f.h[2] === 'sit' ? SE.plume(w, st.x, st.y, wv, SE.thermalSign(f.t, sun, wv.cloud, isAm())) : null);
    const where = f.h ? (f.h[2] === 'walk' ? 'Walking in' : 'In the stand') : f.t < a.res.walkStart ? 'At the truck' : 'Headed home';
    clockEl.hidden = false;
    clockEl.innerHTML = '<span class="c">' + fmt(f.t) + '</span><span>' + where + '</span><span>' + compass(wv.dir) + ' ' + Math.round(wv.mph) + ' mph</span><span>' + (f.t < sun.rise - 30 || f.t > sun.set + 30 ? 'Dark' : 'Legal light') + '</span>';
    const lg = $('simLog'); if (lg) lg.innerHTML = a.log.join('') || '<div class="small">Nothing yet…</div>';
  }
  function deerSvg(buck) {
    return '<svg viewBox="0 0 210 140" aria-hidden="true"><ellipse cx="105" cy="128" rx="70" ry="6" fill="rgba(0,0,0,.18)"/><g fill="' + (buck ? '#6b4423' : '#a87d4f') + '" stroke="#2b1a0c" stroke-width="2" stroke-linejoin="round">' +
      '<path d="M48 70 Q52 52 80 50 L132 50 Q150 50 154 62 L158 44 Q160 34 168 30 L176 26 Q184 26 186 32 L190 40 Q186 44 178 44 L170 48 Q166 62 160 74 Q152 86 132 88 L76 88 Q56 88 48 78 Z"/>' +
      '<path d="M62 86 L58 126 M74 88 L76 126 M134 88 L130 126 M148 84 L154 126" stroke-width="6" stroke-linecap="round" fill="none" stroke="' + (buck ? '#5a391d' : '#94693f') + '"/><path d="M48 70 Q40 66 42 58 Q48 62 50 66" fill="#f4efe6"/></g>' +
      (buck ? '<g fill="none" stroke="#ead9b8" stroke-width="4" stroke-linecap="round"><path d="M172 28 Q160 10 168 2 M168 14 L160 10 M166 20 L156 18"/><path d="M180 26 Q196 10 192 2 M188 14 L198 12 M186 20 L196 22"/></g>' : '<g fill="#a87d4f" stroke="#2b1a0c" stroke-width="2"><path d="M172 28 L166 18 L176 24 Z"/><path d="M180 26 L188 16 L186 28 Z"/></g>') +
      '<circle cx="181" cy="34" r="2.4" fill="#111"/></svg>';
  }
  function showEncounter(ev) {
    const d = ev.d, buck = d.kind === 'buck', why = buck ? d.why : 'heading from ' + (d.from || 'food') + ' to ' + (d.to || 'bed');
    encEl.innerHTML = '<div class="rings"></div><div class="flash"></div><div class="ecard' + (buck ? '' : ' doe') + '"><button class="ex" id="simEncX" aria-label="Close">&times;</button><div class="sub">' + fmt(ev.t) + ' · ' + ev.dist + ' yd</div><div class="who">' + (buck ? 'Buck!' : 'Doe') + '</div>' + deerSvg(buck) +
      '<dl><dt>What</dt><dd>' + esc(d.age) + '</dd><dt>Distance</dt><dd>' + ev.dist + ' yd' + (ev.dist <= 35 ? ' (bow range)' : '') + '</dd><dt>Why here</dt><dd>' + esc(why) + '</dd><dt>Your scent</dt><dd>Wind ' + compass(ev.wx.dir) + ' ' + Math.round(ev.wx.mph) + ' mph carried it off this path</dd></dl>' +
      '<button class="btn sim-go" id="simEncGo">Keep hunting</button></div>';
    encEl.hidden = false;
    $('simEncGo').onclick = closeEncounter; $('simEncX').onclick = closeEncounter; $('simEncGo').focus();
  }
  function closeEncounter() { if (encEl.hidden) return; encEl.hidden = true; if (anim && !anim.timer && anim.i < anim.res.frames.length - 1) { anim.timer = setInterval(tick, 70); render(); } }
  encEl.addEventListener('click', e => { if (!e.target.closest('.ecard')) closeEncounter(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && on) closeEncounter(); });

  // ---- Odds: many runs ------------------------------------------------------------------------------------------
  const later = () => new Promise(r => setTimeout(r, 0));
  async function runOdds() {
    const w = S.world, out = $('simOdds'), prog = $('simProg'); if (!out) return;
    out.innerHTML = '<p class="small">Running…</p>';
    const heat = new Float32Array(w.N), RUNS = 300, PER = 80, stands = [];
    pdata().pins.filter(p => isStand(p) && !isFood(p)).forEach(p => { const c = w.toCell(p.lng, p.lat); if (c[0] > 1 && c[1] > 1 && c[0] < w.W - 2 && c[1] < w.H - 2) stands.push({ name: label(p), x: Math.round(c[0]), y: Math.round(c[1]) }); });
    if (!stands.some(s => s.x === w.stand.x && s.y === w.stand.y)) stands.unshift({ name: S.stand.name, x: w.stand.x, y: w.stand.y });
    const total = RUNS + stands.length * PER + 9 * 30; let step = 0;
    const tickP = async () => { if (++step % 25 === 0) { if (prog) prog.style.width = (step / total * 100) + '%'; await later(); } };
    let enc = 0, bucks = 0, spooked = 0;
    for (let k = 0; k < RUNS; k++) { const r = SE.simulate(w, baseOpts({ seed: 5000 + k, heat })), e = r.events.filter(x => x.type === 'enc'); if (e.length) enc++; if (e.some(x => x.d.kind === 'buck')) bucks++; if (r.events.some(x => x.type === 'bust')) spooked++; await tickP(); }
    const rows = [];
    for (const s of stands) {
      const route = SE.hunterRoute(w, w.park.x, w.park.y, s.x, s.y); let e1 = 0, b1 = 0;
      for (let k = 0; k < PER; k++) { const r = SE.simulate(w, baseOpts({ seed: 9000 + k, stand: s, route })), e = r.events.filter(x => x.type === 'enc'); if (e.length) e1++; if (e.some(x => x.d.kind === 'buck')) b1++; await tickP(); }
      rows.push({ name: s.name, enc: e1 / PER, buck: b1 / PER, me: s.x === w.stand.x && s.y === w.stand.y });
    }
    const sun = sunNow(), times = [];
    for (let j = 0; j < 9; j++) { const arr = isAm() ? sun.rise - 120 + j * 15 : sun.set - 270 + j * 15; let e1 = 0; for (let k = 0; k < 30; k++) { const r = SE.simulate(w, baseOpts({ seed: 12000 + k, arrival: arr })); if (r.events.some(x => x.type === 'enc')) e1++; await tickP(); } times.push({ t: arr, p: e1 / 30 }); }
    if (prog) prog.style.width = '100%';
    showHeat(heat); showPlume(null);
    const best = times.reduce((a, b) => (b.p > a.p ? b : a), times[0]), bar = (lbl, v, cls) => '<div class="sim-bar"><span>' + lbl + '</span><div class="tr"><div class="fl ' + (cls || '') + '" style="width:' + Math.round(v * 100) + '%"></div></div><span>' + Math.round(v * 100) + '%</span></div>';
    out.innerHTML = '<p class="small">' + (S.weapon === 'bow' ? 'Bow, 35 yd' : 'Gun, 150 yd') + ' · ' + esc(S.stand.name) + ' from ' + esc(S.park.name) + ' · ' + SE.rutPhase(S.date).name + '</p>' +
      '<div class="sim-cards"><div>Deer in range, legal light<b>' + Math.round(enc / RUNS * 100) + '%</b>of ' + RUNS + ' ' + (isAm() ? 'mornings' : 'evenings') + '</div><div>A buck in range<b>' + Math.round(bucks / RUNS * 100) + '%</b>spooked something ' + Math.round(spooked / RUNS * 100) + '%</div></div>' +
      '<h4 style="margin:8px 0 0;font-size:13px">Your stands, from ' + esc(S.park.name) + '</h4><div class="sim-bars">' + rows.sort((a, b) => b.enc - a.enc).map(r => bar(r.me ? '<b>' + esc(r.name) + '</b>' : esc(r.name), r.enc) + bar('<span class="small" style="margin:0">bucks</span>', r.buck, 'b')).join('') + '</div>' +
      '<h4 style="margin:8px 0 0;font-size:13px">When to arrive</h4><div class="sim-bars">' + times.map(t => bar(t === best ? '<b>' + fmt(t.t) + '</b>' : fmt(t.t), t.p)).join('') + '</div>' +
      '<p class="small">Blue on the map: where deer moved across all runs. <span class="sim-ph">PLACEHOLDER</span> deer numbers: compare stands and times, don’t trust the percentages yet.</p>';
  }

  // ---- The panel ---------------------------------------------------------------------------------------------------
  function q(n, title, done, locked, body) { return '<div class="sim-q' + (done ? ' done' : '') + (locked ? ' locked' : '') + '"><h4><i>' + (done ? '✓' : n) + '</i>' + title + '</h4>' + body + '</div>'; }
  function renderSetup() {
    const center = S.stand || map.getCenter(), stands = pinsNear(p => isStand(p) && !isFood(p), center, 8000).slice(0, 8), parks = S.stand ? pinsNear(isPark, S.stand, 3000).slice(0, 5) : [];
    const bf = bedsAndFoods(), sun = sunNow();
    if (!S.arrival) S.arrival = defaultArrival();
    const pickBtn = (p, lblTxt) => '<button class="btn' + (pick === p ? ' on' : '') + '" data-pick="' + p + '">' + lblTxt + '</button>';
    let h = '<p class="small" style="margin:0 0 6px">Answer each question; anything missing, it asks for.</p>';
    h += q(1, 'Hunting a stand from one of your pins?', !!S.stand, false,
      (stands.length ? '<div class="sim-row">' + stands.map(p => '<button class="btn' + (S.stand && S.stand.id === p.id ? ' on' : '') + '" data-stand="' + esc(p.id) + '">' + esc(label(p)) + '</button>').join('') + '</div><p class="small">Your stand and blind pins near here. Not hunting one of these?</p>' : '<p class="small">No stand or blind pins near the map center.</p>') +
      '<div class="sim-row" style="margin-top:5px">' + pickBtn('stand', 'No, tap the map') + '</div>' + (pick === 'stand' ? '<p class="small">Tap where you will sit (or tap one of your pins).</p>' : '') +
      (S.stand ? '<div class="chosen">Stand: <b>' + esc(S.stand.name) + '</b></div>' : ''));
    h += q(2, 'Where are you parking?', !!S.park, !S.stand,
      '<div class="sim-row">' + parks.map(p => '<button class="btn' + (S.park && S.park.id === p.id ? ' on' : '') + '" data-park="' + esc(p.id) + '">' + esc(label(p)) + '</button>').join('') + pickBtn('park', parks.length ? 'Somewhere else' : 'Tap the map') + '</div>' +
      (S.park ? '<div class="chosen">Parking: <b>' + esc(S.park.name) + '</b></div>' : ''));
    h += q(3, 'Bedding and food near the stand', bf.beds.length && bf.foods.length, !S.park,
      '<p class="small" style="margin:0 0 5px">From your pins: ' + (bf.beds.length - S.bedTaps.length) + ' bedding, ' + (bf.foods.length - S.foodTaps.length) + ' food (by pin type or name, within a mile).' +
      (!bf.beds.length || !bf.foods.length ? ' <b style="color:var(--blaze)">Please tap ' + [!bf.beds.length && 'at least one bedding area', !bf.foods.length && 'at least one food source'].filter(Boolean).join(' and ') + '.</b>' : '') + '</p>' +
      '<div class="sim-row">' + pickBtn('bed', 'Tap bedding') + pickBtn('food', 'Tap food') + (S.bedTaps.length || S.foodTaps.length ? '<button class="btn" data-a="clearTaps">Clear taps</button>' : '') + '</div>' +
      (pick === 'bed' || pick === 'food' ? '<p class="small">Tap the map for each ' + (pick === 'bed' ? 'bedding area' : 'food source') + ', then tap the button again to stop.</p>' : '') +
      '<p class="small">These taps are only for the simulator; they aren’t saved as pins.</p>');
    h += q(4, 'How are you walking in?', !!S.routeMode && (S.routeMode === 'auto' || S.drawLL.length), !(bf.beds.length && bf.foods.length && S.park),
      '<div class="sim-row"><button class="btn' + (S.routeMode === 'auto' ? ' on' : '') + '" data-a="routeAuto">Quietest route (auto)</button><button class="btn' + (S.routeMode === 'draw' ? ' on' : '') + '" data-a="routeDraw">Draw my own</button>' + (S.routeMode === 'draw' && S.drawLL.length ? '<button class="btn" data-a="routeUndo">Undo point</button>' : '') + '</div>' +
      (S.routeMode === 'draw' ? '<p class="small">Tap points from your parking toward the stand; the last point joins the stand.</p>' : ''));
    h += q(5, 'When, and with what?', false, !S.routeMode,
      '<div class="sim-row"><label class="f">Date<input type="date" id="simDate" value="' + S.date + '"></label><label class="f">At the stand<input type="time" id="simArr" value="' + S.arrival + '"></label>' +
      '<label class="f">Sit<select id="simSit">' + [120, 180, 240, 300].map(m => '<option value="' + m + '"' + (S.sit === m ? ' selected' : '') + '>' + m / 60 + ' h</option>').join('') + '</select></label></div>' +
      '<div class="sim-row" style="margin-top:6px"><button class="btn' + (S.weapon === 'bow' ? ' on' : '') + '" data-a="bow">Bow 35 yd</button><button class="btn' + (S.weapon === 'gun' ? ' on' : '') + '" data-a="gun">Gun 150 yd</button></div>' +
      '<p class="small">Sunrise ' + fmt(sun.rise) + ' · sunset ' + fmt(sun.set) + ' · rut: ' + SE.rutPhase(S.date).name + ' <span class="sim-ph">PLACEHOLDER DATES</span></p>' +
      (S.wxErr ? '<p class="small" style="color:var(--blaze)">' + esc(S.wxErr) + '</p><div class="sim-row"><label class="f">Wind from<select id="simDir">' + COMPASS.map((c, i) => '<option value="' + i * 22.5 + '"' + (Math.round(S.manual.dir / 22.5) % 16 === i ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label><label class="f">mph<input type="number" id="simMph" min="0" max="30" value="' + S.manual.mph + '" style="width:60px"></label><label class="f">Cloud %<input type="number" id="simCloud" min="0" max="100" step="10" value="' + S.manual.cloud + '" style="width:64px"></label></div>' : '<p class="small">Wind and cloud: the Open-Meteo forecast for that date at your stand.</p>'));
    const ready = S.stand && S.park && bf.beds.length && bf.foods.length && S.routeMode && (S.routeMode === 'auto' || S.drawLL.length);
    h += '<button class="btn sim-go" data-a="load"' + (ready && !S.loading ? '' : ' disabled') + '>' + (S.loading ? 'Loading your land…' : 'Load my land and check my setup') + '</button>';
    if (!ready) h += '<p class="small">Still needed: ' + [!S.stand && 'a stand', !S.park && 'parking', !bf.beds.length && 'bedding', !bf.foods.length && 'food', !S.routeMode && 'a way in'].filter(Boolean).join(', ') + '.</p>';
    return h;
  }
  function renderCheck() {
    const r = S.report; if (!r) return '<p class="small">Load your land first.</p>';
    const g = r.score >= 88 ? ['A', '#2e7d32'] : r.score >= 75 ? ['B', '#689f38'] : r.score >= 60 ? ['C', '#b26a00'] : r.score >= 45 ? ['D', '#e65100'] : ['F', '#c62828'];
    return '<div class="sim-grade"><div class="g" style="background:' + g[1] + '">' + g[0] + '</div><div><b>' + r.score + ' / 100</b><div class="small" style="margin:0">Scent and entry only, no deer yet.</div></div></div>' +
      '<div class="sim-cards"><div>Walk in<b>' + r.walkYd + ' yd</b>leave the truck ' + fmt(r.start) + '</div><div>Scent over bedding<b>' + r.pct + '%</b>of your sit</div></div>' +
      '<ul class="sim-notes">' + r.notes.map(n => '<li class="' + n[0] + '">' + esc(n[1]) + '</li>').join('') + '</ul>' +
      '<label class="f" style="margin-top:8px">Your scent at <input type="range" id="simScrub" min="0" max="' + slots.length + '" value="0"></label><div class="small" id="simScrubLbl">Whole sit (orange)</div>' +
      '<p class="small">Orange: your scent. Blue: where deer usually travel. Purple: your walk in.</p>';
  }
  function renderAnim(game) {
    const a = anim && anim.game === game ? anim : null;
    return (game ? '<p class="small" style="margin-top:0">You only see what’s near your stand. A deer in ' + (S.weapon === 'bow' ? 'bow range (35 yd)' : 'gun range (150 yd)') + ' in legal light gives you the encounter.</p>'
      : '<p class="small" style="margin-top:0">One simulated ' + (isAm() ? 'morning' : 'evening') + '. Tan: does (bigger = more deer). Brown: bucks. Red ring: spooked. Orange: you. Blue: usual deer travel.</p>') +
      '<div class="sim-row"><button class="btn sim-go" style="width:auto;margin:0" data-a="play">' + (a && a.timer ? 'Pause' : a && !a.done ? 'Play' : 'Start') + '</button><button class="btn" data-a="fast">Speed ×' + (anim ? anim.speed : 2) + '</button><button class="btn" data-a="newRun">New ' + (isAm() ? 'morning' : 'evening') + '</button></div>' +
      '<div class="sim-log" id="simLog">' + (a ? a.log.join('') || '<div class="small">Nothing yet…</div>' : '<div class="small">Press Start.</div>') + '</div>' +
      (a && a.done ? (() => { const e = a.res.events.filter(x => x.type === 'enc'), b = a.res.events.filter(x => x.type === 'bust'); return '<div class="sim-cards"><div>In range, legal light<b>' + e.length + '</b>' + e.filter(x => x.d.kind === 'buck').length + ' buck(s)</div><div>Deer you spooked<b>' + b.length + '</b>' + (b.length ? b.map(x => x.why.split(' ')[0]).join(', ') : 'none') + '</div></div>'; })() : '') +
      '<p class="small">Rut: ' + SE.rutPhase(S.date).name + ' · <span class="sim-ph">PLACEHOLDER</span> deer numbers</p>';
  }
  function render() {
    if (!on || !SE) return;
    const tabs = [['setup', 'Setup'], ['check', 'Scent check'], ['watch', 'Watch'], ['hunt', 'Hunt'], ['odds', 'Odds']];
    $('simTabs').innerHTML = tabs.map(([k, t]) => '<button data-tab="' + k + '" aria-current="' + (S.tab === k) + '"' + (k !== 'setup' && !S.world ? ' disabled style="opacity:.45"' : '') + '>' + t + '</button>').join('');
    $('simBody').innerHTML = S.tab === 'setup' ? renderSetup() : S.tab === 'check' ? renderCheck() : S.tab === 'watch' ? renderAnim(false) : S.tab === 'hunt' ? renderAnim(true)
      : '<p class="small" style="margin-top:0">Hundreds of ' + (isAm() ? 'mornings' : 'evenings') + ' on your setup at once: the serious tool hiding in the game.</p><button class="btn sim-go" data-a="odds">Run 300 ' + (isAm() ? 'mornings' : 'evenings') + '</button><div class="sim-prog"><div id="simProg"></div></div><div id="simOdds"></div>';
  }
  function setTab(t) {
    if (t !== 'setup' && !S.world) return;
    stopAnim(); encEl.hidden = true; S.tab = t; pick = null;
    ['sim-deer', 'sim-hunter', 'sim-ring', 'sim-veil'].forEach(id => { const s = map.getSource(id); if (s) s.setData(EMPTY); });
    if (t === 'check' && S.world) { runCheck(); }
    if (t === 'setup' || t === 'odds') { showPlume(null); showHeat(null); }
    render();
    if (t === 'watch') startAnim(false);
    if (t === 'hunt') { startAnim(true); frameStand(); }
    if (t === 'watch' || t === 'odds' || t === 'check') frameLand();
  }
  panel.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'simClose') { const c = $('chkSim'); if (c && c.checked) c.click(); else offFn(); return; }
    if (b.dataset.tab) return setTab(b.dataset.tab);
    if (b.dataset.pick) return setPick(b.dataset.pick);
    if (b.dataset.stand) { const p = pdata().pins.find(x => x.id === b.dataset.stand); S.stand = Object.assign({}, p, { name: label(p) }); S.park = null; resetLand(); pick = null; S.arrival = null; drawPts(); return render(); }
    if (b.dataset.park) { const p = pdata().pins.find(x => x.id === b.dataset.park); S.park = Object.assign({}, p, { name: label(p) }); resetLand(); pick = null; drawPts(); return render(); }
    const a = b.dataset.a;
    if (a === 'clearTaps') { S.bedTaps = []; S.foodTaps = []; resetLand(); drawPts(); }
    if (a === 'routeAuto') { S.routeMode = 'auto'; S.drawLL = []; pick = null; resetLand(); drawPts(); }
    if (a === 'routeDraw') { S.routeMode = 'draw'; S.drawLL = []; pick = 'route'; resetLand(); drawPts(); window.MHM.setPanel(false); }
    if (a === 'routeUndo') { S.drawLL.pop(); drawPts(); }
    if (a === 'bow' || a === 'gun') { S.weapon = a; prefs.weapon = a; savePrefs(); }
    if (a === 'load') { pick = null; return buildLand(); }
    if (a === 'play' && anim) { if (anim.timer) stopAnim(); else if (anim.done) startAnim(anim.game); else { anim.timer = setInterval(tick, 70); } }
    else if (a === 'play') startAnim(S.tab === 'hunt');
    if (a === 'fast' && anim) anim.speed = anim.speed >= 16 ? 1 : anim.speed * 2;
    if (a === 'newRun') { S.seed = Math.floor(Math.random() * 1e6); startAnim(S.tab === 'hunt'); return; }
    if (a === 'odds') return runOdds();
    render();
  });
  panel.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'simDate') { S.date = t.value || S.date; S.arrival = null; S.wxErr = ''; resetLand(); }
    if (t.id === 'simArr') { S.arrival = t.value || S.arrival; if (S.world) runCheck(); }
    if (t.id === 'simSit') { S.sit = +t.value; prefs.sit = S.sit; savePrefs(); if (S.world) runCheck(); }
    if (t.id === 'simDir') S.manual.dir = +t.value;
    if (t.id === 'simMph') S.manual.mph = Math.max(0, Math.min(30, +t.value || 0));
    if (t.id === 'simCloud') S.manual.cloud = Math.max(0, Math.min(100, +t.value || 0));
    if (['simDir', 'simMph', 'simCloud'].includes(t.id) && S.world) { S.world.plumes.clear(); runCheck(); }
    render();
  });
  panel.addEventListener('input', e => {
    if (e.target.id !== 'simScrub' || !slots.length) return;
    const v = +e.target.value;
    if (!v) { const c = new Float32Array(S.world.N); slots.forEach(s => { for (let i = 0; i < c.length; i++) if (s.pl[i] > c[i]) c[i] = s.pl[i]; }); showPlume(c); $('simScrubLbl').textContent = 'Whole sit (orange)'; }
    else { const s = slots[v - 1]; showPlume(s.pl); $('simScrubLbl').textContent = fmt(s.t) + ' · wind ' + compass(s.w.dir) + ' ' + Math.round(s.w.mph) + ' mph · thermals ' + (s.ts > 0 ? 'rising uphill' : s.ts < 0 ? 'sinking downhill' : 'turning over'); }
  });

  // ---- On / off ---------------------------------------------------------------------------------------------------
  function loadEngine() {
    if (window.SimEngine) return Promise.resolve(window.SimEngine);
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'simengine.js' + (VER ? '?' + VER : ''); s.onload = () => ok(window.SimEngine); s.onerror = () => no(new Error('engine')); document.head.appendChild(s); });
  }
  function onFn() {
    if (on) return;
    on = true; savePrefs();
    document.body.classList.add('sim-on');
    panel.hidden = false; window.MHM.setPanel(false);
    $('simBody').innerHTML = '<p class="small">Loading the simulator…</p>';
    loadEngine().then(eng => { SE = eng; window.MHM.onLoad(() => { if (!on) return; ensureLayers(); if (S.world) { gridLayers(); drawPts(); } render(); }); })
      .catch(() => { toast('Could not load the simulator. Check your connection.'); const c = $('chkSim'); if (c && c.checked) c.click(); });
  }
  function offFn() {
    if (!on) return;
    on = false; savePrefs(); pick = null;
    stopAnim(); anim = null; encEl.hidden = true; panel.hidden = true; clockEl.hidden = true;
    document.body.classList.remove('sim-on');
    removeLayers(); heatCv = plumeCv = null; gridCoords = null;
  }
  window.MHM.sim = { on: onFn, off: offFn, state: () => ({ on, tab: S.tab, world: S.world && { W: S.world.W, H: S.world.H, beds: S.world.beds.length, foods: S.world.foods.length }, report: S.report, anim: anim && { i: anim.i, n: anim.res.frames.length, events: anim.res.events.length } }) };
  const box = $('chkSim'); if (box && box.checked) onFn();
})();
