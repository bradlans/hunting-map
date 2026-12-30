// Michigan Hunting Map - pins, folders, pin types, and GitHub sync.
// Pins live on this device (localStorage). "Sync with GitHub" keeps devices in step by
// merging with a pins.json file in a private GitHub repo: newest edit wins per item,
// and deletes are remembered so they carry across.

(function () {
  'use strict';
  const { map, toast, openPopup, closePopup, esc, $, setPanel, geo, getUserPos } = window.MHM;

  // ---- Data -------------------------------------------------------------------
  const KEY = 'mhm.pins.v1';
  const UNFILED = 'unfiled';
  const DEFAULT_TYPES = [
    { id: 'scrape',   name: 'Scrape',        color: '#8b5a2b', badge: 'SC' },
    { id: 'rub',      name: 'Rub',           color: '#c47a2c', badge: 'RB' },
    { id: 'stand',    name: 'Stand / blind', color: '#2e7d32', badge: 'ST' },
    { id: 'cam',      name: 'Trail camera',  color: '#455a64', badge: 'TC' },
    { id: 'bed',      name: 'Bedding',       color: '#7b5ea7', badge: 'BD' },
    { id: 'sighting', name: 'Deer sighting', color: '#1e88e5', badge: 'DS' },
    { id: 'parking',  name: 'Parking',       color: '#1565c0', badge: 'P' },
    { id: 'want',     name: 'Want to hunt',  color: '#e2571c', badge: '★' },
    { id: 'deerdown', name: 'Deer down',     color: '#b71c1c', badge: 'DD', icon: 'gi:deer' },
  ];
  const now = () => Date.now();

  let storageOk = true;
  const data = load();
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { storageOk = false; }
    d = d && typeof d === 'object' ? d : {};
    d.types = Array.isArray(d.types) && d.types.length ? d.types : DEFAULT_TYPES.map(t => Object.assign({ updatedAt: 0 }, t));
    d.folders = Array.isArray(d.folders) ? d.folders : [];
    d.pins = Array.isArray(d.pins) ? d.pins : [];
    d.shapes = Array.isArray(d.shapes) ? d.shapes : []; // lines and areas, kept in folders like pins
    d.deleted = d.deleted && typeof d.deleted === 'object' ? d.deleted : {};
    d.joined = Array.isArray(d.joined) ? d.joined : []; // live shared folders this person is in
    d.sharedMeta = d.sharedMeta && typeof d.sharedMeta === 'object' ? d.sharedMeta : {}; // this device's copy of each one's deletes and members
    d.me = d.me && d.me.name ? d.me : null; // name shown on pins edited in shared folders
    d.last = d.last || {};
    // New built-in type (Nov 2026): added once per device, unless it was deleted on purpose.
    if (!d.last.deerDown) {
      if (!d.types.some(t => t.id === 'deerdown') && !d.deleted['t:deerdown']) d.types.push(Object.assign({ updatedAt: 0 }, DEFAULT_TYPES.find(t => t.id === 'deerdown')));
      d.last.deerDown = 1;
    }
    return tidy(d);
  }
  // Unfiled always exists, and every pin points at a real type and folder.
  function tidy(d) {
    if (!d.folders.some(f => f.id === UNFILED)) d.folders.unshift({ id: UNFILED, name: 'Unfiled', visible: true, updatedAt: 0 });
    if (!d.types.length) d.types = DEFAULT_TYPES.map(t => Object.assign({ updatedAt: 0 }, t));
    const typeIds = d.types.map(t => t.id), folderIds = d.folders.map(f => f.id);
    d.pins.forEach(p => {
      if (typeIds.indexOf(p.type) < 0) p.type = typeIds[0];
      if (folderIds.indexOf(p.folder) < 0) p.folder = UNFILED;
    });
    (d.shapes || []).forEach(s => { if (folderIds.indexOf(s.folder) < 0) s.folder = UNFILED; });
    return d;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); storageOk = true; }
    catch (e) {
      if (storageOk) toast('This browser is not saving pins (private mode or storage blocked). Sync or export before closing.');
      storageOk = false;
    }
  }
  // Every edit goes through here: save, redraw, and queue a sync.
  function changed() { save(); renderAll(); scheduleSync(); }
  function stamp(x) { x.updatedAt = now(); return x; }
  function tomb(kind, id) { data.deleted[kind + ':' + id] = now(); }
  function uid(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  const typeById = id => data.types.find(t => t.id === id) || data.types[0];
  const folderById = id => data.folders.find(f => f.id === id) || data.folders[0];
  const pinById = id => data.pins.find(p => p.id === id);
  const shapeById = id => data.shapes.find(s => s.id === id);
  // A folder is live-shared when it is in the joined list. Its pins live in its own file in
  // the shared repo, not in this person's pins.json.
  const isShared = fid => data.joined.some(j => j.id === fid);
  const myName = () => (data.me ? data.me.name : '');
  function stampPin(p) {
    stamp(p);
    if (isShared(p.folder)) p.by = myName(); else delete p.by;
    return p;
  }
  // A deleted pin (kind 'p') or line/area (kind 's') is remembered where it lived: the
  // shared folder's file or pins.json.
  function tombPin(p, kind) {
    const k = (kind || 'p') + ':' + p.id;
    if (isShared(p.folder)) data.sharedMeta[p.folder].deleted[k] = now();
    else data.deleted[k] = now();
  }
  // One id lives in one place; if two copies meet, the newest edit wins.
  function dedupe() {
    ['pins', 'shapes'].forEach(list => {
      const best = new Map();
      data[list].forEach(p => { const c = best.get(p.id); if (!c || (p.updatedAt || 0) > (c.updatedAt || 0)) best.set(p.id, p); });
      if (best.size !== data[list].length) data[list] = Array.from(best.values());
    });
  }

  // ---- Merging (sync and import) ------------------------------------------------
  const validType = t => t && t.id && t.name && /^#[0-9a-f]{6}$/i.test(t.color || '');
  // A pin type's picture (icons.js); no icon means it shows its letters.
  const ICONS = new Map(((window.MHM_ICONS || {}).list || []).map(i => [i.k, i]));
  const iconKey = v => (typeof v === 'string' && /^(gi|mdi):[a-z0-9-]{1,40}$/.test(v) ? v : '');
  const iconOf = t => ICONS.get(t.icon) || null;
  const iconSvg = (ic, color, size) => '<svg viewBox="0 0 ' + ic.w + ' ' + ic.w + '" width="' + size + '" height="' + size + '" style="color:' + color + '" aria-hidden="true">' + ic.b + '</svg>';
  // Wind cones (wx.js) only make sense where you sit and hunt. A type's own switch wins;
  // without one, stand-like types get cones and the rest (scrapes, cameras, parking...) don't.
  const CONE_WORDS = /stand|blind|tree ?stand|ladder|saddle|box|sit|ambush|hunt here|want to hunt/i;
  const coneOn = t => (typeof t.cone === 'boolean' ? t.cone : t.id === 'stand' || t.id === 'want' || CONE_WORDS.test(t.name || ''));
  const coneOut = v => (typeof v === 'boolean' ? v : undefined);
  const typeOut = t => ({ id: t.id, name: t.name, color: t.color, badge: t.badge || '', icon: iconKey(t.icon) || undefined, cone: coneOut(t.cone), updatedAt: t.updatedAt || 0 });
  function badgeHtml(t) {
    const ic = iconOf(t), fg = textColorFor(t.color);
    return '<span class="badge-dot" style="background:' + esc(t.color) + ';color:' + fg + '">' + (ic ? iconSvg(ic, fg, 15) : esc((t.badge || '').toUpperCase())) + '</span>';
  }
  const validFolder = f => f && f.id && f.name;
  const validPin = p => p && p.id && isFinite(p.lng) && isFinite(p.lat);
  const validJoin = j => j && /^[\w-]{1,40}$/.test(j.id || '');
  const validShape = s => s && s.id && (s.kind === 'line' || s.kind === 'area') && Array.isArray(s.coords) &&
    s.coords.length >= (s.kind === 'area' ? 3 : 2) && s.coords.every(c => Array.isArray(c) && isFinite(c[0]) && isFinite(c[1]));
  // A clean copy of a line/area for saving or sending.
  const shapeOut = s => ({ id: s.id, kind: s.kind, coords: s.coords.slice(0, 5000).map(c => [+(+c[0]).toFixed(6), +(+c[1]).toFixed(6)]),
    folder: s.folder, name: String(s.name || '').slice(0, 60), note: String(s.note || '').slice(0, 1000),
    color: /^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '', created: s.created, by: s.by || undefined, updatedAt: s.updatedAt || 0 });
  function mergeInto(target, inc) {
    const tombs = Object.assign({}, target.deleted);
    Object.keys(inc.deleted || {}).forEach(k => { if (!(tombs[k] >= inc.deleted[k])) tombs[k] = inc.deleted[k]; });
    const mergeList = (kind, mine, theirs, valid, local) => {
      const byId = new Map(mine.map(x => [x.id, x]));
      (theirs || []).filter(valid).forEach(x => {
        const cur = byId.get(x.id);
        if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) byId.set(x.id, Object.assign({}, x, local ? local(cur) : {}));
      });
      return Array.from(byId.values()).filter(x => {
        const t = tombs[kind + ':' + x.id];
        return !(t && t >= (x.updatedAt || 0)) || (kind === 'f' && x.id === UNFILED);
      });
    };
    target.types = mergeList('t', target.types, inc.types, validType);
    // Which folders are shown is a per-device choice, so it never comes from another device.
    target.folders = mergeList('f', target.folders, inc.folders, validFolder, cur => ({ visible: cur ? cur.visible !== false : true }));
    target.pins = mergeList('p', target.pins, inc.pins, validPin);
    target.shapes = mergeList('s', target.shapes || [], (inc.shapes || []).filter(validShape).map(shapeOut), validShape);
    if (target.joined || inc.joined) target.joined = mergeList('j', target.joined || [], inc.joined, validJoin);
    if (inc.me && inc.me.name && (!target.me || (inc.me.updatedAt || 0) > (target.me.updatedAt || 0))) target.me = { name: String(inc.me.name).slice(0, 30), updatedAt: inc.me.updatedAt || 0 };
    const cutoff = now() - 180 * 864e5; // forget deletes after six months
    Object.keys(tombs).forEach(k => { if (tombs[k] < cutoff) delete tombs[k]; });
    target.deleted = tombs;
    tidy(target);
  }
  // What goes to GitHub (and to an exported backup). Shared folders are listed by id only;
  // their pins are in the shared repo.
  function payload() {
    return {
      app: 'michigan-hunting-map', version: 3,
      types: data.types.map(typeOut),
      folders: data.folders.filter(f => !isShared(f.id)).map(f => ({ id: f.id, name: f.name, updatedAt: f.updatedAt || 0 })),
      pins: data.pins.filter(p => !isShared(p.folder)).map(p => ({ id: p.id, lng: p.lng, lat: p.lat, type: p.type, folder: p.folder, name: p.name || '', note: p.note || '', created: p.created, updatedAt: p.updatedAt || 0 })),
      shapes: data.shapes.filter(s => !isShared(s.folder)).map(s => Object.assign(shapeOut(s), { by: undefined })),
      joined: data.joined.map(j => ({ id: j.id, name: j.name || '', updatedAt: j.updatedAt || 0 })),
      me: data.me,
      deleted: data.deleted,
    };
  }

  // ---- Map icons --------------------------------------------------------------
  function textColorFor(hex) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1b1b1b' : '#ffffff';
  }
  function pinImage(t) {
    const w = 56, h = 72, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.beginPath();
    g.moveTo(28, 70);
    g.bezierCurveTo(22, 56, 4, 44, 4, 27);
    g.arc(28, 27, 24, Math.PI, 0);
    g.bezierCurveTo(52, 44, 34, 56, 28, 70);
    g.closePath();
    g.fillStyle = t.color; g.fill();
    g.lineWidth = 4; g.strokeStyle = '#ffffff'; g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(0,0,0,.55)'; g.stroke();
    const pic = picture(t);
    if (pic) g.drawImage(pic, 10, 9, 36, 36);
    else {
      g.fillStyle = textColorFor(t.color);
      g.font = '700 ' + ((t.badge || '').length > 1 ? 20 : 24) + 'px Barlow, Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText((t.badge || '').toUpperCase(), 28, 28);
    }
    return g.getImageData(0, 0, w, h);
  }
  // Icon pictures are SVG, which a canvas can only draw once the browser has loaded it as an
  // image. Until then the pin shows its letters; refreshIcon redraws when the picture is ready.
  const pictures = new Map(); // icon + color -> Image (loaded) or 'loading'
  function picture(t) {
    const ic = iconOf(t);
    if (!ic) return null;
    const fg = textColorFor(t.color), k = ic.k + '|' + fg, got = pictures.get(k);
    if (got instanceof Image) return got;
    if (!got) {
      pictures.set(k, 'loading');
      const img = new Image();
      img.onload = () => { pictures.set(k, img); data.types.filter(x => x.icon === ic.k).forEach(refreshIcon); };
      img.onerror = () => pictures.delete(k);
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + ic.w + ' ' + ic.w + '" width="72" height="72" style="color:' + fg + '">' + ic.b + '</svg>');
    }
    return null;
  }
  let mapReady = false;
  function refreshIcon(t) {
    if (!mapReady) return; // initMap draws every type once the map is ready
    const name = 'pin-' + t.id, img = pinImage(t);
    if (map.hasImage(name)) map.updateImage(name, img); else map.addImage(name, img, { pixelRatio: 2 });
  }

  // ---- Lines and areas: sizes ---------------------------------------------------
  const LINE_COLOR = '#ffb300', AREA_COLOR = '#ff7043';
  const shapeColor = s => s.color || (s.kind === 'area' ? AREA_COLOR : LINE_COLOR);
  const rad = d => d * Math.PI / 180;
  function segMeters(a, b) {
    const h = Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function pathMeters(c, closed) {
    let m = 0;
    for (let i = 1; i < c.length; i++) m += segMeters(c[i - 1], c[i]);
    return closed && c.length > 2 ? m + segMeters(c[c.length - 1], c[0]) : m;
  }
  function sqMeters(c) { // spherical polygon area, same method as the measure tool
    let s = 0;
    for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; s += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1]))); }
    return Math.abs(s * 6371008.8 * 6371008.8 / 2);
  }
  const fmtDist = m => (m < 805 ? Math.round(m * 1.0936133) + ' yd' : (m / 1609.344).toFixed(m < 16093 ? 2 : 1) + ' mi');
  function fmtAcres(m2) {
    const ac = m2 / 4046.8564;
    return ac >= 640 ? (ac / 640).toFixed(2) + ' sq mi' : (ac < 10 ? ac.toFixed(2) : ac < 100 ? ac.toFixed(1) : Math.round(ac).toLocaleString()) + ' acres';
  }
  const shapeSize = s => (s.kind === 'area' ? fmtAcres(sqMeters(s.coords)) : fmtDist(pathMeters(s.coords)));
  function shapeCenter(s) {
    if (s.kind === 'line') return s.coords[Math.floor(s.coords.length / 2)];
    let x = 0, y = 0;
    s.coords.forEach(c => { x += c[0]; y += c[1]; });
    return [x / s.coords.length, y / s.coords.length];
  }
  function shapeBounds(s) { const b = new maplibregl.LngLatBounds(); s.coords.forEach(c => b.extend(c)); return b; }

  // ---- Map layer ----------------------------------------------------------------
  function renderMap() {
    if (!map.getSource('pins')) return;
    data.types.forEach(t => { if (!map.hasImage('pin-' + t.id)) refreshIcon(t); });
    const shown = data.folders.filter(f => f.visible !== false).map(f => f.id);
    map.getSource('pins').setData({
      type: 'FeatureCollection',
      features: data.pins.filter(p => shown.indexOf(p.folder) >= 0).map(p => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        properties: { id: p.id, type: p.type, name: p.name || '' },
      })),
    });
    const feats = [];
    data.shapes.filter(s => shown.indexOf(s.folder) >= 0).forEach(s => {
      const props = { id: s.id, kind: s.kind, color: shapeColor(s), label: (s.name ? s.name + ' · ' : '') + shapeSize(s) };
      feats.push({ type: 'Feature', geometry: s.kind === 'area' ? { type: 'Polygon', coordinates: [s.coords.concat([s.coords[0]])] } : { type: 'LineString', coordinates: s.coords }, properties: props });
      if (s.kind === 'area') feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: shapeCenter(s) }, properties: Object.assign({ center: true }, props) });
    });
    map.getSource('shapes').setData({ type: 'FeatureCollection', features: feats });
  }
  function initMap() {
    mapReady = true;
    data.types.forEach(refreshIcon);
    // Lines and areas sit under the pins.
    map.addSource('shapes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const isArea = ['==', ['geometry-type'], 'Polygon'], isLine = ['==', ['geometry-type'], 'LineString'];
    map.addLayer({ id: 'shapes-fill', type: 'fill', source: 'shapes', filter: isArea, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.22 } });
    map.addLayer({ id: 'shapes-casing', type: 'line', source: 'shapes', filter: ['any', isArea, isLine],
      paint: { 'line-color': 'rgba(0,0,0,.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 15, 5.5] } });
    map.addLayer({ id: 'shapes-line', type: 'line', source: 'shapes', filter: ['any', isArea, isLine],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 15, 3] } });
    const labelPaint = { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.4 };
    map.addLayer({ id: 'shapes-label-line', type: 'symbol', source: 'shapes', minzoom: 12, filter: isLine,
      layout: { 'symbol-placement': 'line', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Medium'], 'text-size': 12, 'text-max-angle': 40 }, paint: labelPaint });
    map.addLayer({ id: 'shapes-label-area', type: 'symbol', source: 'shapes', minzoom: 12, filter: ['==', ['get', 'center'], true],
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Medium'], 'text-size': 12 }, paint: labelPaint });
    map.addSource('pins', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'pins', type: 'symbol', source: 'pins',
      layout: {
        'icon-image': ['concat', 'pin-', ['get', 'type']], 'icon-anchor': 'bottom',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.7, 11, 0.9, 14, 1],
        'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'text-field': ['step', ['zoom'], '', 13, ['get', 'name']], 'text-font': ['Noto Sans Medium'], 'text-size': 12,
        'text-anchor': 'top', 'text-offset': [0, 0.2], 'text-optional': true,
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.4 },
    });
    map.on('mouseenter', 'pins', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'pins', () => { map.getCanvas().style.cursor = placing ? 'crosshair' : ''; });
    renderMap();
  }
  window.MHM.onLoad(initMap);

  // ---- Coordinates: copy and paste -----------------------------------------------
  const fmt = (lat, lng) => lat.toFixed(6) + ', ' + lng.toFixed(6);
  // Resolves true once the text is on the clipboard.
  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'absolute'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, fallback);
    return Promise.resolve(fallback());
  }
  function copyCoords(lat, lng, btn) {
    const text = fmt(lat, lng);
    copyText(text).then(ok => {
      if (!ok) { toast('Could not copy. Coordinates: ' + text); return; }
      toast('Copied ' + text);
      if (btn) { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy GPS'; }, 1500); }
    });
  }
  // Reads "44.24, -85.45", "44.24 -85.45", "44°14'24\"N 85°27'0\"W", "N44 14.4 W85 27.0",
  // and Google Maps links ("@44.24,-85.45"). Returns {lat, lng, note} or null.
  function parseCoords(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    const at = s.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) || s.match(/[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
    if (at) s = at[1] + ', ' + at[2];
    s = s.replace(/[°º˚]/g, ' ').replace(/[′’']/g, ' ').replace(/[″"]|''/g, ' ').toUpperCase();
    const part = str => {
      const hemi = (str.match(/[NSEW]/) || [''])[0];
      const nums = (str.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      if (!nums.length || nums.length > 3) return null;
      const neg = nums[0] < 0;
      let v = Math.abs(nums[0]) + (nums[1] || 0) / 60 + (nums[2] || 0) / 3600;
      if (neg || hemi === 'S' || hemi === 'W') v = -v;
      return { v, hemi };
    };
    // Split into the two halves: by hemisphere letters, a comma, or the number count.
    let halves = null;
    if (/[NS]/.test(s) && /[EW]/.test(s)) {
      // Letter before the numbers (N44 14.4) or after them (44 14 24 N).
      const nums = '(\\d+(?:\\.\\d+)?(?:[\\s,]+\\d+(?:\\.\\d+)?){0,2})';
      const re = /^\s*[NSEW]/.test(s) ? new RegExp('([NSEW])\\s*' + nums, 'g') : new RegExp(nums + '\\s*([NSEW])', 'g');
      const found = [];
      let m;
      while ((m = re.exec(s)) && found.length < 2) found.push(/^[NSEW]$/.test(m[1]) ? m[1] + ' ' + m[2] : m[2] + ' ' + m[1]);
      if (found.length === 2) halves = found;
    }
    if (!halves && s.indexOf(',') >= 0) halves = s.split(',').slice(0, 2);
    if (!halves) {
      const nums = s.match(/-?\d+(?:\.\d+)?/g) || [];
      if (nums.length === 2) halves = nums;
      else if (nums.length === 4 || nums.length === 6) { const h = nums.length / 2; halves = [nums.slice(0, h).join(' '), nums.slice(h).join(' ')]; }
    }
    if (!halves || halves.length < 2) return null;
    let a = part(halves[0]), b = part(halves[1]);
    if (!a || !b) return null;
    let lat = a.v, lng = b.v, note = '';
    if (a.hemi === 'E' || a.hemi === 'W' || b.hemi === 'N' || b.hemi === 'S') { lat = b.v; lng = a.v; }
    else if ((Math.abs(lat) > 90 && Math.abs(lng) <= 90) || (lat < -82 && lat > -91 && lng > 41 && lng < 49)) {
      const t = lat; lat = lng; lng = t; note = ' (read as longitude, latitude)'; // Michigan typed lng-first
    }
    // Michigan longitudes are west; a missing minus sign is the usual slip.
    if (!a.hemi && !b.hemi && lng > 82 && lng < 91 && lat > 41 && lat < 49) { lng = -lng; note = ' (assumed West)'; }
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
    return { lat, lng, note };
  }
  function goToCoords(text) {
    const c = parseCoords(text);
    if (!c) {
      $('coordError').textContent = 'Could not read those coordinates. Try 44.24000, -85.45000';
      return false;
    }
    $('coordError').textContent = '';
    if (!placing) startPlacing();
    $('coordInput').value = fmt(c.lat, c.lng);
    // Jump, not glide: the crosshair must be exactly on the spot the moment Drop is tapped.
    map.jumpTo({ center: [c.lng, c.lat], zoom: Math.max(map.getZoom(), 16) });
    $('placeHint').textContent = 'Crosshair is on ' + fmt(c.lat, c.lng) + c.note + '. ' +
      (movingId ? 'Tap "Move pin here" to move it.' : 'Tap "Drop pin here" to drop a pin.');
    return true;
  }
  $('coordForm').addEventListener('submit', e => { e.preventDefault(); goToCoords($('coordInput').value); });
  $('coordInput').addEventListener('paste', () => setTimeout(() => goToCoords($('coordInput').value), 0));
  $('coordInput').addEventListener('input', () => { $('coordError').textContent = ''; });
  // Pasting coordinates anywhere on the map (not into a text box) jumps the crosshair there.
  document.addEventListener('paste', e => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (!parseCoords(text)) return;
    e.preventDefault();
    goToCoords(text);
  });

  // ---- Pin popup --------------------------------------------------------------
  function showPinPopup(p) {
    const t = typeById(p.type), f = folderById(p.folder);
    const el = document.createElement('div');
    el.className = 'pop';
    const when = p.created ? new Date(p.created).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    el.innerHTML =
      '<h4>' + esc(p.name || t.name) + '</h4>' +
      '<div class="tag">' + badgeHtml(t) + esc(t.name) + '</div>' +
      '<dl><dt>Folder</dt><dd>' + esc(f.name) + (isShared(f.id) ? ' <span class="chip-shared">Shared</span>' : '') + '</dd>' +
      (when ? '<dt>Added</dt><dd>' + esc(when) + '</dd>' : '') +
      (isShared(f.id) && p.by ? '<dt>Edited</dt><dd>' + esc(p.by) + ', ' + esc(ago(p.updatedAt)) + '</dd>' : '') +
      '<dt>Location</dt><dd>' + p.lat.toFixed(5) + ', ' + p.lng.toFixed(5) + '</dd></dl>' +
      (p.note ? '<p class="note-text">' + esc(p.note) + '</p>' : '') +
      '<div class="pin-actions">' +
      '<button class="btn" data-act="copy">Copy GPS</button>' +
      '<button class="btn" data-act="edit">Edit</button><button class="btn" data-act="move">Move</button>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lng + '">Directions</a>' +
      '</div>';
    el.querySelector('[data-act="copy"]').addEventListener('click', e => copyCoords(p.lat, p.lng, e.currentTarget));
    el.querySelector('[data-act="edit"]').addEventListener('click', () => { closePopup(); openEditor(p.id); });
    el.querySelector('[data-act="move"]').addEventListener('click', () => { closePopup(); startPlacing(p.id); });
    openPopup([p.lng, p.lat], el, { offset: [0, -34] });
  }

  // Map taps: placing a pin wins, then tapping an existing pin.
  window.MHM.onMapClick = e => {
    if (now() < suppressClickUntil) return true; // the tap that ended a press-and-hold
    if (placing) { finishPlacing(e.lngLat); return true; }
    if (!map.getLayer('pins')) return false;
    const pad = 10;
    const hit = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + 4]], { layers: ['pins'] });
    const p = hit.length && pinById(hit[0].properties.id);
    if (p) { showPinPopup(p); return true; }
    // A line, or an area's edge or label. A tap inside an area still shows who owns the land.
    const near = map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ['shapes-line', 'shapes-label-line', 'shapes-label-area'] });
    const s = near.length && shapeById(near[0].properties.id);
    if (s) { showShapePopup(s, e.lngLat); return true; }
    return false;
  };

  // ---- Line / area popup and editor ------------------------------------------------
  function showShapePopup(s, at) {
    const f = folderById(s.folder);
    const el = document.createElement('div');
    el.className = 'pop';
    const kind = s.kind === 'area' ? 'Area' : 'Line';
    const size = s.kind === 'area' ? fmtAcres(sqMeters(s.coords)) + ' · around the edge ' + fmtDist(pathMeters(s.coords, true)) : fmtDist(pathMeters(s.coords));
    const start = s.kind === 'line' ? s.coords[0] : shapeCenter(s);
    el.innerHTML =
      '<h4>' + esc(s.name || kind) + '</h4>' +
      '<div class="tag"><i style="background:' + esc(shapeColor(s)) + '"></i>' + kind + ' · ' + esc(size) + '</div>' +
      '<dl><dt>Folder</dt><dd>' + esc(f.name) + (isShared(f.id) ? ' <span class="chip-shared">Shared</span>' : '') + '</dd>' +
      (isShared(f.id) && s.by ? '<dt>Edited</dt><dd>' + esc(s.by) + ', ' + esc(ago(s.updatedAt)) + '</dd>' : '') + '</dl>' +
      (s.note ? '<p class="note-text">' + esc(s.note) + '</p>' : '') +
      '<div class="pin-actions"><button class="btn" data-act="edit">Edit</button>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + start[1] + ',' + start[0] + '">Directions to ' + (s.kind === 'line' ? 'start' : 'middle') + '</a></div>';
    el.querySelector('[data-act="edit"]').addEventListener('click', () => { closePopup(); openShapeEditor(s.id); });
    openPopup(at || (s.kind === 'line' ? s.coords[0] : shapeCenter(s)), el);
  }
  let editingShape = null, newShape = null, shapeDeleteArmed = false;
  // Edit an existing line/area, or name and file a new one (from the measure tool).
  function openShapeEditor(id, fresh) {
    editingShape = id ? shapeById(id) : null;
    newShape = fresh || null;
    const s = editingShape || newShape;
    shapeDeleteArmed = false;
    $('btnShapeDelete').textContent = 'Delete';
    $('btnShapeDelete').hidden = !editingShape;
    $('shapeTitle').textContent = (editingShape ? 'Edit ' : 'Save ') + (s.kind === 'area' ? 'area' : 'line');
    $('shapeSize').textContent = (s.kind === 'area' ? fmtAcres(sqMeters(s.coords)) + ' · around the edge ' + fmtDist(pathMeters(s.coords, true)) : fmtDist(pathMeters(s.coords)));
    const folderId = editingShape ? s.folder : (data.folders.some(f => f.id === data.last.folder) ? data.last.folder : UNFILED);
    $('shapeFolder').innerHTML = data.folders.map(f => '<option value="' + esc(f.id) + '"' + (f.id === folderId ? ' selected' : '') + '>' + esc(f.name) + '</option>').join('');
    $('shapeName').value = s.name || '';
    $('shapeNote').value = s.note || '';
    $('shapeColor').value = shapeColor(s);
    $('shapeWrap').hidden = false;
    $('shapeName').focus();
  }
  function closeShapeEditor() { $('shapeWrap').hidden = true; editingShape = null; newShape = null; }
  $('shapeForm').addEventListener('submit', e => {
    e.preventDefault();
    const fields = { name: $('shapeName').value.trim().slice(0, 60), note: $('shapeNote').value.trim().slice(0, 1000), folder: $('shapeFolder').value, color: $('shapeColor').value };
    let s = editingShape;
    if (s) {
      if (s.folder !== fields.folder && (isShared(s.folder) || isShared(fields.folder))) tombPin(s, 's');
      Object.assign(s, fields);
    } else {
      s = Object.assign({ id: uid('s'), kind: newShape.kind, coords: newShape.coords, created: new Date().toISOString() }, fields);
      data.shapes.push(s);
      if (newShape.done) newShape.done();
    }
    stampPin(s);
    data.last.folder = fields.folder;
    const f = folderById(fields.folder);
    if (f.visible === false) f.visible = true;
    toast((editingShape ? 'Saved ' : (s.kind === 'area' ? 'Area' : 'Line') + ' saved to ') + (editingShape ? (s.name || 'it') : f.name));
    changed(); closeShapeEditor();
  });
  $('btnShapeCancel').addEventListener('click', closeShapeEditor);
  $('shapeWrap').addEventListener('click', e => { if (e.target === $('shapeWrap')) closeShapeEditor(); });
  $('btnShapeDelete').addEventListener('click', () => {
    if (!editingShape) return;
    if (!shapeDeleteArmed) { shapeDeleteArmed = true; $('btnShapeDelete').textContent = 'Tap again to delete'; return; }
    tombPin(editingShape, 's');
    data.shapes = data.shapes.filter(x => x !== editingShape);
    changed(); closeShapeEditor(); toast('Deleted');
  });

  // ---- Placing a pin ----------------------------------------------------------
  let placing = false, movingId = null;
  const narrow = () => !window.matchMedia('(min-width: 800px)').matches;
  function startPlacing(moveId) {
    placing = true; movingId = moveId || null;
    $('btnAddPin').textContent = 'Cancel pin'; $('btnAddPin').setAttribute('aria-pressed', 'true');
    if (narrow()) setPanel(false);
    $('placeHint').textContent = movingId
      ? 'Move the map so the crosshair is on the new spot, or tap the map.'
      : 'Move the map so the crosshair is on the spot, or tap the map.';
    $('btnPlaceHere').textContent = movingId ? 'Move pin here' : 'Drop pin here';
    $('coordInput').value = ''; $('coordError').textContent = '';
    $('crosshair').hidden = false; $('placebar').hidden = false;
    map.getCanvas().style.cursor = 'crosshair';
  }
  function stopPlacing() {
    placing = false;
    $('btnAddPin').textContent = '+ Pin'; $('btnAddPin').setAttribute('aria-pressed', 'false');
    $('crosshair').hidden = true; $('placebar').hidden = true;
    map.getCanvas().style.cursor = '';
  }
  function finishPlacing(lngLat) {
    const ll = { lng: +lngLat.lng.toFixed(6), lat: +lngLat.lat.toFixed(6) };
    const moving = movingId; stopPlacing(); movingId = null;
    if (moving) {
      const p = pinById(moving);
      if (p) { p.lng = ll.lng; p.lat = ll.lat; stampPin(p); changed(); toast('Pin moved'); }
      return;
    }
    openEditor(null, ll);
  }
  $('btnAddPin').addEventListener('click', () => { if (placing) { stopPlacing(); movingId = null; } else startPlacing(); });

  // Quick drop: double-click (mouse) or press and hold (touch) opens a new pin right there.
  let pressTimer = null, pressAt = null, suppressClickUntil = 0;
  const dropAt = (lng, lat) => { closePopup(); openEditor(null, { lng: +lng.toFixed(6), lat: +lat.toFixed(6) }); };
  map.doubleClickZoom.disable();
  map.on('dblclick', e => {
    e.preventDefault();
    if (placing || window.MHM.measuring || !$('editorWrap').hidden) return;
    dropAt(e.lngLat.lng, e.lngLat.lat);
  });
  const box = map.getCanvasContainer();
  const touchPoint = t => { const r = box.getBoundingClientRect(); return [t.clientX - r.left, t.clientY - r.top]; };
  function cancelPress() { clearTimeout(pressTimer); pressTimer = null; }
  box.addEventListener('touchstart', ev => {
    cancelPress();
    if (ev.touches.length !== 1 || placing || window.MHM.measuring || !$('editorWrap').hidden) return;
    pressAt = touchPoint(ev.touches[0]);
    pressTimer = setTimeout(() => {
      pressTimer = null;
      const ll = map.unproject(pressAt);
      suppressClickUntil = now() + 800;
      if (navigator.vibrate) navigator.vibrate(30);
      dropAt(ll.lng, ll.lat);
    }, 550);
  }, { passive: true });
  box.addEventListener('touchmove', ev => {
    if (!pressTimer) return;
    const p = touchPoint(ev.touches[0]);
    if (ev.touches.length !== 1 || Math.hypot(p[0] - pressAt[0], p[1] - pressAt[1]) > 10) cancelPress();
  }, { passive: true });
  ['touchend', 'touchcancel'].forEach(n => box.addEventListener(n, cancelPress, { passive: true }));
  box.addEventListener('contextmenu', ev => { if (ev.pointerType === 'touch' || now() < suppressClickUntil) ev.preventDefault(); });
  $('btnPlaceHere').addEventListener('click', () => finishPlacing(map.getCenter()));
  $('btnPlaceCancel').addEventListener('click', () => { stopPlacing(); movingId = null; });
  $('btnPlaceGps').addEventListener('click', () => {
    const pos = getUserPos();
    if (pos) { finishPlacing({ lng: pos[0], lat: pos[1] }); return; }
    toast('Finding your location...');
    geo.once('geolocate', ev => { if (placing) finishPlacing({ lng: ev.coords.longitude, lat: ev.coords.latitude }); });
    if (!geo.trigger()) toast('Location is not available here. Allow location for this page, or place the pin by hand.');
  });

  // ---- Pin editor -------------------------------------------------------------
  let editing = null, editPoint = null, deleteArmed = false;
  function fillSelects(typeId, folderId) {
    $('pinType').innerHTML = data.types.map(t =>
      '<option value="' + esc(t.id) + '"' + (t.id === typeId ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
    $('pinFolder').innerHTML = data.folders.map(f =>
      '<option value="' + esc(f.id) + '"' + (f.id === folderId ? ' selected' : '') + '>' + esc(f.name) + '</option>').join('') +
      '<option value="__new">+ New folder…</option>';
    $('newFolderField').hidden = true; $('pinNewFolder').value = '';
  }
  function openEditor(pinId, point) {
    editing = pinId ? pinById(pinId) : null;
    editPoint = point || null;
    deleteArmed = false;
    $('btnPinDelete').textContent = 'Delete';
    $('btnPinDelete').hidden = !editing;
    $('editorTitle').textContent = editing ? 'Edit pin' : 'New pin';
    const typeId = editing ? editing.type : (data.types.some(t => t.id === data.last.type) ? data.last.type : data.types[0].id);
    const folderId = editing ? editing.folder : (data.folders.some(f => f.id === data.last.folder) ? data.last.folder : UNFILED);
    fillSelects(typeId, folderId);
    $('pinName').value = editing ? (editing.name || '') : '';
    $('pinNote').value = editing ? (editing.note || '') : '';
    $('editorWrap').hidden = false;
    $('pinType').focus();
  }
  function closeEditor() { $('editorWrap').hidden = true; editing = null; editPoint = null; }
  $('pinFolder').addEventListener('change', e => {
    const isNew = e.target.value === '__new';
    $('newFolderField').hidden = !isNew;
    if (isNew) $('pinNewFolder').focus();
  });
  $('pinNewFolder').addEventListener('input', () => $('pinNewFolder').setCustomValidity(''));
  $('pinForm').addEventListener('submit', e => {
    e.preventDefault();
    let folder = $('pinFolder').value;
    if (folder === '__new') {
      const name = $('pinNewFolder').value.trim();
      if (!name) { $('pinNewFolder').setCustomValidity('Type a name for the new folder.'); $('pinNewFolder').reportValidity(); return; }
      folder = addFolder(name).id;
    }
    const fields = { type: $('pinType').value, folder, name: $('pinName').value.trim(), note: $('pinNote').value.trim() };
    // Moving a pin into or out of a shared folder: leave a delete behind where it was.
    if (editing && editing.folder !== folder && (isShared(editing.folder) || isShared(folder))) tombPin(editing);
    if (editing) stampPin(Object.assign(editing, fields));
    else data.pins.push(stampPin(Object.assign({ id: uid('p'), lng: editPoint.lng, lat: editPoint.lat, created: new Date().toISOString() }, fields)));
    data.last = { type: fields.type, folder: fields.folder };
    const f = folderById(folder);
    if (f.visible === false) { f.visible = true; toast('Folder "' + f.name + '" was hidden, so it is shown again.'); }
    else toast(editing ? 'Pin saved' : 'Pin added to ' + f.name);
    changed(); closeEditor();
  });
  $('btnPinCancel').addEventListener('click', closeEditor);
  $('editorWrap').addEventListener('click', e => { if (e.target === $('editorWrap')) closeEditor(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('shareWrap').hidden) closeShare();
    else if (!$('shapeWrap').hidden) closeShapeEditor();
    else if (!$('editorWrap').hidden) closeEditor();
    else if (placing) { stopPlacing(); movingId = null; }
  });
  $('btnPinDelete').addEventListener('click', () => {
    if (!editing) return;
    if (!deleteArmed) { deleteArmed = true; $('btnPinDelete').textContent = 'Tap again to delete'; return; }
    tombPin(editing);
    data.pins = data.pins.filter(p => p !== editing);
    changed(); closeEditor(); toast('Pin deleted');
  });

  // ---- Folders (Pins tab) -----------------------------------------------------
  const collapsed = new Set();
  function addFolder(name) {
    const f = stamp({ id: uid('f'), name: name.slice(0, 40), visible: true });
    data.folders.push(f);
    return f;
  }
  function renderFolders() {
    $('pinCount').textContent = data.pins.length;
    $('folderList').innerHTML = data.folders.map(f => {
      const pins = data.pins.filter(p => p.folder === f.id);
      const shapes = data.shapes.filter(s => s.folder === f.id);
      const open = !collapsed.has(f.id);
      const shared = isShared(f.id), meta = data.sharedMeta[f.id] || {};
      const id = esc(f.id);
      return '<div class="folder">' +
        '<div class="folder-head">' +
        '<input type="checkbox" data-fvis="' + id + '"' + (f.visible !== false ? ' checked' : '') + ' aria-label="Show ' + esc(f.name) + ' on the map">' +
        '<span class="name" data-fopen="' + id + '" role="button" tabindex="0" aria-expanded="' + open + '">' + (open ? '▾ ' : '▸ ') + esc(f.name) + '</span>' +
        (shared ? '<span class="chip-shared">Shared</span>' : '') +
        '<span class="num">' + (pins.length + shapes.length) + '</span>' +
        '</div>' +
        (open && shared ?
          '<p class="shared-line' + (meta.error ? ' warn' : '') + '">' +
          esc(meta.error || ((Object.keys(meta.members || {}).sort().join(', ') || 'Just you so far') + ' · ' + (meta.last ? 'updated ' + ago(meta.last) : 'not synced yet'))) + '</p>' +
          '<div class="folder-actions">' +
          '<button class="btn ghost" data-fsync="' + id + '">Refresh</button>' +
          '<button class="btn ghost" data-finvite="' + id + '">Invite</button>' +
          '<button class="btn ghost" data-fren="' + id + '">Rename</button>' +
          '<button class="btn ghost" data-fleave="' + id + '">Leave</button>' +
          '</div>'
        : open && f.id !== UNFILED ?
          '<div class="folder-actions">' +
          '<button class="btn ghost" data-fshare="' + id + '">Share</button>' +
          '<button class="btn ghost" data-fren="' + id + '">Rename</button>' +
          '<button class="btn ghost" data-fdel="' + id + '">Delete</button>' +
          '</div>' : '') +
        (open ? (pins.length || shapes.length
          ? '<ul class="pin-list">' + pins.map(p => {
              const t = typeById(p.type);
              return '<li data-pin="' + esc(p.id) + '">' + badgeHtml(t) +
                '<span class="t">' + esc(p.name || t.name) + '<small>' + esc(t.name) + (p.note ? ' · ' + esc(p.note.slice(0, 40)) : '') + '</small></span></li>';
            }).join('') + shapes.map(s =>
              '<li data-shape="' + esc(s.id) + '"><span class="shape-ico ' + s.kind + '" style="--c:' + esc(shapeColor(s)) + '" aria-hidden="true"></span>' +
              '<span class="t">' + esc(s.name || (s.kind === 'area' ? 'Area' : 'Line')) + '<small>' + (s.kind === 'area' ? 'Area · ' : 'Line · ') + esc(shapeSize(s)) + (s.note ? ' · ' + esc(s.note.slice(0, 30)) : '') + '</small></span></li>').join('') + '</ul>'
          : '<p class="empty">No pins yet.</p>') : '') +
        '</div>';
    }).join('');
  }
  $('folderList').addEventListener('change', e => {
    const id = e.target.dataset.fvis;
    if (!id) return;
    folderById(id).visible = e.target.checked; // this device only, not synced
    save(); renderMap();
  });
  $('folderList').addEventListener('click', e => {
    const el = e.target.closest('[data-fopen],[data-fshare],[data-fsync],[data-finvite],[data-fleave],[data-fren],[data-fdel],[data-pin],[data-shape]');
    if (!el) return;
    if (el.dataset.fshare) {
      openShareChoice(folderById(el.dataset.fshare));
    } else if (el.dataset.fsync) {
      const id = el.dataset.fsync;
      el.textContent = 'Refreshing...';
      syncShared(id).then(() => { renderFolders(); const m = data.sharedMeta[id]; toast(m && m.error ? m.error : 'Up to date'); });
    } else if (el.dataset.finvite) {
      openInvite(folderById(el.dataset.finvite));
    } else if (el.dataset.fleave) {
      leaveShared(el.dataset.fleave);
    } else if (el.dataset.fopen) {
      const id = el.dataset.fopen;
      collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
      renderFolders();
    } else if (el.dataset.fren) {
      const f = folderById(el.dataset.fren);
      const name = window.prompt('Rename folder', f.name);
      if (name && name.trim()) { f.name = name.trim().slice(0, 40); stamp(f); changed(); }
    } else if (el.dataset.fdel) {
      const f = folderById(el.dataset.fdel);
      const n = data.pins.filter(p => p.folder === f.id).length + data.shapes.filter(s => s.folder === f.id).length;
      if (!window.confirm('Delete folder "' + f.name + '"?' + (n ? ' Its ' + n + ' item(s) move to Unfiled.' : ''))) return;
      data.pins.concat(data.shapes).forEach(p => { if (p.folder === f.id) { p.folder = UNFILED; stamp(p); } });
      tomb('f', f.id);
      data.folders = data.folders.filter(x => x !== f);
      changed();
    } else if (el.dataset.pin) {
      const p = pinById(el.dataset.pin);
      if (!p) return;
      const f = folderById(p.folder);
      if (f.visible === false) { f.visible = true; save(); renderAll(); }
      if (narrow()) setPanel(false);
      map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15) });
      map.once('moveend', () => showPinPopup(p));
    } else if (el.dataset.shape) {
      const s = shapeById(el.dataset.shape);
      if (!s) return;
      const f = folderById(s.folder);
      if (f.visible === false) { f.visible = true; save(); renderAll(); }
      if (narrow()) setPanel(false);
      map.fitBounds(shapeBounds(s), { padding: 60, maxZoom: 16 });
      map.once('moveend', () => showShapePopup(s));
    }
  });
  $('folderList').addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.fopen) { e.preventDefault(); e.target.click(); }
  });
  $('formFolder').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('newFolderName').value.trim();
    if (!name) { $('newFolderName').focus(); return; }
    addFolder(name); $('newFolderName').value = '';
    changed(); toast('Folder added');
  });
  function setAllFolders(on) { data.folders.forEach(f => { f.visible = on; }); save(); renderAll(); }
  $('btnShowAll').addEventListener('click', () => setAllFolders(true));
  $('btnHideAll').addEventListener('click', () => setAllFolders(false));

  // ---- Pin types (Pin types tab) ----------------------------------------------
  function renderTypes() {
    $('typeList').innerHTML = data.types.map(t => {
      const uses = data.pins.filter(p => p.type === t.id).length;
      const lock = uses > 0 || data.types.length === 1;
      return '<div class="type-row" data-type="' + esc(t.id) + '">' +
        '<input type="color" data-k="color" value="' + esc(t.color) + '" aria-label="Color for ' + esc(t.name) + '">' +
        '<button type="button" class="icon-pick" data-ipick title="Pick a picture, or letters" aria-label="Picture for ' + esc(t.name) + '">' + badgeHtml(t) + '</button>' +
        '<input type="text" class="badge" data-k="badge" maxlength="2" value="' + esc(t.badge || '') + '" aria-label="Badge for ' + esc(t.name) + '"' + (iconOf(t) ? ' hidden' : '') + '>' +
        '<input type="text" data-k="name" maxlength="30" value="' + esc(t.name) + '" aria-label="Name">' +
        '<button type="button" class="cone-tog" data-cone aria-pressed="' + coneOn(t) + '" title="' + (coneOn(t) ? 'Wind cones on for ' : 'No wind cones for ') + esc(t.name) + ' (tap to change)" aria-label="Wind cones for ' + esc(t.name) + '">' + CONE_SVG + '</button>' +
        '<span class="uses" title="Pins using this type">' + uses + '</span>' +
        '<button class="btn ghost" data-tdel' + (lock ? ' disabled title="' + (uses ? 'In use by ' + uses + ' pin(s)' : 'Keep at least one type') + '"' : '') + ' aria-label="Delete ' + esc(t.name) + '">Delete</button>' +
        '</div>';
    }).join('');
    drawPicker();
  }
  $('typeList').addEventListener('change', e => {
    const row = e.target.closest('[data-type]'), k = e.target.dataset.k;
    if (!row || !k) return;
    const t = typeById(row.dataset.type);
    const v = e.target.value.trim();
    if (k === 'name' && !v) { e.target.value = t.name; return; }
    t[k] = k === 'badge' ? v.toUpperCase().slice(0, 2) : v;
    stamp(t); refreshIcon(t); changed();
  });
  const CONE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="5" cy="12" r="2.6" fill="currentColor"/><path d="M7 12 21 5.5v13z" fill="currentColor" opacity=".55"/></svg>';
  // Picture picker: a grid of icons under the type's row, plus "Letters". One open at a time.
  let pickerFor = null;
  function drawPicker() {
    const old = $('typeList').querySelector('.icon-grid');
    if (old) old.remove();
    const row = pickerFor && $('typeList').querySelector('[data-type="' + CSS.escape(pickerFor) + '"]');
    if (!row) { pickerFor = null; return; }
    const t = typeById(pickerFor), fg = textColorFor(t.color);
    const grid = document.createElement('div');
    grid.className = 'icon-grid';
    grid.innerHTML = '<button type="button" data-icon="" class="' + (iconOf(t) ? '' : 'on') + '" title="Letters" aria-label="Letters" style="background:' + esc(t.color) + ';color:' + fg + '"><b>' + esc((t.badge || 'Aa').toUpperCase()) + '</b></button>' +
      [...ICONS.values()].map(ic => '<button type="button" data-icon="' + ic.k + '" class="' + (t.icon === ic.k ? 'on' : '') + '" title="' + esc(ic.n) + '" aria-label="' + esc(ic.n) + '" style="background:' + esc(t.color) + '">' + iconSvg(ic, fg, 22) + '</button>').join('') +
      '<p class="small">' + ((window.MHM_ICONS || {}).credit || '') + '</p>';
    row.after(grid);
  }
  $('typeList').addEventListener('click', e => {
    const cone = e.target.closest('[data-cone]');
    if (cone) {
      const t = typeById(cone.closest('[data-type]').dataset.type);
      t.cone = !coneOn(t);
      stamp(t); changed();
      toast(t.name + ': ' + (t.cone ? 'wind cones on' : 'no wind cones'));
      return;
    }
    const pick = e.target.closest('[data-ipick]');
    if (pick) { const id = pick.closest('[data-type]').dataset.type; pickerFor = pickerFor === id ? null : id; drawPicker(); return; }
    const choice = e.target.closest('[data-icon]');
    if (choice && pickerFor) {
      const t = typeById(pickerFor);
      t.icon = choice.dataset.icon || undefined;
      stamp(t); refreshIcon(t); changed();
      toast(t.name + ': ' + (t.icon ? ICONS.get(t.icon).n.toLowerCase() + ' picture' : 'letters'));
      return;
    }
    if (!e.target.matches('[data-tdel]') || e.target.disabled) return;
    const id = e.target.closest('[data-type]').dataset.type;
    tomb('t', id);
    data.types = data.types.filter(t => t.id !== id);
    if (map.hasImage('pin-' + id)) map.removeImage('pin-' + id);
    changed();
  });
  $('formType').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('newTypeName').value.trim();
    if (!name) { $('newTypeName').focus(); return; }
    const t = stamp({ id: uid('t'), name: name.slice(0, 30), color: $('newTypeColor').value, badge: ($('newTypeBadge').value.trim() || name.slice(0, 2)).toUpperCase().slice(0, 2) });
    data.types.push(t);
    refreshIcon(t);
    $('newTypeName').value = ''; $('newTypeBadge').value = '';
    changed(); toast('Pin type added');
  });

  // ---- Sharing a folder -------------------------------------------------------
  // A share is one folder's pins (plus the pin types they use) packed into the link's
  // #share= part, which never leaves the browser. The folder and pins keep their ids, so
  // opening a newer share of the same folder updates the copy instead of duplicating it.
  const SHARE_APP = 'mhm-share';
  function toB64url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromB64url(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const squeeze = (bytes, Stream) => new Response(new Blob([bytes]).stream().pipeThrough(new Stream('deflate-raw'))).arrayBuffer().then(b => new Uint8Array(b));
  // "z" = compressed, "j" = plain JSON for browsers without CompressionStream.
  async function packShare(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) return 'z' + toB64url(await squeeze(bytes, CompressionStream));
    return 'j' + toB64url(bytes);
  }
  async function unpackShare(s) {
    let bytes = fromB64url(s.slice(1));
    if (s[0] === 'z') {
      if (!window.DecompressionStream) throw new Error('This browser is too old to open shared pins.');
      bytes = await squeeze(bytes, DecompressionStream);
    } else if (s[0] !== 'j') throw new Error('bad share');
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function sharePayload(f) {
    const pins = data.pins.filter(p => p.folder === f.id);
    const used = new Set(pins.map(p => p.type));
    return {
      app: SHARE_APP, v: 1, at: now(),
      folder: { id: f.id, name: f.name, updatedAt: f.updatedAt || 0 },
      types: data.types.filter(t => used.has(t.id)).map(typeOut),
      pins: pins.map(p => ({ id: p.id, lng: p.lng, lat: p.lat, type: p.type, name: p.name || '', note: p.note || '', created: p.created, updatedAt: p.updatedAt || 0 })),
      shapes: data.shapes.filter(s => s.folder === f.id).map(s => Object.assign(shapeOut(s), { folder: undefined, by: undefined })),
    };
  }
  // Cleans up a share from a link or file; returns null if it isn't one.
  function readShare(s) {
    if (!s || s.app !== SHARE_APP || !s.folder || !Array.isArray(s.pins)) return null;
    const str = (v, n) => String(v == null ? '' : v).slice(0, n);
    const folder = { id: str(s.folder.id, 40), name: str(s.folder.name, 40) || 'Shared pins', updatedAt: +s.folder.updatedAt || 0 };
    if (!folder.id || folder.id === UNFILED) return null;
    const types = (Array.isArray(s.types) ? s.types : []).filter(validType).map(t => ({ id: str(t.id, 40), name: str(t.name, 30), color: t.color, badge: str(t.badge, 2), icon: iconKey(t.icon) || undefined, cone: coneOut(t.cone), updatedAt: +t.updatedAt || 0 }));
    const pins = s.pins.slice(0, 5000).filter(validPin).map(p => ({
      id: str(p.id, 40), lng: +p.lng, lat: +p.lat, type: str(p.type, 40), folder: folder.id, name: str(p.name, 60), note: str(p.note, 1000),
      created: p.created ? str(p.created, 30) : undefined, updatedAt: +p.updatedAt || 0,
    })).filter(p => Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
    const shapes = (Array.isArray(s.shapes) ? s.shapes : []).slice(0, 2000).filter(validShape).map(x => Object.assign(shapeOut(x), { id: str(x.id, 40), folder: folder.id, by: undefined }));
    return { folder, types, pins, shapes, at: +s.at || 0 };
  }
  function addShare(sh) {
    const tombs = data.deleted;
    // Adding a share on purpose brings back a folder or type this device deleted earlier.
    const revive = (kind, x) => (tombs[kind + ':' + x.id] >= x.updatedAt ? Object.assign({}, x, { updatedAt: now() }) : x);
    const types = sh.types.filter(t => !data.types.some(x => x.id === t.id)).map(t => revive('t', t));
    mergeInto(data, { types, folders: [revive('f', sh.folder)], pins: sh.pins, shapes: sh.shapes || [], deleted: {} });
    // Pins and lines left in Unfiled when this folder was deleted here go back into it.
    sh.pins.forEach(p => { const cur = pinById(p.id); if (cur && cur.folder === UNFILED) { cur.folder = sh.folder.id; stamp(cur); } });
    (sh.shapes || []).forEach(x => { const cur = shapeById(x.id); if (cur && cur.folder === UNFILED) { cur.folder = sh.folder.id; stamp(cur); } });
    data.types.forEach(t => { if (!map.hasImage('pin-' + t.id)) refreshIcon(t); });
    folderById(sh.folder.id).visible = true;
    collapsed.delete(sh.folder.id);
    changed();
    const b = new maplibregl.LngLatBounds();
    sh.pins.forEach(p => b.extend([p.lng, p.lat]));
    (sh.shapes || []).forEach(x => x.coords.forEach(c => b.extend(c)));
    if (!b.isEmpty()) map.fitBounds(b, { padding: 60, maxZoom: 15, duration: 0 });
  }

  function openShareModal(title, text, warn, buttons) {
    $('shareTitle').textContent = title;
    $('shareText').textContent = text;
    $('shareWarn').textContent = warn || '';
    const row = $('shareBtns');
    row.innerHTML = '';
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'btn' + (b.primary ? ' primary' : ''); el.textContent = b.label;
      el.addEventListener('click', () => b.run(el));
      row.appendChild(el);
    });
    $('shareWrap').hidden = false;
    row.querySelector('.primary') ? row.querySelector('.primary').focus() : row.firstChild.focus();
  }
  function closeShare() { $('shareWrap').hidden = true; }
  $('shareWrap').addEventListener('click', e => { if (e.target === $('shareWrap')) closeShare(); });

  async function openShareOut(f) {
    const payloadOut = sharePayload(f);
    const n = payloadOut.pins.length, ns = payloadOut.shapes.length;
    if (!n && !ns) { toast('"' + f.name + '" has nothing to share yet.'); return; }
    let url;
    try { url = location.origin + location.pathname + '#share=' + await packShare(payloadOut); }
    catch (e) { console.error(e); toast('Could not make a share link in this browser. Use "Save as file" instead.'); }
    const label = [n ? n + ' pin' + (n === 1 ? '' : 's') : '', ns ? ns + ' line' + (ns === 1 ? '' : 's') + '/area' + (ns === 1 ? '' : 's') : ''].filter(Boolean).join(' and ');
    const buttons = [];
    if (url && navigator.share) buttons.push({ label: 'Send link', primary: true, run: () => {
      navigator.share({ title: f.name + ' (hunting pins)', text: 'Hunting pins: ' + f.name + ' (' + label + '). Open the link to add them to your map.', url })
        .then(closeShare, err => { if (err && err.name !== 'AbortError') toast('Could not open sharing. Use Copy link.'); });
    } });
    if (url) buttons.push({ label: 'Copy link', primary: !navigator.share, run: el => copyText(url).then(ok => {
      if (!ok) { toast('Could not copy the link.'); return; }
      el.textContent = 'Copied'; toast('Link copied. Paste it in a text or email.');
    }) });
    buttons.push({ label: 'Save as file', run: () => {
      const blob = new Blob([JSON.stringify(payloadOut)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pins-' + f.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('Saved. They open it with Import pins on the Pins tab.');
    } });
    buttons.push({ label: 'Close', run: closeShare });
    openShareModal('Share "' + f.name + '"',
      'Sends a link with this folder\'s ' + label + ': locations, types, names and notes. Whoever opens it can add the folder to their own map. Share again later and their copy updates instead of doubling up.',
      'Anyone who has the link can see these pins, so only send it to people you trust.' + (url && url.length > 30000 ? ' This folder makes a very long link; if it gets cut off, use Save as file.' : ''),
      buttons);
  }

  function offerShare(sh) {
    const f = folderById(sh.folder.id), have = f && f.id === sh.folder.id;
    let added = 0, updated = 0;
    const count = (list, find, kind) => list.forEach(p => {
      const cur = find(p.id);
      if (!cur) { if (!(data.deleted[kind + ':' + p.id] >= p.updatedAt)) added++; }
      else if (p.updatedAt > (cur.updatedAt || 0)) updated++;
    });
    count(sh.pins, pinById, 'p');
    count(sh.shapes || [], shapeById, 's');
    const ns = (sh.shapes || []).length;
    const n = sh.pins.length, label = n + ' pin' + (n === 1 ? '' : 's') + (ns ? ' and ' + ns + ' line' + (ns === 1 ? '' : 's') + '/area' + (ns === 1 ? '' : 's') : '');
    const when = sh.at ? ' Shared ' + new Date(sh.at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + '.' : '';
    let text;
    if (!have) text = 'Someone shared a folder of ' + label + ' with you.' + when + ' Add it to your map as the folder "' + sh.folder.name + '"?';
    else if (added || updated) text = 'This is a newer copy of your "' + f.name + '" folder.' + when + ' Adding it brings in ' +
      [added ? added + ' new' : '', updated ? updated + ' updated' : ''].filter(Boolean).join(' and ') + ' pin' + (added + updated === 1 ? '' : 's') + '. Pins you changed since keep your changes.';
    else text = 'You already have everything in this "' + f.name + '" share.' + when;
    if (narrow()) setPanel(false);
    const buttons = (!have || added || updated)
      ? [{ label: have ? 'Update my copy' : 'Add to my map', primary: true, run: () => {
          addShare(sh); closeShare();
          toast(have ? 'Updated "' + folderById(sh.folder.id).name + '"' : 'Added "' + sh.folder.name + '" with ' + label + '.' + (syncReady() ? ' It will sync to your other devices.' : ''));
        } }, { label: 'No thanks', run: closeShare }]
      : [{ label: 'Show them', primary: true, run: () => { addShare(sh); closeShare(); } }, { label: 'Close', run: closeShare }];
    openShareModal(have ? 'Shared pins: ' + f.name : 'Shared pins: ' + sh.folder.name, text, '', buttons);
  }

  // A link like ...#share=z... (or #sync=owner/repo to start sync setup) opened on this device.
  async function checkLink() {
    const m = location.hash.match(/^#(share|sync|join)=(.+)$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (m[1] === 'join') { joinFromLink(decodeURIComponent(m[2])); return; }
    if (m[1] === 'sync') {
      const repo = decodeURIComponent(m[2]).trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
      setPanel(true); window.MHM.showTab('pins');
      editingSync = true; fillSyncForm(); $('syncRepo').value = repo; setSyncStatus();
      $('syncToken').focus();
      toast('Paste your GitHub key and tap Save and sync.');
      return;
    }
    let sh = null;
    try { sh = readShare(await unpackShare(m[2])); } catch (e) { console.error(e); }
    if (sh) offerShare(sh); else toast('That share link is broken or cut off. Ask for it again, or for the file.');
  }
  window.addEventListener('hashchange', checkLink);

  // ---- Backup file ------------------------------------------------------------
  $('btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(Object.assign(payload(), { exported: new Date().toISOString() }), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hunting-pins-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Exported ' + data.pins.length + ' pins');
  });
  // One Import button for everything: a pin backup, a shared folder file, or Google Earth
  // places (.kml, or .kmz which is a zipped .kml).
  $('importFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (err) { toast('Could not read that file.'); return; }
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": a .kmz
    let text = '';
    try { text = isZip ? await kmlFromKmz(bytes) : new TextDecoder().decode(bytes); }
    catch (err) { console.error(err); toast('Could not open that .kmz file.'); return; }
    text = text.replace(/^﻿/, '');
    if (isZip || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<kml[\s>]/i.test(text) || /\.kml$/i.test(file.name)) { offerKml(text, file.name); return; }
    if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<gpx[\s>]/i.test(text) || /\.gpx$/i.test(file.name)) { offerFile(() => readGpx(text, file.name), file.name, 'GPS file (GPX)'); return; }
    let inc;
    try { inc = JSON.parse(text); } catch (err) { toast('That file is not a pin backup, map file (GeoJSON, GPX) or Google Earth file.'); return; }
    const sh = readShare(inc);
    if (sh) { offerShare(sh); return; } // a shared folder saved as a file
    if (inc && !Array.isArray(inc.pins) && isGeoJson(inc)) { offerFile(() => readGeoJson(inc, file.name), file.name, 'map file (GeoJSON)'); return; }
    if (!inc || !Array.isArray(inc.pins)) { toast('That file is not a pin backup or a map file this app knows.'); return; }
    const before = data.pins.length;
    mergeInto(data, inc);
    changed();
    toast('Imported. You now have ' + data.pins.length + ' pins (' + Math.max(0, data.pins.length - before) + ' new).');
  });

  // ---- Google Earth (KML / KMZ) import ------------------------------------------------
  // A .kmz is a zip; read its directory and inflate the main .kml (doc.kml, else the first).
  async function kmlFromKmz(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let end = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('not a zip');
    const entries = [];
    for (let k = 0, p = dv.getUint32(end + 16, true), n = dv.getUint16(end + 10, true); k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
      const nameLen = dv.getUint16(p + 28, true);
      entries.push({ name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen)), method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true) });
      p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    const e = entries.find(x => /(^|\/)doc\.kml$/i.test(x.name)) || entries.find(x => /\.kml$/i.test(x.name));
    if (!e) throw new Error('no .kml inside');
    const start = e.at + 30 + dv.getUint16(e.at + 26, true) + dv.getUint16(e.at + 28, true);
    const raw = u8.subarray(start, start + e.size);
    if (e.method === 0) return new TextDecoder().decode(raw);
    if (e.method !== 8 || !window.DecompressionStream) throw new Error('unsupported zip');
    return new TextDecoder().decode(await squeeze(raw, DecompressionStream));
  }
  // Placemark points become pins, LineStrings become lines and Polygons (outer edge) become
  // areas; their Google Earth folder becomes the folder, and a line/area keeps its color.
  function readKml(text, fileName) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('bad KML');
    const child = (el, tag) => { const c = el && Array.from(el.children).find(x => x.localName === tag); return c ? c.textContent.trim() : ''; };
    const all = (el, tag) => Array.from(el.getElementsByTagNameNS('*', tag));
    const plain = html => (/[<&]/.test(html) ? new DOMParser().parseFromString(html, 'text/html').body.textContent : html).replace(/\s+\n/g, '\n').trim();
    const okPt = c => c.length >= 2 && Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180 && (c[0] || c[1]);
    const coordList = s => (s || '').trim().split(/\s+/).map(t => t.split(',').map(Number)).filter(okPt).map(c => [+c[0].toFixed(6), +c[1].toFixed(6)]);
    // Long tracks are thinned to 2000 points, plenty for a route on this map.
    const thin = c => { if (c.length <= 2000) return c; const step = Math.ceil(c.length / 2000); return c.filter((x, i) => i % step === 0 || i === c.length - 1); };
    // Colors: an inline Style, or a shared Style / StyleMap (its "normal" style) by styleUrl. KML colors are aabbggrr.
    const styles = {}, styleMaps = {};
    all(doc, 'Style').forEach(st => { if (st.getAttribute('id')) styles[st.getAttribute('id')] = st; });
    all(doc, 'StyleMap').forEach(sm => {
      const pair = all(sm, 'Pair').find(p => child(p, 'key') === 'normal');
      if (sm.getAttribute('id') && pair) styleMaps[sm.getAttribute('id')] = child(pair, 'styleUrl').split('#').pop();
    });
    function colorOf(pm, kind) {
      let st = Array.from(pm.children).find(c => c.localName === 'Style');
      if (!st) { let id = child(pm, 'styleUrl').split('#').pop(); id = styleMaps[id] || id; st = styles[id]; }
      const el = st && (st.getElementsByTagNameNS('*', kind === 'area' ? 'PolyStyle' : 'LineStyle')[0] || st.getElementsByTagNameNS('*', 'LineStyle')[0]);
      const c = el ? child(el, 'color') : '';
      return /^[0-9a-f]{8}$/i.test(c) ? '#' + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4) : '';
    }
    const docEl = all(doc, 'Document')[0];
    const fallback = (child(docEl, 'name') || fileName.replace(/\.(kml|kmz)$/i, '')).slice(0, 40) || 'Imported';
    const pins = [], shapes = [];
    let skipped = 0;
    all(doc, 'Placemark').forEach(pm => {
      let folder = '';
      for (let n = pm.parentElement; n && !folder; n = n.parentElement) if (n.localName === 'Folder') folder = child(n, 'name');
      const base = { name: child(pm, 'name').slice(0, 60), note: plain(child(pm, 'description')).slice(0, 1000), folder: (folder || fallback).slice(0, 40) };
      const pt = all(pm, 'Point')[0];
      const c = pt && coordList(child(pt, 'coordinates'))[0];
      if (c) { pins.push(Object.assign({ lng: c[0], lat: c[1] }, base)); return; }
      let found = false;
      all(pm, 'LineString').forEach(ls => {
        const cs = thin(coordList(child(ls, 'coordinates')));
        if (cs.length >= 2) { shapes.push(Object.assign({ kind: 'line', coords: cs, color: colorOf(pm, 'line') }, base)); found = true; }
      });
      all(pm, 'Polygon').forEach(pg => {
        const ring = all(pg, 'outerBoundaryIs')[0];
        let cs = ring ? coordList((all(ring, 'coordinates')[0] || {}).textContent) : [];
        if (cs.length > 3 && cs[0][0] === cs[cs.length - 1][0] && cs[0][1] === cs[cs.length - 1][1]) cs = cs.slice(0, -1); // drop the closing repeat
        cs = thin(cs);
        if (cs.length >= 3) { shapes.push(Object.assign({ kind: 'area', coords: cs, color: colorOf(pm, 'area') }, base)); found = true; }
      });
      if (!found) skipped++; // tracks, 3D models, empty placemarks
    });
    return { pins, shapes, skipped };
  }
  // Pick a pin type from the name/notes; anything unclear gets an "Imported" type.
  const TYPE_WORDS = [['scrape', /scrape/i], ['rub', /\brubs?\b|rub line/i], ['cam', /cam(era)?\b|trail ?cam/i], ['stand', /stand|blind|ladder|ground ?blind|\bsaddle\b/i],
    ['bed', /bed(ding|s)?\b/i], ['parking', /park(ing)?\b|truck|\bcar\b/i], ['sighting', /sighting|\bbuck\b|\bdoe\b|\bdeer\b/i]];
  function guessType(p) {
    const s = p.name + ' ' + p.note, hit = TYPE_WORDS.find(([id, re]) => re.test(s) && data.types.some(t => t.id === id));
    if (hit) return hit[0];
    let t = data.types.find(x => x.id === 'imported');
    if (!t) { t = stamp({ id: 'imported', name: 'Imported', color: '#607d8b', badge: 'IM' }); data.types.push(t); refreshIcon(t); }
    return t.id;
  }
  // ---- GeoJSON (CalTopo, Gaia GPS, QGIS, county GIS) and GPX (Garmin, onX, most GPS apps) --
  // Both end up in the same shape readKml makes, so they share its preview and import.
  const okLngLat = c => Array.isArray(c) && c.length >= 2 && isFinite(c[0]) && isFinite(c[1]) && Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180 && (c[0] || c[1]);
  const fix6 = c => [+(+c[0]).toFixed(6), +(+c[1]).toFixed(6)];
  const thinTo = (c, n) => { if (c.length <= n) return c; const step = Math.ceil(c.length / n); return c.filter((x, i) => i % step === 0 || i === c.length - 1); };
  const asColor = v => { const s = String(v || '').trim(); return /^#?[0-9a-f]{6}$/i.test(s) ? (s[0] === '#' ? s : '#' + s).toLowerCase() : /^#[0-9a-f]{3}$/i.test(s) ? '#' + s.slice(1).split('').map(x => x + x).join('').toLowerCase() : ''; };
  const plainText = s => { s = String(s == null ? '' : s); return (/[<&]/.test(s) ? new DOMParser().parseFromString(s, 'text/html').body.textContent : s).replace(/\s+\n/g, '\n').trim(); };
  function isGeoJson(j) {
    return !!j && typeof j === 'object' && (j.type === 'FeatureCollection' && Array.isArray(j.features) || j.type === 'Feature' ||
      ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].indexOf(j.type) >= 0);
  }
  function readGeoJson(j, fileName) {
    const fallback = String(j.name || j.title || fileName.replace(/\.(geo)?json$/i, '')).slice(0, 40) || 'Imported';
    const feats = j.type === 'FeatureCollection' ? j.features : j.type === 'Feature' ? [j] : [{ type: 'Feature', properties: {}, geometry: j }];
    const pins = [], shapes = [];
    let skipped = 0, badCoords = 0;
    // CalTopo keeps folders as their own features; its other features point at them by id.
    const folderNames = {};
    feats.forEach(f => { const p = f && f.properties; if (p && p.class === 'Folder' && f.id) folderNames[f.id] = String(p.title || '').trim(); });
    const pick = (p, keys) => { for (const k of keys) { const v = p[k]; if (v != null && String(v).trim()) return String(v).trim(); } return ''; };
    feats.forEach(f => {
      if (!f || !f.geometry) { if (!(f && f.properties && f.properties.class === 'Folder')) skipped++; return; }
      const p = f.properties || {};
      const folder = (pick(p, ['folder', 'Folder', 'folderName', 'folder_name', 'layer', 'Layer']) || folderNames[p.folderId] || fallback).slice(0, 40);
      const base = { name: pick(p, ['name', 'Name', 'NAME', 'title', 'Title', 'label', 'Label']).slice(0, 60),
        note: plainText(pick(p, ['description', 'Description', 'desc', 'notes', 'Notes', 'note', 'comment', 'cmt'])).slice(0, 1000), folder };
      const lineColor = asColor(p.stroke || p.color || p['marker-color']), areaColor = asColor(p.fill || p.stroke || p.color);
      let found = false;
      const geom = g => {
        if (!g) return;
        const c = g.coordinates;
        if (g.type === 'GeometryCollection') { (g.geometries || []).forEach(geom); return; }
        if (g.type === 'Point') { if (okLngLat(c)) { pins.push(Object.assign({ lng: fix6(c)[0], lat: fix6(c)[1] }, base)); found = true; } else badCoords++; return; }
        if (g.type === 'MultiPoint') { (c || []).forEach(x => geom({ type: 'Point', coordinates: x })); return; }
        if (g.type === 'LineString' || g.type === 'MultiLineString') {
          (g.type === 'LineString' ? [c] : c || []).forEach(line => {
            const cs = thinTo((line || []).filter(okLngLat).map(fix6), 2000);
            if (cs.length >= 2) { shapes.push(Object.assign({ kind: 'line', coords: cs, color: lineColor }, base)); found = true; } else if ((line || []).length) badCoords++;
          });
          return;
        }
        if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
          (g.type === 'Polygon' ? [c] : c || []).forEach(poly => {
            let cs = ((poly || [])[0] || []).filter(okLngLat).map(fix6); // outer edge only, like Google Earth import
            if (cs.length > 3 && cs[0][0] === cs[cs.length - 1][0] && cs[0][1] === cs[cs.length - 1][1]) cs = cs.slice(0, -1);
            cs = thinTo(cs, 2000);
            if (cs.length >= 3) { shapes.push(Object.assign({ kind: 'area', coords: cs, color: areaColor }, base)); found = true; } else if (((poly || [])[0] || []).length) badCoords++;
          });
        }
      };
      geom(f.geometry);
      if (!found) skipped++;
    });
    // A file in feet or meters (state plane, UTM) has no usable lat/lng at all.
    if (!pins.length && !shapes.length && badCoords) throw new Error('not lat/lng');
    return { pins, shapes, skipped };
  }
  function readGpx(text, fileName) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('bad GPX');
    const kids = (el, tag) => Array.from(el.children).filter(x => x.localName === tag);
    const txt = (el, tag) => { const c = kids(el, tag)[0]; return c ? c.textContent.trim() : ''; };
    const all = (el, tag) => Array.from(el.getElementsByTagNameNS('*', tag));
    const pt = el => [+el.getAttribute('lon'), +el.getAttribute('lat')];
    const meta = kids(doc.documentElement, 'metadata')[0];
    const fallback = ((meta && txt(meta, 'name')) || fileName.replace(/\.gpx$/i, '')).slice(0, 40) || 'Imported';
    const info = el => ({ name: txt(el, 'name').slice(0, 60), note: plainText([txt(el, 'desc'), txt(el, 'cmt')].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n')).slice(0, 1000), folder: fallback });
    // Garmin puts a track's color in <extensions><gpxx:TrackExtension><gpxx:DisplayColor>.
    const GARMIN = { Black: '#000000', DarkRed: '#8b0000', DarkGreen: '#006400', DarkYellow: '#b8860b', DarkBlue: '#00008b', DarkMagenta: '#8b008b', DarkCyan: '#008b8b',
      LightGray: '#d3d3d3', DarkGray: '#a9a9a9', Red: '#ff0000', Green: '#00ff00', Yellow: '#ffff00', Blue: '#0000ff', Magenta: '#ff00ff', Cyan: '#00ffff', White: '#ffffff' };
    const colorOf = el => { const d = all(el, 'DisplayColor')[0] || all(el, 'color')[0]; const v = d ? d.textContent.trim() : ''; return GARMIN[v] || asColor(v); };
    const pins = [], shapes = [];
    let skipped = 0;
    all(doc, 'wpt').forEach(w => { const c = pt(w); if (okLngLat(c)) pins.push(Object.assign({ lng: fix6(c)[0], lat: fix6(c)[1] }, info(w))); else skipped++; });
    all(doc, 'rte').forEach(r => {
      const cs = thinTo(kids(r, 'rtept').map(pt).filter(okLngLat).map(fix6), 2000);
      if (cs.length >= 2) shapes.push(Object.assign({ kind: 'line', coords: cs, color: colorOf(r) }, info(r))); else skipped++;
    });
    all(doc, 'trk').forEach(t => {
      // Segments are breaks in recording (GPS lost, paused); join them into one line per track.
      const cs = thinTo(kids(t, 'trkseg').reduce((a, s) => a.concat(kids(s, 'trkpt').map(pt)), []).filter(okLngLat).map(fix6), 2000);
      if (cs.length >= 2) shapes.push(Object.assign({ kind: 'line', coords: cs, color: colorOf(t) }, info(t))); else skipped++;
    });
    return { pins, shapes, skipped };
  }
  function offerKml(text, fileName) { offerFile(() => readKml(text, fileName), fileName, 'Google Earth file'); }
  // kind: "Google Earth file", "map file (GeoJSON)", "GPS file (GPX)".
  function offerFile(read, fileName, kind) {
    let got;
    try { got = read(); } catch (err) {
      console.error(err);
      toast(err && err.message === 'not lat/lng' ? 'That file\'s points are not in latitude/longitude. Export it again as WGS84 (EPSG:4326) GeoJSON.' : 'That ' + kind + ' could not be read.');
      return;
    }
    importFrom = kind === 'Google Earth file' ? 'Google Earth' : fileName;
    // Skip what's already on the map (same name and spot), so importing twice is safe.
    const dupe = p => data.pins.some(q => (q.name || '') === p.name && meters(q, p) < 2);
    const near = (a, b) => meters({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] }) < 2;
    const dupeShape = s => data.shapes.some(q => q.kind === s.kind && (q.name || '') === s.name && q.coords.length === s.coords.length && near(q.coords[0], s.coords[0]));
    const fresh = got.pins.filter(p => !dupe(p)).slice(0, 5000);
    const freshShapes = got.shapes.filter(s => !dupeShape(s)).slice(0, 2000);
    if (!fresh.length && !freshShapes.length) {
      toast(got.pins.length || got.shapes.length ? 'Everything in that file is already on your map.' : 'Nothing in that file can be shown on this map (no points, lines or shapes).');
      return;
    }
    const byFolder = {};
    fresh.concat(freshShapes).forEach(p => { byFolder[p.folder] = (byFolder[p.folder] || 0) + 1; });
    const list = Object.keys(byFolder).map(f => f + ' (' + byFolder[f] + ')').join(', ');
    const nL = freshShapes.filter(s => s.kind === 'line').length, nA = freshShapes.length - nL;
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    const what = [fresh.length ? plural(fresh.length, 'place') : '', nL ? plural(nL, 'line') : '', nA ? plural(nA, 'area') : ''].filter(Boolean).join(', ');
    const skipped = (got.pins.length - fresh.length) + (got.shapes.length - freshShapes.length);
    if (narrow()) setPanel(false);
    openShareModal(importFrom === 'Google Earth' ? 'Import from Google Earth' : 'Import map file',
      what + ' from ' + fileName + ' into ' + list + '. Folders that don\'t exist yet are made for you' + (fresh.length ? ', and each pin gets a type from its name (or "Imported")' : '') + '.',
      [skipped ? skipped + ' already on your map, skipped.' : '', got.skipped ? plural(got.skipped, 'item') + ' this map can\'t show (like tracks or 3D models) skipped.' : ''].filter(Boolean).join(' '),
      [{ label: 'Import', primary: true, run: () => { closeShare(); importKml(fresh, freshShapes); } }, { label: 'Cancel', run: closeShare }]);
  }
  function importKml(list, shapes) {
    const folderFor = {};
    const folderOf = name => {
      if (!folderFor[name]) {
        const have = data.folders.find(f => f.name.toLowerCase() === name.toLowerCase());
        folderFor[name] = have || addFolder(name);
        folderFor[name].visible = true;
      }
      return folderFor[name].id;
    };
    const when = new Date().toISOString();
    list.forEach(p => {
      data.pins.push(stampPin({ id: uid('p'), lng: p.lng, lat: p.lat, type: guessType(p), folder: folderOf(p.folder), name: p.name, note: p.note, created: when }));
    });
    (shapes || []).forEach(s => {
      data.shapes.push(stampPin({ id: uid('s'), kind: s.kind, coords: s.coords, folder: folderOf(s.folder), name: s.name, note: s.note, color: s.color, created: when }));
    });
    changed();
    const b = new maplibregl.LngLatBounds();
    list.forEach(p => b.extend([p.lng, p.lat]));
    (shapes || []).forEach(s => s.coords.forEach(c => b.extend(c)));
    map.fitBounds(b, { padding: 60, maxZoom: 15, duration: 0 });
    const n = list.length + (shapes || []).length;
    toast('Imported ' + n + ' item' + (n === 1 ? '' : 's') + ' from ' + importFrom + '.');
  }
  let importFrom = 'Google Earth';
  // From the measure tool's Save button: name and file the line or area just measured.
  // Also used by Map route (route.js), which passes a starting name and note.
  function saveMeasured(kind, coords, done, name, note) {
    openShapeEditor(null, { kind, coords: coords.map(c => [+(+c[0]).toFixed(6), +(+c[1]).toFixed(6)]), done, name: name || '', note: note || '' });
  }
  const meters = (a, b) => {
    const r = d => d * Math.PI / 180, h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  };

  // ---- GitHub sync --------------------------------------------------------------
  // Settings stay in this browser only. The key is a fine-grained GitHub token limited
  // to one private repo with Contents read/write.
  const SYNC_KEY = 'mhm.sync.v1';
  const FILE = 'pins.json';
  const cfg = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; } })();
  function saveCfg() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(cfg)); } catch (e) { /* storage blocked */ } }
  const syncReady = () => !!(cfg.repo && cfg.token);
  let syncing = false, syncAgain = false, syncTimer = null, editingSync = false;

  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  // Live shared folders sit next to everyone's own pins repo, owned by the same account:
  // bradlans/ben-hunting-pins -> bradlans/shared-pins, one file per folder.
  const sharedRepo = () => cfg.repo.split('/')[0] + '/shared-pins';
  const sharedFile = id => 'folders/' + id + '.json';

  function gh(repo, path, opts) {
    return fetch('https://api.github.com/repos/' + repo + path, Object.assign({ cache: 'no-store' }, opts, {
      headers: Object.assign({
        Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + cfg.token, 'X-GitHub-Api-Version': '2022-11-28',
      }, (opts && opts.headers) || {}),
    }));
  }
  class SyncError extends Error { constructor(msg) { super(msg); this.friendly = true; } }
  async function explain(res, repo) {
    if (res.status === 401) return new SyncError('GitHub did not accept the key. It may have expired; make a new one and enter it again.');
    if (res.status === 403) return new SyncError('The key cannot write to ' + repo + '. Give it "Contents: Read and write" on that repo.');
    if (res.status === 404) return new SyncError('Repo ' + repo + ' was not found, or the key does not include it.');
    return new SyncError('GitHub answered ' + res.status + '. Try again in a minute.');
  }
  // Returns {sha, json}, or null when the repo is there but the file isn't yet.
  async function pullFile(repo, file) {
    const res = await gh(repo, '/contents/' + file);
    if (res.status === 404) {
      const r = await gh(repo, '');
      if (!r.ok) throw await explain(r, repo);
      return null;
    }
    if (!res.ok) throw await explain(res, repo);
    const j = await res.json();
    return { sha: j.sha, json: JSON.parse(b64decode(j.content || '')) };
  }
  // Returns false when someone else saved first (pull again and retry); otherwise the new
  // version id (sha) when GitHub sends one, or true.
  async function pushFile(repo, file, obj, sha, message) {
    const res = await gh(repo, '/contents/' + file, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: b64encode(JSON.stringify(obj, null, 1)), sha: sha || undefined }),
    });
    if (res.status === 409 || res.status === 422) return false;
    if (!res.ok) throw await explain(res, repo);
    const j = await res.json().catch(() => null);
    return (j && j.content && j.content.sha) || true;
  }
  // Pull, merge, and save back only if something changed; retried if two saves collide.
  async function syncFile(repo, file, merge, out, same, message) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await pullFile(repo, file);
      if (merge(remote) === false) return;
      const o = out();
      if (remote && same(remote.json, o)) return;
      if (await pushFile(repo, file, o, remote && remote.sha, message())) return;
    }
    throw new SyncError('Someone else kept saving at the same moment. Try again.');
  }
  const canonical = o => JSON.stringify({ types: o.types, folders: o.folders, pins: o.pins, shapes: o.shapes || [], deleted: o.deleted, joined: o.joined || [], me: o.me || null });

  // This person's pins.json covers everything except shared folders, which are left alone.
  function mergePersonal(inc) {
    const shared = new Set(data.joined.map(j => j.id));
    const mine = x => !shared.has(x);
    const view = { types: data.types, folders: data.folders.filter(f => mine(f.id)), pins: data.pins.filter(p => mine(p.folder)), shapes: data.shapes.filter(s => mine(s.folder)), deleted: data.deleted, joined: data.joined, me: data.me };
    mergeInto(view, Object.assign({}, inc, { folders: (inc.folders || []).filter(f => f && mine(f.id)), pins: (inc.pins || []).filter(p => p && mine(p.folder)), shapes: (inc.shapes || []).filter(s => s && mine(s.folder)) }));
    data.types = view.types; data.deleted = view.deleted; data.joined = view.joined; data.me = view.me;
    data.folders = view.folders.concat(data.folders.filter(f => !mine(f.id)));
    data.pins = view.pins.concat(data.pins.filter(p => !mine(p.folder)));
    data.shapes = view.shapes.concat(data.shapes.filter(s => !mine(s.folder)));
    reconcileJoined();
  }
  // Match folders on this device to the joined list (joined or left on another device).
  function reconcileJoined() {
    const ids = new Set(data.joined.map(j => j.id));
    data.joined.forEach(j => {
      if (!data.folders.some(f => f.id === j.id)) data.folders.push({ id: j.id, name: j.name || 'Shared folder', visible: true, updatedAt: 0 });
      if (!data.sharedMeta[j.id]) data.sharedMeta[j.id] = { deleted: {}, members: {} };
    });
    Object.keys(data.sharedMeta).forEach(id => {
      if (ids.has(id)) return;
      data.folders = data.folders.filter(f => f.id !== id);
      data.pins = data.pins.filter(p => p.folder !== id);
      data.shapes = data.shapes.filter(s => s.folder !== id);
      delete data.sharedMeta[id];
    });
    dedupe();
  }

  async function sync(manual) {
    if (!syncReady()) { if (manual) toast('Set up GitHub sync first.'); return; }
    if (syncing) { syncAgain = true; return; }
    if (!navigator.onLine) { setSyncStatus('Offline. Pins will sync when you have signal.', 'warn'); return; }
    syncing = true; clearTimeout(syncTimer);
    setSyncStatus('Syncing...');
    try {
      await syncFile(cfg.repo, FILE,
        remote => { if (remote) { mergePersonal(remote.json); save(); renderAll(); } },
        payload, (a, b) => canonical(a) === canonical(b),
        () => 'Sync pins (' + data.pins.filter(p => !isShared(p.folder)).length + ')');
      cfg.last = now(); cfg.error = ''; saveCfg();
      setSyncStatus();
      for (const j of data.joined.slice()) await syncShared(j.id);
      if (manual) toast('Synced: ' + data.pins.length + ' pins');
    } catch (err) {
      const msg = err.friendly ? err.message : (navigator.onLine ? 'Could not reach GitHub. Try again in a minute.' : 'Offline. Pins will sync when you have signal.');
      cfg.error = msg; saveCfg();
      setSyncStatus(msg, 'warn');
      if (manual) toast(msg);
      if (!err.friendly) console.error(err);
    } finally {
      syncing = false;
      if (syncAgain) { syncAgain = false; scheduleSync(1000); }
    }
  }
  function scheduleSync(delay) {
    if (!syncReady()) return;
    clearTimeout(syncTimer);
    setSyncStatus('Changes waiting to sync...');
    syncTimer = setTimeout(() => sync(false), delay || 8000);
  }
  function ago(ts) {
    const m = Math.round((now() - ts) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    return h < 48 ? h + ' hr ago' : new Date(ts).toLocaleDateString();
  }
  function setSyncStatus(msg, kind) {
    const el = $('syncStatus');
    $('syncOn').hidden = !syncReady(); $('syncForm').hidden = syncReady() && !editingSync;
    if (!syncReady()) return;
    el.className = 'small' + (kind === 'warn' ? ' warn' : '');
    el.textContent = msg || (cfg.error ? cfg.error : cfg.last ? 'Synced ' + ago(cfg.last) + ' with ' + cfg.repo + '.' : 'Not synced yet.');
  }
  function fillSyncForm() {
    const owner = /\.github\.io$/i.test(location.hostname) ? location.hostname.split('.')[0] : '';
    $('syncRepo').value = cfg.repo || (owner ? owner + '/hunting-pins' : '');
    $('syncToken').value = '';
    $('syncToken').placeholder = cfg.token ? 'Saved key ending ' + cfg.token.slice(-4) + ' (leave blank to keep)' : 'github_pat_...';
    $('btnSyncForget').hidden = !cfg.token;
  }
  $('syncForm').addEventListener('submit', e => {
    e.preventDefault();
    const repo = $('syncRepo').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/$/, '');
    const token = $('syncToken').value.trim() || cfg.token || '';
    $('syncError').textContent = '';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { $('syncError').textContent = 'Enter the repo as owner/name, e.g. yourname/hunting-pins.'; $('syncRepo').focus(); return; }
    if (!token) { $('syncError').textContent = 'Paste the GitHub key you made for this repo.'; $('syncToken').focus(); return; }
    cfg.repo = repo; cfg.token = token; cfg.last = 0; cfg.error = '';
    saveCfg(); editingSync = false; fillSyncForm(); setSyncStatus();
    sync(true);
  });
  $('btnSyncNow').addEventListener('click', () => sync(true));
  $('btnSyncSetup').addEventListener('click', () => { editingSync = true; fillSyncForm(); setSyncStatus(); $('syncRepo').focus(); });
  $('btnSyncForget').addEventListener('click', () => {
    if (!window.confirm('Remove the GitHub key from this device? Pins stay here; they just stop syncing.')) return;
    delete cfg.token; cfg.last = 0; cfg.error = ''; saveCfg(); editingSync = false; fillSyncForm(); setSyncStatus();
    toast('Key removed from this device');
  });
  // Android only: hand the repo and key to the Hunt Mode app (hunt-mode/), which asks before using
  // them. The link names that one app, so no other app or website gets the key.
  $('huntAppRow').hidden = !/Android/i.test(navigator.userAgent) || !!window.HuntApp;
  $('btnHuntApp').addEventListener('click', () => {
    if (!syncReady()) return;
    location.href = 'intent://setup#Intent;scheme=huntmode;package=io.github.bradlans.huntmode;S.repo=' + encodeURIComponent(cfg.repo) +
      ';S.key=' + encodeURIComponent(cfg.token) + ';S.browser_fallback_url=' + encodeURIComponent('https://github.com/bradlans/hunting-map/releases/latest') + ';end';
  });
  // Sync when the app opens, comes back to the front, or gets signal again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && syncReady() && now() - (cfg.last || 0) > 60000) sync(false);
  });
  window.addEventListener('online', () => { if (syncReady()) sync(false); });
  setInterval(() => { if (syncReady() && !syncing) setSyncStatus(); }, 30000);

  // ---- Live shared folders ---------------------------------------------------------
  // One shared folder = one file, folders/<id>.json in the shared repo, holding the folder's
  // name, pins, deletes and who has joined. Everyone in it merges with that file the same
  // way their own pins.json is merged: on open, on Refresh, and shortly after a change.
  const SHARED_APP = 'mhm-shared-folder';
  const sortKeys = o => Object.keys(o || {}).sort().map(k => [k, o[k]]);
  const pinRow = p => [p.id, p.lng, p.lat, p.type, p.name || '', p.note || '', p.created || '', p.by || '', p.updatedAt || 0];
  const shapeRow = s => [s.id, s.kind, JSON.stringify(s.coords), s.name || '', s.note || '', s.color || '', s.by || '', s.updatedAt || 0];
  const canonShared = o => JSON.stringify([o.folder ? [o.folder.name, o.folder.updatedAt || 0] : null, (o.pins || []).map(pinRow).sort(),
    (o.shapes || []).map(shapeRow).sort(), sortKeys(o.deleted), sortKeys(o.members)]);

  function sharedPayload(id) {
    const f = data.folders.find(x => x.id === id), meta = data.sharedMeta[id];
    const pins = data.pins.filter(p => p.folder === id);
    const used = new Set(pins.map(p => p.type));
    return {
      app: SHARED_APP, v: 1,
      folder: { id, name: f.name, updatedAt: f.updatedAt || 0 },
      types: data.types.filter(t => used.has(t.id)).map(t => Object.assign(typeOut(t), { updatedAt: undefined })),
      pins: pins.map(p => ({ id: p.id, lng: p.lng, lat: p.lat, type: p.type, name: p.name || '', note: p.note || '', created: p.created, by: p.by || '', updatedAt: p.updatedAt || 0 })),
      shapes: data.shapes.filter(s => s.folder === id).map(s => Object.assign(shapeOut(s), { folder: undefined, by: s.by || '' })),
      deleted: meta.deleted, members: meta.members,
    };
  }
  function mergeShared(id, s) {
    if (!s || s.app !== SHARED_APP) return;
    const meta = data.sharedMeta[id], local = data.folders.find(f => f.id === id);
    const str = (v, n) => String(v == null ? '' : v).slice(0, n);
    // Pin types someone else uses are added; your own types are never changed.
    (Array.isArray(s.types) ? s.types : []).filter(validType).forEach(t => {
      if (data.types.some(x => x.id === t.id)) return;
      const nt = { id: str(t.id, 40), name: str(t.name, 30), color: t.color, badge: str(t.badge, 2), icon: iconKey(t.icon) || undefined, cone: coneOut(t.cone), updatedAt: 0 };
      data.types.push(nt); refreshIcon(nt);
    });
    const view = { types: data.types, folders: [local], pins: data.pins.filter(p => p.folder === id), shapes: data.shapes.filter(x => x.folder === id), deleted: meta.deleted };
    mergeInto(view, {
      types: [],
      folders: s.folder && s.folder.name ? [{ id, name: str(s.folder.name, 40), updatedAt: +s.folder.updatedAt || 0 }] : [],
      pins: (Array.isArray(s.pins) ? s.pins : []).filter(validPin).map(p => ({
        id: str(p.id, 40), lng: +p.lng, lat: +p.lat, type: str(p.type, 40), folder: id, name: str(p.name, 60), note: str(p.note, 1000),
        created: p.created ? str(p.created, 30) : undefined, by: str(p.by, 30), updatedAt: +p.updatedAt || 0,
      })),
      shapes: (Array.isArray(s.shapes) ? s.shapes : []).filter(validShape).map(x => Object.assign(shapeOut(x), { id: str(x.id, 40), folder: id, by: str(x.by, 30) })),
      deleted: s.deleted && typeof s.deleted === 'object' ? s.deleted : {},
    });
    const mf = view.folders.find(x => x.id === id);
    if (mf) { local.name = mf.name; local.updatedAt = mf.updatedAt; }
    data.pins = data.pins.filter(p => p.folder !== id).concat(view.pins.filter(p => p.folder === id));
    data.shapes = data.shapes.filter(x => x.folder !== id).concat(view.shapes.filter(x => x.folder === id));
    meta.deleted = view.deleted;
    Object.keys(s.members || {}).forEach(n => { const t = +s.members[n] || 0; if (n && !(meta.members[n] >= t)) meta.members[str(n, 30)] = t; });
    dedupe();
  }
  async function syncShared(id, strict) {
    const meta = data.sharedMeta[id];
    if (!meta || !syncReady()) return;
    if (!navigator.onLine) { meta.error = 'Offline. Changes sync when you have signal.'; renderFolders(); return; }
    if (myName() && !meta.members[myName()]) meta.members[myName()] = now();
    let gone = false;
    try {
      await syncFile(sharedRepo(), sharedFile(id),
        remote => {
          if (remote) { mergeShared(id, remote.json); return; }
          if (!meta.pending) { gone = true; return false; } // file removed on GitHub
        },
        () => sharedPayload(id), (a, b) => canonShared(a) === canonShared(b),
        () => 'Update ' + data.folders.find(f => f.id === id).name + (myName() ? ' (' + myName() + ')' : ''));
      if (gone) { folderGone(id); return; }
      meta.pending = false; meta.last = now(); meta.error = '';
    } catch (err) {
      meta.error = err.friendly ? err.message : 'Could not reach GitHub. Try again in a minute.';
      if (!err.friendly) console.error(err);
      if (strict) throw err;
    } finally {
      save(); renderFolders(); renderMap();
    }
  }
  function folderGone(id) {
    const f = data.folders.find(x => x.id === id);
    tomb('j', id);
    data.joined = data.joined.filter(j => j.id !== id);
    delete data.sharedMeta[id];
    changed();
    toast('"' + (f ? f.name : 'A shared folder') + '" is no longer shared. Your copy was kept as a private folder.');
  }
  function askName() {
    if (myName()) return true;
    const n = window.prompt('Your first name? It shows the others who added or changed a pin in a shared folder.', '');
    if (!n || !n.trim()) return false;
    data.me = { name: n.trim().slice(0, 30), updatedAt: now() };
    save();
    return true;
  }

  function openShareChoice(f) {
    openShareModal('Share "' + f.name + '"',
      'Share live: the people you invite can see, add and edit this folder\'s pins, and everyone stays in step. Send a copy: they get the pins as they are right now.',
      '', [
        { label: 'Share live', primary: true, run: () => { closeShare(); shareLive(f); } },
        { label: 'Send a copy', run: () => { closeShare(); openShareOut(f); } },
        { label: 'Close', run: closeShare },
      ]);
  }
  async function shareLive(f) {
    if (!syncReady()) { toast('Set up GitHub sync first (Pins tab), then share live.'); return; }
    if (!askName()) return;
    data.joined.push({ id: f.id, name: f.name, updatedAt: now() });
    data.sharedMeta[f.id] = { deleted: {}, members: { [myName()]: now() }, pending: true };
    data.pins.concat(data.shapes).forEach(p => { if (p.folder === f.id && !p.by) p.by = myName(); });
    save(); renderAll();
    toast('Sharing "' + f.name + '"...');
    try {
      await syncShared(f.id, true);
    } catch (err) {
      data.joined = data.joined.filter(j => j.id !== f.id);
      delete data.sharedMeta[f.id];
      save(); renderAll();
      toast((err.friendly ? err.message : 'Could not reach GitHub.') + ' The folder was not shared.');
      return;
    }
    scheduleSync(1000); // pins.json now lists the folder instead of holding its pins
    openInvite(f);
  }
  function openInvite(f) {
    const url = location.origin + location.pathname + '#join=' + f.id;
    const buttons = [];
    if (navigator.share) buttons.push({ label: 'Send link', primary: true, run: () => {
      navigator.share({ title: f.name + ' (shared hunting pins)', text: 'Join my shared hunting pins folder "' + f.name + '":', url })
        .then(closeShare, err => { if (err && err.name !== 'AbortError') toast('Could not open sharing. Use Copy link.'); });
    } });
    buttons.push({ label: 'Copy link', primary: !navigator.share, run: el => copyText(url).then(ok => {
      if (!ok) { toast('Could not copy the link.'); return; }
      el.textContent = 'Copied'; toast('Invite link copied.');
    }) });
    buttons.push({ label: 'Close', run: closeShare });
    openShareModal('Invite to "' + f.name + '"',
      'Send this link to the people you want in this folder. When they open it they can join, and then add, edit and delete its pins. Changes show up for everyone when the map opens or they tap Refresh.',
      'Their GitHub key needs access to ' + sharedRepo() + '.', buttons);
  }
  async function joinFromLink(id) {
    if (!/^[\w-]{1,40}$/.test(id)) { toast('That invite link is broken. Ask for it again.'); return; }
    if (!syncReady()) {
      setPanel(true); window.MHM.showTab('pins');
      toast('Set up GitHub sync first, then open the invite link again.');
      return;
    }
    if (isShared(id)) { toast('You are already in this folder. Refreshing it.'); syncShared(id); return; }
    let remote;
    try { remote = await pullFile(sharedRepo(), sharedFile(id)); }
    catch (err) { toast(err.friendly ? err.message + ' Ask to have shared-pins added to your key.' : 'Could not reach GitHub. Try the link again in a minute.'); return; }
    if (!remote || !remote.json || remote.json.app !== SHARED_APP) { toast('That shared folder is not there anymore.'); return; }
    const s = remote.json, name = String((s.folder && s.folder.name) || 'Shared folder').slice(0, 40);
    const n = Array.isArray(s.pins) ? s.pins.length : 0, who = Object.keys(s.members || {}).sort().join(', ');
    if (narrow()) setPanel(false);
    openShareModal('Join "' + name + '"?',
      (who ? 'Shared by ' + who + '. ' : '') + n + ' pin' + (n === 1 ? '' : 's') + '. Everyone in it can add, edit and delete its pins, and changes show up for everyone when they refresh.',
      '', [
        { label: 'Join', primary: true, run: () => {
          if (!askName()) return;
          data.joined.push({ id, name, updatedAt: now() });
          data.sharedMeta[id] = { deleted: {}, members: { [myName()]: now() } };
          reconcileJoined();
          const f = data.folders.find(x => x.id === id);
          f.visible = true; collapsed.delete(id);
          mergeShared(id, s);
          closeShare(); changed(); scheduleSync(1000);
          const b = new maplibregl.LngLatBounds();
          data.pins.forEach(p => { if (p.folder === id) b.extend([p.lng, p.lat]); });
          data.shapes.forEach(x => { if (x.folder === id) x.coords.forEach(c => b.extend(c)); });
          if (!b.isEmpty()) map.fitBounds(b, { padding: 60, maxZoom: 15, duration: 0 });
          toast('Joined "' + f.name + '"');
        } },
        { label: 'No thanks', run: closeShare },
      ]);
  }
  function leaveShared(id) {
    const f = data.folders.find(x => x.id === id);
    if (!window.confirm('Leave "' + f.name + '"? It comes off your map. Everyone else keeps it.')) return;
    tomb('j', id);
    data.joined = data.joined.filter(j => j.id !== id);
    data.folders = data.folders.filter(x => x.id !== id);
    data.pins = data.pins.filter(p => p.folder !== id);
    data.shapes = data.shapes.filter(s => s.folder !== id);
    delete data.sharedMeta[id];
    changed();
    toast('Left "' + f.name + '"');
  }

  function renderAll() { renderFolders(); renderTypes(); renderMap(); }
  fillSyncForm(); setSyncStatus();
  renderAll();
  if (syncReady()) sync(false);
  checkLink();
  if (!storageOk) toast('This browser is not saving pins (private mode or storage blocked).');
  else if (!localStorage.getItem('mhm.pinTip')) {
    try { localStorage.setItem('mhm.pinTip', '1'); } catch (e) { /* ignore */ }
    setTimeout(() => toast(matchMedia('(pointer: coarse)').matches ? 'Tip: press and hold the map to drop a pin.' : 'Tip: double-click the map to drop a pin.'), 2500);
  }

  // For tests and the console.
  window.MHM.pins = { data, coneFor: p => coneOn(typeById(p.type)), mergeInto, payload, sync, syncShared, openEditor, parseCoords, showPinPopup, sharePayload, packShare, unpackShare, readShare, saveMeasured, showShapePopup };
  // GitHub access for other features that use the shared repo (friends.js).
  window.MHM.github = { ready: syncReady, sharedRepo, gh, pullFile, pushFile, myName, askName, copyText };
})();
