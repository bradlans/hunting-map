// Quick buttons: pin any layer to the main screen for one-tap on/off.
// Every checkbox row in the Layers tab (and "Show pins" in the Pins tab) gets a small pin button.
// Pinned layers show as buttons down the right side, under the map controls. A quick button just
// clicks that layer's own checkbox, so everything a layer does when switched (downloading,
// remembering, group ticks) stays the same. Which layers are pinned is saved on this device.
// This file also owns "Show pins, lines and areas on the map" (Pins tab).

(function () {
  'use strict';
  const { map } = window.MHM;
  const KEY = 'mhm.quick.v1';
  const pref = (() => { try { return Object.assign({ ids: [], pinsOn: true }, JSON.parse(localStorage.getItem(KEY))); } catch (e) { return { ids: [], pinsOn: true }; } })();
  if (!Array.isArray(pref.ids)) pref.ids = [];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* storage blocked */ } };

  // Short names for the buttons, where the row's own label is long or unclear on its own.
  const NAMES = {
    'chkPinsOn': 'Pins', 'grp-all': 'Public land', 'grp-state': 'State land', 'grp-federal': 'Federal land', 'grp-local': 'Local land',
    'chkHap': 'HAP', 'chkHapInactive': 'Inactive HAP', 'chkCf': 'Comm. Forest',
    'grp-wind': 'Wind', 'chkWind': 'Wind arrows', 'chkCones': 'Wind cones', 'chkWindFlow': 'Wind flow',
    'chkWeather': 'Weather', 'chkRadar': 'Radar', 'chkRadarFc': 'Radar forecast',
    'chkContours': 'Contours', 'chkParcels': 'Parcels', 'chkTrees': 'Tree types', 'chkCrops': 'Crops', 'chkThermals': 'Thermals', 'chkSim': 'Simulator',
  };
  function nameOf(box) {
    if (NAMES[box.id]) return NAMES[box.id];
    const lbl = box.closest('label') && box.closest('label').querySelector('.lbl');
    const text = lbl ? [...lbl.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ') : '';
    return (text.replace(/\s+/g, ' ').trim() || box.id).slice(0, 22);
  }

  // ---- Pin buttons on the rows ----------------------------------------------------------------
  const PIN_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M16 3a1 1 0 0 1 .7 1.7L15.4 6l2.6 4.4 1.3-.3a1 1 0 0 1 .9 1.7l-3.4 3.4 4.9 4.9-1.4 1.4-4.9-4.9-3.4 3.4a1 1 0 0 1-1.7-.9l.3-1.3L6.2 14.6 4.9 15.9A1 1 0 0 1 3.2 15.2L3 15l7-7 .1-.1L15.3 3.3A1 1 0 0 1 16 3z"/></svg>';
  const rowBoxes = () => [...document.querySelectorAll('#tab-layers label.row > input[type="checkbox"][id], #chkPinsOn')];
  function addPinButtons() {
    rowBoxes().forEach(box => {
      const label = box.closest('label');
      if (!label || label.querySelector('.qpin')) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'qpin'; b.dataset.for = box.id; b.innerHTML = PIN_SVG;
      label.appendChild(b);
      paintPin(b);
    });
  }
  function paintPin(b) {
    const on = pref.ids.indexOf(b.dataset.for) >= 0, box = document.getElementById(b.dataset.for);
    b.setAttribute('aria-pressed', String(on));
    const nm = box ? nameOf(box) : b.dataset.for;
    b.title = on ? 'Remove ' + nm + ' from the main screen' : 'Add a ' + nm + ' button to the main screen';
    b.setAttribute('aria-label', b.title);
  }
  // A button inside a label would also tick the box; stop that and pin instead.
  document.addEventListener('click', e => {
    const b = e.target.closest('.qpin');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = b.dataset.for, i = pref.ids.indexOf(id);
    if (i >= 0) pref.ids.splice(i, 1); else pref.ids.push(id);
    save(); paintPin(b); drawBar();
    window.MHM.toast(i >= 0 ? 'Removed from the main screen' : nameOf(document.getElementById(id)) + ' added to the main screen');
  }, true);

  // ---- The bar on the main screen ---------------------------------------------------------------
  const bar = document.createElement('div');
  bar.className = 'quick-bar';
  bar.setAttribute('aria-label', 'Quick layer buttons');
  document.body.appendChild(bar);
  function drawBar() {
    const ids = pref.ids.filter(id => document.getElementById(id));
    bar.hidden = !ids.length;
    bar.innerHTML = ids.map(id => '<button type="button" class="qbtn" data-q="' + id + '"></button>').join('');
    paintBar(); placeBar();
  }
  function paintBar() {
    bar.querySelectorAll('[data-q]').forEach(b => {
      const box = document.getElementById(b.dataset.q);
      if (!box) return;
      const part = box.indeterminate;
      b.textContent = nameOf(box);
      b.classList.toggle('on', box.checked && !part);
      b.classList.toggle('part', part);
      b.setAttribute('aria-pressed', part ? 'mixed' : String(box.checked));
      b.title = nameOf(box) + (part ? ': some on' : box.checked ? ': on' : ': off');
    });
  }
  // Under the map's buttons at the top right (zoom, compass, GPS, ruler).
  function placeBar() {
    const tr = document.querySelector('.maplibregl-ctrl-top-right');
    const top = tr ? tr.getBoundingClientRect().bottom + 8 : 220;
    bar.style.top = Math.round(top) + 'px';
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    const box = document.getElementById(b.dataset.q);
    if (box && !box.disabled) { box.click(); paintBar(); }
  });

  // Keep the buttons honest: boxes change from the panel, from group ticks and from code.
  document.addEventListener('change', () => { paintBar(); }, true);
  setInterval(() => { if (!bar.hidden && !document.hidden) paintBar(); }, 1500);
  window.addEventListener('resize', placeBar);
  if (window.ResizeObserver) { const tr = document.querySelector('.maplibregl-ctrl-top-right'); if (tr) new ResizeObserver(placeBar).observe(tr); }
  // Rows added later (the public land tree, extras' own options): give them pin buttons too.
  const panel = document.getElementById('panel');
  if (panel && window.MutationObserver) {
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { addPinButtons(); drawBar(); }, 200); }).observe(panel, { childList: true, subtree: true });
  }

  // ---- Show pins, lines and areas ----------------------------------------------------------------
  const PIN_LAYERS = ['pins', 'shapes-fill', 'shapes-casing', 'shapes-line', 'shapes-label-line', 'shapes-label-area'];
  function applyPins() {
    PIN_LAYERS.forEach(id => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', pref.pinsOn ? 'visible' : 'none'); });
  }
  const pinsBox = document.getElementById('chkPinsOn');
  if (pinsBox) {
    pinsBox.checked = pref.pinsOn;
    pinsBox.addEventListener('change', e => { pref.pinsOn = e.target.checked; save(); applyPins(); });
  }
  window.MHM.onLoad(() => { applyPins(); placeBar(); });
  // pins.js adds its layers on load too; catch them whenever they appear.
  map.on('styledata', () => { if (!pref.pinsOn) applyPins(); });

  addPinButtons();
  drawBar();
})();
