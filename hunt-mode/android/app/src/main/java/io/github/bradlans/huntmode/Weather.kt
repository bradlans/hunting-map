package io.github.bradlans.huntmode

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

class Wx(val temp: Double, val feels: Double, val code: Int, val wind: Double, val from: Double, val gust: Double, val cloud: Double, val humidity: Int, val pressure: Double)

/** Open-Meteo, the same free forecast service the map uses. Hourly values fill in when there's no signal. */
class Forecast(json: String, val lat: Double, val lng: Double) {
    private val h = JSONObject(json).getJSONObject("hourly")
    val times: LongArray = h.getJSONArray("time").let { a -> LongArray(a.length()) { a.getLong(it) * 1000 } }
    private fun col(n: String): DoubleArray { val a: JSONArray = h.getJSONArray(n); return DoubleArray(times.size) { if (a.isNull(it)) Double.NaN else a.getDouble(it) } }
    private val temp = col("temperature_2m"); private val feels = col("apparent_temperature"); private val code = col("weather_code")
    private val wind = col("wind_speed_10m"); private val dir = col("wind_direction_10m"); private val gust = col("wind_gusts_10m")
    private val cloud = col("cloud_cover"); private val hum = col("relative_humidity_2m"); private val pres = col("pressure_msl"); private val pop = col("precipitation_probability")

    /** The forecast for a moment, blended between the hours; null outside what was downloaded. */
    fun at(ms: Long): Wx? {
        if (times.isEmpty() || ms < times.first() || ms > times.last()) return null
        val i = min(times.size - 2, ((ms - times[0]) / 3600_000L).toInt()); val t = (ms - times[i]) / 3600_000.0; val n = if (t < 0.5) i else i + 1
        fun mix(a: DoubleArray) = a[i] * (1 - t) + a[i + 1] * t
        // Wind direction is blended as a vector, so 350 and 10 degrees meet at north.
        val e = sin(Math.toRadians(dir[i])) * (1 - t) + sin(Math.toRadians(dir[i + 1])) * t; val no = cos(Math.toRadians(dir[i])) * (1 - t) + cos(Math.toRadians(dir[i + 1])) * t
        val w = Wx(mix(temp), mix(feels), if (code[n].isNaN()) 0 else code[n].toInt(), mix(wind), norm360(Math.toDegrees(atan2(e, no))), mix(gust), mix(cloud), if (hum[n].isNaN()) 0 else hum[n].toInt(), mix(pres))
        return if (w.temp.isNaN() || w.wind.isNaN() || w.from.isNaN() || w.cloud.isNaN()) null else w
    }
    /** Highest chance of rain or snow over the next [hours]. */
    fun chance(ms: Long, hours: Int) = times.indices.filter { times[it] >= ms - 1800_000 && times[it] <= ms + hours * 3600_000L && !pop[it].isNaN() }.maxOfOrNull { pop[it].toInt() } ?: 0
    /** Pressure change over the last 3 hours, hPa. */
    fun trend(ms: Long): Double { val a = at(ms - 3 * 3600_000L)?.pressure; val b = at(ms)?.pressure; return if (a == null || b == null || a.isNaN() || b.isNaN()) 0.0 else b - a }

    companion object {
        fun url(lat: Double, lng: Double) = "https://api.open-meteo.com/v1/forecast?latitude=%.2f&longitude=%.2f".format(java.util.Locale.US, lat, lng) +
            "&hourly=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,relative_humidity_2m,pressure_msl,precipitation_probability" +
            "&temperature_unit=fahrenheit&wind_speed_unit=mph&past_hours=4&forecast_hours=36&timeformat=unixtime&timezone=GMT"
        /** 0 clear, 1 partly, 2 cloudy, 3 fog, 4 rain, 5 snow, 6 storm: the watch draws these. */
        fun icon(code: Int) = when (code) { 0, 1 -> 0; 2 -> 1; 3 -> 2; 45, 48 -> 3; in 71..77, 85, 86 -> 5; in 95..99 -> 6; in 51..67, in 80..82 -> 4; else -> 2 }
        fun words(code: Int) = when (code) { 0 -> "Clear"; 1 -> "Mostly clear"; 2 -> "Partly cloudy"; 3 -> "Overcast"; 45, 48 -> "Fog"; in 51..57 -> "Drizzle"; in 61..67 -> "Rain"; in 71..77 -> "Snow"; in 80..82 -> "Showers"; 85, 86 -> "Snow showers"; in 95..99 -> "Storms"; else -> "Cloudy" }
    }
}
