import Toybox.Communications;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Timer;

// Simulator only: made-up spots and weather, stepping through every screen every 3 seconds.
module Demo {
    const QUIET = true; // the simulator freezes on a send when no phone is attached
    var m; var t; var n = 0;
    function run(model) { m = model; t = new Timer.Timer(); t.start(new Lang.Method(Demo, :step), 3000, true); }
    function get(d) { var x = new Communications.PhoneAppMessage(); x.data = d; m.onPhone(x); }
    function step() as Void {
        var now = m.now(); var s = n % 12; n++;
        if (s == 0) { m.heardAt = 0; m.page = 0; System.println("0 welcome"); return; }
        for (var i = 0; i < 14; i++) { get({ "t" => "p", "x" => i * 14 - 60 + (i % 3) * 6, "y" => i * 16 - 90, "a" => 5, "s" => 1, "c" => 32 }); }
        var pins = [[1, "Start", "S", 0xFFFFFF, -60, -90, 3], [2, "Marked 7:42 AM", "+", 0xFFAA00, 60, 60, 1], [3, "Nate", "N", 0xAA55FF, -110, 190, 2]];
        var names = ["Oak ridge stand", "Creek scrape", "Rub line", "North bedding", "Truck", "Camera 2", "Swamp edge", "Pine blind", "Fence gap", "Big rub", "Deer down", "Field corner", "Old stand", "Saddle"];
        var cols = [0x2E7D32, 0x8B5A2B, 0xC47A2C, 0x7B5EA7, 0x1565C0, 0x455A64, 0x1E88E5, 0x2E7D32, 0xE2571C, 0xC47A2C, 0xB71C1C, 0x1E88E5, 0x2E7D32, 0xE2571C];
        for (var i = 0; i < 14; i++) { pins.add([10 + i, names[i], ["ST", "SC", "RB", "BD", "P", "TC", "DS"][i % 7], cols[i], (170 * Math.sin(i * 2.4) + i * 22).toNumber() + 60, (190 * Math.cos(i * 2.4) - i * 14).toNumber() + 160, 0]); }
        get({ "t" => "n", "n" => pins });
        var e = []; for (var i = 0; i < 36; i++) { e.add(-500 + i * 30); e.add(260 + ((i / 4) % 2) * 60); e.add(-470 + i * 30); e.add(260 + (((i + 1) / 4) % 2) * 60); }
        get({ "t" => "e", "e" => e });
        var legal = s != 6; var o = legal ? now - 5000 : now + 2500;
        var info = { "t" => "i", "l" => [o, o + 38000, o + 86400, o + 124400, "DNR C"], "w" => [34, 27, s == 6 ? 5 : 1, 8, 225, 15, 40, 78, s == 6 ? 65 : 10, -14, s == 6 ? "Snow showers" : "Partly cloudy"],
            "h" => [now + 7200, 38, 1, 9, 230, now + 14400, 41, 2, 11, 240, now + 21600, 36, 4, 12, 250, now + 28800, 31, 5, 9, 260],
            "m" => [s == 4 ? 1 : s == 7 ? 2 : 0, 60, s == 4 ? 210 : 30, 12, 30, 0, now + 9000, s == 4 ? 0 : 1], "d" => [s == 9 ? 0 : 2, "Allegan State Game Area", "State game area", 212, 20], "b" => 81 };
        get(info); m.note = null;
        var page = [0, 0, 1, 2, 2, 3, 3, 0, 4, 4, 0, 0][s]; m.page = page;
        if (s == 10) { m.markPin(); }
        if (s == 11) { m.undo(); m.note = null; m.heardAt = now - 100; }
        System.println(s + " page " + page + " mem " + System.getSystemStats().usedMemory + "/" + System.getSystemStats().totalMemory);
    }
}
