import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.WatchUi;

class HuntApp extends Application.AppBase {
    var model;
    function initialize() { AppBase.initialize(); }
    function onStart(state) { }
    function onStop(state) { if (model != null) { model.stop(); } }
    function getInitialView() {
        model = new Model();
        model.start();
        return [new HuntView(model), new HuntDelegate(model)];
    }
}
