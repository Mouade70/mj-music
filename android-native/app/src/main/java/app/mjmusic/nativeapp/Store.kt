package app.mjmusic.nativeapp

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Local-first library stored as JSON in app-private storage. */
class Store(private val ctx: Context) {
    private val file = File(ctx.filesDir, "library.json")
    var favorites: MutableList<Track> = mutableListOf()
    var history: MutableList<Track> = mutableListOf()
    var playlists: MutableList<Playlist> = mutableListOf()
    var downloads: MutableList<Track> = mutableListOf() // stream = local file path
    var localFiles: MutableList<Track> = mutableListOf() // stream = content uri

    init { load() }

    fun load() {
        runCatching {
            if (!file.exists()) return
            val j = JSONObject(file.readText())
            favorites = tracksFromJson(j.optJSONArray("favorites"))
            history = tracksFromJson(j.optJSONArray("history"))
            downloads = tracksFromJson(j.optJSONArray("downloads"))
            localFiles = tracksFromJson(j.optJSONArray("local"))
            playlists = mutableListOf()
            val pa = j.optJSONArray("playlists") ?: JSONArray()
            for (i in 0 until pa.length()) playlists.add(Playlist.fromJson(pa.getJSONObject(i)))
        }
    }

    fun save() {
        val j = JSONObject()
            .put("favorites", tracksToJson(favorites))
            .put("history", tracksToJson(history.take(100)))
            .put("downloads", tracksToJson(downloads))
            .put("local", tracksToJson(localFiles))
            .put("playlists", JSONArray().also { a -> playlists.forEach { a.put(it.toJson()) } })
        runCatching { file.writeText(j.toString()) }
    }

    fun toggleFavorite(t: Track): Boolean {
        val exists = favorites.any { it.id == t.id }
        if (exists) favorites.removeAll { it.id == t.id } else favorites.add(0, t)
        save(); return !exists
    }
    fun isFavorite(t: Track) = favorites.any { it.id == t.id }

    fun addHistory(t: Track) {
        history.removeAll { it.id == t.id }; history.add(0, t); save()
    }

    fun createPlaylist(name: String): Playlist {
        val p = Playlist(name.ifBlank { "Playlist ${playlists.size + 1}" })
        playlists.add(0, p); save(); return p
    }
    fun addToPlaylist(p: Playlist, t: Track): Boolean {
        if (p.tracks.any { it.id == t.id }) return false
        p.tracks.add(t); save(); return true
    }

    fun playlistsJson(): JSONArray = JSONArray().also { a -> playlists.forEach { a.put(it.toJson()) } }

    /** Merge a pulled cloud library (union by id / playlist name). */
    fun mergeCloud(cloud: JSONObject) {
        val cf = tracksFromJson(cloud.optJSONArray("favorites"))
        cf.forEach { t -> if (favorites.none { it.id == t.id }) favorites.add(t) }
        val pa = cloud.optJSONArray("playlists") ?: JSONArray()
        for (i in 0 until pa.length()) {
            val cp = Playlist.fromJson(pa.getJSONObject(i))
            val local = playlists.firstOrNull { it.name == cp.name }
            if (local == null) playlists.add(cp)
            else cp.tracks.forEach { t -> if (local.tracks.none { it.id == t.id }) local.tracks.add(t) }
        }
        save()
    }
}
