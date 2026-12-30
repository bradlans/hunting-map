import Toybox.Application;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Sensor;
import Toybox.System;
import Toybox.Time;
import Toybox.Timer;
import Toybox.WatchUi;

class Sent extends Communications.ConnectionListener {
    function initialize() { ConnectionListener.initialize(); }
    function onComplete() { }
    function onError() { }
}

// Everything the phone has told us, plus the watch's own compass and clock. Distances are yards
// east (x) and north (y) of where the hunt started, so only our own position changes as we walk.
class Model {
    const PAGES = 5;
    var page = 0;
    var heardAt = 0;          // when the phone last spoke (clock seconds); 0 = never
    var x = null; var y = null; var acc = 0; var fixAt = 0; var course = -1;
    var pins = [];            // [id, name, badge, color, x, y, kind]  kind: 0 pin, 1 marked, 2 friend, 3 start
    var edges = [];           // x1,y1,x2,y2,...
    var trail = [];           // x,y,x,y...
    var light = null;         // [open, close, nextOpen, nextClose, source]
    var wx = null;            // [temp, feels, icon, wind, from, gust, cloud, humidity, chance, trend*10, words]
    var hours = null;         // [time, temp, icon, wind, from] x4
    var air = null;           // [kind, strength, here, slope, uphill, pools, changeAt, changeTo]
    var land = null;          // [status, name, kind, edgeYards, edgeBearing]
    var phoneBattery = -1;
    var heading = 0.0;        // radians, true north
    var haveCompass = false;
    var target = null;        // chosen pin id, or null for the nearest
    var range = 0;            // yards at the edge of the big map; 0 = automatic
    var note = null; var noteSub = ""; var noteUntil = 0; var noteGood = true; var undoId = null;
    hidden var _queue = [];   // pins waiting for the phone to confirm: [id, at]
    hidden var _timer; hidden var _ticks = 0; hidden var _lit = -1; hidden var _edgeWarned = false; hidden var _warned = 0;

    function initialize() {
        // A pin pressed while out of range survives closing the app.
        var q = Application.Storage.getValue("queue");
        if (q != null) { _queue = q; }
    }
    function start() {
        Communications.registerForPhoneAppMessages(method(:onPhone));
        Sensor.setEnabledSensors([]);
        Sensor.enableSensorEvents(method(:onSensor));
        _timer = new Timer.Timer();
        _timer.start(method(:onTick), 500, true);
        Demo.run(self);
    }
    function stop() { _timer.stop(); Sensor.enableSensorEvents(null); }

    function now() { return Time.now().value(); }
    function say(m) { if (Demo.QUIET) { return; } try { Communications.transmit(m, null, new Sent()); } catch (e) { } }
    function linked() { return heardAt != 0 && now() - heardAt < 40; }
    function fixAge() { return now() - fixAt; }

    function onSensor(info as Sensor.Info) as Void { readCompass(info); }
    hidden function readCompass(info) {
        var h = (info has :heading) ? info.heading : null;
        if (h == null) { if (course >= 0) { h = Math.toRadians(course); } else { return; } } else { haveCompass = true; }
        // Ease toward the new heading the short way round, so the map turns smoothly.
        var d = h - heading;
        while (d > Math.PI) { d -= 2 * Math.PI; }
        while (d < -Math.PI) { d += 2 * Math.PI; }
        heading += d * 0.5;
        while (heading >= 2 * Math.PI) { heading -= 2 * Math.PI; }
        while (heading < 0) { heading += 2 * Math.PI; }
    }

    function onTick() as Void {
        _ticks++;
        readCompass(Sensor.getInfo());
        var t = now();
        // The first hello waits until the app is on screen.
        if (_ticks == 2 || _ticks % 60 == 0) { say({ "k" => linked() ? "hb" : "hi" }); }
        if (_queue.size() > 0 && _ticks % 16 == 0) { sendPin(_queue[0]); }
        if (_ticks % 4 == 0) { watchLight(t); }
        WatchUi.requestUpdate();
    }

    // ---- Legal light: judged by the watch's own clock, so it stays right if the phone drops out ----
    // 1 legal, 0 not legal, -1 not known yet. [seconds until it changes] in lightLeft().
    function lit(t) {
        if (light == null) { return -1; }
        return ((t >= light[0] && t < light[1]) || (t >= light[2] && t < light[3])) ? 1 : 0;
    }
    function lightChange(t) {
        if (light == null) { return 0; }
        for (var i = 0; i < 4; i++) { if (light[i] > t) { return light[i]; } }
        return 0;
    }
    hidden function watchLight(t) {
        var l = lit(t);
        if (l == -1) { return; }
        if (_lit != -1 && l != _lit) { buzz(l == 1 ? 1 : 3); say_(l == 1 ? "Legal light" : "Light is over", l == 1 ? "Hunting hours started" : "Unload now", l == 1); }
        _lit = l;
        var c = lightChange(t);
        if (l == 1 && c - t <= 900 && c - t > 840 && _warned != c) { _warned = c; buzz(2); say_("15 min left", "of legal light", true); }
    }

    function buzz(n) {
        if (!(Attention has :vibrate)) { return; }
        var v = [];
        for (var i = 0; i < n; i++) { v.add(new Attention.VibeProfile(75, 220)); v.add(new Attention.VibeProfile(0, 140)); }
        Attention.vibrate(v);
    }
    function say_(head, sub, good) { note = head; noteSub = sub; noteGood = good; noteUntil = now() + 5; undoId = null; }

    // ---- Marking a pin ------------------------------------------------------------------------------
    function markPin() {
        var t = now(); var id = t;
        if (_queue.size() > 0 && _queue[_queue.size() - 1][0] >= id) { id = _queue[_queue.size() - 1][0] + 1; }
        _queue.add([id, t]); keepQueue();
        sendPin([id, t]);
        buzz(1);
        say_("Marking pin", linked() ? "BACK to undo" : "Sends when phone is near", true);
        undoId = id; noteUntil = t + 6;
    }
    function undo() {
        for (var i = 0; i < _queue.size(); i++) { if (_queue[i][0] == undoId) { _queue.remove(_queue[i]); break; } }
        keepQueue(); say({ "k" => "undo", "id" => undoId });
        say_("Pin removed", "", true); noteUntil = now() + 2;
    }
    function waiting() { return _queue.size(); }
    hidden function sendPin(p) { say({ "k" => "pin", "id" => p[0], "at" => p[1] }); }
    hidden function keepQueue() { Application.Storage.setValue("queue", _queue); }

    // ---- From the phone -------------------------------------------------------------------------------
    function onPhone(msg as Communications.PhoneAppMessage) as Void {
        var m = msg.data;
        if (!(m instanceof Lang.Dictionary)) { return; }
        heardAt = now();
        var t = m["t"];
        if (t == null) { return; }
        if (t.equals("p")) {
            x = m["x"]; y = m["y"]; acc = m["a"]; course = m["c"]; fixAt = heardAt - m["s"];
            var n = trail.size();
            if (n == 0 || far(x - trail[n - 2], y - trail[n - 1]) > 12) {
                trail.add(x); trail.add(y);
                // Long walk: keep every other point of the older half rather than losing the way back.
                if (trail.size() > 240) { var s = []; for (var i = 0; i < trail.size(); i += 2) { if (i >= 120 || i % 4 == 0) { s.add(trail[i]); s.add(trail[i + 1]); } } trail = s; }
            }
        } else if (t.equals("n")) { pins = m["n"]; }
        else if (t.equals("r")) { trail = m["r"]; } // the whole trail so far, or empty for a new hunt
        else if (t.equals("e")) { edges = m["e"]; }
        else if (t.equals("i")) {
            if (m["l"] != null) { light = m["l"]; }
            if (m["w"] != null) { wx = m["w"]; }
            if (m["h"] != null) { hours = m["h"]; }
            if (m["m"] != null) { air = m["m"]; }
            if (m["d"] != null) { land = m["d"]; watchEdge(); }
            if (m["b"] != null) { phoneBattery = m["b"]; }
        } else if (m["k"] != null) { confirmed(m); }
        WatchUi.requestUpdate();
    }
    hidden function confirmed(m) {
        for (var i = 0; i < _queue.size(); i++) {
            if (_queue[i][0].toLong() == m["k"].toLong()) {
                _queue.remove(_queue[i]); keepQueue();
                var u = undoId;
                if (m["ok"] == 1) { buzz(1); say_("Pin saved", "within " + m["a"] + " yd", true); undoId = u; }
                else { buzz(3); say_("Pin not saved", "Phone has no GPS fix", false); }
                return;
            }
        }
    }
    // One buzz on the way out of huntable land, then quiet until well clear of the line.
    hidden function watchEdge() {
        if (land[0] != 2 || land[3] < 0) { return; }
        if (land[3] <= 50 && !_edgeWarned) { _edgeWarned = true; buzz(2); say_("Land line " + land[3] + " yd", "GPS can be off; check signs", false); }
        else if (land[3] > 100) { _edgeWarned = false; }
    }

    // ---- Where things are --------------------------------------------------------------------------------
    function far(dx, dy) { return Math.sqrt(dx.toFloat() * dx + dy.toFloat() * dy); }
    function yards(p) { return x == null ? null : far(p[4] - x, p[5] - y); }
    function bearing(p) { return Math.atan2((p[4] - x).toFloat(), (p[5] - y).toFloat()); }
    // The pin being pointed at: the one picked, or else the nearest that isn't the start.
    function goal() {
        if (x == null) { return null; }
        var best = null; var bd = 0.0;
        for (var i = 0; i < pins.size(); i++) {
            var p = pins[i];
            if (target != null && p[0] == target) { return p; }
            if (p[6] == 3 && pins.size() > 1) { continue; }
            var d = yards(p);
            if (best == null || d < bd) { best = p; bd = d; }
        }
        return best;
    }
    function dist(d) { return d < 1000 ? d.format("%d") + " yd" : (d / 1760.0).format("%.1f") + " mi"; }
}
