// Extras > Thermals: predicted thermal air flow from the terrain, the sun and the forecast, at the
// wind and weather Time slider's hour. Loaded only when switched on (app.js); off() removes it all.
//   Moving orange streaks: air (and scent) rising uphill, on slopes the sun is heating.
//   Moving blue streaks:   air sinking downhill: evenings, nights, and shaded slopes early and late.
//   Soft blue haze:        cold air settling in low spots and valley bottoms.
// A one-line headline says what the air is doing; the scent cones at stands (wx.js) blend in the
// thermal drift while this is on. Light wind lets thermals rule; about 15 mph and up overrides them.
// A model, not a measurement.
// Data: terrain from the AWS Terrain Tiles (Mapzen "Terrarium", USGS 3DEP in the US, free, no
// key); cloud cover and wind from Open-Meteo (NOAA models); the sun's position is calculated here.

(function () {
  'use strict';
  const { map, esc, $ } = window.MHM;
  const fc = window.MHM.fc;
  const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
  const API = 'https://api.open-meteo.com/v1/forecast';
  const MIN_ZOOM = 11, MAX_DEM = 14, MAX_TILES = 36;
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
    '<div class="th-head"><span class="th-ico" id="thIco"></span><div><b id="thWhat">Loading…</b><span id="thSub"></span></div></div>' +
    '<p class="th-why" id="thWhy"></p>' +
    '<div class="crop-legend" aria-hidden="true" style="padding-top:2px"><span><i style="background:#ff7a1a"></i>Rising</span><span><i style="background:#3498ff"></i>Sinking</span><span><i style="background:rgba(90,160,255,.45)"></i>Cold air settles</span></div>' +
    '<p class="small" id="thCones">Turn on <b>Cones at pins</b> (Wind and weather) to see where your scent goes from each stand, wind and thermals together.</p>' +
    '<p class="small">Moves with the Time slider. Tap the map for a spot. A prediction from terrain, sun and forecast; real air in the woods varies.</p>';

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

  // ---- Drawing: moving streaks (like Wind flow) and a soft haze where cold air settles ----------------
  const CELLPX = 10;
  const UP_COL = 'rgba(255,122,26,0.95)', DOWN_COL = 'rgba(52,152,255,0.95)';
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let flowCv = null, field = null, particles = [], raf = 0, moving = false, viewStats = null;
  function makeCanvas() {
    const c = document.createElement('canvas');
    c.className = 'thermal-flow-canvas';
    c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    const mc = map.getCanvas(); mc.parentNode.insertBefore(c, mc.nextSibling);
    return c;
  }
  function sizeCanvas() {
    const mc = map.getCanvas(), w = mc.clientWidth, h = mc.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    flowCv.style.width = w + 'px'; flowCv.style.height = h + 'px';
    flowCv.width = Math.round(w * dpr); flowCv.height = Math.round(h * dpr);
    flowCv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const toMos = (lng, lat) => [lngToX(lng, mos.dz) - mos.tx0 * 256, latToY(lat, mos.dz) - mos.ty0 * 256];
  // Screen-space flow: px per frame and rising/sinking for each CELLPX block.
  function buildField(C) {
    const [w, h] = sizeCanvas(), cols = Math.ceil(w / CELLPX) + 1, rows = Math.ceil(h / CELLPX) + 1;
    const fx = new Float32Array(cols * rows), fy = new Float32Array(cols * rows), sg = new Int8Array(cols * rows), kk = new Float32Array(cols * rows);
    const c = map.getCenter(), p0 = map.project(c), d = 0.001, pe = map.project([c.lng + d, c.lat]), pn = map.project([c.lng, c.lat + d]);
    const ex = [pe.x - p0.x, pe.y - p0.y], nx = [pn.x - p0.x, pn.y - p0.y], le = Math.hypot(ex[0], ex[1]) || 1, ln = Math.hypot(nx[0], nx[1]) || 1;
    ex[0] /= le; ex[1] /= le; nx[0] /= ln; nx[1] /= ln;
    let up = 0, dn = 0, pool = 0, n = 0;
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
      const ll = map.unproject([q * CELLPX, r * CELLPX]), [px, py] = toMos(ll.lng, ll.lat);
      if (px < 0 || py < 0 || px >= mos.W || py >= mos.H) continue;
      const fl = flowAt(terrainAt(px, py), C), k = r * cols + q; n++;
      if (fl.pool > 0.25) pool++;
      if (!fl.dir) continue;
      if (fl.dir > 0) up++; else dn++;
      const b = rad(fl.bearing), sp = 0.35 + 1.7 * fl.k, ux = Math.sin(b), uy = Math.cos(b);
      fx[k] = (ux * ex[0] + uy * nx[0]) * sp; fy[k] = (ux * ex[1] + uy * nx[1]) * sp; sg[k] = fl.dir; kk[k] = fl.k;
    }
    field = { cols, rows, fx, fy, sg, kk, w, h };
    viewStats = { up: up / Math.max(1, n), dn: dn / Math.max(1, n), pool: pool / Math.max(1, n) };
    flowCv.getContext('2d').clearRect(0, 0, w, h);
    const want = Math.max(300, Math.min(2200, Math.round(w * h / 420 * Math.min(1, (viewStats.up + viewStats.dn) * 1.6))));
    particles = []; for (let i = 0; i < want; i++) particles.push(spawn({}));
    start();
  }
  function at(x, y) {
    const f = field, q = clamp(x / CELLPX, 0, f.cols - 2), r = clamp(y / CELLPX, 0, f.rows - 2), i = Math.floor(q), j = Math.floor(r), tx = q - i, ty = r - j, k = j * f.cols + i;
    const L = a => (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - ty) + (a[k + f.cols] * (1 - tx) + a[k + f.cols + 1] * tx) * ty;
    return [L(f.fx), L(f.fy), f.sg[Math.round(r) * f.cols + Math.round(q)]];
  }
  // New streaks start where there's flow to show.
  function spawn(p) {
    for (let t = 0; t < 6; t++) { p.x = Math.random() * field.w; p.y = Math.random() * field.h; const v = at(p.x, p.y); if (v[2]) break; }
    p.age = Math.floor(Math.random() * 70); return p;
  }
  function frame() {
    raf = 0;
    if (!on || moving || !field || document.hidden) return;
    const g = flowCv.getContext('2d'), f = field;
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = 'rgba(0,0,0,0.92)'; g.fillRect(0, 0, f.w, f.h); g.globalCompositeOperation = 'source-over';
    g.lineWidth = 1.8; g.lineCap = 'round';
    const upPath = new Path2D(), dnPath = new Path2D();
    for (const p of particles) {
      const [dx, dy, s] = at(p.x, p.y), nx = p.x + dx, ny = p.y + dy;
      if (++p.age > 80 || !s || nx < 0 || ny < 0 || nx > f.w || ny > f.h) { spawn(p); p.age = 0; continue; }
      const path = s > 0 ? upPath : dnPath; path.moveTo(p.x, p.y); path.lineTo(nx, ny);
      p.x = nx; p.y = ny;
    }
    g.strokeStyle = UP_COL; g.stroke(upPath); g.strokeStyle = DOWN_COL; g.stroke(dnPath);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (reduced) { // a still picture of short strokes instead of motion
      const g = flowCv.getContext('2d'); g.lineWidth = 2; g.lineCap = 'round';
      for (let y = 10; y < field.h; y += 26) for (let x = 10; x < field.w; x += 26) { const [dx, dy, s] = at(x, y); if (!s) continue; g.strokeStyle = s > 0 ? UP_COL : DOWN_COL; g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx * 7, y + dy * 7); g.stroke(); }
      return;
    }
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stopFlow() { if (raf) cancelAnimationFrame(raf); raf = 0; if (flowCv) flowCv.getContext('2d').clearRect(0, 0, flowCv.width, flowCv.height); }
  let poolCanvas = null, poolPause = 0;
  function drawPool(C) {
    const M = mos, f = Math.min(1, 640 / Math.max(M.W, M.H)), w = Math.max(1, Math.round(M.W * f)), h = Math.max(1, Math.round(M.H * f));
    if (!poolCanvas) poolCanvas = document.createElement('canvas');
    poolCanvas.width = w; poolCanvas.height = h;
    const g = poolCanvas.getContext('2d'), img = g.createImageData(w, h), d = img.data;
    if (C.night > 0.02 || C.day < 0.98) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = flowAt(terrainAt((x + 0.5) / f, (y + 0.5) / f), C).pool;
      if (p > 0.05) { const i = (y * w + x) * 4; d[i] = 90; d[i + 1] = 160; d[i + 2] = 255; d[i + 3] = Math.round(110 * p); }
    }
    g.putImageData(img, 0, 0);
    const coords = [[xToLng(M.tx0 * 256, M.dz), yToLat(M.ty0 * 256, M.dz)], [xToLng((M.tx0 + M.nx) * 256, M.dz), yToLat(M.ty0 * 256, M.dz)],
      [xToLng((M.tx0 + M.nx) * 256, M.dz), yToLat((M.ty0 + M.ny) * 256, M.dz)], [xToLng(M.tx0 * 256, M.dz), yToLat((M.ty0 + M.ny) * 256, M.dz)]];
    const src = map.getSource('th-pool');
    if (src) { src.setCoordinates(coords); src.play(); clearTimeout(poolPause); poolPause = setTimeout(() => { const s2 = map.getSource('th-pool'); if (s2) s2.pause(); }, 300); }
    else {
      map.addSource('th-pool', { type: 'canvas', canvas: poolCanvas, coordinates: coords, animate: false, attribution: 'Terrain: AWS Terrain Tiles (USGS 3DEP) · Thermals forecast: Open-Meteo' });
      map.addLayer({ id: 'th-pool', type: 'raster', source: 'th-pool', paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, map.getLayer('wind') ? 'wind' : undefined);
    }
  }

  // ---- The headline -----------------------------------------------------------------------------------------
  const ICON = {
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l6 7h-4v10h-4V10H6z" fill="#ff7a1a"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21l6-7h-4V4h-4v10H6z" fill="#3498ff"/></svg>',
    mixed: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3l4.5 5.5H10V14H6V8.5H3.5z" fill="#ff7a1a"/><path d="M16 21l4.5-5.5H18V10h-4v5.5h-2.5z" fill="#3498ff"/></svg>',
    wind: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    flat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16M4 14h16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  };
  function headline(C) {
    const v = viewStats || { up: 0, dn: 0, pool: 0 }, any = v.up + v.dn;
    let k, what, why;
    if (C.calm < 0.35) { k = 'wind'; what = 'Wind in charge'; why = 'At ' + Math.round(C.wind) + ' mph the wind carries your scent; thermals hardly matter.'; }
    else if (any < 0.06) { k = 'flat'; what = 'Little thermal flow'; why = C.cloud > 80 ? 'Heavy cloud keeps thermals weak; the wind decides.' : 'Not much heating or cooling right now; the wind decides.'; }
    else if (v.up > v.dn * 2) { k = 'up'; what = 'Rising uphill'; why = 'The sun is warming the slopes: scent drifts up them.'; }
    else if (v.dn > v.up * 2) { k = 'down'; what = 'Sinking downhill'; why = 'The air is cooling: scent drains down the slopes' + (v.pool > 0.04 ? ' and settles in low spots.' : '.'); }
    else { k = 'mixed'; what = 'Turning over'; why = 'Sunny slopes are rising while shaded ones still drain.'; }
    $('thIco').innerHTML = ICON[k]; $('thIco').className = 'th-ico ' + k;
    $('thWhat').textContent = what;
    $('thSub').textContent = fc.label(true) + ' · ' + (C.sun.alt > 0 ? 'sun ' + Math.round(C.sun.alt) + '° up' : 'sun down') + (C.haveWx ? ' · ' + Math.round(C.cloud) + '% cloud · wind ' + Math.round(C.wind) + ' mph' : ' · forecast not loaded');
    $('thWhy').textContent = why;
  }
  function message(what, why) { $('thIco').innerHTML = ICON.flat; $('thIco').className = 'th-ico flat'; $('thWhat').textContent = what; $('thSub').textContent = ''; $('thWhy').textContent = why || ''; }
  function paintCones() { const c = $('thCones'); if (c) c.hidden = !!($('chkCones') && $('chkCones').checked); }

  function draw() {
    if (!on || !mos) return;
    const C = conditions(); last = C;
    if (!moving) buildField(C);
    drawPool(C);
    headline(C);
    if (window.MHM.refreshCones) window.MHM.refreshCones();
  }
  function clearDraw() {
    stopFlow(); field = null; particles = [];
    ['th-pool'].forEach(id => { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); });
    clearTimeout(poolPause); poolCanvas = null;
  }

  async function refresh() {
    if (!on) return;
    if (busy) { again = true; return; }
    if (map.getZoom() < MIN_ZOOM) {
      stopFlow(); field = null;
      if (map.getLayer('th-pool')) map.setLayoutProperty('th-pool', 'visibility', 'none');
      message('Zoom in to see thermals', 'Thermals follow the shape of the land, so they show from about a mile across or closer.');
      return;
    }
    if (map.getLayer('th-pool')) map.setLayoutProperty('th-pool', 'visibility', 'visible');
    busy = true;
    try {
      const v = viewTiles();
      if (v.nx * v.ny > MAX_TILES) { message('Zoom in a little more', ''); return; }
      const wxJob = fetchWx().catch(err => { console.warn('Thermals weather:', err.message); });
      if (!covers(mos, v)) { message('Loading terrain…', ''); mos = await buildMosaic(v); }
      await wxJob;
      if (on) draw();
    } catch (err) {
      console.warn('Thermals:', err.message);
      message('Could not load terrain', 'Check your connection.');
    } finally {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  }

  // ---- For the scent cones (wx.js): the thermal drift at a spot, at the slider's hour -------------------------
  window.MHM.thermalVector = (lng, lat) => {
    if (!on || !mos || !last || map.getZoom() < MIN_ZOOM) return null;
    const [px, py] = toMos(lng, lat);
    if (px < 0 || py < 0 || px >= mos.W || py >= mos.H) return null;
    const fl = flowAt(terrainAt(px, py), last);
    return fl.dir ? { dir: fl.dir, k: fl.k, bearing: fl.bearing, pool: fl.pool } : { dir: 0, k: 0, bearing: 0, pool: fl.pool };
  };

  // ---- Tap: thermals at that spot (app.js adds it to the land popup) ----------------------------------
  window.MHM.thermalPop = lngLat => {
    if (!on || !mos || !last || map.getZoom() < MIN_ZOOM) return null;
    const [px, py] = toMos(lngLat.lng, lngLat.lat);
    if (px < 0 || py < 0 || px >= mos.W || py >= mos.H) return null;
    const t = terrainAt(px, py), C = conditions(), fl = flowAt(t, C);
    const strength = fl.k > 0.6 ? 'strong' : fl.k > 0.3 ? 'moderate' : 'light';
    let msg = fl.dir > 0 ? 'Rising uphill toward ' + compass(fl.bearing) + ' (' + strength + '): scent drifts up the slope.'
      : fl.dir < 0 ? 'Sinking downhill toward ' + compass(fl.bearing) + ' (' + strength + '): scent drifts down the slope.'
      : t.slope < 1.5 ? 'Flat ground: the wind decides.' : 'Little thermal flow here right now.';
    if (fl.pool > 0.2) msg += ' Cold air settles in this low spot, so scent hangs here.';
    const el = document.createElement('div');
    el.className = 'pop crop-pop';
    el.innerHTML = '<div class="crop-guess"><b>Thermals</b> ' + esc(fc.label(true)) + ': ' + esc(msg) + '<br><small>' + Math.round(t.slope) + '° slope facing ' + compass((t.up + 180) % 360) + ' · ' + Math.round(t.elev * 3.28084).toLocaleString() + ' ft</small></div>';
    return el;
  };

  // ---- On / off -------------------------------------------------------------------------------------
  const onMoveStart = () => { moving = true; stopFlow(); };
  const onMove = () => { moving = false; clearTimeout(moveTimer); moveTimer = setTimeout(refresh, 350); };
  const onResize = () => { if (on && mos && !moving && last) buildField(last); };
  const onVis = () => { if (!document.hidden && on && field) start(); };
  const onHour = () => { if (on) refresh(); };
  fc.on(onHour);
  function onFn() {
    if (on) return;
    on = true; box.hidden = false;
    flowCv = makeCanvas();
    map.on('movestart', onMoveStart); map.on('moveend', onMove); map.on('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    if ($('chkCones')) $('chkCones').addEventListener('change', paintCones);
    paintCones();
    window.MHM.onLoad(refresh);
  }
  function offFn() {
    if (!on) return;
    on = false; box.hidden = true;
    map.off('movestart', onMoveStart); map.off('moveend', onMove); map.off('resize', onResize); clearTimeout(moveTimer);
    document.removeEventListener('visibilitychange', onVis);
    clearDraw(); if (flowCv) flowCv.remove(); flowCv = null;
    mos = null; last = null; viewStats = null; tiles.clear();
    if (window.MHM.refreshCones) window.MHM.refreshCones();
  }
  // Keep "Now" current while the page stays open.
  setInterval(() => { if (on && !fc.hour && !document.hidden && mos) draw(); }, 10 * 60e3);
  window.MHM.thermals = { on: onFn, off: offFn, state: () => ({ on, mosaic: mos && { dz: mos.dz, W: mos.W, H: mos.H, m: +mos.m.toFixed(1) }, last, view: viewStats, particles: particles.length }),
    whatIf: w => { whatIf = w || null; if (on) draw(); } };
  if ($('chkThermals').checked) onFn();
})();
