package io.github.bradlans.huntmode

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

object Net {
    fun bytes(url: String, headers: Map<String, String> = emptyMap()): ByteArray {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10_000; c.readTimeout = 15_000
            c.setRequestProperty("User-Agent", "HuntMode/1.0")
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            if (c.responseCode == 404) throw java.io.FileNotFoundException()
            if (c.responseCode !in 200..299) throw IOException("answered ${c.responseCode}")
            return c.inputStream.use { it.readBytes() }
        } finally { c.disconnect() }
    }
    /** Saved copy first (terrain never changes), else download and save it. */
    fun cached(dir: File, name: String, url: String): ByteArray {
        val f = File(dir, name)
        if (f.length() > 0) return f.readBytes()
        val b = bytes(url); dir.mkdirs()
        val tmp = File(dir, "$name.part"); tmp.writeBytes(b); tmp.renameTo(f)
        return b
    }
}
