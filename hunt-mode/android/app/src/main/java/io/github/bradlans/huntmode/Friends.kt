package io.github.bradlans.huntmode

import org.json.JSONArray
import org.json.JSONObject

class Friend(val name: String, val lat: Double, val lng: Double, val at: Long)

/** Friends sharing their spot with you, read the same way the map's friends.js does. Reads only. */
class Friends(private val store: Store) {
    private val seen = HashMap<String, Pair<String, JSONObject>>()
    private fun slug(n: String) = n.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').ifEmpty { "me" }
    fun load(): List<Friend> {
        if (store.token.isEmpty() || !store.repo.contains('/')) return emptyList()
        val api = "https://api.github.com/repos/${store.repo.substringBefore('/')}/shared-pins/contents/"
        val h = mapOf("Authorization" to "Bearer ${store.token}", "Accept" to "application/vnd.github+json", "X-GitHub-Api-Version" to "2022-11-28")
        val me = if (store.me.isEmpty()) "" else slug(store.me)
        val list = try { JSONArray(String(Net.bytes(api + "locations", h))) } catch (e: java.io.FileNotFoundException) { return emptyList() }
        val now = System.currentTimeMillis()
        return (0 until list.length()).map { list.getJSONObject(it) }.filter { it.optString("name").endsWith(".json") && it.optString("name") != "$me.json" }.mapNotNull { f ->
            val path = f.getString("name"); val sha = f.optString("sha")
            val j = seen[path]?.takeIf { it.first == sha }?.second ?: JSONObject(String(Net.bytes(api + "locations/" + path, h + ("Accept" to "application/vnd.github.raw+json")))).also { seen[path] = Pair(sha, it) }
            val to = j.optJSONArray("to")
            val mine = to == null || (me.isNotEmpty() && (0 until to.length()).any { to.optString(it) == me })
            if (j.optString("app") != "mhm-location" || j.optLong("until") < now || !mine || j.optDouble("lat").isNaN() || j.optDouble("lng").isNaN()) null
            else Friend(j.optString("name").take(12), j.getDouble("lat"), j.getDouble("lng"), j.optLong("at"))
        }
    }
}
