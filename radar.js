// Wind and weather > Radar: NWS NEXRAD weather radar (rain and snow), the last hour in 5-minute
// frames, then (Forecast, on by default) the next 6 hours of predicted radar from NOAA's HRRR
// model, with Play to loop it all. Off by default; when off nothing is downloaded and every
// layer is removed.
// Data: Iowa State University's Iowa Environmental Mesonet (free, no key, US only). Past frames
// are the NWS radar mosaic; forecast frames are the HRRR model's simulated radar, 15-minute steps,
// from the newest model run (it runs every hour and is ready 2-3 hours later, so frames are picked
// by their forecast time from that run). Each frame's tiles are named by their time (and run), so
// a frame never changes once loaded and the phone can cache it.
// The wind and weather Time slider is separate (Open-Meteo forecast, hourly).

(function () {
  'use strict';
  const { map } = window.MHM;
  // GitHub Pages ignores the ?v= tag, so for a few minutes after an update a phone can run this
  // file with an older index.html that lacks some controls. A missing control gets a stand-in
  // (not on the page) so the radar still works instead of the whole file stopping.
  const $ = id => document.getElementById(id) || document.createElement(/^chk|^radarFrame$|^radarOpacity$/.test(id) ? 'input' : 'span');
  const KEY = 'mhm.radar.v1';
  const IEM = 'https://mesonet.agron.iastate.edu/';
  const TILES = IEM + 'cache/tile.py/1.0.0/';
  const LATEST = IEM + 'data/gis/images/4326/USCOMP/n0q_0.json';
  const HRRR_RUN = IEM + 'data/gis/images/4326/hrrr/refd_0000.json';
  const PAST = 13;              // the last hour, every 5 minutes, latest included
  const MIN = 60e3, STEP = 5 * MIN, Q = 15 * MIN;
  const FC_FINE = 2 * 60 * MIN; // 15-minute forecast frames to +2 h ...
  const FC_END = 6 * 60 * MIN;  // ... then every 30 minutes to +6 h
  const HRRR_MAX = 18 * 60;     // the model's forecast goes 18 hours (minutes)
  const PLAY_MS = 550;          // per frame
  const HOLD_NOW = 1100;        // pause on the latest radar before the forecast
  const HOLD_END = 1800;        // pause on the last frame before looping
  const REFRESH_MS = 5 * MIN;

  const pref = (() => { try { return Object.assign({ on: false, opacity: 70, forecast: true }, JSON.parse(localStorage.getItem(KEY))); } catch (e) { return { on: false, opacity: 70, forecast: true }; } })();
  const savePref = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* storage blocked */ } };

  // A frame: { key, t (ms, its valid time), fc (forecast?), tiles }
  let frames = [];
  let nowIdx = 0;               // index of the latest radar (past) frame
  let frame = 0;                // index shown
  let run = null;               // HRRR run time (ms) the forecast frames come from
  const added = new Set();      // frame keys with a source + layer on the map
  let playTimer = null, refreshTimer = null, busy = false, again = false;

  const p2 = n => String(n).padStart(2, '0');
  const stamp = t => { const d = new Date(t); return d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()); };
  const sid = key => 'radar-' + key;
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const span = ms => { const m = Math.round(Math.abs(ms) / MIN), h = Math.floor(m / 60); return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; };
  const status = t => { $('radarStatus').textContent = t || ''; };

  // ---- Times -----------------------------------------------------------------------------------------
  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('answered ' + res.status);
    return res.json();
  }
  async function latestTime() {
    try { const t = Date.parse((await getJson(LATEST)).meta.valid); if (!isNaN(t)) return t; }
    catch (err) { console.warn('Radar time:', err.message); }
    // Fallback: radar is usually ready about 10 minutes after the scan.
    return Math.floor((Date.now() - 10 * MIN) / STEP) * STEP;
  }
  async function hrrrRun() {
    try { const t = Date.parse((await getJson(HRRR_RUN)).model_init_utc); if (!isNaN(t)) return t; }
    catch (err) { console.warn('Radar forecast run:', err.message); }
    return null;
  }
  function buildFrames(latest, runT) {
    const out = [];
    for (let k = PAST - 1; k >= 0; k--) {
      const t = latest - k * STEP;
      out.push({ key: 'p' + stamp(t), t, fc: false, tiles: TILES + 'ridge::USCOMP-N0Q-' + stamp(t) + '/{z}/{x}/{y}.png' });
    }
    if (pref.forecast && runT) {
      let t = Math.floor(latest / Q) * Q + Q; // next quarter hour after the latest radar
      while (t <= latest + FC_END) {
        const m = Math.round((t - runT) / MIN);
        if (m >= 0 && m <= HRRR_MAX && m % 15 === 0) {
          const f = 'F' + String(m).padStart(4, '0');
          out.push({ key: 'f' + stamp(runT) + f, t, fc: true, tiles: TILES.replace('https://', PROTO + '://') + 'hrrr::REFD-' + f + '-' + stamp(runT) + '/{z}/{x}/{y}.png' });
        }
        t += t - latest < FC_FINE ? Q : 2 * Q;
      }
    }
    return out;
  }

  // ---- Forecast tile cleanup -------------------------------------------------------------------------
  // The model's simulated radar includes very weak returns (cloud and drizzle-that-never-lands,
  // roughly under 10 dBZ), drawn as grays and dull blues, which would tint most of the map. Forecast
  // tiles go through this protocol, which makes those pixels see-through; the light cyan and up
  // (light rain and snow) stay. Measured radar is left exactly as the NWS draws it.
  const PROTO = 'mhmradarfc';
  function weak(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), v = max / 255, sat = max ? (max - min) / max : 0;
    if (sat < 0.3) return v < 0.95; // grays (bright white is the very top of the scale: keep)
    let h;
    if (max === r) h = ((g - b) / (max - min)) % 6; else if (max === g) h = (b - r) / (max - min) + 2; else h = (r - g) / (max - min) + 4;
    h = (h * 60 + 360) % 360;
    return h >= 200 && h <= 260 && v < 0.8; // dull blues
  }
  // A plain page canvas: OffscreenCanvas's 2D drawing is missing on some phones (older iPhones).
  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  const toPng = c => new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('no png'))), 'image/png'));
  let cleanOk = true; // set false after the first failure: the rest of the tiles skip the cleanup
  async function clean(blob) {
    const bmp = await createImageBitmap(blob);
    const c = makeCanvas(bmp.width, bmp.height), ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no 2d canvas');
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && weak(d[i], d[i + 1], d[i + 2])) d[i + 3] = 0;
    ctx.putImageData(img, 0, 0);
    return (await toPng(c)).arrayBuffer();
  }
  try {
    maplibregl.addProtocol(PROTO, async (params, abort) => {
      const res = await fetch(params.url.replace(PROTO + '://', 'https://'), { signal: abort && abort.signal });
      if (!res.ok) throw new Error('Radar forecast tile ' + res.status);
      const blob = await res.blob();
      if (cleanOk && window.createImageBitmap) {
        try { return { data: await clean(blob) }; }
        catch (err) { cleanOk = false; console.warn('Radar forecast cleanup off:', err.message); }
      }
      return { data: await blob.arrayBuffer() }; // the tile as Iowa State draws it
    });
  } catch (err) { console.warn('Radar forecast protocol:', err.message); }

  // ---- Map layers ------------------------------------------------------------------------------------
  // Over the base map, contours and public land; under the wind arrows, cones, pins and lines.
  const before = () => (map.getLayer('wind') ? 'wind' : undefined);
  function addFrame(f) {
    if (added.has(f.key)) return;
    const id = sid(f.key);
    if (!map.getSource(id)) {
      map.addSource(id, {
        // Ask for tiles only as fine as the data (radar mosaic ~0.5 km cells ~ zoom 8; the HRRR
        // model 3 km ~ zoom 6) and let the map blend between cells, instead of magnifying blocks.
        type: 'raster', tileSize: 256, maxzoom: f.fc ? 6 : 8, tiles: [f.tiles],
        attribution: (f.fc ? 'Radar forecast: NOAA HRRR' : 'Radar: NWS NEXRAD') + ' via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a>',
      });
    }
    if (!map.getLayer(id)) map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before());
    added.add(f.key);
  }
  function removeKey(key) {
    const id = sid(key);
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
    added.delete(key);
  }
  const removeAll = () => { [...added].forEach(removeKey); displayed = null; };
  // Every frame goes on the map (see-through) as soon as the radar is on, so its tiles download
  // in the background and the slider and Play never have to wait on, or flash, a half-loaded frame.
  const loadAll = () => frames.forEach(addFrame);
  // A frame is ready when the map has every tile it needs for the area on screen.
  const ready = f => added.has(f.key) && !!map.getSource(sid(f.key)) && map.isSourceLoaded(sid(f.key));
  const readyCount = () => frames.filter(ready).length;
  let displayed = null;  // key of the frame actually drawn (it can lag the slider while loading)
  let blank = false;     // the main time bar is past the end of the radar forecast: draw nothing
  const changeFns = [];  // the main time bar (timebar.js) follows the radar
  const emit = () => changeFns.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  let paintQueued = 0;
  // Draw the slider's frame if it's ready; otherwise keep the last good one on screen.
  function paint(force) {
    paintQueued = 0;
    if (!pref.on || !frames.length) return;
    if (blank) {
      if (displayed) { added.forEach(k => map.setPaintProperty(sid(k), 'raster-opacity', 0)); displayed = null; }
      labels(); progress(); emit(); return;
    }
    const f = frames[frame];
    // The slider's frame if it's ready; else the one already up; else (nothing up yet) the
    // slider's frame as its tiles arrive, rather than a blank map.
    const target = f && ready(f) ? f.key : displayed && added.has(displayed) ? displayed : f && added.has(f.key) ? f.key : null;
    if (target && (force || target !== displayed)) {
      added.forEach(k => map.setPaintProperty(sid(k), 'raster-opacity', k === target ? pref.opacity / 100 : 0));
      displayed = target;
    }
    labels();
    progress();
    emit();
  }
  const queuePaint = () => { if (!paintQueued) paintQueued = requestAnimationFrame(() => paint()); };
  map.on('sourcedata', e => { if (e.sourceId && e.sourceId.indexOf('radar-') === 0) queuePaint(); });
  map.on('moveend', queuePaint);
  let lastNote = '';
  function progress() {
    const n = readyCount(), all = frames.length;
    status(n < all ? 'Loading radar: ' + n + ' of ' + all + ' frames ready' + (playWaiting ? ' (Play starts when they are)' : '') + '...' : lastNote);
  }

  // ---- Showing a frame -------------------------------------------------------------------------------
  // The shown frame gets the chosen fill; every other loaded frame goes see-through (they stay
  // loaded so Play doesn't flicker).
  function show(i) {
    if (!frames.length) return;
    frame = Math.max(0, Math.min(frames.length - 1, i));
    blank = false;
    addFrame(frames[frame]);
    paint();
  }
  function labels() {
    const f = frames[frame];
    if (!f) return;
    if (blank) {
      $('radarWhen').textContent = 'Off the end'; $('radarWhen').classList.remove('is-fc');
      $('radarKind').textContent = 'Past the radar forecast'; $('radarKind').classList.remove('is-fc');
      return;
    }
    const s = $('radarFrame');
    s.max = String(frames.length - 1);
    s.value = String(frame);
    const when = $('radarWhen'), d = f.t - frames[nowIdx].t;
    when.textContent = clock(f.t) + (frame === nowIdx ? '' : ' (' + (d < 0 ? '-' : '+') + span(d) + ')');
    when.classList.toggle('is-fc', f.fc);
    $('radarKind').textContent = (ready(f) ? '' : 'Loading... ') + (f.fc ? 'Forecast (HRRR model)' : frame === nowIdx ? 'Latest radar' : 'Radar, measured');
    $('radarKind').classList.toggle('is-fc', f.fc);
    $('radarStamp').textContent = pref.on ? clock(frames[nowIdx].t) : '';
    drawScale();
  }
  // The strip under the slider: past hour on the left, forecast on the right, a mark at now.
  function drawScale() {
    const box = $('radarScale');
    const last = frames.length - 1;
    if (!pref.on || last < 1) { box.hidden = true; return; }
    box.hidden = false;
    const pct = nowIdx / last * 100;
    box.style.setProperty('--now', pct + '%');
    const end = frames[last];
    box.innerHTML = '<span>-1 h</span><b>Now</b><span>' + (end.fc ? clock(end.t) : '') + '</span>';
    box.classList.toggle('has-fc', end.fc);
  }

  async function refresh() {
    if (!pref.on) return;
    if (busy) { again = true; return; }
    busy = true;
    if (!frames.length) status('Loading radar...');
    try {
      const [latest, runT] = await Promise.all([latestTime(), pref.forecast ? hrrrRun() : Promise.resolve(null)]);
      if (!pref.on) return;
      const next = buildFrames(latest, runT);
      const same = frames.length === next.length && frames.every((f, i) => f.key === next[i].key);
      if (same) { lastNote = note(latest, runT); progress(); return; }
      const shown = frames[frame] && frames[frame].key;
      const wasNow = !frames.length || frame === nowIdx;
      const keep = new Set(next.map(f => f.key));
      [...added].forEach(k => { if (!keep.has(k)) removeKey(k); });
      frames = next; run = runT;
      nowIdx = PAST - 1;
      if (displayed && !keep.has(displayed)) displayed = null;
      lastNote = note(latest, runT);
      const at = next.findIndex(f => f.key === shown);
      show(wasNow || at < 0 ? nowIdx : at);
      loadAll();
    } finally { busy = false; if (again) { again = false; refresh(); } }
  }
  function note(latest, runT) {
    const out = [];
    const age = Math.round((Date.now() - latest) / MIN);
    if (age > 30) out.push('Latest radar is ' + age + ' minutes old; the radar service may be behind.');
    if (pref.forecast && !runT) out.push('The radar forecast did not load. Check your connection.');
    else if (pref.forecast && runT) out.push('Forecast from the ' + clock(runT) + ' model run.');
    return out.join(' ');
  }

  // ---- Play ------------------------------------------------------------------------------------------
  function setPlayBtn() {
    const b = $('radarPlay'), on = !!playTimer;
    b.textContent = on ? 'Pause' : 'Play';
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Stop the loop' : pref.forecast ? 'Loop the last hour and the forecast' : 'Loop the last hour';
  }
  // Each step goes to the next frame that's ready; one still loading (say, after moving the map)
  // is skipped this time round, so the loop keeps an even pace instead of stuttering.
  let playWaiting = false, playStarted = 0;
  function tick() {
    const n = frames.length;
    if (!n) { playTimer = setTimeout(tick, 300); return; }
    // At the start, give the frames a few seconds to all arrive before moving.
    if (playWaiting) {
      if (readyCount() < n && Date.now() - playStarted < 12e3) { progress(); playTimer = setTimeout(tick, 250); return; }
      playWaiting = false; progress();
    }
    let next = frame;
    for (let k = 1; k <= n; k++) { const j = (frame + k) % n; if (ready(frames[j])) { next = j; break; } }
    show(next);
    const hold = frame === n - 1 ? HOLD_END : frame === nowIdx ? HOLD_NOW : PLAY_MS;
    playTimer = setTimeout(tick, hold);
  }
  function play() {
    if (playTimer || !frames.length) return;
    loadAll();
    playWaiting = readyCount() < frames.length; playStarted = Date.now();
    playTimer = setTimeout(tick, playWaiting ? 250 : PLAY_MS);
    setPlayBtn(); progress(); emit();
  }
  function stop() { const was = !!playTimer; clearTimeout(playTimer); playTimer = null; playWaiting = false; setPlayBtn(); if (frames.length) progress(); if (was) emit(); }

  // ---- On / off --------------------------------------------------------------------------------------
  function turnOn() {
    window.MHM.onLoad(() => { if (pref.on) refresh(); });
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
  }
  function turnOff() {
    stop();
    clearInterval(refreshTimer); refreshTimer = null;
    removeAll();
    frames = []; frame = 0; nowIdx = 0; run = null; displayed = null; lastNote = ''; blank = false;
    $('radarStamp').textContent = ''; $('radarWhen').textContent = 'Latest'; $('radarWhen').classList.remove('is-fc');
    $('radarKind').textContent = ''; $('radarKind').classList.remove('is-fc');
    $('radarScale').hidden = true; status('');
    emit();
  }

  $('chkRadar').checked = pref.on;
  $('chkRadar').addEventListener('change', e => {
    pref.on = e.target.checked; savePref();
    if (pref.on) {
      turnOn();
      // Open the branch so the controls are in view.
      const tw = document.querySelector('[aria-controls="kids-radar"]');
      if (tw && tw.getAttribute('aria-expanded') !== 'true') tw.click();
    } else turnOff();
  });
  $('chkRadarFc').checked = pref.forecast;
  $('chkRadarFc').addEventListener('change', e => {
    pref.forecast = e.target.checked; savePref(); setPlayBtn();
    if (!pref.on) return;
    // Rebuild the frame list with or without the forecast, back on the latest radar.
    [...added].forEach(k => { if (k[0] === 'f') removeKey(k); });
    if (displayed && displayed[0] === 'f') displayed = null;
    frames = [];
    refresh();
  });
  $('radarFrame').addEventListener('input', e => { if (!pref.on) return; stop(); show(+e.target.value); });
  $('radarPlay').addEventListener('click', () => {
    if (!pref.on) { $('chkRadar').checked = true; $('chkRadar').dispatchEvent(new Event('change')); }
    if (playTimer) { stop(); return; }
    if (frames.length) { play(); return; }
    const wait = setInterval(() => { if (frames.length) { clearInterval(wait); play(); } else if (!pref.on) clearInterval(wait); }, 300);
  });
  $('radarOpacity').value = String(pref.opacity);
  $('radarOpacityVal').textContent = pref.opacity + '%';
  $('radarOpacity').addEventListener('input', e => {
    pref.opacity = +e.target.value; savePref();
    $('radarOpacityVal').textContent = pref.opacity + '%';
    if (pref.on && frames.length) paint(true);
  });
  // Screen hidden: stop the loop (battery); catch up when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (playTimer) stop(); }
    else if (pref.on) refresh();
  });

  setPlayBtn();
  if (pref.on) turnOn();
  window.MHM.radar = {
    on: () => { if (!pref.on) $('chkRadar').click(); }, off: () => { if (pref.on) $('chkRadar').click(); }, run: () => run,
    // For the main time bar (timebar.js).
    timeline: () => ({ on: pref.on, frames: frames.map(f => ({ t: f.t, fc: f.fc })), frame, nowIdx, blank, playing: !!playTimer }),
    go: i => { stop(); if (i < 0) { blank = true; paint(); } else show(i); },
    togglePlay: () => $('radarPlay').click(),
    onChange: fn => changeFns.push(fn),
  };
})();
