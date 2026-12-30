package io.github.bradlans.huntmode

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.*
import kotlin.math.abs

class CoreTest {
    private val light = LegalLight(File("src/main/assets/legal_light.json").readText())
    private fun clock(ms: Long, z: String = "America/Detroit") = Instant.ofEpochMilli(ms).atZone(ZoneId.of(z)).toLocalTime().toString()

    @Test fun dnrTableByZone() {
        val nov15 = LocalDate.of(2026, 11, 15) // DNR Zone A: 6:53 a.m. to 5:40 p.m.
        light.hours(nov15, 42.33, -83.05)!!.let { assertEquals("Wayne", it.county); assertEquals("06:53", clock(it.open)); assertEquals("17:40", clock(it.close)); assertTrue(it.dnr) }
        light.hours(nov15, 44.25, -85.40)!!.let { assertEquals("Wexford", it.county); assertEquals("06:59", clock(it.open)) }
        light.hours(nov15, 42.81, -86.01)!!.let { assertEquals("Ottawa", it.county); assertEquals("C", it.zone); assertEquals("07:05", clock(it.open)); assertEquals("17:52", clock(it.close)) }
        // Iron County runs on Central Time: +18 minutes, less an hour on the clock.
        light.hours(nov15, 46.09, -88.64)!!.let { assertEquals("Iron", it.county); assertEquals("06:11", clock(it.open, "America/Menominee")); assertEquals("16:58", clock(it.close, "America/Menominee")) }
    }
    @Test fun everyDayAndTheClockChange() {
        var d = LocalDate.of(2026, 9, 12); var n = 0
        while (d <= LocalDate.of(2027, 1, 31)) {
            val h = light.hours(d, 42.33, -83.05)!!; assertTrue("$d", h.dnr)
            val s = sunriseSunset(ZonedDateTime.of(d, LocalTime.NOON, ZoneId.of("America/Detroit")).toInstant().toEpochMilli(), 43.0, -82.6)!!
            assertTrue("$d open off by ${(h.open - s.first + 1800_000) / 60000} min", abs(h.open - (s.first - 1800_000)) < 6 * 60_000)
            assertTrue("$d close off by ${(h.close - s.second - 1800_000) / 60000} min", abs(h.close - (s.second + 1800_000)) < 6 * 60_000)
            d = d.plusDays(1); n++
        }
        assertEquals(142, n)
        assertEquals("06:36", clock(light.hours(LocalDate.of(2026, 11, 1), 42.33, -83.05)!!.open))
    }
    @Test fun outsideTheTable() {
        assertFalse(light.hours(LocalDate.of(2027, 4, 20), 44.25, -85.4)!!.dnr)
        assertFalse(light.hours(LocalDate.of(2026, 11, 23), 38.6, -80.4)!!.dnr) // West Virginia
    }
    @Test fun thermalsMatchTheMap() {
        val rows = File("src/test/thermals_reference.txt").readLines().filter { it.isNotBlank() }; assertEquals(120, rows.size)
        for (r in rows) {
            val v = r.split(" ").map { it.toDouble() }; val s = sunAt(v[0].toLong(), 44.3, -85.5)
            assertEquals(r, v[5], s.alt, 1e-4); assertEquals(r, v[6], s.az, 1e-4)
            val f = Thermals.flow(Ground.Spot(v[3], v[4], 2.0), Thermals.Sky(s, v[1], v[2]))
            assertEquals(r, v[7].toInt(), f.dir); assertEquals(r, v[8], f.k, 1e-4); assertEquals(r, v[9], f.bearing, 1e-6); assertEquals(r, v[10], f.pool, 1e-4)
        }
    }
    @Test fun slopeOfAPlainHill() {
        val n = 200; val g = Ground(n, 7.0, FloatArray(n * n) { i -> (i % n) * 7f * 0.2f }) // climbs to the east, 20% grade
        val s = g.at(100, 100); assertEquals(11.3, s.slope, 0.1); assertEquals(90.0, s.up, 0.5)
        val noon = Instant.parse("2026-10-20T17:30:00Z").toEpochMilli(); val night = Instant.parse("2026-10-21T01:30:00Z").toEpochMilli()
        assertEquals(Air.RISING, Thermals.now(g, 100, 100, sunAt(noon, 44.3, -85.5), 5.0, 3.0).air)
        Thermals.now(g, 100, 100, sunAt(night, 44.3, -85.5), 5.0, 3.0).let { assertEquals(Air.FALLING, it.air); assertEquals(270, it.here); assertEquals(90, it.uphill) }
        assertEquals(Air.WIND, Thermals.now(g, 100, 100, sunAt(noon, 44.3, -85.5), 5.0, 20.0).air)
        assertEquals(Air.FALLING, Thermals.now(null, 0, 0, sunAt(night, 44.3, -85.5), 5.0, 3.0).air)
    }
    @Test fun landMatchesTheMap() {
        val file = File("src/main/assets/land.bin")
        for (r in File("src/test/land_reference.txt").readLines().filter { it.isNotBlank() }) {
            val v = r.split("\t"); val la = v[0].toDouble(); val ln = v[1].toDouble()
            val n = Land(file.inputStream(), la, ln).now(la, ln)
            if (v[2] == "-") assertEquals(r, 0, n.status) else { assertTrue(r, n.status > 0); assertEquals(r, v[3], n.name); assertEquals(r, v[2] in Land.HUNT, n.status == 2) }
        }
    }
    @Test fun landEdgeIsWhereTheLandChanges() {
        val file = File("src/main/assets/land.bin"); var edges = 0; val wrong = ArrayList<String>()
        for (r in File("src/test/land_reference.txt").readLines().filter { it.isNotBlank() }) {
            val v = r.split("\t"); val la = v[0].toDouble(); val ln = v[1].toDouble(); val land = Land(file.inputStream(), la, ln)
            val n = land.now(la, ln); if (n.edgeYards < 30) continue
            edges++
            val f = Frame(la, ln); val b = Math.toRadians(n.edgeBearing.toDouble())
            fun at(d: Double) = land.now(la + d * kotlin.math.cos(b) / f.y(la + 1), ln + d * kotlin.math.sin(b) / f.x(ln + 1)).status
            // The bearing is a whole degree, so allow for the sideways slip at a distance.
            val slip = n.edgeYards * 0.009 + 1
            if (at(n.edgeYards - 12.0 - slip) != n.status || at(n.edgeYards + 6.0 + slip) == n.status) wrong.add("$r edge ${n.edgeYards} yd at ${n.edgeBearing}, status ${n.status}")
        }
        println("edges checked: $edges, unclear: ${wrong.size}")
        assertTrue("too few edges: $edges", edges >= 30)
        // Corners can put a third parcel right behind the line, so a few unclear ones are expected.
        assertTrue("${wrong.size} of $edges: " + wrong.joinToString("; "), wrong.size <= edges / 10)
    }
    @Test fun forecastBlends() {
        val t = 1_790_000_000L / 3600 * 3600; fun a(vararg v: Any) = v.joinToString(",", "[", "]")
        val f = Forecast("""{"hourly":{"time":${a(t, t + 3600, t + 7200)},"temperature_2m":${a(30, 40, 50)},"apparent_temperature":${a(25, 35, 45)},"weather_code":${a(0, 61, 71)},"wind_speed_10m":${a(4, 8, 12)},"wind_direction_10m":${a(350, 10, 30)},"wind_gusts_10m":${a(9, 9, 9)},"cloud_cover":${a(0, 50, 100)},"relative_humidity_2m":${a(80, 81, 82)},"pressure_msl":${a(1000, 1001, 1002)},"precipitation_probability":${a(5, 60, "null")}}}""", 44.0, -85.0)
        val w = f.at((t + 1800) * 1000)!!
        assertEquals(35.0, w.temp, 1e-9); assertTrue(w.from < 0.01 || w.from > 359.99); assertEquals(6.0, w.wind, 1e-9)
        assertNull(f.at((t - 60) * 1000)); assertEquals(60, f.chance(t * 1000, 3))
    }
    @Test fun distances() { assertEquals(121.5, distanceYards(44.0, -85.0, 44.001, -85.0), 0.3); assertEquals("SW", compass(225.0)); assertEquals("N", compass(359.0)) }

    @Test fun trailSurvivesARestart() {
        val dir = java.nio.file.Files.createTempDirectory("trail").toFile(); val all = Trails(dir); val t = Trail(all.current)
        val far = 0.0001 // about 12 yards of latitude
        for (i in 0 until 40) { assertTrue(t.add(42.57 + i * far, -86.03, 5f, 1000L + i)); assertFalse("standing still", t.add(42.57 + i * far + 0.00002, -86.03, 5f, 1000L + i)) }
        assertFalse("rough fix", t.add(42.7, -86.03, 60f, 5000)); assertFalse("inside the GPS error", t.add(42.57 + 40 * far, -86.03, 20f, 5000))
        all.current.appendText("42.58,-86") // cut short
        val again = Trail(all.current); assertEquals(40, again.steps.size); assertEquals(t.yards, again.yards, 0.5); assertEquals(39 * 12.15, t.yards, 3.0)
        all.finish(); assertFalse(all.current.exists()); assertEquals(listOf("t1000.csv"), all.names())
        all.delete("../trail-now"); all.delete("t1000"); assertTrue(all.names().isEmpty())
        Trail(all.current).add(42.57, -86.03, 5f, 1); all.finish(); assertTrue("too short", all.names().isEmpty())
    }
    @Test fun trailKeepsItsShape() {
        val straight = (0..500).map { Step(42.5 + it * 0.0001, -86.0, it.toLong()) }
        assertEquals(2, Trail.simplify(straight, 110).size)
        val r = java.util.Random(4); var la = 42.5; var ln = -86.0; var way = 0.0
        val walk = (0..6000).map { way += (r.nextDouble() - .5); la += 0.0001 * kotlin.math.cos(way); ln += 0.00013 * kotlin.math.sin(way); Step(la, ln, it.toLong()) }
        for (most in listOf(110, 300)) { val s = Trail.simplify(walk, most); assertTrue(s.size in 20..most); assertSame(walk.first(), s.first()); assertSame(walk.last(), s.last()) }
        val corner = listOf(Step(42.5, -86.0, 0), Step(42.505, -86.0, 1), Step(42.505, -85.99, 2), Step(42.5, -86.0, 3)); assertEquals(4, Trail.simplify(corner, 110).size)
    }
}
