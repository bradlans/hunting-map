// The time bar along the bottom of the map: one slider for everything time-based.
// With Radar on it starts at the past hour of radar (5-minute steps), runs through the radar
// forecast (15 then 30 minutes, to +6 h) and on through the hourly forecast to +48 h; with Radar off
// it is just the hourly forecast. Wind cones, wind flow, the weather chip and thermals follow its
// hour (the same time as the sliders under Layers > Wind and weather); radar follows its exact
// frame, and shows nothing past the end of the radar forecast. Play loops the radar when Radar is
// on, or steps through the forecast hours when it's off.

(function () {
  'use strict';
  const { $ } = window.MHM;
  const fc = window.MHM.fc, R = window.MHM.radar;
  if (!fc || !R || !R.timeline) return; // an older cached page without these pieces
  const HOURS = 48, STEP_MS = 700, HOLD_MS = 1500;

  // ---- The bar -----------------------------------------------------------------------------------
  const bar = document.createElement('div');
  bar.className = 'timebar';
  bar.innerHTML = '<button type="button" class="tb-play" id="tbPlay" aria-pressed="false">Play</button>' +
    '<div class="tb-mid"><input type="range" id="tbRange" min="0" max="47" value="0" aria-label="Map time: radar and forecast">' +
    '<div class="tb-ticks" id="tbTicks" aria-hidden="true"></div></div>' +
    '<span class="tb-when" id="tbWhen">Now</span>';
  document.body.appendChild(bar);
  document.body.classList.add('has-timebar');

  // ---- Positions on the slider -----------------------------------------------------------------------
  const base = () => fc.time() * 1000 - fc.hour * 3600e3;          // top of this hour
  const hourFor = t => Math.max(0, Math.min(HOURS - 1, Math.floor((t - base()) / 3600e3)));
  let pos = [];   // { t, radar (frame index) | hour, fcast (forecast?) }
  function build() {
    const tl = R.timeline(), out = [];
    if (tl.on && tl.frames.length) tl.frames.forEach((f, i) => out.push({ t: f.t, radar: i, fcast: f.fc, now: i === tl.nowIdx }));
    const last = out.length ? out[out.length - 1].t : -Infinity;
    for (let h = 0; h < HOURS; h++) {
      const t = base() + h * 3600e3;
      if (t > last + 60e3) out.push({ t, hour: h, fcast: h > 0, now: !out.length && h === 0 });
    }
    return out;
  }
  // Where the slider should sit for what's on the map now.
  function current() {
    const tl = R.timeline();
    if (tl.on && tl.frames.length && !tl.blank) { const i = pos.findIndex(p => p.radar === tl.frame); if (i >= 0) return i; }
    const want = base() + fc.hour * 3600e3;
    let best = 0;
    pos.forEach((p, i) => { if (Math.abs(p.t - want) < Math.abs(pos[best].t - want)) best = i; });
    // With Radar on and the hour already covered by radar frames, the first hour slot after them.
    if (tl.on && tl.blank) { const j = pos.findIndex(p => p.hour != null && p.hour >= fc.hour); if (j >= 0) best = j; }
    return best;
  }

  // ---- Labels -------------------------------------------------------------------------------------------
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  function label(p) {
    if (!p) return '';
    if (p.now) return 'Now';
    const tl = R.timeline(), nowT = tl.on && tl.frames.length ? tl.frames[tl.nowIdx].t : base();
    const d = p.t - nowT, m = Math.round(Math.abs(d) / 60e3);
    if (d < 0) return clock(p.t) + ' (-' + m + ' min)';
    const sameDay = new Date(p.t).toDateString() === new Date().toDateString();
    const when = (sameDay ? '' : new Date(p.t).toLocaleDateString([], { weekday: 'short' }) + ' ') + clock(p.t);
    const h = Math.floor(m / 60), mm = m % 60;
    return when + ' (+' + (h ? h + ' h' + (h < 6 && mm >= 5 ? ' ' + mm + ' min' : '') : m + ' min') + ')';
  }
  // Marks under the slider: where Now is, and where the radar forecast ends.
  function ticks() {
    const n = pos.length - 1, el = $('tbTicks');
    if (n < 1) { el.innerHTML = ''; return; }
    const nowI = pos.findIndex(p => p.now), endR = pos.reduce((a, p, i) => (p.radar != null ? i : a), -1);
    const at = i => (i / n * 100).toFixed(2) + '%';
    el.innerHTML = (nowI >= 0 ? '<i class="now" style="left:' + at(nowI) + '"></i>' : '') +
      (endR > nowI && endR < n ? '<i class="radar-end" style="left:' + at(endR) + '" title="Radar forecast ends"></i>' : '') +
      (pos[n].t - pos[0].t > 30 * 3600e3 ? (() => { const k = pos.findIndex(p => new Date(p.t).getDate() !== new Date(pos[0].t).getDate()); return k > 0 ? '<i class="day" style="left:' + at(k) + '"></i>' : ''; })() : '');
  }

  // ---- Sync -------------------------------------------------------------------------------------------
  let quiet = false; // set while this file is changing radar/forecast itself
  function sync() {
    pos = build();
    const r = $('tbRange'), i = current(), p = pos[i];
    r.max = String(Math.max(0, pos.length - 1));
    if (+r.value !== i) r.value = String(i);
    const when = $('tbWhen');
    when.textContent = label(p);
    when.classList.toggle('is-fc', !!(p && p.fcast));
    ticks();
    const playing = R.timeline().playing || !!hourTimer;
    $('tbPlay').textContent = playing ? 'Pause' : 'Play';
    $('tbPlay').setAttribute('aria-pressed', String(playing));
  }
  // Move everything to slider position i.
  function go(i) {
    const p = pos[i];
    if (!p) return;
    quiet = true;
    try {
      const tl = R.timeline();
      if (p.radar != null) R.go(p.radar);
      else if (tl.on) R.go(-1);
      const h = hourFor(p.t);
      if (h !== fc.hour) fc.set(h);
    } finally { quiet = false; }
    sync();
  }
  // Radar moved on its own (its Play, its slider, a refresh): the forecast hour follows it.
  R.onChange(() => {
    if (!quiet) {
      const tl = R.timeline();
      if (tl.on && tl.frames.length && !tl.blank) {
        const h = hourFor(tl.frames[tl.frame].t);
        if (h !== fc.hour) { quiet = true; try { fc.set(h); } finally { quiet = false; } }
      }
    }
    sync();
  });
  // The forecast hour moved from the panel's sliders: radar follows when it covers that time.
  fc.on(() => {
    if (quiet) { sync(); return; }
    const tl = R.timeline();
    if (tl.on && tl.frames.length) {
      const want = base() + fc.hour * 3600e3 + (fc.hour ? 0 : Date.now() - base());
      const lastT = tl.frames[tl.frames.length - 1].t;
      quiet = true;
      try {
        if (fc.hour === 0) R.go(tl.nowIdx);
        else if (want <= lastT + 60e3) {
          let best = tl.nowIdx;
          tl.frames.forEach((f, i) => { if (Math.abs(f.t - want) < Math.abs(tl.frames[best].t - want)) best = i; });
          R.go(best);
        } else R.go(-1);
      } finally { quiet = false; }
    }
    sync();
  });

  // ---- Input and Play ---------------------------------------------------------------------------------
  let hourTimer = null;
  function stopHours() { clearTimeout(hourTimer); hourTimer = null; }
  $('tbRange').addEventListener('input', e => {
    stopHours();
    if (R.timeline().playing) R.togglePlay();
    go(+e.target.value);
  });
  function hourStep() {
    const next = fc.hour >= HOURS - 1 ? 0 : fc.hour + 1;
    fc.set(next);
    hourTimer = setTimeout(hourStep, next === HOURS - 1 ? HOLD_MS : STEP_MS);
  }
  $('tbPlay').addEventListener('click', () => {
    if (hourTimer) { stopHours(); sync(); return; }
    const tl = R.timeline();
    if (tl.on && tl.frames.length) { R.togglePlay(); return; } // the radar loop (past hour + radar forecast)
    hourTimer = setTimeout(hourStep, STEP_MS); sync();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && hourTimer) { stopHours(); sync(); } });
  // Radar switched on/off or its forecast toggled: the positions change.
  ['chkRadar', 'chkRadarFc'].forEach(id => { const b = document.getElementById(id); if (b) b.addEventListener('change', () => setTimeout(sync, 0)); });
  setInterval(() => { if (!document.hidden) sync(); }, 60e3); // keep "Now" honest

  sync();
})();
