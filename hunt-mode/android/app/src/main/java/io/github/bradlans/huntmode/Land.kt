package io.github.bradlans.huntmode

import java.io.DataInputStream
import java.io.InputStream
import kotlin.math.*

/** status: 2 = land type that's generally huntable, 1 = other public land (check first), 0 = none mapped. */
class LandNow(val status: Int, val name: String, val kind: String, val edgeYards: Int, val edgeBearing: Int)

/** Public land around one spot, from the map's own data (hunt-mode/tools/make_land.py). */
class Land(input: InputStream, val lat: Double, val lng: Double, reach: Double = 0.06) {
    private class Poly(val code: String, val name: String, val access: String, val acres: Float, val x0: Double, val y0: Double, val x1: Double, val y1: Double, val rings: List<DoubleArray>)
    private val polys = ArrayList<Poly>()

    init {
        DataInputStream(input.buffered(1 shl 16)).use { d ->
            fun skip(n: Int) { var left = n; while (left > 0) { val s = d.skipBytes(left); if (s <= 0) throw java.io.EOFException(); left -= s } }
            repeat(d.readInt()) {
                val x0 = d.readInt() / 1e5; val y0 = d.readInt() / 1e5; val x1 = d.readInt() / 1e5; val y1 = d.readInt() / 1e5
                val code = d.readUTF(); val name = d.readUTF(); val access = d.readUTF(); val acres = d.readFloat(); val len = d.readInt()
                if (x1 < lng - reach || x0 > lng + reach || y1 < lat - reach || y0 > lat + reach) skip(len)
                else polys.add(Poly(code, name, access, acres, x0, y0, x1, y1, List(d.readUnsignedShort()) { DoubleArray(d.readInt() * 2) { d.readInt() / 1e5 } }))
            }
        }
    }

    private fun hit(la: Double, ln: Double) = polys.filter { p -> ln >= p.x0 && ln <= p.x1 && la >= p.y0 && la <= p.y1 && inRing(ln, la, p.rings[0]) && (1 until p.rings.size).none { inRing(ln, la, p.rings[it]) } }.minByOrNull { it.acres }
    private fun rank(p: Poly?) = when { p == null -> 0; p.code in HUNT && p.access != "XA" -> 2; else -> 1 }

    /** Edges where the land type really changes, nearest first: [x1,y1,x2,y2] yards from [f]'s origin. */
    fun edges(f: Frame, la: Double, ln: Double, within: Double, limit: Int): List<DoubleArray> {
        val px = f.x(ln); val py = f.y(la); val near = ArrayList<Pair<Double, DoubleArray>>()
        val padY = within / YARDS / 111000; val padX = padY / cos(Math.toRadians(la))
        for (p in polys) {
            if (p.x1 < ln - padX || p.x0 > ln + padX || p.y1 < la - padY || p.y0 > la + padY) continue
            for (r in p.rings) for (i in 0 until r.size / 2 - 1) {
                val s = doubleArrayOf(f.x(r[2 * i]), f.y(r[2 * i + 1]), f.x(r[2 * i + 2]), f.y(r[2 * i + 3]))
                val q = nearest(px, py, s); val d = hypot(q[0] - px, q[1] - py)
                if (d < within) near.add(Pair(d, s))
            }
        }
        near.sortBy { it.first }
        val out = ArrayList<DoubleArray>()
        for ((_, s) in near) {
            if (out.size >= limit) break
            val len = hypot(s[2] - s[0], s[3] - s[1]); if (len < 0.5) continue
            // Test beside the part of the edge closest to the hunter; a shared line between two public parcels is no edge.
            val q = nearest(px, py, s); val nx = -(s[3] - s[1]) / len * 9; val ny = (s[2] - s[0]) / len * 9
            fun side(k: Int) = rank(hit(f.lat0 + (q[1] + k * ny) / (f.y(f.lat0 + 1)), f.lng0 + (q[0] + k * nx) / (f.x(f.lng0 + 1))))
            if (side(1) != side(-1) && out.none { o -> same(o, s) }) out.add(s)
        }
        return out
    }
    private fun same(a: DoubleArray, b: DoubleArray): Boolean {
        fun c(i: Int, j: Int) = hypot(a[i] - b[j], a[i + 1] - b[j + 1]) < 3
        return (c(0, 0) && c(2, 2)) || (c(0, 2) && c(2, 0))
    }

    fun now(la: Double, ln: Double): LandNow {
        val p = hit(la, ln); val f = Frame(la, ln)
        val e = edges(f, la, ln, 900.0, 1).firstOrNull()?.let { nearest(0.0, 0.0, it) }
        return LandNow(rank(p), p?.name ?: "", p?.let { KINDS[it.code] ?: "Public land" } ?: "",
            e?.let { hypot(it[0], it[1]).roundToInt() } ?: -1, e?.let { norm360(Math.toDegrees(atan2(it[0], it[1]))).roundToInt() % 360 } ?: -1)
    }

    companion object {
        val HUNT = setOf("SDNR", "SFW", "SPR", "USFS", "BLM", "USACE", "JNT") // the map's "Hunting only" list
        val KINDS = mapOf("SDNR" to "State forest", "SFW" to "State game area", "SPR" to "State park", "SDOL" to "State land", "OTHS" to "State land",
            "USFS" to "National forest", "FWS" to "Wildlife refuge", "NPS" to "National park", "BLM" to "BLM land", "USACE" to "Army Corps", "JNT" to "State/federal",
            "DOD" to "Military", "OTHF" to "Federal land", "CNTY" to "County land", "CITY" to "City land", "REG" to "Regional park", "UNKL" to "Local land",
            "NGO" to "Conservancy", "PVT" to "Private club", "UNK" to "Unknown owner")
        fun nearest(x: Double, y: Double, s: DoubleArray): DoubleArray {
            val dx = s[2] - s[0]; val dy = s[3] - s[1]; val l = dx * dx + dy * dy
            val t = if (l == 0.0) 0.0 else clamp(((x - s[0]) * dx + (y - s[1]) * dy) / l, 0.0, 1.0)
            return doubleArrayOf(s[0] + t * dx, s[1] + t * dy)
        }
    }
}
