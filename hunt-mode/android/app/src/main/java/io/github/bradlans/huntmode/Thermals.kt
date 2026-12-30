package io.github.bradlans.huntmode

import kotlin.math.*

/** A square of ground: elevations in meters, north at the top, [m] meters per pixel. */
class Ground(val size: Int, val m: Double, elev: FloatArray) {
    private val sm = blur(elev, size, max(1, (35 / m / 2).roundToInt()))
    private val big = blur(elev, size, clamp((220 / m / 2).roundToDouble(), 2.0, 40.0).toInt())
    class Spot(val slope: Double, val up: Double, val low: Double)
    fun at(px: Int, py: Int): Spot {
        val k = max(1, (25 / m).roundToInt())
        val x = px.coerceIn(k, size - 1 - k); val y = py.coerceIn(k, size - 1 - k)
        val gx = (sm[y * size + x + k] - sm[y * size + x - k]) / (2 * k * m)
        val gn = (sm[(y - k) * size + x] - sm[(y + k) * size + x]) / (2 * k * m)
        return Spot(Math.toDegrees(atan(hypot(gx, gn))), norm360(Math.toDegrees(atan2(gx, gn))), (big[y * size + x] - sm[y * size + x]).toDouble())
    }
    private fun Double.roundToDouble() = Math.round(this).toDouble()

    companion object {
        fun blur(src: FloatArray, n: Int, r: Int): FloatArray {
            val a = src.copyOf(); val b = FloatArray(n * n)
            repeat(2) {
                for (y in 0 until n) line(a, y * n, 1, n, r, b)
                for (x in 0 until n) line(b, x, n, n, r, a)
            }
            return a
        }
        private fun line(s: FloatArray, o: Int, st: Int, n: Int, r: Int, d: FloatArray) {
            var sum = 0.0; var c = 0
            for (i in 0..min(r, n - 1)) { sum += s[o + i * st]; c++ }
            for (i in 0 until n) {
                d[o + i * st] = (sum / c).toFloat()
                if (i - r >= 0) { sum -= s[o + (i - r) * st]; c-- }
                if (i + r + 1 < n) { sum += s[o + (i + r + 1) * st]; c++ }
            }
        }
    }
}

enum class Air { RISING, FALLING, MIXED, STILL, WIND }

/** [here] = which way the air moves on the slope you're on (bearing), or -1 on flat ground. */
class ThermalNow(val air: Air, val strength: Int, val here: Int, val slope: Int, val uphill: Int, val pools: Boolean)

/** The map's thermals.js model: slope, sun, cloud and wind. A prediction, not a measurement. */
object Thermals {
    class Sky(val sun: SunPos, cloud: Double, wind: Double) {
        val clear = 1 - 0.85 * cloud / 100
        val calm = clamp(1 - (wind - 4) / 11, 0.08, 1.0)
        val day = smooth(2.0, 14.0, sun.alt)
        val night = smooth(8.0, -6.0, sun.alt)
    }
    class Flow(val dir: Int, val k: Double, val bearing: Double, val pool: Double)

    fun flow(t: Ground.Spot, c: Sky): Flow {
        val sl = Math.toRadians(min(t.slope, 35.0)); val slopeF = smooth(1.5, 9.0, t.slope)
        val down = (t.up + 180) % 360; val alt = Math.toRadians(c.sun.alt)
        val i = max(0.0, sin(alt) * cos(sl) + cos(alt) * sin(sl) * cos(Math.toRadians(c.sun.az - down)))
        val heat = c.day * c.clear * (0.3 + 0.7 * clamp(i / 0.9, 0.0, 1.0))
        val shade = c.day * (1 - smooth(0.06, 0.2, i)) * (1 - smooth(10.0, 30.0, c.sun.alt)) * c.clear
        val cool = max(c.night * (0.15 + 0.85 * c.clear), shade)
        val net = (heat - cool) * slopeF * c.calm
        val pool = clamp((t.low - 0.6) / 5, 0.0, 1.0) * (1 - smooth(3.0, 9.0, t.slope)) * max(c.night, shade * 0.6) * (0.1 + 0.9 * c.clear) * clamp(c.calm * 1.15, 0.0, 1.0)
        if (abs(net) < 0.1) return Flow(0, 0.0, 0.0, pool)
        return Flow(if (net > 0) 1 else -1, min(1.0, abs(net)), if (net > 0) t.up else down, pool)
    }

    // With no terrain loaded, or on flat ground, the answer is for a typical 10 degree hill facing each way.
    private val hill = (0 until 8).map { Ground.Spot(10.0, it * 45.0, 0.0) }

    fun now(g: Ground?, px: Int, py: Int, sun: SunPos, cloud: Double, wind: Double): ThermalNow {
        val c = Sky(sun, cloud, wind)
        val spots = ArrayList<Ground.Spot>()
        if (g != null) { val s = max(1, (50 / g.m).roundToInt()); for (j in -10..10) for (i in -10..10) spots.add(g.at(px + i * s, py + j * s)) }
        val sloped = spots.count { it.slope >= 3 }
        val flows = (if (sloped < spots.size / 12 || spots.isEmpty()) hill else spots).map { flow(it, c) }
        val up = flows.count { it.dir > 0 }.toDouble() / flows.size; val dn = flows.count { it.dir < 0 }.toDouble() / flows.size
        val air = when {
            c.calm < 0.35 -> Air.WIND
            up + dn < 0.06 -> Air.STILL
            up > dn * 2 -> Air.RISING
            dn > up * 2 -> Air.FALLING
            else -> Air.MIXED
        }
        val moving = flows.filter { it.dir != 0 }
        val k = if (moving.isEmpty()) 0 else (moving.sumOf { it.k } / moving.size * 100).roundToInt()
        val me = g?.at(px, py); val f = me?.let { flow(it, c) }
        return ThermalNow(air, k, if (f != null && f.dir != 0) f.bearing.roundToInt() % 360 else -1, (me?.slope ?: 0.0).roundToInt(),
            if (me != null && me.slope >= 2) me.up.roundToInt() % 360 else -1, (f?.pool ?: 0.0) > 0.25)
    }
}
