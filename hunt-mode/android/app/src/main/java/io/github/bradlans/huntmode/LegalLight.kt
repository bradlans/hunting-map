package io.github.bradlans.huntmode

import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

/** One day's legal hours, ms. [dnr] is false when it was worked out from the sun, not the DNR's table. */
data class Hours(val open: Long, val close: Long, val zone: String, val county: String, val dnr: Boolean)

/**
 * Deer hunting hours. In Michigan, during the DNR's published table, that is the Zone A time plus
 * the minutes for the county's zone. The table is Eastern Time everywhere; the four Central Time
 * counties only read their clocks an hour earlier, so the actual moment is the same.
 * Anywhere else: half an hour before sunrise to half an hour after sunset, by calculation.
 */
class LegalLight(json: String) {
    private class County(val name: String, val zone: String, val rings: List<DoubleArray>)
    private val eastern = ZoneId.of("America/Detroit")
    private val days = HashMap<String, IntArray>()
    private val add = HashMap<String, Int>()
    private val counties = ArrayList<County>()

    init {
        val j = JSONObject(json)
        j.getJSONObject("add").let { a -> a.keys().forEach { add[it] = a.getInt(it) } }
        j.getJSONObject("days").let { d -> d.keys().forEach { k -> val v = d.getJSONArray(k); days[k] = intArrayOf(v.getInt(0), v.getInt(1)) } }
        val c = j.getJSONArray("counties")
        for (i in 0 until c.length()) {
            val o = c.getJSONObject(i); val r = o.getJSONArray("r")
            counties.add(County(o.getString("n"), o.getString("z"), (0 until r.length()).map { k -> val a = r.getJSONArray(k); DoubleArray(a.length()) { a.getDouble(it) } }))
        }
    }

    fun county(lat: Double, lng: Double): Pair<String, String>? =
        counties.firstOrNull { c -> c.rings.any { inRing(lng, lat, it) } }?.let { Pair(it.name, it.zone) }

    fun hours(date: LocalDate, lat: Double, lng: Double): Hours? {
        val c = county(lat, lng)
        val row = days[date.toString()]
        if (c != null && row != null) {
            val plus = add[c.second] ?: 0
            fun at(min: Int) = ZonedDateTime.of(date, LocalTime.of((min + plus) / 60, (min + plus) % 60), eastern).toInstant().toEpochMilli()
            return Hours(at(row[0]), at(row[1]), c.second, c.first, true)
        }
        val noon = ZonedDateTime.of(date, LocalTime.NOON, eastern).toInstant().toEpochMilli()
        val s = sunriseSunset(noon, lat, lng) ?: return null
        return Hours(s.first - 1800_000L, s.second + 1800_000L, c?.second ?: "", c?.first ?: "", false)
    }

    fun today(now: Long): LocalDate = java.time.Instant.ofEpochMilli(now).atZone(eastern).toLocalDate()
}
