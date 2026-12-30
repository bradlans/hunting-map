import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// START marks a pin from any page. UP/DOWN change pages. BACK goes to the first page, then asks to leave.
// Hold UP for the menu.
class HuntDelegate extends WatchUi.BehaviorDelegate {
    hidden var m;
    function initialize(model) { BehaviorDelegate.initialize(); m = model; }
    function onSelect() { m.markPin(); WatchUi.requestUpdate(); return true; }
    function onNextPage() { m.page = (m.page + 1) % m.PAGES; WatchUi.requestUpdate(); return true; }
    function onPreviousPage() { m.page = (m.page + m.PAGES - 1) % m.PAGES; WatchUi.requestUpdate(); return true; }
    function onBack() {
        if (m.undoId != null && m.note != null && m.now() < m.noteUntil) { m.undo(); }
        else if (m.page != 0) { m.page = 0; }
        else { WatchUi.pushView(new WatchUi.Confirmation("Leave Hunt Mode?"), new LeaveDelegate(), WatchUi.SLIDE_IMMEDIATE); }
        WatchUi.requestUpdate();
        return true;
    }
    function onMenu() {
        var menu = new WatchUi.Menu2({ :title => "Point me to" });
        menu.addItem(new WatchUi.MenuItem("Nearest pin", "Changes as you walk", :nearest, null));
        for (var i = 0; i < m.pins.size(); i++) {
            var p = m.pins[i]; var d = m.yards(p);
            menu.addItem(new WatchUi.MenuItem(p[6] == 3 ? "Back to start" : p[1], d == null ? null : m.dist(d), i, null));
        }
        menu.addItem(new WatchUi.MenuItem("Map size", m.range == 0 ? "Automatic" : m.range + " yd", :range, null));
        WatchUi.pushView(menu, new PickDelegate(m), WatchUi.SLIDE_IMMEDIATE);
        return true;
    }
}
class PickDelegate extends WatchUi.Menu2InputDelegate {
    hidden var m; hidden var ids = [];
    function initialize(model) {
        Menu2InputDelegate.initialize(); m = model;
        // Pins can change while the menu is open; remember which one each row meant.
        for (var i = 0; i < m.pins.size(); i++) { ids.add(m.pins[i][0]); }
    }
    function onSelect(item) {
        var id = item.getId();
        if (id == :range) {
            var next = { 0 => 150, 150 => 400, 400 => 1000, 1000 => 0 };
            m.range = next[m.range]; item.setSubLabel(m.range == 0 ? "Automatic" : m.range + " yd"); WatchUi.requestUpdate();
            return;
        }
        m.target = (id == :nearest) ? null : ids[id];
        WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
    }
}
class LeaveDelegate extends WatchUi.ConfirmationDelegate {
    function initialize() { ConfirmationDelegate.initialize(); }
    function onResponse(r) { if (r == WatchUi.CONFIRM_YES) { System.exit(); } return true; }
}
