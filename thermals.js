// Extras > Thermals: predicted thermal air flow from the terrain, the sun and the forecast, at the
// wind and weather Time slider's hour. Loaded only when switched on (app.js); off() removes it all.
//   Orange arrows: air (and scent) rising uphill, on slopes the sun is heating.
//   Blue arrows:   air sinking downhill, in the evening, at night and on shaded slopes in the morning.
//   Blue wash:     cold-air pooling, where sinking air collects in low spots and valley bottoms.
// Light wind lets thermals run the show; strong wind (about 15 mph and up) overrides them, so the
// arrows fade as the forecast wind rises. A model, not a measurement.
// Data: terrain from the AWS Terrain Tiles (Mapzen "Terrarium", USGS 3DEP in the US, free, no
// key); cloud cover and wind from Open-Meteo (NOAA models); the sun's position is calculated here.

(function () {
  'use strict';
  const { map, esc, $ } = window.MHM;
  const fc = window.MHM.fc;
  const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
  const API = 'https://api.open-meteo.com/v1/forecast';
  const MIN_ZOOM = 11, MAX_DEM = 14, MAX_TILES = 36, GRID_PX = 46;
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = deg => COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  let on = false, busy = false, again = false, moveTimer = 0;
  let mos = null;   // terrain mosaic: { dz, tx0, ty0, nx, ny, W, H, m (meters/px), elev, sm, big }
  let wx = null;    // { times, cloud, wind, gust, at, at0: [lng, lat] }
  let last = null;  // conditions used for the drawing (for the panel and taps)
  let whatIf = null; // { cloud, wind } to try a day's look without its forecast (testing)
  const tiles = new Map(); // 'z/x/y' -> Float32Array(65536) elevation in meters

  // ---- Panel ---------------------------------------------------------------------------------------
  const box = $('thermalBox');
  box.innerHTML =
    '<div class="crop-legend" aria-hidden="true" style="padding-top:0">' +
    '<span><i style="background:#ff7a1a"></i>Rising (uphill)</span><span><i style="background:#3fa9ff"></i>Sinking (downhill)</span>' +
    '<span><i style="background:rgba(80,150,255,.45);border:1px solid #3fa9ff"></i>Cold air pools</span></div>' +
    '<p class="small" id="thStatus"></p>' +
    '<p class="small">Uses the Time slider under Wind and weather. Thermals carry scent uphill on sunny slopes in the day and downhill (into low spots) in the evening and at night; strong wind overrides them. Predicted from terrain, sun angle and forecast clouds and wind, so real air in the woods will vary. Zoom in to see them.</p>';
  const status = t => { $('thStatus').textContent = t || ''; };

  // ---- Sun position (NOAA's simplified formulas; good to a fraction of a degree) ------------------
  function sun(ms, lat, lng) {
    const d = ms / 864e5 + 2440587.5 - 2451545.0;
    const g = rad(357.529 + 0.98560028 * d), q = 280.459 + 0.98564736 * d;
    const L = rad(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)), e = rad(23.439 - 0.00000036 * d);
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
    const H = rad(gmst * 15 + lng) - ra, la = rad(lat);
    const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H) * Math.cos(dec), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(H));
    return { alt: deg(alt), az: (deg(az) + 360) % 360 };
  }
  const slotMs = () => (fc.hour ? fc.time() * 1000 + 30 * 60e3 : Date.now()); // middle of the hour, or now

  // ---- Terrain -------------------------------------------------------------------------------------
  const worldPx = z => 256 * Math.pow(2, z);
  const lngToX = (lng, z) => (lng + 180) / 360 * worldPx(z);
  const latToY = (lat, z) => { const s = Math.sin(rad(lat)); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldPx(z); };
  const xToLng = (x, z) => x / worldPx(z) * 360 - 180;
  const yToLat = (y, z) => deg(Math.atan(Math.sinh(Math.PI * (1 - 2 * y / worldPx(z)))));

  async function loadTile(z, x, y) {
    const k = z + '/' + x + '/' + y;
    if (tiles.has(k)) { const v = tiles.get(k); tiles.delete(k); tiles.set(k, v); return v; }
    const res = await fetch(DEM + k + '.png');
    if (!res.ok) throw new Error('terrain ' + res.status);
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0); if (bmp.close) bmp.close();
    const px = g.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
    for (let i = 0, j = 0; j < 65536; i += 4, j++) out[j] = px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;
    tiles.set(k, out);
    while (tiles.size > 90) tiles.delete(tiles.keys().next().value);
    return out;
  }
  // Separable box blur (a few passes make it close to a Gaussian).
  function blur(src, W, H, r) {
    if (r < 1) return src.slice();
    let a = src.slice(), b = new Float32Array(W * H);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < H; y++) {
        const o = y * W; let s = 0, n = 0;
        for (let x = -r; x <= r; x++) if (x >= 0 && x < W) { s += a[o + x]; n++; }
        for (let x = 0; x < W; x++) {
          b[o + x] = s / n;
          const xo = x - r, xi = x + r + 1;
          if (xo >= 0) { s -= a[o + xo]; n--; }
          if (xi < W) { s += a[o + xi]; n++; }
        }
      }
      for (let x = 0; x < W; x++) {
        let s = 0, n = 0;
        for (let y = -r; y <= r; y++) if (y >= 0 && y < H) { s += b[y * W + x]; n++; }
        for (let y = 0; y < H; y++) {
          a[y * W + x] = s / n;
          const yo = y - r, yi = y + r + 1;
          if (yo >= 0) { s -= b[yo * W + x]; n--; }
          if (yi < H) { s += b[yi * W + x]; n++; }
        }
      }
    }
    return a;
  }
  function viewTiles() {
    const z = map.getZoom(), dz = clamp(Math.round(z), MIN_ZOOM, MAX_DEM), b = map.getBounds();
    const padX = (b.getEast() - b.getWest()) * 0.08, padY = (b.getNorth() - b.getSouth()) * 0.08;
    const n = Math.pow(2, dz);
    const tx0 = clamp(Math.floor(lngToX(b.getWest() - padX, dz) / 256), 0, n - 1), tx1 = clamp(Math.floor(lngToX(b.getEast() + padX, dz) / 256), 0, n - 1);
    const ty0 = clamp(Math.floor(latToY(b.getNorth() + padY, dz) / 256), 0, n - 1), ty1 = clamp(Math.floor(latToY(b.getSouth() - padY, dz) / 256), 0, n - 1);
    return { dz, tx0, ty0, nx: tx1 - tx0 + 1, ny: ty1 - ty0 + 1 };
  }
  const covers = (m, v) => m && m.dz === v.dz && v.tx0 >= m.tx0 && v.ty0 >= m.ty0 && v.tx0 + v.nx <= m.tx0 + m.nx && v.ty0 + v.ny <= m.ty0 + m.ny;
  async function buildMosaic(v) {
    const W = v.nx * 256, H = v.ny * 256, elev = new Float32Array(W * H);
    const jobs = [];
    for (let j = 0; j < v.ny; j++) for (let i = 0; i < v.nx; i++) jobs.push(loadTile(v.dz, v.tx0 + i, v.ty0 + j).then(t => {
      for (let r = 0; r < 256; r++) elev.set(t.subarray(r * 256, r * 256 + 256), (j * 256 + r) * W + i * 256);
    }));
    await Promise.all(jobs);
    const midLat = yToLat((v.ty0 + v.ny / 2) * 256, v.dz);
    const m = 40075016.686 * Math.cos(rad(midLat)) / worldPx(v.dz); // meters per pixel
    // Slopes from terrain smoothed over ~35 m (what drives thermals, not every bump);
    // "low spot" = lower than the ground within ~220 m.
    const sm = blur(elev, W, H, Math.max(1, Math.round(35 / m / 2)));
    const big = blur(elev, W, H, clamp(Math.round(220 / m / 2), 2, 40));
    return Object.assign({}, v, { W, H, m, elev, sm, big });
  }
  // Slope (degrees), uphill bearing (degrees from north) and low-spot depth (m) at a mosaic pixel.
  function terrainAt(px, py) {
    const M = mos, W = M.W, H = M.H, k = Math.max(1, Math.round(25 / M.m));
    const x = clamp(Math.round(px), k, W - 1 - k), y = clamp(Math.round(py), k, H - 1 - k);
    const gx = (M.sm[y * W + x + k] - M.sm[y * W + x - k]) / (2 * k * M.m);
    const gn = (M.sm[(y - k) * W + x] - M.sm[(y + k) * W + x]) / (2 * k * M.m);
    const g = Math.hypot(gx, gn);
    return { slope: deg(Math.atan(g)), up: (deg(Math.atan2(gx, gn)) + 360) % 360, low: M.big[y * W + x] - M.sm[y * W + x], elev: M.elev[y * W + x] };
  }

  // ---- Weather -------------------------------------------------------------------------------------
  async function fetchWx() {
    const c = map.getCenter();
    if (wx && Date.now() - wx.at < 60 * 60e3 && Math.hypot(c.lng - wx.at0[0], c.lat - wx.at0[1]) < 0.15 && fc.index(wx.times) != null) return;
    const url = API + '?latitude=' + c.lat.toFixed(2) + '&longitude=' + c.lng.toFixed(2) +
      '&hourly=cloud_cover,wind_speed_10m,wind_gusts_10m&wind_speed_unit=mph&forecast_hours=48&timeformat=unixtime&timezone=GMT';
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status === 429 ? 'busy' : 'weather ' + res.status);
    const H = (await res.json()).hourly;
    wx = { times: H.time, cloud: H.cloud_cover, wind: H.wind_speed_10m, gust: H.wind_gusts_10m, at: Date.now(), at0: [c.lng, c.lat] };
  }

  // ---- The model ---------------------------------------------------------------------------------------
  // Conditions for the slider's hour at the map center.
  function conditions() {
    const c = map.getCenter(), ms = slotMs(), s = sun(ms, c.lat, c.lng);
    const i = wx ? fc.index(wx.times) : null;
    let cloud = i != null && wx.cloud[i] != null ? wx.cloud[i] : 30, wind = i != null && wx.wind[i] != null ? wx.wind[i] : 5;
    if (whatIf) { cloud = whatIf.cloud; wind = whatIf.wind; } // testing only (MHM.thermals.whatIf)
    const clear = 1 - 0.85 * cloud / 100;                      // overcast still lets some through
    const calm = clamp(1 - (wind - 4) / 11, 0.08, 1);          // 4 mph or less: thermals rule; 15+: wind rules
    const day = smooth(2, 14, s.alt);                          // the sun high enough to heat slopes
    const night = smooth(8, -6, s.alt);                        // evening cooling through the night
    return { ms, sun: s, cloud, wind, clear, calm, day, night, haveWx: i != null };
  }
  // Flow at one spot: { dir: +1 rising / -1 sinking / 0, k: 0..1 strength, bearing (where the air goes), pool: 0..1 }
  function flowAt(t, C) {
    const sl = rad(Math.min(t.slope, 35)), slopeF = smooth(1.5, 9, t.slope);
    // Sunlight on this slope: 1 = facing the sun square on. Flat ground gets sin(sun altitude).
    const down = (t.up + 180) % 360;
    const I = Math.max(0, Math.sin(rad(C.sun.alt)) * Math.cos(sl) + Math.cos(rad(C.sun.alt)) * Math.sin(sl) * Math.cos(rad(C.sun.az - down)));
    const heat = C.day * C.clear * (0.3 + 0.7 * clamp(I / 0.9, 0, 1));
    // Shaded slopes early and late in the day still drain downhill.
    const shadeDrain = C.day * (1 - smooth(0.06, 0.2, I)) * (1 - smooth(10, 30, C.sun.alt)) * C.clear;
    // Clear nights cool the ground fast; under thick cloud there's little cooling to drive it.
    const cool = Math.max(C.night * (0.15 + 0.85 * C.clear), shadeDrain);
    let net = (heat - cool) * slopeF * C.calm;
    const pool = clamp((t.low - 0.6) / 5, 0, 1) * (1 - smooth(3, 9, t.slope)) * Math.max(C.night, shadeDrain * 0.6) * (0.1 + 0.9 * C.clear) * clamp(C.calm * 1.15, 0, 1);
    if (Math.abs(net) < 0.1) return { dir: 0, k: 0, bearing: 0, pool };
    return { dir: net > 0 ? 1 : -1, k: clamp(Math.abs(net), 0, 1), bearing: net > 0 ? t.up : down, pool };
  }

  // ---- Drawing --------------------------------------------------------------------------------------
  function arrowImage(fill) {
    const s = 44, c = document.createElement('canvas'); c.width = s; c.height = s;
    const g = c.getContext('2d');
    g.translate(s / 2, s / 2);
    g.beginPath(); g.moveTo(0, -19); g.lineTo(10, -4); g.lineTo(4, -4); g.lineTo(4, 17); g.lineTo(-4, 17); g.lineTo(-4, -4); g.lineTo(-10, -4); g.closePath();
    g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.75)'; g.stroke();
    g.fillStyle = fill; g.fill();
    return g.getImageData(0, 0, s, s);
  }
  let poolCanvas = null, poolPause = 0;
  function ensureLayers() {
    if (!map.hasImage('th-up')) map.addImage('th-up', arrowImage('#ff7a1a'), { pixelRatio: 2 });
    if (!map.hasImage('th-down')) map.addImage('th-down', arrowImage('#3fa9ff'), { pixelRatio: 2 });
    const before = map.getLayer('wind') ? 'wind' : undefined;
    if (!map.getSource('th-arrows')) {
      map.addSource('th-arrows', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Terrain: AWS Terrain Tiles (USGS 3DEP) · Thermals forecast: Open-Meteo' });
      map.addLayer({ id: 'th-arrows', type: 'symbol', source: 'th-arrows', minzoom: MIN_ZOOM - 0.5,
        layout: { 'icon-image': ['case', ['>', ['get', 'dir'], 0], 'th-up', 'th-down'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map',
          'icon-size': ['interpolate', ['linear'], ['get', 'k'], 0.1, 0.5, 1, 1.05], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-opacity': ['interpolate', ['linear'], ['get', 'k'], 0.1, 0.55, 0.6, 1] } }, before);
    }
  }
  function drawPool(C) {
    const M = mos, f = Math.min(1, 640 / Math.max(M.W, M.H)), w = Math.max(1, Math.round(M.W * f)), h = Math.max(1, Math.round(M.H * f));
    if (!poolCanvas) poolCanvas = document.createElement('canvas');
    poolCanvas.width = w; poolCanvas.height = h;
    const g = poolCanvas.getContext('2d'), img = g.createImageData(w, h), d = img.data;
    let any = false;
    if (C.night > 0.02 || C.day < 0.98) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const t = terrainAt((x + 0.5) / f, (y + 0.5) / f), p = flowAt(t, C).pool;
        if (p > 0.04) { const i = (y * w + x) * 4; d[i] = 70; d[i + 1] = 140; d[i + 2] = 255; d[i + 3] = Math.round(150 * p); any = true; }
      }
    }
    g.putImageData(img, 0, 0);
    const coords = [[xToLng(M.tx0 * 256, M.dz), yToLat(M.ty0 * 256, M.dz)], [xToLng((M.tx0 + M.nx) * 256, M.dz), yToLat(M.ty0 * 256, M.dz)],
      [xToLng((M.tx0 + M.nx) * 256, M.dz), yToLat((M.ty0 + M.ny) * 256, M.dz)], [xToLng(M.tx0 * 256, M.dz), yToLat((M.ty0 + M.ny) * 256, M.dz)]];
    // A canvas source reads the canvas straight onto the map (no image to encode and reload).
    // It only re-reads while "playing", so play for a moment after each redraw.
    const src = map.getSource('th-pool');
    if (src) {
      src.setCoordinates(coords);
      src.play(); clearTimeout(poolPause); poolPause = setTimeout(() => { const s2 = map.getSource('th-pool'); if (s2) s2.pause(); }, 300);
    } else {
      map.addSource('th-pool', { type: 'canvas', canvas: poolCanvas, coordinates: coords, animate: false });
      map.addLayer({ id: 'th-pool', type: 'raster', source: 'th-pool', paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'th-arrows');
    }
    return any;
  }
  function draw() {
    if (!on || !mos) return;
    ensureLayers();
    const C = conditions(); last = C;
    // Arrows on a screen grid inside the view.
    const z = map.getZoom(), step = GRID_PX / Math.pow(2, z - mos.dz + 1);
    const b = map.getBounds();
    const x0 = Math.max(step / 2, lngToX(b.getWest(), mos.dz) - mos.tx0 * 256), x1 = Math.min(mos.W - 1, lngToX(b.getEast(), mos.dz) - mos.tx0 * 256);
    const y0 = Math.max(step / 2, latToY(b.getNorth(), mos.dz) - mos.ty0 * 256), y1 = Math.min(mos.H - 1, latToY(b.getSouth(), mos.dz) - mos.ty0 * 256);
    const feats = []; let up = 0, dn = 0;
    if (z >= MIN_ZOOM) {
      const gx0 = Math.ceil(x0 / step) * step, gy0 = Math.ceil(y0 / step) * step;
      for (let py = gy0; py <= y1; py += step) for (let px = gx0; px <= x1; px += step) {
        const fl = flowAt(terrainAt(px, py), C);
        if (!fl.dir) continue;
        if (fl.dir > 0) up++; else dn++;
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [xToLng(mos.tx0 * 256 + px, mos.dz), yToLat(mos.ty0 * 256 + py, mos.dz)] },
          properties: { dir: fl.dir, k: +fl.k.toFixed(2), b: Math.round(fl.bearing) } });
      }
    }
    map.getSource('th-arrows').setData({ type: 'FeatureCollection', features: feats });
    const pools = z >= MIN_ZOOM && drawPool(C);
    // Panel line: what the model sees for this hour.
    const when = fc.label(true);
    const s = C.sun.alt > 0 ? 'sun ' + Math.round(C.sun.alt) + '° up' : 'sun down';
    const what = !feats.length && !pools ? 'little thermal flow' : up > dn * 1.5 ? 'mostly rising uphill' : dn > up * 1.5 ? 'mostly sinking downhill' : 'mixed (turning over)';
    status(when + ': ' + s + (C.haveWx ? ', ' + Math.round(C.cloud) + '% cloud, wind ' + Math.round(C.wind) + ' mph' : '') + '. ' +
      what.charAt(0).toUpperCase() + what.slice(1) + (pools ? ', cold air pooling in low spots' : '') + '.' +
      (C.calm < 0.35 ? ' Wind this strong mostly overrides thermals.' : '') + (C.haveWx ? '' : ' (Forecast not loaded: assuming partly cloudy, light wind.)'));
  }
  function clearDraw() {
    ['th-arrows', 'th-pool'].forEach(id => { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); });
    ['th-up', 'th-down'].forEach(id => { if (map.hasImage(id)) map.removeImage(id); });
    clearTimeout(poolPause); poolCanvas = null;
  }

  async function refresh() {
    if (!on) return;
    if (busy) { again = true; return; }
    if (map.getZoom() < MIN_ZOOM) {
      if (map.getSource('th-arrows')) map.getSource('th-arrows').setData({ type: 'FeatureCollection', features: [] });
      if (map.getLayer('th-pool')) map.setLayoutProperty('th-pool', 'visibility', 'none');
      status('Zoom in to see thermals.');
      return;
    }
    if (map.getLayer('th-pool')) map.setLayoutProperty('th-pool', 'visibility', 'visible');
    busy = true;
    try {
      const v = viewTiles();
      if (v.nx * v.ny > MAX_TILES) { status('Zoom in a little more to see thermals.'); return; }
      const wxJob = fetchWx().catch(err => { console.warn('Thermals weather:', err.message); });
      if (!covers(mos, v)) { status('Loading terrain...'); mos = await buildMosaic(v); }
      await wxJob;
      if (on) draw();
    } catch (err) {
      console.warn('Thermals:', err.message);
      status('Could not load terrain for thermals. Check your connection.');
    } finally {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  }

  // ---- Tap: thermals at that spot (app.js adds it to the land popup) ----------------------------------
  window.MHM.thermalPop = lngLat => {
    if (!on || !mos || !last || map.getZoom() < MIN_ZOOM) return null;
    const px = lngToX(lngLat.lng, mos.dz) - mos.tx0 * 256, py = latToY(lngLat.lat, mos.dz) - mos.ty0 * 256;
    if (px < 0 || py < 0 || px >= mos.W || py >= mos.H) return null;
    const t = terrainAt(px, py), C = conditions(), fl = flowAt(t, C);
    const strength = fl.k > 0.6 ? 'strong' : fl.k > 0.3 ? 'moderate' : 'light';
    let msg;
    if (fl.dir > 0) msg = 'Rising uphill toward ' + compass(fl.bearing) + ' (' + strength + '). Scent drifts up the slope.';
    else if (fl.dir < 0) msg = 'Sinking downhill toward ' + compass(fl.bearing) + ' (' + strength + '). Scent drifts down the slope.';
    else msg = fl.pool > 0.2 ? 'Little flow here.' : t.slope < 1.5 ? 'Flat: little thermal flow; the wind decides.' : 'Little thermal flow (turning over, or the wind is in charge).';
    if (fl.pool > 0.2) msg += ' Cold air pools in this low spot: scent settles and hangs here.';
    const el = document.createElement('div');
    el.className = 'pop crop-pop';
    el.innerHTML = '<div class="crop-guess"><b>Thermals</b> (' + esc(fc.label(true)) + '): ' + esc(msg) +
      '<br><small>' + Math.round(t.slope) + '° slope facing ' + compass((t.up + 180) % 360) + ', ' + Math.round(t.elev * 3.28084).toLocaleString() + ' ft' +
      (C.calm < 0.35 ? '. Wind ' + Math.round(C.wind) + ' mph mostly overrides thermals.' : '') + '</small></div>';
    return el;
  };

  // ---- On / off -------------------------------------------------------------------------------------
  const onMove = () => { clearTimeout(moveTimer); moveTimer = setTimeout(refresh, 500); };
  const onHour = () => { if (on) refresh(); };
  fc.on(onHour);
  function onFn() {
    if (on) return;
    on = true; box.hidden = false;
    map.on('moveend', onMove);
    window.MHM.onLoad(refresh);
  }
  function offFn() {
    if (!on) return;
    on = false; box.hidden = true;
    map.off('moveend', onMove); clearTimeout(moveTimer);
    clearDraw(); mos = null; last = null; tiles.clear(); status('');
  }
  // Keep "Now" current while the page stays open.
  setInterval(() => { if (on && !fc.hour && !document.hidden && mos) draw(); }, 10 * 60e3);
  window.MHM.thermals = { on: onFn, off: offFn, state: () => ({ on, mosaic: mos && { dz: mos.dz, W: mos.W, H: mos.H, m: +mos.m.toFixed(1) }, last }),
    whatIf: w => { whatIf = w || null; if (on) draw(); } };
  if ($('chkThermals').checked) onFn();
})();
