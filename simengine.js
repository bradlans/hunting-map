// Hunting simulator engine (used by sim.js). No map or page code here: a grid of 12 m cells around
// the hunt, deer paths over it, scent from the stand, and a minute-by-minute simulation.
// EVERY deer-behavior number below is a PLACEHOLDER until the research is done; each is marked.
// Grid cells: x grows east, y grows south. Times are minutes after local midnight.

(function () {
  'use strict';
  const CELL = 12, D2R = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  function hashStr(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  const pick = (r, items, w) => { const tot = w.reduce((a, b) => a + b, 0); let s = 0; const u = r() * tot; for (let i = 0; i < items.length; i++) { s += w[i]; if (u <= s) return items[i]; } return items[items.length - 1]; };
  function noiseField(W, H, seed, size, lo, hi) {
    const r = mulberry32(seed), gw = Math.ceil(W / size) + 2, gh = Math.ceil(H / size) + 2, g = [];
    for (let i = 0; i < gw * gh; i++) g.push(r());
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const fx = x / size, fy = y / size, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
      out[y * W + x] = lo + (hi - lo) * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
    }
    return out;
  }

  // ---- Defaults: PLACEHOLDERS until research ------------------------------------------------------
  const DEFAULTS = {
    detect: 1.0,        // scent detection sensitivity
    trailHalf: 90,      // entry-trail scent half-life, minutes
    pressureM: 120,     // deer avoid this far around parking spots, meters
    buckDaylight: 1.0,  // buck daylight movement multiplier
    thermal: 1.0,       // thermal strength
    bedRadiusM: 80,     // a bedding pin stands for this much thick cover, meters
    speedMpm: 21,       // deer travel speed with feeding pauses, meters per minute
    walkMpm: 55,        // hunter walking speed, meters per minute
    does: 0,            // doe groups; 0 = 2 per bedding spot (3 to 6)
    bucks: 3,
  };
  // Rut phase by date. PLACEHOLDER dates (central Michigan guesses) until breeding-date research.
  function rutPhase(dateStr) {
    const [, M, D] = dateStr.split('-').map(Number), d = M * 100 + D;
    if (d < 1020 && d > 700) return { id: 'pre', name: 'Pre-rut', cruise: 0, buckDay: 1.0 };
    if (d >= 1020 && d < 1101) return { id: 'seek', name: 'Seeking', cruise: 0.55, buckDay: 1.35 };
    if (d >= 1101 && d < 1115) return { id: 'chase', name: 'Chasing', cruise: 0.75, buckDay: 1.6 };
    if (d >= 1115 && d < 1125) return { id: 'lock', name: 'Breeding (lockdown)', cruise: 0.25, buckDay: 0.8 };
    return { id: 'post', name: d >= 1125 || d < 200 ? 'Post-rut' : 'Off season', cruise: 0.1, buckDay: 0.9 };
  }

  // ---- Sun ---------------------------------------------------------------------------------------------
  function sunAlt(ms, lat, lng) {
    const d = ms / 864e5 + 2440587.5 - 2451545.0;
    const g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R, e = (23.439 - 0.00000036 * d) * D2R;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24, H = (gmst * 15 + lng) * D2R - ra, la = lat * D2R;
    return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H)) / D2R;
  }
  // Sunrise and sunset in minutes after local midnight (this device's time zone).
  function sunTimes(dateStr, lat, lng) {
    const [Y, M, D] = dateStr.split('-').map(Number), mid = new Date(Y, M - 1, D).getTime();
    let rise = 6 * 60, set = 18 * 60, prev = sunAlt(mid, lat, lng);
    for (let m = 1; m <= 1440; m++) {
      const a = sunAlt(mid + m * 60e3, lat, lng);
      if (prev < -0.833 && a >= -0.833) rise = m;
      if (prev >= -0.833 && a < -0.833) set = m;
      prev = a;
    }
    return { rise, set };
  }
  function thermalSign(t, sun, cloud, am) {
    if (cloud > 85) return 0;
    if (am) return t < sun.rise + 75 ? -1 : t < sun.rise + 120 ? 0 : 1;
    return t < sun.set - 90 ? 1 : t < sun.set - 30 ? 0 : -1;
  }

  // ---- The world ------------------------------------------------------------------------------------------
  // o: { lng0, lat0 (north-west corner), W, H, elev (Float32Array, meters), beds, foods, parks: [{lng, lat, name}], params }
  function makeWorld(o) {
    const W = o.W, H = o.H, N = W * H, P = Object.assign({}, DEFAULTS, o.params || {});
    const latC = o.lat0 - (H * CELL / 2) / 110540, mx = 111320 * Math.cos(latC * D2R), my = 110540;
    const toCell = (lng, lat) => [(lng - o.lng0) * mx / CELL, (o.lat0 - lat) * my / CELL];
    const toLngLat = (x, y) => [o.lng0 + x * CELL / mx, o.lat0 - y * CELL / my];
    const idx = (x, y) => y * W + x;
    const elev = o.elev, upX = new Float32Array(N), upY = new Float32Array(N), slope = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const gx = (elev[idx(Math.min(W - 1, x + 1), y)] - elev[idx(Math.max(0, x - 1), y)]) / (2 * CELL);
      const gy = (elev[idx(x, Math.min(H - 1, y + 1))] - elev[idx(x, Math.max(0, y - 1))]) / (2 * CELL);
      const g = Math.hypot(gx, gy) || 1e-9, i = idx(x, y);
      upX[i] = gx / g; upY[i] = gy / g; slope[i] = Math.atan(g) / D2R;
    }
    const place = list => list.map(p => { const [x, y] = toCell(p.lng, p.lat); return Object.assign({}, p, { x: clamp(Math.round(x), 1, W - 2), y: clamp(Math.round(y), 1, H - 2) }); });
    const beds = place(o.beds), foods = place(o.foods), parks = place(o.parks);
    const bedR = P.bedRadiusM / CELL, pressR = P.pressureM / CELL;
    // Deer travel cost (PLACEHOLDER weights): cheaper through bedding cover, dearer in the open around
    // food (fields) and near parking (people). Terrain enters through the climb cost in the path search.
    const cost = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let c = 1;
      for (const b of beds) { const d = Math.hypot(x - b.x, y - b.y); if (d < bedR) c = Math.min(c, 0.7); }
      for (const f of foods) { const d = Math.hypot(x - f.x, y - f.y); if (d < 5) c = Math.max(c, 1.5); }
      for (const p of parks) { const d = Math.hypot(x - p.x, y - p.y); if (d < pressR) c += 2 * (1 - d / pressR); }
      cost[idx(x, y)] = c;
    }
    const noise = []; for (let v = 0; v < 5; v++) noise.push(noiseField(W, H, 101 + v * 31, 7, 0.65, 1.55));
    return { W, H, N, CELL, P, elev, upX, upY, slope, beds, foods, parks, cost, noise, idx, toCell, toLngLat, lng0: o.lng0, lat0: o.lat0, mx, my, paths: new Map(), plumes: new Map() };
  }

  // ---- Paths ------------------------------------------------------------------------------------------------
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  function dijkstra(w, cost, climbK, sx, sy, tx, ty) {
    const N = w.N, W = w.W, H = w.H, elev = w.elev;
    const dist = new Float32Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N), hk = [], hv = [];
    const push = (k, v) => { hk.push(k); hv.push(v); let i = hk.length - 1; while (i) { const p = (i - 1) >> 1; if (hv[p] <= hv[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
    const pop = () => { const k = hk[0], lk = hk.pop(), lv = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hv[l] < hv[m]) m = l; if (r < hk.length && hv[r] < hv[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } } return k; };
    sx = clamp(Math.round(sx), 0, W - 1); sy = clamp(Math.round(sy), 0, H - 1); tx = clamp(Math.round(tx), 0, W - 1); ty = clamp(Math.round(ty), 0, H - 1);
    const s = sy * W + sx, t = ty * W + tx;
    dist[s] = 0; push(s, 0);
    while (hk.length) {
      const a = pop(); if (done[a]) continue; done[a] = 1; if (a === t) break;
      const ax = a % W, ay = (a - ax) / W;
      for (const [dx, dy, len] of NB) {
        const bx = ax + dx, by = ay + dy; if (bx < 0 || by < 0 || bx >= W || by >= H) continue;
        const b = by * W + bx; if (done[b]) continue;
        const nd = dist[a] + len * (cost[a] + cost[b]) / 2 + climbK * Math.abs(elev[a] - elev[b]);
        if (nd < dist[b]) { dist[b] = nd; prev[b] = a; push(b, nd); }
      }
    }
    const pts = []; for (let c = t; c >= 0; c = prev[c]) { pts.push([c % W + 0.5, Math.floor(c / W) + 0.5]); if (c === s) break; }
    return pts.reverse();
  }
  const pathLen = pts => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };
  // Several slightly different routes between two spots, so deer don't all walk one line.
  function deerPaths(w, key, a, b) {
    if (w.paths.has(key)) return w.paths.get(key);
    const out = [];
    for (let v = 0; v < w.noise.length; v++) {
      const cost = new Float32Array(w.N); for (let i = 0; i < w.N; i++) cost[i] = w.cost[i] * w.noise[v][i];
      const pts = dijkstra(w, cost, 0.32, a[0], a[1], b[0], b[1]);
      out.push({ pts, len: pathLen(pts) });
    }
    w.paths.set(key, out);
    return out;
  }
  // The hunter's quietest way in: steer wide of bedding.
  function hunterRoute(w, px, py, sx, sy) {
    const cost = new Float32Array(w.N), bedR = w.P.bedRadiusM / CELL + 8;
    for (let y = 0; y < w.H; y++) for (let x = 0; x < w.W; x++) {
      let c = 1; for (const b of w.beds) { const d = Math.hypot(x - b.x, y - b.y) / bedR; if (d < 1) c += 14 * (1 - d); }
      cost[w.idx(x, y)] = c;
    }
    return dijkstra(w, cost, 0.12, px, py, sx, sy);
  }

  // ---- Scent ------------------------------------------------------------------------------------------------
  function plume(w, sx, sy, wx, tsign) {
    const P = w.P, key = [Math.round(sx), Math.round(sy), Math.round(wx.dir / 5), Math.round(wx.mph), tsign, Math.round(wx.cloud / 20), P.thermal].join('|');
    if (w.plumes.has(key)) return w.plumes.get(key);
    const g = new Float32Array(w.N), r = mulberry32(hashStr(key));
    const tw = (wx.dir + 180) * D2R, wvx = Math.sin(tw), wvy = -Math.cos(tw), ws = 0.3 + wx.mph / 9;
    const thermK = wx.mph < 13 ? P.thermal * (1 - wx.mph / 13) * (1 - 0.6 * wx.cloud / 100) : 0;
    const spread = 0.25 + 0.75 / (1 + wx.mph / 3);
    for (let p = 0; p < 260; p++) {
      let x = sx + 0.5, y = sy + 0.5;
      for (let s = 0; s < 80; s++) {
        const ix = Math.floor(x), iy = Math.floor(y); if (ix < 0 || iy < 0 || ix >= w.W || iy >= w.H) break;
        const i = iy * w.W + ix; g[i] += Math.exp(-s / 50);
        const tv = tsign * thermK * Math.min(1, w.slope[i] / 5);
        x += wvx * ws + w.upX[i] * tv * 0.9 + gauss(r) * spread;
        y += wvy * ws + w.upY[i] * tv * 0.9 + gauss(r) * spread;
      }
    }
    let mx = 0; for (let i = 0; i < w.N; i++) mx = Math.max(mx, g[i]);
    const ref = Math.max(1e-6, mx * 0.35);
    for (let i = 0; i < w.N; i++) g[i] = Math.min(1, g[i] / ref);
    if (w.plumes.size > 80) w.plumes.clear();
    w.plumes.set(key, g);
    return g;
  }

  // ---- Deer ------------------------------------------------------------------------------------------------
  function downwindPoint(w, b, dir) { const tw = (dir + 180) * D2R, r = w.P.bedRadiusM / CELL + 4; return [clamp(Math.round(b.x + Math.sin(tw) * r), 1, w.W - 2), clamp(Math.round(b.y - Math.cos(tw) * r), 1, w.H - 2)]; }
  const rev = p => ({ pts: p.pts.slice().reverse(), len: p.len });
  const join = (a, b) => { const pts = a.pts.concat(b.pts.slice(1)); return { pts, len: pathLen(pts) }; };
  function makeHerd(w, r, o) {
    const P = w.P, am = o.am, rut = o.rut, herd = [];
    // Buck bed: the bedding spot farthest from parking (PLACEHOLDER rule).
    const far = b => Math.min(...w.parks.map(p => Math.hypot(b.x - p.x, b.y - p.y)).concat([1e9]));
    const buckBed = w.beds.slice().sort((a, b) => far(b) - far(a))[0];
    const does = P.does || clamp(w.beds.length * 2, 3, 6);
    for (let g = 0; g < does; g++) {
      const f = w.foods[Math.floor(r() * w.foods.length)], b = w.beds[Math.floor(r() * w.beds.length)];
      let path = deerPaths(w, 'f' + w.foods.indexOf(f) + '>b' + w.beds.indexOf(b), [f.x, f.y], [b.x, b.y])[Math.floor(r() * w.noise.length)];
      if (!am) path = rev(path);
      const size = 1 + Math.floor(r() * 3);
      herd.push({ kind: 'doe', size, age: size > 1 ? 'Doe with ' + (size - 1) + ' fawn' + (size > 2 ? 's' : '') : 'Adult doe',
        from: am ? f.name : b.name, to: am ? b.name : f.name, path, offset: am ? 25 + gauss(r) * 35 : -45 + gauss(r) * 35 });
    }
    [1.5, 2.5, 3.5, 4.5].slice(0, P.bucks).forEach(age => {
      const f = w.foods[Math.floor(r() * w.foods.length)], mature = age >= 3.5, cruise = r() < rut.cruise;
      let path, why;
      const fi = w.foods.indexOf(f), bi = w.beds.indexOf(buckBed);
      if (cruise && w.beds.length) {
        const target = w.beds[Math.floor(r() * w.beds.length)], ti = w.beds.indexOf(target), oct = Math.round(o.windDir / 45) % 8, dwp = downwindPoint(w, target, o.windDir);
        const l1 = deerPaths(w, 'f' + fi + '>dw' + ti + '-' + oct, [f.x, f.y], dwp)[Math.floor(r() * w.noise.length)];
        const l2 = deerPaths(w, 'dw' + ti + '-' + oct + '>b' + bi, dwp, [buckBed.x, buckBed.y])[Math.floor(r() * w.noise.length)];
        path = join(l1, l2);
        why = 'cruising the downwind side of ' + (target.name || 'the bedding') + ' for does (' + rut.name.toLowerCase() + ')';
      } else {
        path = deerPaths(w, 'f' + fi + '>b' + bi, [f.x, f.y], [buckBed.x, buckBed.y])[Math.floor(r() * w.noise.length)];
        why = am ? 'heading from ' + (f.name || 'food') + ' to bed' : 'leaving bed for ' + (f.name || 'food');
      }
      if (!am) path = rev(path);
      const dayF = P.buckDaylight * rut.buckDay, v = am ? (mature ? -15 : 20) + (cruise ? 70 : 0) : (mature ? 10 : -35) - (cruise ? 60 : 0);
      const off = am ? v * (v > 0 ? dayF : 1 / dayF) : v * (v < 0 ? dayF : 1 / dayF);
      herd.push({ kind: 'buck', size: 1, ageYears: age, age: age >= 4.5 ? 'Mature buck, 4½+' : age >= 3.5 ? '3½-year-old buck' : age >= 2.5 ? '2½-year-old buck' : 'Yearling buck (1½)', why, cruise, path, offset: off + gauss(r) * 40 });
    });
    return herd;
  }
  // o: { am, sun, rut, arrival, sit, stand {x,y} | null, route [[x,y]] | null, wx(t) -> {dir,mph,cloud}, seed, range (cells), record, heat }
  function simulate(w, o) {
    const r = mulberry32(o.seed), sun = o.sun, am = o.am, P = w.P, hunter = !!o.stand;
    const walkLen = hunter && o.route ? pathLen(o.route) : 0, walkMin = walkLen * CELL / P.walkMpm;
    const walkStart = hunter ? o.arrival - walkMin : 0, leave = hunter ? o.arrival + o.sit : 0;
    const t0 = am ? Math.min(sun.rise - 140, hunter ? walkStart - 15 : 1e9) : (hunter ? Math.min(walkStart - 15, sun.set - 200) : sun.set - 200);
    const t1 = am ? Math.max(sun.rise + 200, hunter ? leave : 0) : Math.max(sun.set + 60, hunter ? leave : 0);
    const herd = makeHerd(w, r, Object.assign({}, o, { windDir: o.wx(am ? sun.rise : sun.set).dir }));
    const speed = P.speedMpm / CELL;
    herd.forEach(d => {
      d.travel = d.path.len / speed;
      d.start = am ? sun.rise + d.offset - d.travel : sun.set + d.offset;
      d.segs = d.path.pts.map((p, i) => (i ? Math.hypot(p[0] - d.path.pts[i - 1][0], p[1] - d.path.pts[i - 1][1]) : 0));
      d.si = 1; d.into = 0; d.state = 'wait'; d.x = d.path.pts[0][0]; d.y = d.path.pts[0][1];
    });
    const trailT = hunter ? new Float32Array(w.N).fill(-1e9) : null, legal = t => t >= sun.rise - 30 && t <= sun.set + 30;
    const events = [], frames = o.record ? [] : null, heat = o.heat || null;
    let hx = 0, hy = 0, lastWalk = false;
    const routePos = f => { const pts = o.route; let L = f * walkLen; for (let i = 1; i < pts.length; i++) { const sl = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (L <= sl) { const k = sl ? L / sl : 0; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]; } L -= sl; } return pts[pts.length - 1]; };
    for (let t = Math.floor(t0); t <= t1; t++) {
      const wx = o.wx(t), tsign = thermalSign(t, sun, wx.cloud, am);
      let hs = 'none';
      if (hunter) {
        if (t >= walkStart && t < o.arrival) {
          hs = 'walk';
          const px = hx, py = hy, was = lastWalk; [hx, hy] = routePos((t - walkStart) / Math.max(1, walkMin)); lastWalk = true;
          const fx = was ? px : hx, fy = was ? py : hy, n = Math.max(1, Math.ceil(Math.hypot(hx - fx, hy - fy) * 2));
          for (let k = 0; k <= n; k++) { const ax = Math.floor(fx + (hx - fx) * k / n), ay = Math.floor(fy + (hy - fy) * k / n); for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const X = ax + ox, Y = ay + oy; if (X >= 0 && Y >= 0 && X < w.W && Y < w.H) trailT[Y * w.W + X] = t; } }
        } else if (t >= o.arrival && t <= leave) { hs = 'sit'; hx = o.stand.x + 0.5; hy = o.stand.y + 0.5; }
      }
      const pl = hs === 'sit' ? plume(w, o.stand.x, o.stand.y, wx, tsign) : null;
      for (const d of herd) {
        if (d.state === 'gone') continue;
        if (d.state === 'wait' && t >= d.start) d.state = 'move';
        if (d.state === 'move') {
          let rem = speed * (r() < 0.28 ? 0.15 : 1.25); const pts = d.path.pts, sg = d.segs;
          while (rem > 0 && d.si < pts.length) { const sl = sg[d.si]; if (d.into + rem <= sl) { d.into += rem; rem = 0; } else { rem -= sl - d.into; d.si++; d.into = 0; } }
          if (d.si >= pts.length) { d.x = pts[pts.length - 1][0]; d.y = pts[pts.length - 1][1]; d.state = 'arrived'; }
          else { const k = sg[d.si] ? d.into / sg[d.si] : 0; d.x = pts[d.si - 1][0] + (pts[d.si][0] - pts[d.si - 1][0]) * k; d.y = pts[d.si - 1][1] + (pts[d.si][1] - pts[d.si - 1][1]) * k; }
        } else if (d.state === 'flee') {
          d.x += d.fx; d.y += d.fy; if (--d.fleeLeft <= 0 || d.x < 0 || d.y < 0 || d.x >= w.W || d.y >= w.H) d.state = 'gone';
        }
        if (d.state !== 'move') continue;
        const ci = clamp(Math.floor(d.y), 0, w.H - 1) * w.W + clamp(Math.floor(d.x), 0, w.W - 1);
        if (heat) heat[ci] += d.size;
        if (!hunter || d.busted) continue;
        // Spooked: bumped on the walk in, winded at the stand, or crossing the entry trail (PLACEHOLDER odds).
        let why = null;
        if (hs === 'walk' && Math.hypot(d.x - hx, d.y - hy) < 5 && r() < (legal(t) ? 0.5 : 0.22)) why = 'bumped by your walk in';
        else if (pl && pl[ci] * P.detect > 0.5 && r() < 0.3) why = 'winded you';
        else if (trailT[ci] > -1e8) { const s = Math.pow(0.5, (t - trailT[ci]) / P.trailHalf); if (s * P.detect > 0.5 && r() < 0.35) why = 'cut your entry trail'; }
        if (why) {
          const ox = hs === 'walk' ? hx : o.stand.x + 0.5, oy = hs === 'walk' ? hy : o.stand.y + 0.5, al = Math.hypot(d.x - ox, d.y - oy) || 1;
          d.busted = why; d.state = 'flee'; d.fleeLeft = 5; d.fx = (d.x - ox) / al * 5; d.fy = (d.y - oy) / al * 5;
          events.push({ t, type: 'bust', d, why, dist: Math.round(al * CELL * 1.0936) });
          continue;
        }
        if (hs === 'sit' && !d.seen) {
          const dist = Math.hypot(d.x - o.stand.x - 0.5, d.y - o.stand.y - 0.5);
          if (dist <= o.range) { d.seen = true; events.push({ t, type: legal(t) ? 'enc' : 'dark', d, dist: Math.round(dist * CELL * 1.0936), wx }); }
        }
      }
      if (frames) frames.push({ t, h: hs === 'walk' || hs === 'sit' ? [hx, hy, hs] : null, deer: herd.map(d => [d.x, d.y, d.state, d.busted ? 1 : 0]) });
    }
    return { events, frames, herd, t0, t1, walkStart, walkMin, leave };
  }
  function corridorHeat(w, o, runs) {
    const heat = new Float32Array(w.N);
    for (let k = 0; k < runs; k++) simulate(w, Object.assign({}, o, { stand: null, route: null, seed: 1000 + k, heat }));
    return heat;
  }

  window.SimEngine = { CELL, DEFAULTS, rutPhase, sunTimes, thermalSign, makeWorld, hunterRoute, plume, simulate, corridorHeat, pathLen };
})();
