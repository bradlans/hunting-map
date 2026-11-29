// Wind and weather > Radar: NWS NEXRAD weather radar (rain and snow), the last hour in 5-minute
// frames, with Play to loop it. Off by default; when off nothing is downloaded and every layer is
// removed. Data: Iowa State University's Iowa Environmental Mesonet, which mosaics the NWS radars
// into map tiles every 5 minutes (free, no key, US only). Each frame's tiles are named by their
// time, so a frame never changes once loaded and the phone can cache it.
// This is measured (past) radar, not a forecast; the Time slider for wind and weather is separate.

(function () {
  'use strict';
  const { map, $ } = window.MHM;
  const KEY = 'mhm.radar.v1';
  const IEM = 'https://mesonet.agron.iastate.edu/';
  const LATEST = IEM + 'data/gis/images/4326/USCOMP/n0q_0.json';
  const FRAMES = 13;            // the last hour, every 5 minutes, latest included
  const STEP = 5 * 60e3;
  const PLAY_MS = 550;          // per frame
  const HOLD_MS = 1800;         // pause on the latest frame before looping
  const REFRESH_MS = 5 * 60e3;

  const pref = (() => { try { return Object.assign({ on: false, opacity: 70 }, JSON.parse(localStorage.getItem(KEY))); } catch (e) { return { on: false, opacity: 70 }; } })();
  const savePref = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* storage blocked */ } };

  let times = [];               // ms, oldest first; last one is the latest radar
  let frame = FRAMES - 1;       // index into times
  let added = new Set();        // frame times (ms) that have a source + layer on the map
  let playTimer = null, refreshTimer = null, busy = false;

  const stamp = t => { const d = new Date(t); return d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()); };
  const p2 = n => String(n).padStart(2, '0');
  const id = t => 'radar-' + stamp(t);
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const status = t => { $('radarStatus').textContent = t || ''; };

  // ---- Frames --------------------------------------------------------------------------------------
  async function latestTime() {
    try {
      const res = await fetch(LATEST, { cache: 'no-store' });
      if (!res.ok) throw new Error('answered ' + res.status);
      const t = Date.parse((await res.json()).meta.valid);
      if (!isNaN(t)) return t;
    } catch (err) { console.warn('Radar time:', err.message); }
    // Fallback: radar is usually ready about 10 minutes after the scan.
    return Math.floor((Date.now() - 10 * 60e3) / STEP) * STEP;
  }
  function before() {
    // Over the base map, contours and public land; under the wind arrows, cones, pins and lines.
    return map.getLayer('wind') ? 'wind' : undefined;
  }
  function addFrame(t) {
    if (added.has(t)) return;
    const sid = id(t);
    if (!map.getSource(sid)) {
      map.addSource(sid, {
        type: 'raster', tileSize: 256, maxzoom: 10,
        tiles: [IEM + 'cache/tile.py/1.0.0/ridge::USCOMP-N0Q-' + stamp(t) + '/{z}/{x}/{y}.png'],
        attribution: 'Radar: NWS NEXRAD via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a>',
      });
    }
    if (!map.getLayer(sid)) {
      map.addLayer({ id: sid, type: 'raster', source: sid, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, before());
    }
    added.add(t);
  }
  function removeFrame(t) {
    const sid = id(t);
    if (map.getLayer(sid)) map.removeLayer(sid);
    if (map.getSource(sid)) map.removeSource(sid);
    added.delete(t);
  }
  function removeAll() { [...added].forEach(removeFrame); }

  // Show one frame: it gets the chosen fill, every other loaded frame goes see-through (they stay
  // loaded so Play doesn't flicker).
  function show(i) {
    if (!times.length) return;
    frame = Math.max(0, Math.min(times.length - 1, i));
    const t = times[frame];
    addFrame(t);
    added.forEach(x => map.setPaintProperty(id(x), 'raster-opacity', x === t ? pref.opacity / 100 : 0));
    $('radarFrame').value = String(frame);
    const latest = frame === times.length - 1;
    const ago = Math.round((times[times.length - 1] - t) / 60e3);
    $('radarWhen').textContent = clock(t) + (latest ? '' : ' (-' + ago + ' min)');
    $('radarStamp').textContent = pref.on ? clock(times[times.length - 1]) : '';
  }
  // Play needs every frame on the map so the tiles are already there when it gets to them.
  function loadAllFrames() { times.forEach(addFrame); }

  async function refresh() {
    if (!pref.on || busy) return;
    busy = true;
    if (!times.length) status('Loading radar...');
    try {
      const latest = await latestTime();
      if (!pref.on) return;
      const wasLatest = !times.length || frame === times.length - 1;
      const next = [];
      for (let k = FRAMES - 1; k >= 0; k--) next.push(latest - k * STEP);
      if (times.length && next[next.length - 1] === times[times.length - 1]) { status(ageNote()); return; }
      const keep = new Set(next);
      [...added].forEach(t => { if (!keep.has(t)) removeFrame(t); });
      const shownTime = times[frame];
      times = next;
      if (playTimer) loadAllFrames();
      show(wasLatest || !keep.has(shownTime) ? times.length - 1 : times.indexOf(shownTime));
      status(ageNote());
    } finally { busy = false; }
  }
  function ageNote() {
    if (!times.length) return '';
    const min = Math.round((Date.now() - times[times.length - 1]) / 60e3);
    return min > 30 ? 'Latest radar is ' + min + ' minutes old; the radar service may be behind.' : '';
  }

  // ---- Play ------------------------------------------------------------------------------------------
  function setPlayBtn() {
    const b = $('radarPlay'), on = !!playTimer;
    b.textContent = on ? 'Pause' : 'Play';
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Stop the loop' : 'Loop the last hour';
  }
  function tick() {
    const last = frame >= times.length - 1;
    show(last ? 0 : frame + 1);
    playTimer = setTimeout(tick, frame === times.length - 1 ? HOLD_MS : PLAY_MS);
  }
  function play() {
    if (playTimer || !times.length) return;
    loadAllFrames();
    playTimer = setTimeout(tick, PLAY_MS);
    setPlayBtn();
  }
  function stop() { clearTimeout(playTimer); playTimer = null; setPlayBtn(); }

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
    times = []; frame = FRAMES - 1;
    $('radarStamp').textContent = ''; $('radarWhen').textContent = 'Latest'; status('');
  }

  $('chkRadar').checked = pref.on;
  $('chkRadar').addEventListener('change', e => {
    pref.on = e.target.checked; savePref();
    if (pref.on) {
      turnOn();
      // Open the branch the first time so the controls are in view.
      const tw = document.querySelector('[aria-controls="kids-radar"]');
      if (tw && tw.getAttribute('aria-expanded') !== 'true') tw.click();
    } else turnOff();
  });
  $('radarFrame').addEventListener('input', e => { if (!pref.on) return; stop(); show(+e.target.value); });
  $('radarPlay').addEventListener('click', () => {
    if (!pref.on) { $('chkRadar').checked = true; $('chkRadar').dispatchEvent(new Event('change')); }
    if (playTimer) stop(); else if (times.length) play(); else { const wait = setInterval(() => { if (times.length) { clearInterval(wait); play(); } else if (!pref.on) clearInterval(wait); }, 300); }
  });
  $('radarOpacity').value = String(pref.opacity);
  $('radarOpacityVal').textContent = pref.opacity + '%';
  $('radarOpacity').addEventListener('input', e => {
    pref.opacity = +e.target.value; savePref();
    $('radarOpacityVal').textContent = pref.opacity + '%';
    if (pref.on && times.length) show(frame);
  });
  // Screen hidden: stop the loop (battery); catch up when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (playTimer) stop(); }
    else if (pref.on) refresh();
  });

  setPlayBtn();
  if (pref.on) turnOn();
  window.MHM.radar = { on: () => { if (!pref.on) $('chkRadar').click(); }, off: () => { if (pref.on) $('chkRadar').click(); } };
})();
