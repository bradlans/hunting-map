package io.github.bradlans.huntmode

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.hypot
import kotlin.math.max

class Step(val lat: Double, val lng: Double, val at: Long)

/** Where you've walked this hunt. Every step goes straight to a file, so a restart or dead battery doesn't lose it. */
class Trail(private val file: File) {
    val steps = ArrayList<Step>()
    var yards = 0.0; private set

    init { if (file.exists()) read(file).forEach { grow(it) } }

    private fun grow(s: Step) { steps.lastOrNull()?.let { yards += distanceYards(it.lat, it.lng, s.lat, s.lng) }; steps.add(s) }

    /** Leaves out rough fixes and the wander of a phone sitting still. */
    fun add(lat: Double, lng: Double, accMeters: Float, at: Long): Boolean {
        if (accMeters > 35) return false
        val last = steps.lastOrNull()
        if (last != null && distanceYards(last.lat, last.lng, lat, lng) < max(8.0, accMeters.toDouble()) * YARDS) return false
        val s = Step(lat, lng, at); grow(s)
        file.appendText("%.6f,%.6f,%d\n".format(java.util.Locale.US, lat, lng, at))
        return true
    }

    companion object {
        fun read(f: File): List<Step> = f.readLines().mapNotNull { l ->
            val v = l.split(","); if (v.size != 3) return@mapNotNull null // a line cut short by a dead battery
            Step(v[0].toDoubleOrNull() ?: return@mapNotNull null, v[1].toDoubleOrNull() ?: return@mapNotNull null, v[2].toLongOrNull() ?: return@mapNotNull null)
        }

        /** Fewest points that keep the shape: starts at 3 yards of slack and loosens until it fits. */
        fun simplify(s: List<Step>, most: Int): List<Step> {
            if (s.size < 3) return s
            val f = Frame(s[0].lat, s[0].lng); val x = DoubleArray(s.size) { f.x(s[it].lng) }; val y = DoubleArray(s.size) { f.y(s[it].lat) }
            var slack = 3.0
            while (true) {
                val keep = BooleanArray(s.size); keep[0] = true; keep[s.size - 1] = true
                val todo = ArrayDeque<IntArray>(); todo.add(intArrayOf(0, s.size - 1))
                while (todo.isNotEmpty()) {
                    val (a, b) = todo.removeLast(); var worst = slack; var at = -1
                    val dx = x[b] - x[a]; val dy = y[b] - y[a]; val len = dx * dx + dy * dy
                    for (i in a + 1 until b) {
                        val t = if (len == 0.0) 0.0 else clamp(((x[i] - x[a]) * dx + (y[i] - y[a]) * dy) / len, 0.0, 1.0)
                        val d = hypot(x[i] - x[a] - t * dx, y[i] - y[a] - t * dy); if (d > worst) { worst = d; at = i }
                    }
                    if (at > 0) { keep[at] = true; todo.add(intArrayOf(a, at)); todo.add(intArrayOf(at, b)) }
                }
                val out = s.filterIndexed { i, _ -> keep[i] }
                if (out.size <= most) return out
                slack *= 1.4
            }
        }
    }
}

/** The trail being walked, and finished ones waiting for you to keep or delete them. */
class Trails(dir: File) {
    val current = File(dir, "trail-now.csv")
    private val done = File(dir, "trails").apply { mkdirs() }

    /** Sets the current trail aside. A walk too short to matter is dropped. */
    fun finish() {
        if (!current.exists()) return
        val t = Trail(current)
        if (t.steps.size < 3 || t.yards < 50) current.delete() else current.renameTo(File(done, "t${t.steps[0].at}.csv"))
    }
    /** After a dead battery nothing ends the hunt; a trail quiet this long is over. */
    fun rescue(now: Long) { if (current.exists() && now - current.lastModified() > 6 * 3600_000L) finish() }

    fun names(): List<String> = (done.list() ?: emptyArray()).filter { it.endsWith(".csv") }.sorted()
    fun delete(id: String) { if (Regex("t\\d+").matches(id)) File(done, "$id.csv").delete() }
    fun json() = JSONArray(names().map { n ->
        val t = Trail(File(done, n))
        JSONObject().put("id", n.removeSuffix(".csv")).put("from", t.steps.first().at).put("to", t.steps.last().at).put("yards", Math.round(t.yards))
            .put("pts", JSONArray(Trail.simplify(t.steps, 300).map { JSONArray(listOf(it.lng, it.lat)) }))
    })
}
