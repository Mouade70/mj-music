package app.mjmusic.nativeapp

import org.json.JSONArray
import org.json.JSONObject

data class Track(
    val id: String,
    val title: String,
    val artist: String,
    val album: String = "",
    val artwork: String = "",
    val stream: String = "",
    val durationSec: Int = 0,
    val source: String = "saavn",
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id).put("title", title).put("artist", artist).put("album", album)
        .put("artwork", artwork).put("stream", stream).put("duration", durationSec).put("source", source)
    companion object {
        fun fromJson(o: JSONObject) = Track(
            o.optString("id"), o.optString("title"), o.optString("artist"), o.optString("album"),
            o.optString("artwork"), o.optString("stream"), o.optInt("duration"), o.optString("source", "saavn"),
        )
    }
}

data class Playlist(val name: String, val tracks: MutableList<Track> = mutableListOf()) {
    fun toJson(): JSONObject = JSONObject().put("name", name)
        .put("tracks", JSONArray().also { a -> tracks.forEach { a.put(it.toJson()) } })
    companion object {
        fun fromJson(o: JSONObject): Playlist {
            val p = Playlist(o.optString("name"))
            val a = o.optJSONArray("tracks") ?: JSONArray()
            for (i in 0 until a.length()) p.tracks.add(Track.fromJson(a.getJSONObject(i)))
            return p
        }
    }
}

fun tracksToJson(list: List<Track>): JSONArray = JSONArray().also { a -> list.forEach { a.put(it.toJson()) } }
fun tracksFromJson(a: JSONArray?): MutableList<Track> {
    val out = mutableListOf<Track>()
    if (a != null) for (i in 0 until a.length()) out.add(Track.fromJson(a.getJSONObject(i)))
    return out
}
fun fmtTime(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}
