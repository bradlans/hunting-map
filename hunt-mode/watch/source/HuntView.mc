import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

// Colors are ones the watch's 64-color screen shows exactly, bright on black for sunlight.
class HuntView extends WatchUi.View {
    const BG = 0x000000; const INK = 0xFFFFFF; const DIM = 0xAAAAAA; const FAINT = 0x555555;
    const GO = 0x00FF00; const STOP = 0xFF0000; const AMBER = 0xFFAA00; const WIND = 0x55FFFF; const WARM = 0xFF5500; const COOL = 0x55AAFF;
    const AIR = ["RISING", "FALLING", "TURNING", "WEAK", "WIND"];
    const DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    const C = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
    const L = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
    const R = Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER;
    const TINY = Graphics.FONT_XTINY; const SMALL = Graphics.FONT_TINY; const MED = Graphics.FONT_MEDIUM;
    hidden var m; hidden var w; hidden var h; hidden var _g;
    hidden var _deg = (0xB0).toChar().toString();

    function initialize(model) { View.initialize(); m = model; }

    function onUpdate(dc) {
        w = dc.getWidth(); h = dc.getHeight();
        dc.setColor(INK, BG); dc.clear();
        if (dc has :setAntiAlias) { dc.setAntiAlias(true); }
        if (m.heardAt == 0) { welcome(dc); }
        else if (m.page == 0) { home(dc); }
        else if (m.page == 1) { bigMap(dc); }
        else if (m.page == 2) { airPage(dc); }
        else if (m.page == 3) { lightPage(dc); }
        else { landPage(dc); }
        if (m.heardAt != 0 && m.page != 3) { dots(dc); }
        if (m.note != null) { if (m.now() < m.noteUntil) { banner(dc); } else { m.note = null; m.undoId = null; } }
    }

    // ---- Small helpers ------------------------------------------------------------------------------
    hidden function text(dc, x, y, font, s, color, just) { dc.setColor(color, Graphics.COLOR_TRANSPARENT); dc.drawText(x, y, font, s, just); }
    // Longest version of a name that fits the width.
    hidden function fit(dc, s, font, width) {
        if (dc.getTextWidthInPixels(s, font) <= width) { return s; }
        while (s.length() > 1 && dc.getTextWidthInPixels(s + "..", font) > width) { s = s.substring(0, s.length() - 1); }
        return s + "..";
    }
    hidden function px(a, r) { return w / 2 + r * Math.sin(a); }
    hidden function py(a, r) { return h / 2 - r * Math.cos(a); }
    hidden function clock(t) {
        var i = Time.Gregorian.info(new Time.Moment(t.toNumber()), Time.FORMAT_SHORT);
        var hr = i.hour; if (!System.getDeviceSettings().is24Hour) { hr = hr % 12; if (hr == 0) { hr = 12; } }
        return hr + ":" + i.min.format("%02d");
    }
    hidden function span(s) { var n = (s + 59) / 60; return n < 60 ? n + " min" : (n / 60) + "h " + (n % 60).format("%02d") + "m"; }
    hidden function dir(d) { return DIRS[((d + 11.25) / 22.5).toNumber() % 16]; }
    // An arrow centered on x,y pointing at angle a (0 = up the screen).
    hidden function arrow(dc, x, y, a, size, color) {
        var s = Math.sin(a); var c = Math.cos(a);
        var p = [[0, -1.0], [0.72, 0.85], [0, 0.42], [-0.72, 0.85]]; var q = new [4];
        for (var i = 0; i < 4; i++) { var ax = p[i][0] * size; var ay = p[i][1] * size; q[i] = [x + ax * c - ay * s, y + ax * s + ay * c]; }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT); dc.fillPolygon(q);
    }
    hidden function lightColor() { var l = m.lit(m.now()); return l == 1 ? GO : l == 0 ? STOP : FAINT; }
    hidden function airColor(k) { return k == 0 ? WARM : k == 1 ? COOL : k == 2 ? AMBER : DIM; }
    hidden function dots(dc) {
        for (var i = 0; i < m.PAGES; i++) {
            var a = Math.toRadians(236 + (2 - i) * 5);
            dc.setColor(BG, Graphics.COLOR_TRANSPARENT); dc.fillCircle(px(a, w / 2 - 6), py(a, w / 2 - 6), 6);
            dc.setColor(i == m.page ? INK : FAINT, Graphics.COLOR_TRANSPARENT); dc.fillCircle(px(a, w / 2 - 6), py(a, w / 2 - 6), i == m.page ? 3 : 2);
        }
    }
    hidden function icon(dc, x, y, k) {
        dc.setPenWidth(2);
        if (k <= 1) {
            dc.setColor(AMBER, Graphics.COLOR_TRANSPARENT); var o = k == 1 ? 4 : 0; dc.fillCircle(x + o, y - o, 5);
            for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4; dc.drawLine(x + o + 7 * Math.sin(a), y - o + 7 * Math.cos(a), x + o + 9 * Math.sin(a), y - o + 9 * Math.cos(a)); }
        }
        if (k == 3) { dc.setColor(DIM, Graphics.COLOR_TRANSPARENT); for (var j = -1; j < 2; j++) { dc.drawLine(x - 9, y + j * 5, x + 9, y + j * 5); } }
        if (k == 1 || k == 2 || k >= 4) {
            var b = k >= 4 ? -3 : 2; dc.setColor(k == 1 ? INK : DIM, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x - 5, y + b + 1, 4); dc.fillCircle(x + 1, y + b - 2, 6); dc.fillCircle(x + 6, y + b + 1, 4); dc.fillRectangle(x - 5, y + b, 12, 6);
        }
        if (k == 4) { dc.setColor(COOL, Graphics.COLOR_TRANSPARENT); for (var j = -1; j < 2; j++) { dc.drawLine(x + j * 5 + 1, y + 5, x + j * 5 - 1, y + 10); } }
        if (k == 5) { dc.setColor(INK, Graphics.COLOR_TRANSPARENT); for (var j = -1; j < 2; j++) { dc.fillCircle(x + j * 5, y + 7 + (j == 0 ? 2 : 0), 1); } }
        if (k == 6) { dc.setColor(AMBER, Graphics.COLOR_TRANSPARENT); dc.fillPolygon([[x + 2, y + 2], [x - 4, y + 8], [x, y + 8], [x - 2, y + 13], [x + 5, y + 6], [x + 1, y + 6]]); }
        dc.setPenWidth(1);
    }
    // The rim of the watch as a compass: turns so the top is the way you're facing.
    hidden function rim(dc) {
        var r = w / 2; var hd = m.heading;
        dc.setPenWidth(2);
        for (var i = 0; i < 24; i++) {
            if (i % 6 == 0) { continue; }
            var a = i * Math.PI / 12 - hd; dc.setColor(i % 3 == 0 ? DIM : FAINT, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(px(a, r - 1), py(a, r - 1), px(a, r - (i % 3 == 0 ? 8 : 5)), py(a, r - (i % 3 == 0 ? 8 : 5)));
        }
        dc.setPenWidth(1);
        text(dc, px(Math.PI / 2 - hd, r - 9), py(Math.PI / 2 - hd, r - 9), TINY, "E", DIM, C);
        text(dc, px(Math.PI - hd, r - 9), py(Math.PI - hd, r - 9), TINY, "S", DIM, C);
        text(dc, px(-Math.PI / 2 - hd, r - 9), py(-Math.PI / 2 - hd, r - 9), TINY, "W", DIM, C);
        dc.setColor(STOP, Graphics.COLOR_TRANSPARENT); dc.fillCircle(px(-hd, r - 10), py(-hd, r - 10), 10);
        text(dc, px(-hd, r - 10), py(-hd, r - 10), TINY, "N", INK, C);
    }

    // ---- The map: you in the middle, facing up ----------------------------------------------------------
    hidden function map(dc, cx, cy, rad, yards, big) {
        var s = Math.sin(m.heading); var c = Math.cos(m.heading); var k = rad / yards.toFloat();
        _g = [cx, cy, rad, k, s, c];
        dc.setColor(0x005500, Graphics.COLOR_TRANSPARENT); dc.setPenWidth(1); dc.drawCircle(cx, cy, rad); dc.drawCircle(cx, cy, rad / 2);
        dc.setClip(cx - rad, cy - rad, rad * 2 + 1, rad * 2 + 1);
        // Scent: a cone downwind, wide in light wind and narrow in strong wind, like the phone map's.
        if (m.wx != null) {
            if (m.wx[3] >= 2) {
                var a = Math.toRadians(m.wx[4] + 180) - m.heading; var half = Math.toRadians(42 - 1.6 * m.wx[3]); if (half < 0.21) { half = 0.21; }
                var pts = [[cx, cy]]; for (var i = -3; i <= 3; i++) { var b = a + half * i / 3; pts.add([cx + (rad - 2) * Math.sin(b), cy - (rad - 2) * Math.cos(b)]); }
                dc.setColor(0x005555, Graphics.COLOR_TRANSPARENT); dc.fillPolygon(pts);
            } else { dc.setColor(0x005555, Graphics.COLOR_TRANSPARENT); dc.fillCircle(cx, cy, rad / 4); }
        }
        if (m.x == null) { dc.clearClip(); return; }
        // Public land lines.
        dc.setColor(AMBER, Graphics.COLOR_TRANSPARENT); dc.setPenWidth(big ? 3 : 2);
        for (var i = 0; i + 3 < m.edges.size(); i += 4) { seg(dc, m.edges[i], m.edges[i + 1], m.edges[i + 2], m.edges[i + 3]); }
        if (big) {
            dc.setColor(DIM, Graphics.COLOR_TRANSPARENT); dc.setPenWidth(2); var t = m.trail;
            for (var i = 0; i + 3 < t.size(); i += 2) { seg(dc, t[i], t[i + 1], t[i + 2], t[i + 3]); }
        }
        dc.setPenWidth(1);
        var g = m.goal();
        for (var i = m.pins.size() - 1; i >= 0; i--) {
            var p = m.pins[i]; var dx = (p[4] - m.x) * k; var dy = (p[5] - m.y) * k; var d = m.far(dx, dy); var out = d > rad - 6;
            var isGoal = g != null && p[0] == g[0];
            if (out && !isGoal && p[6] == 3) { continue; }
            if (out) { dx = dx * (rad - 6) / d; dy = dy * (rad - 6) / d; }
            var sx = cx + dx * c - dy * s; var sy = cy - (dx * s + dy * c);
            var pr = big ? (out ? 5 : 9) : (isGoal ? 6 : out ? 2 : 4);
            dc.setColor(BG, Graphics.COLOR_TRANSPARENT); dc.fillCircle(sx, sy, pr + 3);
            dc.setColor(isGoal ? INK : FAINT, Graphics.COLOR_TRANSPARENT); dc.fillCircle(sx, sy, pr + 2);
            var col = shade(p[3]); dc.setColor(col, Graphics.COLOR_TRANSPARENT); dc.fillCircle(sx, sy, pr);
            if (big && !out) { text(dc, sx, sy, TINY, p[2].length() > 0 ? p[2].substring(0, 1) : "", bright(col) ? BG : INK, C); }
        }
        dc.clearClip();
        dc.setColor(BG, Graphics.COLOR_TRANSPARENT); dc.fillCircle(cx, cy, big ? 10 : 8);
        arrow(dc, cx, cy, 0.0, big ? 9 : 7, INK);
    }
    // Pin colors as the screen can show them, lifted if they'd be too dark to see on black.
    hidden function shade(c) {
        var r = ((c >> 16) & 255); var g = ((c >> 8) & 255); var b = c & 255;
        var top = r > g ? r : g; if (b > top) { top = b; }
        if (top < 200 && top > 0) { r = r * 230 / top; g = g * 230 / top; b = b * 230 / top; }
        return (((r + 42) / 85) * 85 << 16) | (((g + 42) / 85) * 85 << 8) | (((b + 42) / 85) * 85);
    }
    hidden function bright(c) { return ((c >> 16) & 255) * 3 + ((c >> 8) & 255) * 6 + (c & 255) > 1400; }
    // One line on the map, trimmed to the circle.
    hidden function seg(dc, x1, y1, x2, y2) {
        var cx = _g[0]; var cy = _g[1]; var rad = _g[2]; var k = _g[3]; var s = _g[4]; var c = _g[5];
        var ax = (x1 - m.x) * k; var ay = (y1 - m.y) * k; var bx = (x2 - m.x) * k; var by = (y2 - m.y) * k;
        var dx = bx - ax; var dy = by - ay; var A = dx * dx + dy * dy; if (A < 0.01) { return; }
        var B = ax * dx + ay * dy; var D = B * B - A * (ax * ax + ay * ay - rad * rad); if (D <= 0) { return; }
        D = Math.sqrt(D); var t0 = (-B - D) / A; var t1 = (-B + D) / A; if (t0 < 0) { t0 = 0.0; } if (t1 > 1) { t1 = 1.0; } if (t0 >= t1) { return; }
        bx = ax + dx * t1; by = ay + dy * t1; ax += dx * t0; ay += dy * t0;
        dc.drawLine(cx + ax * c - ay * s, cy - (ax * s + ay * c), cx + bx * c - by * s, cy - (bx * s + by * c));
    }
    hidden function autoRange() {
        if (m.range != 0) { return m.range; }
        var g = m.goal(); if (g == null) { return 300; }
        // Wide enough for the pin you're heading to and the three nearest, but never past half a mile for those.
        var near = [99999.0, 99999.0, 99999.0];
        for (var i = 0; i < m.pins.size(); i++) {
            if (m.pins[i][6] == 3) { continue; }
            var y = m.yards(m.pins[i]);
            for (var j = 0; j < 3; j++) { if (y < near[j]) { var o = near[j]; near[j] = y; y = o; } }
        }
        var d = m.yards(g); for (var j = 0; j < 3; j++) { if (near[j] > d && near[j] < 900) { d = near[j]; } }
        d = d * 1.2; var steps = [100, 200, 300, 500, 800, 1200, 2000];
        for (var i = 0; i < steps.size(); i++) { if (d <= steps[i]) { return steps[i]; } }
        return 2000;
    }

    // ---- Page 1: everything at a glance -------------------------------------------------------------------
    hidden function home(dc) {
        var cx = w / 2;
        rim(dc);
        // Time, with the hunting light beside it.
        var t = clock(m.now()); var tw = dc.getTextWidthInPixels(t, MED);
        dc.setColor(lightColor(), Graphics.COLOR_TRANSPARENT); dc.fillCircle(cx - tw / 2 - 5, 37, 8);
        text(dc, cx + 9, 37, MED, t, INK, C);
        map(dc, cx, 113, 50, autoRange(), false);
        // Left: wind. The arrow shows the way it blows, relative to the way you face.
        if (m.wx != null) {
            arrow(dc, 40, 96, Math.toRadians(m.wx[4] + 180) - m.heading, 13, WIND);
            text(dc, 40, 122, SMALL, m.wx[3].toString(), INK, C);
            text(dc, 40, 140, TINY, dir(m.wx[4]), WIND, C);
        } else { text(dc, 40, 113, TINY, "--", FAINT, C); }
        // Right: thermals. Up = rising uphill, down = falling downhill.
        thermal(dc, w - 40, 96, 13);
        if (m.wx != null) { text(dc, w - 41, 122, SMALL, m.wx[0] + _deg, INK, C); icon(dc, w - 44, 142, m.wx[2]); }
        // The pin you're heading for.
        var g = m.goal(); var lost = m.x == null || m.fixAge() > 60;
        if (!m.linked()) { text(dc, cx, 180, SMALL, "Phone lost", AMBER, C); text(dc, cx, 200, TINY, "Last known shown", DIM, C); }
        else if (lost) { text(dc, cx, 180, SMALL, "Finding GPS", AMBER, C); }
        else if (g != null) {
            text(dc, cx, 177, TINY, fit(dc, g[1], TINY, 120), DIM, C);
            var d = m.dist(m.yards(g)); var dw = dc.getTextWidthInPixels(d, MED);
            text(dc, cx + 10, 200, MED, d, INK, C);
            arrow(dc, cx - dw / 2 - 4, 200, m.bearing(g) - m.heading, 10, AMBER);
        }
    }
    hidden function thermal(dc, x, y, size) {
        if (m.air == null) { text(dc, x, y, TINY, "--", FAINT, C); return; }
        var k = m.air[0]; var c = airColor(k);
        if (k == 0) { arrow(dc, x, y, 0.0, size, c); }
        else if (k == 1) { arrow(dc, x, y, Math.PI, size, c); }
        else if (k == 2) { arrow(dc, x - size * 0.6, y, 0.0, size * 0.8, WARM); arrow(dc, x + size * 0.6, y, Math.PI, size * 0.8, COOL); }
        else { dc.setColor(c, Graphics.COLOR_TRANSPARENT); dc.fillRectangle(x - size, y - 5, size * 2, 3); dc.fillRectangle(x - size, y + 3, size * 2, 3); }
    }

    // ---- Page 2: the map, full size ---------------------------------------------------------------------------
    hidden function bigMap(dc) {
        var r = autoRange();
        map(dc, w / 2, h / 2, w / 2 - 20, r, true);
        rim(dc);
        dc.setColor(BG, Graphics.COLOR_TRANSPARENT); dc.fillRectangle(w / 2 - 30, h - 40, 60, 16); text(dc, w / 2, h - 32, TINY, r + " yd", INK, C);
        if (m.x == null) { text(dc, w / 2, h / 2 + 30, SMALL, "Finding GPS", AMBER, C); }
        else if (m.fixAge() > 60) { text(dc, w / 2, 36, TINY, "GPS " + m.fixAge() / 60 + " min old", AMBER, C); }
    }

    // ---- Page 3: wind and thermals -------------------------------------------------------------------------------
    hidden function airPage(dc) {
        var cx = w / 2;
        if (m.air == null || m.wx == null) { empty(dc, "Wind and thermals", "Waiting for forecast"); return; }
        var k = m.air[0];
        text(dc, cx, 26, TINY, "THERMALS", DIM, C);
        thermal(dc, cx - 62, 58, 17);
        text(dc, cx - 34, 58, MED, AIR[k], airColor(k), L);
        // Drawn on a hillside, so up and down can't be misread.
        dc.setColor(0x005500, Graphics.COLOR_TRANSPARENT); dc.fillPolygon([[34, 122], [206, 122], [206, 88]]);
        if (k <= 1) {
            var up = k == 0;
            for (var i = 0; i < 3; i++) { var x = 84 + i * 40; arrow(dc, x, 104 - (x - 34) * 0.2, up ? 1.37 : 1.37 + Math.PI, 9, airColor(k)); }
        }
        var s;
        if (k == 4) { s = "Wind carries your scent"; } else if (k == 3) { s = "Wind decides"; } else if (k == 2) { s = "Sun side up, shade down"; }
        else if (m.air[5] == 1) { s = "Scent pools in this low spot"; }
        else if (m.air[2] >= 0) { s = "Here: toward " + dir(m.air[2]); } else { s = k == 0 ? "Scent drifts uphill" : "Scent drains downhill"; }
        text(dc, cx, 136, TINY, s, INK, C);
        if (m.air[6] != 0) { text(dc, cx, 156, TINY, (m.air[7] == 0 ? "Rising by " : "Falling by ") + clock(m.air[6]), m.air[7] == 0 ? WARM : COOL, C); }
        dc.setColor(FAINT, Graphics.COLOR_TRANSPARENT); dc.drawLine(50, 170, 190, 170);
        arrow(dc, cx - 58, 192, Math.toRadians(m.wx[4] + 180) - m.heading, 12, WIND);
        text(dc, cx - 38, 192, SMALL, dir(m.wx[4]) + " " + m.wx[3] + " mph", INK, L);
        text(dc, cx, 214, TINY, "gusts " + m.wx[5], DIM, C);
    }

    // ---- Page 4: hunting hours and weather ------------------------------------------------------------------------
    hidden function lightPage(dc) {
        var cx = w / 2; var t = m.now(); var l = m.lit(t);
        if (l == -1) { empty(dc, "Hunting hours", "Waiting for GPS"); return; }
        // Color all round the edge, so it reads without focusing.
        dc.setColor(lightColor(), Graphics.COLOR_TRANSPARENT); dc.setPenWidth(6); dc.drawCircle(cx, h / 2, w / 2 - 4); dc.setPenWidth(1);
        text(dc, cx, 32, SMALL, l == 1 ? "LEGAL LIGHT" : "NOT LEGAL", lightColor(), C);
        var c = m.lightChange(t);
        if (c != 0) { text(dc, cx, 60, MED, span(c - t), INK, C); text(dc, cx, 82, TINY, l == 1 ? "left" : "until legal light", DIM, C); }
        var i = t >= m.light[1] ? 2 : 0;
        text(dc, cx, 103, TINY, clock(m.light[i]) + " - " + clock(m.light[i + 1]) + "  " + m.light[4], DIM, C);
        if (m.wx == null) { text(dc, cx, 150, TINY, "Weather needs signal", DIM, C); return; }
        dc.setColor(FAINT, Graphics.COLOR_TRANSPARENT); dc.drawLine(40, 117, 200, 117);
        icon(dc, 58, 134, m.wx[2]); text(dc, 76, 134, SMALL, m.wx[0] + _deg, INK, L);
        text(dc, 112, 134, TINY, fit(dc, m.wx[10], TINY, 100), DIM, L);
        text(dc, cx, 153, TINY, "Rain/snow " + m.wx[8] + "%  " + (m.wx[9] > 10 ? "Baro up" : m.wx[9] < -10 ? "Baro down" : "Baro steady"), m.wx[8] >= 50 ? AMBER : DIM, C);
        if (m.hours != null) {
            for (var j = 0; j < 3 && j * 5 + 4 < m.hours.size(); j++) {
                var x = cx + (j - 1) * 48;
                text(dc, x, 171, TINY, clock(m.hours[j * 5]), DIM, C); icon(dc, x - 11, 194, m.hours[j * 5 + 2]); text(dc, x + 3, 194, TINY, m.hours[j * 5 + 1] + _deg, INK, L);
            }
        }
    }

    // ---- Page 5: whose land ------------------------------------------------------------------------------------------
    hidden function landPage(dc) {
        var cx = w / 2;
        if (m.land == null) { empty(dc, "Land", "Waiting for GPS"); return; }
        var s = m.land[0]; var col = s == 2 ? GO : s == 1 ? AMBER : STOP;
        text(dc, cx, 32, TINY, "YOU ARE ON", DIM, C);
        text(dc, cx, 58, SMALL, s == 0 ? "No public land" : m.land[2], col, C);
        text(dc, cx, 80, TINY, s == 0 ? "mapped here" : fit(dc, m.land[1], TINY, 190), INK, C);
        dc.setColor(FAINT, Graphics.COLOR_TRANSPARENT); dc.drawLine(40, 97, 200, 97);
        if (m.land[3] >= 0) {
            text(dc, cx, 113, TINY, s == 2 ? "Line is" : "Nearest line", DIM, C);
            var d = m.dist(m.land[3]); var dw = dc.getTextWidthInPixels(d, MED);
            arrow(dc, cx - dw / 2 - 6, 138, Math.toRadians(m.land[4]) - m.heading, 11, AMBER); text(dc, cx + 10, 138, MED, d, INK, C);
        } else { text(dc, cx, 128, TINY, "No line within 900 yd", DIM, C); }
        text(dc, cx, 165, TINY, "Follow posted signs", DIM, C);
        text(dc, cx, 188, TINY, "GPS within " + m.acc + " yd", m.acc > 25 ? AMBER : DIM, C);
        if (m.phoneBattery >= 0) { text(dc, cx, 207, TINY, "Phone " + m.phoneBattery + "%", m.phoneBattery < 20 ? STOP : DIM, C); }
    }

    hidden function empty(dc, a, b) { text(dc, w / 2, h / 2 - 14, SMALL, a, INK, C); text(dc, w / 2, h / 2 + 14, TINY, b, DIM, C); }
    hidden function welcome(dc) {
        var cx = w / 2; rim(dc);
        arrow(dc, cx, 66, 0.0, 20, AMBER);
        text(dc, cx, 106, MED, "Hunt Mode", INK, C);
        text(dc, cx, 138, TINY, "Tap Start hunt", DIM, C); text(dc, cx, 156, TINY, "on your phone", DIM, C);
        if (m.waiting() > 0) { text(dc, cx, 184, TINY, m.waiting() + " pin waiting", AMBER, C); }
    }
    hidden function banner(dc) {
        dc.setColor(BG, Graphics.COLOR_TRANSPARENT); dc.fillRectangle(0, 80, w, 80);
        dc.setColor(m.noteGood ? 0x005500 : 0xAA0000, Graphics.COLOR_TRANSPARENT); dc.fillRectangle(0, 84, w, 72);
        text(dc, w / 2, 108, MED, m.note, INK, C); text(dc, w / 2, 136, TINY, m.noteSub, INK, C);
    }
}
