package io.github.bradlans.huntmode

import kotlin.math.*

const val YARDS = 1.0936133

/** Flat-earth offsets in yards from a starting point: accurate to a yard or so over a day's hunt. */
class Frame(val lat0: Double, val lng0: Double) {
    private val north = 111132.954 - 559.822 * cos(2 * Math.toRadians(lat0)) + 1.175 * cos(4 * Math.toRadians(lat0))
    private val east = 111412.84 * cos(Math.toRadians(lat0)) - 93.5 * cos(3 * Math.toRadians(lat0))
    fun x(lng: Double) = (lng - lng0) * east * YARDS
    fun y(lat: Double) = (lat - lat0) * north * YARDS
}

fun distanceYards(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
    val f = Frame((aLat + bLat) / 2, aLng)
    return hypot(f.x(bLng), f.y(bLat) - f.y(aLat))
}

fun norm360(d: Double) = ((d % 360) + 360) % 360

val COMPASS = arrayOf("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")
fun compass(deg: Double) = COMPASS[(norm360(deg) / 22.5).roundToInt() % 16]

fun clamp(v: Double, a: Double, b: Double) = max(a, min(b, v))
fun smooth(a: Double, b: Double, x: Double): Double { val t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3 - 2 * t) }

/** Even-odd test; ring is x,y,x,y... */
fun inRing(x: Double, y: Double, r: DoubleArray): Boolean {
    var inside = false
    var j = r.size - 2
    var i = 0
    while (i < r.size) {
        if ((r[i + 1] > y) != (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside
        j = i; i += 2
    }
    return inside
}
