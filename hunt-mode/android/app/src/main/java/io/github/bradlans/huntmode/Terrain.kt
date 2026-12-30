package io.github.bradlans.huntmode

import android.graphics.BitmapFactory
import java.io.File
import kotlin.math.*

/** A 3x3 block of elevation tiles (about 5 km across) around one spot, kept on the phone once downloaded. */
class Terrain(dir: File, lat: Double, lng: Double) {
    private val tx: Int; private val ty: Int
    val ground: Ground

    init {
        tx = floor(px(lng) / 256).toInt(); ty = floor(py(lat) / 256).toInt()
        val n = 768; val e = FloatArray(n * n); val row = IntArray(256 * 256)
        for (j in 0..2) for (i in 0..2) {
            val x = tx - 1 + i; val y = ty - 1 + j
            val b = Net.cached(dir, "$Z-$x-$y.png", "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/$Z/$x/$y.png")
            val bmp = BitmapFactory.decodeByteArray(b, 0, b.size) ?: run { File(dir, "$Z-$x-$y.png").delete(); throw java.io.IOException("bad terrain tile") }
            bmp.getPixels(row, 0, 256, 0, 0, 256, 256); bmp.recycle()
            for (r in 0 until 256) for (c in 0 until 256) {
                val p = row[r * 256 + c]
                e[(j * 256 + r) * n + i * 256 + c] = ((p shr 16 and 255) * 256 + (p shr 8 and 255) + (p and 255) / 256f - 32768f)
            }
        }
        ground = Ground(n, 40075016.686 * cos(Math.toRadians(lat)) / WORLD, e)
    }
    fun covers(lat: Double, lng: Double) = floor(px(lng) / 256).toInt() == tx && floor(py(lat) / 256).toInt() == ty
    fun x(lng: Double) = (px(lng) - (tx - 1) * 256).roundToInt()
    fun y(lat: Double) = (py(lat) - (ty - 1) * 256).roundToInt()

    companion object {
        const val Z = 14
        const val WORLD = 256.0 * (1 shl Z)
        private fun px(lng: Double) = (lng + 180) / 360 * WORLD
        private fun py(lat: Double): Double { val s = sin(Math.toRadians(lat)); return (0.5 - ln((1 + s) / (1 - s)) / (4 * PI)) * WORLD }
    }
}
