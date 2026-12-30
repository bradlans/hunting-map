package io.github.bradlans.huntmode

import android.Manifest
import android.annotation.SuppressLint
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.*
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.io.File
import java.text.SimpleDateFormat
import java.util.*
import java.util.concurrent.Executors
import kotlin.math.*

/** What the phone screen shows about a running hunt. */
class Status(val gps: String, val watch: String, val watchOk: Boolean, val light: String, val lightOn: Boolean?, val lines: List<Pair<String, String>>)

/**
 * Hunt mode. Runs with the screen off (a location foreground service), works everything out on the
 * phone, and sends the watch short messages: where you are, pins, land edges, light, wind, thermals.
 */
class HuntService : Service(), LocationListener {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var store: Store
    private lateinit var watch: WatchLink
    private lateinit var light: LegalLight
    private lateinit var friendsApi: Friends
    private lateinit var gps: LocationManager
    private var wake: PowerManager.WakeLock? = null

    private var fix: Location? = null
    private val track = ArrayDeque<Location>()
    private var frame: Frame? = null
    private lateinit var trails: Trails
    private lateinit var trail: Trail
    private var trailDue = true // the watch needs the whole trail: a new hunt, or its app just opened
    @Volatile private var forecast: Forecast? = null
    @Volatile private var terrain: Terrain? = null
    @Volatile private var land: Land? = null
    @Volatile private var landNow: LandNow? = null
    @Volatile private var friends = listOf<Friend>()
    private var thermal: ThermalNow? = null
    private var wxAt = 0L; private var wxTry = 0L; private var landAt: Location? = null; private var terrainTry = 0L; private var friendsTry = 0L
    private var sentAt = 0L; private var sentFix: Location? = null; private var infoAt = 0L; private var pinsKey = ""; private var scanAt = 0L

    override fun onBind(i: Intent?) = null

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        if (i?.action == STOP) { stopSelf(); return START_NOT_STICKY }
        if (running != null) return START_STICKY
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) { stopSelf(); return START_NOT_STICKY }
        try { ServiceCompat.startForeground(this, 1, note(), if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0) }
        catch (e: Exception) { Log.w(TAG, "foreground", e); stopSelf(); return START_NOT_STICKY }
        begin(resumed = i == null)
        return START_STICKY
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    private fun begin(resumed: Boolean) {
        running = this
        store = Store(this)
        // Android can close the app mid-hunt and restart it; keep the same starting point when it does.
        if (resumed) frame = store.huntStart()?.let { Frame(it.first, it.second) } else store.saveStart(null)
        Log.i(TAG, if (resumed) "resumed, start kept: ${frame != null}" else "started")
        trails = Trails(filesDir); if (!resumed) trails.finish(); trail = Trail(trails.current)
        friendsApi = Friends(store)
        light = LegalLight(assets.open("legal_light.json").bufferedReader().use { it.readText() })
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "huntmode:hunt").apply { acquire() }
        gps = getSystemService(LocationManager::class.java)
        for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) try { if (p in gps.allProviders) gps.requestLocationUpdates(p, 2000L, 0f, this, Looper.getMainLooper()) } catch (e: Exception) { Log.w(TAG, p, e) }
        watch = WatchLink(this, ::fromWatch); watch.start()
        // Yesterday's forecast file still covers part of today if there's no signal at the truck.
        io.execute { try { val f = File(filesDir, "forecast.json"); if (f.exists()) f.readText().split("\n", limit = 2).let { h -> val (a, b) = h[0].split(","); if (forecast == null) forecast = Forecast(h[1], a.toDouble(), b.toDouble()) } } catch (e: Exception) { Log.w(TAG, "saved forecast", e) } }
        main.post(tick)
    }

    override fun onLocationChanged(l: Location) {
        val f = fix
        // A rough network fix never replaces a recent GPS one.
        if (f != null && l.accuracy > 60 && l.accuracy > f.accuracy * 1.5 && l.elapsedRealtimeNanos - f.elapsedRealtimeNanos < 30_000_000_000L) return
        fix = l; track.addLast(l)
        trail.add(l.latitude, l.longitude, if (l.hasAccuracy()) l.accuracy else 99f, l.time)
        while (track.size > 900) track.removeFirst()
        if (frame == null && l.accuracy < 40) { frame = Frame(l.latitude, l.longitude); store.saveStart(l.latitude to l.longitude); pinsKey = "" }
    }
    override fun onProviderDisabled(p: String) {}
    override fun onProviderEnabled(p: String) {}
    @Deprecated("old Android versions still call it") override fun onStatusChanged(p: String?, s: Int, e: Bundle?) {}

    private val tick = object : Runnable { override fun run() { try { step() } catch (e: Exception) { Log.e(TAG, "step", e) }; main.postDelayed(this, 2000) } }

    private fun step() {
        val now = System.currentTimeMillis()
        if (now - scanAt > 20_000) { scanAt = now; watch.findWatches() }
        watch.nudge()
        val l = fix; val f = frame
        if (l != null) refresh(l, now)
        if (l != null && f != null) {
            val moved = sentFix?.let { distanceYards(it.latitude, it.longitude, l.latitude, l.longitude) } ?: 1e9
            if (moved > 3 && now - sentAt >= 2000 || now - sentAt > 12_000) { sentAt = now; sentFix = l; watch.send("p", position(l, f)) }
            if (trailDue) { trailDue = false; watch.send("r", mapOf("r" to Trail.simplify(trail.steps, 110).flatMap { listOf(f.x(it.lng).roundToInt(), f.y(it.lat).roundToInt()) })) }
            sendPins(l, f, now)
        }
        if (now - infoAt > 45_000) sendInfo(now)
    }

    /** Downloads and lookups, each on its own schedule; a failure waits and tries again. */
    private fun refresh(l: Location, now: Long) {
        val la = l.latitude; val ln = l.longitude; val fc = forecast
        val stale = fc == null || now - wxAt > 20 * 60_000 || distanceYards(fc.lat, fc.lng, la, ln) > 9000
        if (stale && now - wxTry > 60_000) { wxTry = now; io.execute { quiet("forecast") {
            val s = String(Net.bytes(Forecast.url(la, ln))); forecast = Forecast(s, la, ln); wxAt = System.currentTimeMillis()
            File(filesDir, "forecast.json").writeText("$la,$ln\n$s"); main.post { infoAt = 0 }
        } } }
        if (terrain?.covers(la, ln) != true && now - terrainTry > 60_000) { terrainTry = now; io.execute { quiet("terrain") { terrain = Terrain(File(filesDir, "terrain"), la, ln); main.post { infoAt = 0 } } } }
        if (now - friendsTry > 60_000) { friendsTry = now; io.execute { quiet("friends") { friends = friendsApi.load() } } }
        val last = landAt; val f = frame
        if (f != null && (last == null || distanceYards(last.latitude, last.longitude, la, ln) > 20)) { landAt = l; io.execute { quiet("land") {
            val cur = land?.takeIf { abs(it.lat - la) < 0.03 && abs(it.lng - ln) < 0.03 } ?: Land(assets.open("land.bin"), la, ln).also { land = it }
            val n = cur.now(la, ln); val e = cur.edges(f, la, ln, 900.0, 36).flatMap { s -> s.map { v -> v.roundToInt().coerceIn(-90000, 90000) } }
            main.post { landNow = n; watch.send("e", mapOf("e" to e)); sendInfo(System.currentTimeMillis()) }
        } } }
    }
    private fun quiet(what: String, f: () -> Unit) { try { f() } catch (e: Exception) { Log.i(TAG, "$what: ${e.message}") } }

    private fun position(l: Location, f: Frame): Map<String, Any> {
        val age = ((SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos) / 1_000_000_000L).toInt()
        return mapOf("x" to f.x(l.longitude).roundToInt(), "y" to f.y(l.latitude).roundToInt(), "a" to (l.accuracy * YARDS).roundToInt(), "s" to age.coerceIn(0, 9999),
            "c" to if (l.hasBearing() && l.speed > 0.7) l.bearing.roundToInt() else -1)
    }

    /** The nearest pins, pins marked from the watch, friends, and where the hunt began. Sent again only when something changes. */
    private fun sendPins(l: Location, f: Frame, now: Long) {
        fun row(id: String, name: String, badge: String, color: Int, lat: Double, lng: Double, kind: Int) = listOf<Any>(id.hashCode(), name.take(16), badge.take(2), color, f.x(lng).roundToInt(), f.y(lat).roundToInt(), kind)
        val rows = ArrayList<List<Any>>()
        rows.add(row("start", "Start", "S", 0xFFFFFF, f.lat0, f.lng0, 3))
        store.temps().takeLast(6).forEach { rows.add(row(it.id, "Marked " + clock(it.at), "+", 0xFFAA00, it.lat, it.lng, 1)) }
        friends.filter { now - it.at < 3600_000 }.take(4).forEach { rows.add(row("f" + it.name, it.name, it.name.take(1).uppercase(), 0xAA55FF, it.lat, it.lng, 2)) }
        store.pins().map { Pair(distanceYards(it.lat, it.lng, l.latitude, l.longitude), it) }.filter { it.first < 9000 }.sortedBy { it.first }.take(14)
            .sortedBy { it.second.id }.forEach { (_, p) -> rows.add(row(p.id, p.name.ifEmpty { p.badge.ifEmpty { "Pin" } }, p.badge, p.color, p.lat, p.lng, 0)) }
        val key = rows.toString()
        if (key != pinsKey) { pinsKey = key; watch.send("n", mapOf("n" to rows)) }
    }

    private fun clock(ms: Long) = SimpleDateFormat("h:mm a", Locale.US).format(Date(ms))
    private fun secs(ms: Long) = (ms / 1000).toInt()

    private fun sendInfo(now: Long) {
        infoAt = now
        val m = HashMap<String, Any>()
        val l = fix; val la = l?.latitude ?: forecast?.lat; val ln = l?.longitude ?: forecast?.lng
        if (la != null && ln != null) {
            val day = light.today(now); val a = light.hours(day, la, ln); val b = light.hours(day.plusDays(1), la, ln)
            if (a != null) m["l"] = listOf(secs(a.open), secs(a.close), if (b != null) secs(b.open) else 0, if (b != null) secs(b.close) else 0, if (a.dnr) "DNR " + a.zone else "SUN")
            val fc = forecast; val w = fc?.at(now)
            if (fc != null && w != null) {
                m["w"] = listOf(w.temp.roundToInt(), w.feels.roundToInt(), Forecast.icon(w.code), w.wind.roundToInt(), w.from.roundToInt() % 360, w.gust.roundToInt(), w.cloud.roundToInt(), w.humidity, fc.chance(now, 3), (fc.trend(now) * 10).roundToInt(), Forecast.words(w.code))
                m["h"] = (1..4).mapNotNull { k -> fc.at(now + k * 2 * 3600_000L)?.let { listOf(secs(now + k * 2 * 3600_000L), it.temp.roundToInt(), Forecast.icon(it.code), it.wind.roundToInt(), it.from.roundToInt() % 360) } }.flatten()
                val th = thermals(now, la, ln, w); thermal = th
                var next = 0; var to = 0
                for (k in 1..40) { val t = now + k * 15 * 60_000L; val x = fc.at(t) ?: break; val n = thermals(t, la, ln, x); if (n.air != th.air && (n.air == Air.RISING || n.air == Air.FALLING)) { next = secs(t); to = n.air.ordinal; break } }
                m["m"] = listOf(th.air.ordinal, th.strength, th.here, th.slope, th.uphill, if (th.pools) 1 else 0, next, to)
            }
        }
        landNow?.let { m["d"] = listOf(it.status, it.name.take(28), it.kind, it.edgeYards, it.edgeBearing) }
        m["b"] = getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        watch.send("i", m)
        getSystemService(NotificationManager::class.java).notify(1, note())
    }
    private fun thermals(t: Long, la: Double, ln: Double, w: Wx): ThermalNow {
        val g = terrain?.takeIf { it.covers(la, ln) }
        return Thermals.now(g?.ground, g?.x(ln) ?: 0, g?.y(la) ?: 0, sunAt(t, la, ln), w.cloud, w.wind)
    }

    // ---- From the watch ------------------------------------------------------------------------
    private fun fromWatch(m: Map<*, *>) {
        when (m["k"]) {
            "hi" -> { pinsKey = ""; landAt = null; sentAt = 0; infoAt = 0; trailDue = true } // the app just opened: send everything
            "pin" -> mark(m)
            "undo" -> { store.removeTemp("w" + m["id"]); pinsKey = "" }
        }
    }
    private fun mark(m: Map<*, *>) {
        val id = (m["id"] as? Number)?.toLong() ?: return
        val now = System.currentTimeMillis()
        // Where you were when the button was pressed, even if the message arrived later.
        val at = ((m["at"] as? Number)?.toLong()?.times(1000) ?: now).coerceIn(now - 6 * 3600_000L, now)
        val spot = (track.toList() + listOfNotNull(fix)).minByOrNull { abs(it.time - at) }
        if (spot == null || abs(spot.time - at) > 120_000 || spot.accuracy > 100) { watch.send("k$id", mapOf("k" to id, "ok" to 0)); return }
        val w = forecast?.at(at)
        val note = "Marked from watch " + clock(at) + (if (w != null) ". ${w.temp.roundToInt()}°F, wind ${compass(w.from)} ${w.wind.roundToInt()} mph" + when (thermal?.air) { Air.RISING -> ", thermals rising"; Air.FALLING -> ", thermals falling"; else -> "" } else "") + "."
        val acc = (spot.accuracy * YARDS).roundToInt()
        val ok = store.addTemp(TempPin("w$id", at, spot.latitude, spot.longitude, acc, note))
        pinsKey = ""
        watch.send("k$id", mapOf("k" to id, "ok" to if (ok) 1 else 0, "a" to acc))
    }

    // ---- Phone screen and notification -----------------------------------------------------------
    fun status(): Status {
        val now = System.currentTimeMillis(); val l = fix
        val age = l?.let { (SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos) / 1_000_000_000L }
        val g = if (l == null || age == null) "Finding GPS" else if (age > 60) "GPS lost ${age / 60} min ago" else "GPS ±${(l.accuracy * YARDS).roundToInt()} yd"
        val h = if (l != null) light.hours(light.today(now), l.latitude, l.longitude) else null
        val on = h?.let { now >= it.open && now < it.close }
        val words = when { h == null -> "Hunting hours need GPS"; now < h.open -> "Legal light starts ${clock(h.open)}"; now < h.close -> "Legal light until ${clock(h.close)}"; else -> "Legal light ended ${clock(h.close)}" }
        val w = forecast?.at(now); val t = thermal; val d = landNow
        return Status(g, if (watch.hearing) "Watch connected" else watch.problem.ifEmpty { "Open Hunt Mode on the watch" }, watch.hearing, words, on, listOf(
            "Hunting hours" to (h?.let { (if (it.dnr) "DNR table, zone ${it.zone} (${it.county} County)" else "Worked out from sunrise and sunset; not in the DNR table") } ?: "Waiting for GPS"),
            "Weather" to (w?.let { "${it.temp.roundToInt()}°F, ${Forecast.words(it.code).lowercase()}, wind ${compass(it.from)} ${it.wind.roundToInt()} mph" + if (wxAt == 0L) " (saved forecast)" else "" } ?: "Not loaded; needs signal"),
            "Thermals" to (t?.let { mapOf(Air.RISING to "Rising uphill", Air.FALLING to "Falling downhill", Air.MIXED to "Turning over", Air.STILL to "Weak", Air.WIND to "Wind in charge")[it.air] + if (terrain == null) " (typical hill; terrain not loaded)" else "" } ?: "Needs the forecast"),
            "Land" to (d?.let { if (it.status == 0) "No public land mapped here" else "${it.name} (${it.kind})" } ?: "Waiting for GPS"),
            "Trail" to (if (trail.yards < 1000) "${trail.yards.roundToInt()} yd walked" else "%.1f mi walked".format(Locale.US, trail.yards / 1760)),
            "Pins from the map" to store.pins().size.toString(),
            "Watch" to (watch.watchName.ifEmpty { "None found" } + if (watch.lastHeard > 0) ", last heard ${clock(watch.lastHeard)}" else "")))
    }
    private fun note(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("hunt", "Hunt mode", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, HuntService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val s = if (running != null && ::light.isInitialized && ::watch.isInitialized) status() else null
        return NotificationCompat.Builder(this, "hunt").setSmallIcon(R.drawable.ic_hunt).setContentTitle("Hunt mode is on").setContentText(s?.let { "${it.light} · ${it.watch}" } ?: "Starting")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).addAction(0, "End hunt", stop).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build()
    }

    override fun onDestroy() {
        if (running === this) {
            running = null
            main.removeCallbacksAndMessages(null)
            try { gps.removeUpdates(this) } catch (e: Exception) { }
            watch.stop(); io.shutdownNow()
            trails.finish()
            wake?.let { if (it.isHeld) it.release() }
        }
        super.onDestroy()
    }

    companion object {
        const val STOP = "stop"; private const val TAG = "HuntMode"
        @Volatile var running: HuntService? = null; private set
        fun start(c: Context) { c.startForegroundService(Intent(c, HuntService::class.java)) }
        fun stop(c: Context) { c.stopService(Intent(c, HuntService::class.java)) }
    }
}
