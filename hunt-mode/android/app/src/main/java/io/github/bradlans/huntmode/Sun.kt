package io.github.bradlans.huntmode

import kotlin.math.*

/** The same sun position formulas as the map's thermals.js (NOAA simplified, good to a fraction of a degree). */
class SunPos(val alt: Double, val az: Double)

fun sunAt(ms: Long, lat: Double, lng: Double): SunPos {
    val d = ms / 864e5 + 2440587.5 - 2451545.0
    val g = Math.toRadians(357.529 + 0.98560028 * d)
    val q = 280.459 + 0.98564736 * d
    val l = Math.toRadians(q + 1.915 * sin(g) + 0.020 * sin(2 * g))
    val e = Math.toRadians(23.439 - 0.00000036 * d)
    val ra = atan2(cos(e) * sin(l), cos(l))
    val dec = asin(sin(e) * sin(l))
    val gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24
    val h = Math.toRadians(gmst * 15 + lng) - ra
    val la = Math.toRadians(lat)
    val alt = asin(sin(la) * sin(dec) + cos(la) * cos(dec) * cos(h))
    val az = atan2(-sin(h) * cos(dec), sin(dec) * cos(la) - cos(dec) * sin(la) * cos(h))
    return SunPos(Math.toDegrees(alt), norm360(Math.toDegrees(az)))
}

/** Sunrise and sunset (ms) around the solar noon nearest [noonMs], or null if the sun doesn't cross. */
fun sunriseSunset(noonMs: Long, lat: Double, lng: Double): Pair<Long, Long>? {
    var peak = noonMs
    for (i in -24..24) { val t = noonMs + i * 600_000L; if (sunAt(t, lat, lng).alt > sunAt(peak, lat, lng).alt) peak = t }
    fun cross(dark: Long): Long? {
        var a = dark; var b = peak
        if (sunAt(a, lat, lng).alt > -0.833 || sunAt(b, lat, lng).alt < -0.833) return null
        repeat(30) { val m = (a + b) / 2; if (sunAt(m, lat, lng).alt < -0.833) a = m else b = m }
        return b
    }
    val rise = cross(peak - 11 * 3600_000L) ?: return null
    val set = cross(peak + 11 * 3600_000L) ?: return null
    return Pair(rise, set)
}
