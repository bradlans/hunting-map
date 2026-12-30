package io.github.bradlans.huntmode

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/** Your hunting map, full screen, with a hunt mode bar under it. */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var store: Store
    private lateinit var title: TextView
    private lateinit var sub: TextView
    private lateinit var dot: View
    private lateinit var button: Button
    private var page: JavaScriptReplyProxy? = null
    private var shownTemps = ""
    private lateinit var trails: Trails
    private var shownTrails = listOf<String>()
    private var retryAt = 0L
    private val ui = Handler(Looper.getMainLooper())
    private var geo: (() -> Unit)? = null
    private var files: ValueCallback<Array<Uri>>? = null

    private val askLocation = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { got ->
        val then = geo; geo = null
        if (got[Manifest.permission.ACCESS_FINE_LOCATION] == true || fine()) then?.invoke()
        else Toast.makeText(this, "Hunt mode needs precise location. Allow it in the phone's app settings.", Toast.LENGTH_LONG).show()
    }
    private val pickFile = registerForActivityResult(ActivityResultContracts.GetContent()) { u -> files?.onReceiveValue(if (u != null) arrayOf(u) else null); files = null }

    private fun fine() = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun round(c: Int, r: Int) = GradientDrawable().apply { setColor(c); cornerRadius = dp(r).toFloat() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this)
        trails = Trails(filesDir)
        if (HuntService.running == null) trails.rescue(System.currentTimeMillis())
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(BG) }
        web = WebView(this)
        root.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        root.addView(bar(), LinearLayout.LayoutParams(-1, -2))
        setContentView(root)
        web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; setGeolocationEnabled(true); mediaPlaybackRequiresUserGesture = true; allowFileAccess = false; allowContentAccess = false }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (r.url.scheme == "https" && r.url.host == HOST) return false
                if (r.isForMainFrame) try { startActivity(Intent(Intent.ACTION_VIEW, r.url).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (e: ActivityNotFoundException) { }
                return true
            }
            override fun onPageStarted(v: WebView, url: String, i: android.graphics.Bitmap?) { page = null; shownTemps = ""; shownTrails = listOf() }
            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (r.isForMainFrame) { retryAt = SystemClock.elapsedRealtime() + 8000; v.loadDataWithBaseURL(null, "<body style='background:#17221a;color:#f2f5ef;font:18px system-ui;padding:40px 24px'><h2>The map needs signal the first time</h2><p>After it has opened once, it works offline. Hunt mode below still works.</p><p><a style='color:#ffb300' href='$MAP'>Try again</a></p>", "text/html", "utf-8", null) }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
                if (Uri.parse(origin).host != HOST) { cb.invoke(origin, false, false); return }
                withLocation { cb.invoke(origin, true, false) }
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean { files?.onReceiveValue(null); files = cb; pickFile.launch("*/*"); return true }
        }
        val from = setOf("https://$HOST")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            // Only the map's own address can talk to the app.
            WebViewCompat.addWebMessageListener(web, "HuntApp", from) { _, m, _, main, reply -> if (main) heard(m.data ?: "", reply) }
            WebViewCompat.addDocumentStartJavaScript(web, assets.open("bridge.js").bufferedReader().use { it.readText() }, from)
        } else Toast.makeText(this, "Update Android System WebView in the Play Store so your pins reach the watch.", Toast.LENGTH_LONG).show()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) { override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) } })
        web.loadUrl(MAP)
        setup(intent)
        if (BuildConfig.DEBUG && intent.getBooleanExtra("autostart", false)) toggle()
        // For the emulator check only: a pin as if it came from the watch.
        if (BuildConfig.DEBUG && intent.getBooleanExtra("testpin", false)) store.addTemp(TempPin("wtest", System.currentTimeMillis(), 42.5712, -86.0308, 4, "Marked from the watch (test)."))
    }

    private fun bar(): View {
        val row = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL; setPadding(dp(16), dp(10), dp(12), dp(10)); setBackgroundColor(BG) }
        dot = View(this).apply { background = round(DIM, 9) }
        row.addView(dot, LinearLayout.LayoutParams(dp(14), dp(14)).apply { marginEnd = dp(12) })
        val words = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; isClickable = true; contentDescription = "Hunt mode details"; setOnClickListener { details() } }
        title = TextView(this).apply { setTextColor(INK); textSize = 16f; typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
        sub = TextView(this).apply { setTextColor(DIM); textSize = 13f }
        words.addView(title); words.addView(sub)
        row.addView(words, LinearLayout.LayoutParams(0, -2, 1f))
        button = Button(this).apply { isAllCaps = false; textSize = 16f; minHeight = dp(48); setPadding(dp(20), 0, dp(20), 0); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL); setOnClickListener { toggle() } }
        row.addView(button, LinearLayout.LayoutParams(-2, dp(48)))
        return row
    }

    private fun withLocation(then: () -> Unit) {
        if (fine()) { then(); return }
        geo = then
        askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION) + if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.POST_NOTIFICATIONS) else emptyArray())
    }
    private fun toggle() {
        if (HuntService.running != null) AlertDialog.Builder(this).setTitle("End this hunt?").setMessage("The watch stops getting updates. Your trail and the pins you marked are kept for you to look over.").setPositiveButton("End hunt") { _, _ -> HuntService.stop(this); show() }.setNegativeButton("Keep hunting", null).show()
        else withLocation { HuntService.start(this); ui.postDelayed({ show() }, 500) }
    }
    private fun details() {
        val s = HuntService.running?.status()
        val t = if (s == null) "Start hunt mode, put the phone in your pack, and open Hunt Mode on the watch.\n\nPins from the map: ${store.pins().size}\nPins waiting from the watch: ${store.temps().size}\nPin storage: ${store.repo.ifEmpty { "not connected" }}"
        else s.lines.joinToString("\n\n") { "${it.first}\n${it.second}" } + "\n\nPin storage\n${store.repo.ifEmpty { "Not connected" }}"
        AlertDialog.Builder(this).setTitle("Hunt mode").setMessage(t).setPositiveButton("Close", null).show()
    }

    private fun show() {
        val s = HuntService.running?.status()
        button.text = if (s == null) "Start hunt" else "End hunt"
        button.background = round(if (s == null) AMBER else 0xFF2C3D30.toInt(), 14); button.setTextColor(if (s == null) 0xFF1B1B1B.toInt() else INK)
        title.text = s?.light ?: "Hunt mode"
        sub.text = if (s != null) "${s.gps} · ${s.watch}" else if (store.token.isEmpty()) "Connect your pins to get started" else "${store.pins().size} pins ready for the watch"
        (dot.background as GradientDrawable).setColor(when (s?.lightOn) { true -> 0xFF35D05A.toInt(); false -> 0xFFFF4B3E.toInt(); null -> DIM })
        val t = store.tempsJson().toString()
        if (t != shownTemps) page?.let { shownTemps = t; it.postMessage(JSONObject().put("k", "temps").put("list", store.tempsJson()).toString()) }
        val r = trails.names()
        if (r != shownTrails) page?.let { shownTrails = r; it.postMessage(JSONObject().put("k", "trails").put("list", trails.json()).toString()) }
    }
    private val loop = object : Runnable { override fun run() { show(); if (retryAt != 0L && SystemClock.elapsedRealtime() > retryAt) { retryAt = 0; web.loadUrl(MAP) }; ui.postDelayed(this, 1500) } }
    override fun onStart() { super.onStart(); web.onResume(); ui.post(loop) }
    override fun onStop() { super.onStop(); ui.removeCallbacks(loop); web.onPause(); CookieManager.getInstance().flush() }
    override fun onDestroy() { web.destroy(); super.onDestroy() }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setup(i) }

    private fun heard(text: String, reply: JavaScriptReplyProxy) {
        val m = try { JSONObject(text) } catch (e: Exception) { return }
        page = reply
        when (m.optString("k")) {
            "pins" -> { m.optJSONArray("pins")?.let { store.savePins(it) }; store.repo = m.optString("repo"); store.token = m.optString("token"); store.me = m.optString("me") }
            "ready" -> { shownTemps = ""; shownTrails = listOf(); if (store.pendingSetup.isNotEmpty()) reply.postMessage(store.pendingSetup) }
            "setupDone" -> { store.pendingSetup = ""; Toast.makeText(this, "Pins connected", Toast.LENGTH_SHORT).show() }
            "dropTrail" -> trails.delete(m.optString("id"))
            "drop" -> store.removeTemp(m.optString("id"))
        }
        show()
    }

    /** The map in your browser hands over its pin storage and key. Always asks: any web page could try this. */
    private fun setup(i: Intent?) {
        if (i?.data?.scheme != "huntmode") return
        val repo = i.getStringExtra("repo") ?: ""; val key = i.getStringExtra("key") ?: ""
        i.data = null; i.removeExtra("key")
        if (!Regex("[\\w.-]+/[\\w.-]+").matches(repo) || !Regex("[A-Za-z0-9_]{20,255}").matches(key)) return
        AlertDialog.Builder(this).setTitle("Connect your pins?").setMessage("Hunt Mode will sync pins with:\n\n$repo\n\nOnly continue if you just tapped the button on your own hunting map.")
            .setPositiveButton("Connect") { _, _ -> store.pendingSetup = JSONObject().put("k", "setup").put("repo", repo).put("token", key).toString(); page?.postMessage(store.pendingSetup) }
            .setNegativeButton("Cancel", null).show()
    }

    companion object {
        const val HOST = "bradlans.github.io"; const val MAP = "https://$HOST/hunting-map/"
        private const val BG = 0xFF17221A.toInt(); private const val INK = 0xFFF2F5EF.toInt(); private const val DIM = 0xFFAEBBAE.toInt(); private const val AMBER = 0xFFFFB300.toInt()
    }
}
