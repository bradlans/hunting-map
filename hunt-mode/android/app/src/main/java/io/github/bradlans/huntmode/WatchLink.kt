package io.github.bradlans.huntmode

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.garmin.android.connectiq.ConnectIQ
import com.garmin.android.connectiq.IQApp
import com.garmin.android.connectiq.IQDevice

/**
 * Talks to the watch through the Garmin Connect app. One message is in flight at a time and a newer
 * message of the same kind replaces a waiting one, so a slow Bluetooth link never builds up a backlog.
 */
class WatchLink(private val ctx: Context, private val onMessage: (Map<*, *>) -> Unit) {
    private val ui = Handler(Looper.getMainLooper())
    private val app = IQApp(APP_ID)
    private var ciq: ConnectIQ? = null
    private var ready = false
    private var devices = listOf<IQDevice>()
    private var live: IQDevice? = null // the watch that last spoke to us
    private val waiting = LinkedHashMap<String, Map<String, Any>>()
    private var sending = 0L
    private var turn = 0
    var problem = "Starting"; private set
    var lastHeard = 0L; private set
    val watchName get() = (live ?: devices.firstOrNull())?.friendlyName ?: ""
    val hearing get() = System.currentTimeMillis() - lastHeard < 75_000

    fun start() {
        try {
            val c = ConnectIQ.getInstance(ctx, ConnectIQ.IQConnectType.WIRELESS); ciq = c
            c.initialize(ctx, false, object : ConnectIQ.ConnectIQListener {
                override fun onSdkReady() { ready = true; problem = ""; findWatches(); openOnWatch() }
                override fun onInitializeError(s: ConnectIQ.IQSdkErrorStatus?) {
                    ready = false
                    problem = when (s) {
                        ConnectIQ.IQSdkErrorStatus.GCM_NOT_INSTALLED -> "Install the Garmin Connect app"
                        ConnectIQ.IQSdkErrorStatus.GCM_UPGRADE_NEEDED -> "Update the Garmin Connect app"
                        else -> "Garmin Connect didn't answer"
                    }
                }
                override fun onSdkShutDown() { ready = false; problem = "Garmin Connect closed" }
            })
        } catch (e: Exception) { problem = "Garmin link failed: ${e.message}"; Log.w(TAG, "init", e) }
    }

    /** Called every so often too: the watch may be paired or come into range after the hunt starts. */
    fun findWatches() {
        val c = ciq ?: return; if (!ready) return
        try {
            val known = c.knownDevices ?: emptyList()
            if (known.isEmpty()) { problem = "No watch paired in Garmin Connect"; return }
            for (d in known) if (devices.none { it.deviceIdentifier == d.deviceIdentifier }) {
                c.registerForDeviceEvents(d) { _, _ -> ui.post { pump() } }
                c.registerForAppEvents(d, app) { dev, _, msgs, _ -> ui.post {
                    live = dev; lastHeard = System.currentTimeMillis(); problem = ""
                    msgs?.forEach { m -> if (m is Map<*, *>) onMessage(m) }
                } }
            }
            devices = known
            if (known.none { connected(it) }) problem = "Watch not connected to phone" else if (problem.startsWith("Watch not") || problem.startsWith("No watch")) problem = ""
        } catch (e: Exception) { problem = "Garmin Connect didn't answer"; Log.w(TAG, "devices", e) }
    }
    private fun connected(d: IQDevice) = try { ciq?.getDeviceStatus(d) == IQDevice.IQDeviceStatus.CONNECTED } catch (e: Exception) { false }
    private fun target() = live?.takeIf { connected(it) } ?: devices.firstOrNull { connected(it) }

    /** Asks the watch to open Hunt Mode; the watch shows a prompt. Harmless if it's already open. */
    fun openOnWatch() { try { target()?.let { ciq?.openApplication(it, app) { _, _, _ -> } } } catch (e: Exception) { Log.w(TAG, "open", e) } }

    fun send(kind: String, body: Map<String, Any>) { waiting[kind] = body + ("t" to kind); pump() }

    private fun pump() {
        if (!ready || waiting.isEmpty()) return
        if (sending != 0L && System.currentTimeMillis() - sending < 12_000) return // still waiting on the last one
        val d = target() ?: return
        val kind = waiting.keys.first(); val body = waiting.remove(kind) ?: return
        val mine = ++turn; sending = System.currentTimeMillis()
        fun done() { ui.post { if (mine == turn) { sending = 0; pump() } } }
        try { ciq?.sendMessage(d, app, body) { _, _, s -> if (s != ConnectIQ.IQMessageStatus.SUCCESS) Log.i(TAG, "$kind: $s"); done() } }
        catch (e: Exception) { Log.w(TAG, "send $kind", e); ui.postDelayed({ done() }, 2000) }
    }
    fun nudge() = pump()

    fun stop() { try { ciq?.unregisterAllForEvents() } catch (e: Exception) { }; try { ciq?.shutdown(ctx) } catch (e: Exception) { }; ready = false; waiting.clear() }

    companion object { const val APP_ID = "7c1f2b64-9a3e-4d58-8e07-51d6c2a4f390"; private const val TAG = "HuntWatch" }
}
