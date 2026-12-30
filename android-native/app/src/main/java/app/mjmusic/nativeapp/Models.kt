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
    val artistId: String = "",
    val albumId: String = "",
    val year: String = "",
    val playCount: Long = 0,
    val verified: Boolean = false,
    val streams: Map<String, String> = emptyMap(),
) {
    fun streamFor(quality: String): String {
        if (streams.isEmpty()) return stream
        return streams[quality] ?: streams["160"] ?: streams["320"] ?: streams["96"]
            ?: streams.values.firstOrNull() ?: stream
    }
    fun toJson(): JSONObject = JSONObject()
        .put("id", id).put("title", title).put("artist", artist).put("album", album)
        .put("artwork", artwork).put("cover", artwork).put("stream", stream)
        .put("duration", durationSec).put("source", source)
        .put("artistId", artistId).put("albumId", albumId)
        .put("year", year).put("verified", verified)
        .put("streams", JSONObject(streams))
    companion object {
        fun fromJson(o: JSONObject): Track {
            val sm = mutableMapOf<String, String>()
            o.optJSONObject("streams")?.let { s -> s.keys().forEach { k -> sm[k] = s.optString(k) } }
            val src = o.optString("source", "saavn").ifEmpty { "saavn" }
            val rawId = o.optString("id")
            val id = when {
                rawId.contains(":") -> rawId
                rawId.isNotEmpty() -> "$src:$rawId"
                else -> "$src:${o.optString("sourceId")}"
            }
            return Track(
                id = id,
                title = o.optString("title").ifEmpty { o.optString("name") },
                artist = o.optString("artist"),
                album = o.optString("album"),
                artwork = o.optString("artwork").ifEmpty { o.optString("cover") },
                stream = o.optString("stream").ifEmpty { o.optString("streamUrl") },
                durationSec = o.optInt("duration"),
                source = src,
                artistId = o.optString("artistId"),
                albumId = o.optString("albumId"),
                year = o.optString("year"),
                verified = o.optBoolean("verified") || o.optBoolean("artistVerified"),
                streams = sm,
            )
        }
    }
}

data class ArtistInfo(
    val id: String, val name: String, val artwork: String = "",
    val followers: Long = 0, val verified: Boolean = false, val role: String = "",
)

data class AlbumInfo(
    val id: String, val name: String, val artist: String = "",
    val artwork: String = "", val year: String = "", val songCount: Int = 0,
    val artistId: String = "",
)

data class PlaylistHit(val id: String, val name: String, val artwork: String = "", val songCount: Int = 0)

data class Playlist(var name: String, val tracks: MutableList<Track> = mutableListOf()) {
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
    if (a != null) for (i in 0 until a.length()) {
        val t = Track.fromJson(a.getJSONObject(i))
        if (t.title.isNotEmpty()) out.add(t)
    }
    return out
}
fun fmtTime(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}
fun fmtCount(n: Long): String = when {
    n >= 1_000_000 -> "%.1fM".format(n / 1_000_000.0).replace(".0M", "M")
    n >= 1_000 -> "%.1fK".format(n / 1_000.0).replace(".0K", "K")
    else -> n.toString()
}
