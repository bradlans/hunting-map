package io.github.bradlans.huntmode

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class Pin(val id: String, val name: String, val badge: String, val color: Int, val lat: Double, val lng: Double)
data class TempPin(val id: String, val at: Long, val lat: Double, val lng: Double, val acc: Int, val note: String)

/** What the app remembers: the map's pins, pins marked from the watch, and the sync settings the map uses. */
class Store(c: Context) {
    private val p = c.applicationContext.getSharedPreferences("hunt", Context.MODE_PRIVATE)
    private fun arr(k: String) = try { JSONArray(p.getString(k, "[]")) } catch (e: Exception) { JSONArray() }

    var repo: String get() = p.getString("repo", "") ?: ""; set(v) = p.edit().putString("repo", v).apply()
    var token: String get() = p.getString("token", "") ?: ""; set(v) = p.edit().putString("token", v).apply()
    var me: String get() = p.getString("me", "") ?: ""; set(v) = p.edit().putString("me", v).apply()
    /** Kept only until the map page has saved them itself. */
    var pendingSetup: String get() = p.getString("setup", "") ?: ""; set(v) = p.edit().putString("setup", v).apply()
    /** Where this hunt began, as text so no precision is lost. */
    fun saveStart(at: Pair<Double, Double>?) { p.edit().putString("start", at?.let { "${it.first},${it.second}" } ?: "").apply() }
    fun huntStart(): Pair<Double, Double>? = (p.getString("start", "") ?: "").split(",").mapNotNull { it.toDoubleOrNull() }.takeIf { it.size == 2 }?.let { it[0] to it[1] }
    val pinsVersion get() = p.getInt("pinsV", 0)

    fun savePins(a: JSONArray) {
        val s = a.toString()
        if (s != p.getString("pins", "")) p.edit().putString("pins", s).putInt("pinsV", pinsVersion + 1).apply()
    }
    fun pins(): List<Pin> = arr("pins").let { a -> (0 until a.length()).mapNotNull { i ->
        val o = a.optJSONObject(i) ?: return@mapNotNull null
        val la = o.optDouble("lat"); val ln = o.optDouble("lng"); if (la.isNaN() || ln.isNaN()) return@mapNotNull null
        Pin(o.optString("id"), o.optString("n"), o.optString("b"), try { android.graphics.Color.parseColor(o.optString("c")) and 0xFFFFFF } catch (e: Exception) { 0xFFAA00 }, la, ln)
    } }

    @Synchronized fun temps(): List<TempPin> = arr("temps").let { a -> (0 until a.length()).map { i -> a.getJSONObject(i).let { TempPin(it.getString("id"), it.getLong("at"), it.getDouble("lat"), it.getDouble("lng"), it.getInt("acc"), it.optString("note")) } } }
    // commit(), not apply(): a pin marked in the woods must be on disk before the watch is told it was saved.
    @Synchronized private fun put(l: List<TempPin>) = p.edit().putString("temps", tempsJson(l).toString()).commit()
    fun tempsJson(l: List<TempPin> = temps()) = JSONArray(l.map { JSONObject().put("id", it.id).put("at", it.at).put("lat", it.lat).put("lng", it.lng).put("acc", it.acc).put("note", it.note) })
    @Synchronized fun addTemp(t: TempPin): Boolean = temps().let { l -> l.any { it.id == t.id } || put(l + t) }
    @Synchronized fun removeTemp(id: String) = put(temps().filter { it.id != id })
}
