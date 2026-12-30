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
    var playCounts: MutableMap<String, Int> = mutableMapOf() // artist -> plays
    var pinned: MutableList<Track> = mutableListOf()

    init { load() }

    fun load() {
        runCatching {
            if (!file.exists()) return
            val j = JSONObject(file.readText())
            favorites = tracksFromJson(j.optJSONArray("favorites"))
            history = tracksFromJson(j.optJSONArray("history"))
            downloads = tracksFromJson(j.optJSONArray("downloads"))
            localFiles = tracksFromJson(j.optJSONArray("local"))
            pinned = tracksFromJson(j.optJSONArray("pinned"))
            playlists = mutableListOf()
            val pa = j.optJSONArray("playlists") ?: JSONArray()
            for (i in 0 until pa.length()) playlists.add(Playlist.fromJson(pa.getJSONObject(i)))
            playCounts = mutableMapOf()
            j.optJSONObject("playCounts")?.let { pc ->
                pc.keys().forEach { k -> playCounts[k] = pc.optInt(k) }
            }
        }
    }

    fun save() {
        val j = JSONObject()
            .put("favorites", tracksToJson(favorites))
            .put("history", tracksToJson(history.take(200)))
            .put("downloads", tracksToJson(downloads))
            .put("local", tracksToJson(localFiles))
            .put("pinned", tracksToJson(pinned))
            .put("playCounts", JSONObject(playCounts as Map<*, *>))
            .put("playlists", JSONArray().also { a -> playlists.forEach { a.put(it.toJson()) } })
        runCatching { file.writeText(j.toString()) }
    }

    fun toggleFavorite(t: Track): Boolean {
        val exists = favorites.any { it.id == t.id }
        if (exists) favorites.removeAll { it.id == t.id } else favorites.add(0, t)
        save(); return !exists
    }
    fun isFavorite(t: Track) = favorites.any { it.id == t.id }

    fun togglePin(t: Track): Boolean {
        val exists = pinned.any { it.id == t.id }
        if (exists) pinned.removeAll { it.id == t.id } else pinned.add(0, t)
        save(); return !exists
    }
    fun isPinned(t: Track) = pinned.any { it.id == t.id }

    fun addHistory(t: Track) {
        if (t.source == "local") { /* still counts */ }
        history.removeAll { it.id == t.id }; history.add(0, t)
        val artist = t.artist.split(",").first().trim()
        if (artist.isNotEmpty()) playCounts[artist] = (playCounts[artist] ?: 0) + 1
        save()
    }

    fun createPlaylist(name: String): Playlist {
        val p = Playlist(name.ifBlank { "Playlist ${playlists.size + 1}" })
        playlists.add(0, p); save(); return p
    }
    fun addToPlaylist(p: Playlist, t: Track): Boolean {
        if (p.tracks.any { it.id == t.id }) return false
        p.tracks.add(t); save(); return true
    }
    fun removeFromPlaylist(p: Playlist, t: Track) {
        p.tracks.removeAll { it.id == t.id }; save()
    }
    fun deletePlaylist(p: Playlist) { playlists.remove(p); save() }
    fun renamePlaylist(p: Playlist, name: String) {
        if (name.isNotBlank()) { p.name = name.trim(); save() }
    }

    fun isDownloaded(t: Track) = downloads.any { it.id == t.id }
    fun downloadedTrack(t: Track) = downloads.firstOrNull { it.id == t.id }

    /** Taste: most-played artists from history/favorites/play counts. */
    fun tasteArtists(limit: Int = 6): List<String> {
        val score = mutableMapOf<String, Int>()
        playCounts.forEach { (a, n) -> score[a] = (score[a] ?: 0) + n * 3 }
        favorites.forEach { t ->
            val a = t.artist.split(",").first().trim()
            if (a.isNotEmpty()) score[a] = (score[a] ?: 0) + 4
        }
        history.take(40).forEachIndexed { i, t ->
            val a = t.artist.split(",").first().trim()
            if (a.isNotEmpty()) score[a] = (score[a] ?: 0) + maxOf(1, 6 - i / 8)
        }
        return score.entries.sortedByDescending { it.value }.take(limit).map { it.key }
    }

    fun totalMinutes(): Int =
        history.sumOf { if (it.durationSec > 0) it.durationSec else 210 } / 60

    fun playlistsJson(): JSONArray = JSONArray().also { a -> playlists.forEach { a.put(it.toJson()) } }

    /** Merge a pulled cloud library (union by id / playlist name). */
    fun mergeCloud(cloud: JSONObject) {
        tracksFromJson(cloud.optJSONArray("favorites")).forEach { t ->
            if (favorites.none { it.id == t.id }) favorites.add(t)
        }
        tracksFromJson(cloud.optJSONArray("history")).forEach { t ->
            if (history.none { it.id == t.id }) history.add(t)
        }
        val pa = cloud.optJSONArray("playlists") ?: JSONArray()
        for (i in 0 until pa.length()) {
            val cp = Playlist.fromJson(pa.getJSONObject(i))
            val local = playlists.firstOrNull { it.name == cp.name }
            if (local == null) playlists.add(cp)
            else cp.tracks.forEach { t -> if (local.tracks.none { it.id == t.id }) local.tracks.add(t) }
        }
        save()
    }

    fun backupJson(): String = JSONObject()
        .put("app", "MJ Music").put("version", 1)
        .put("favorites", tracksToJson(favorites))
        .put("history", tracksToJson(history))
        .put("playlists", playlistsJson())
        .put("pinned", tracksToJson(pinned))
        .toString(2)

    fun importBackup(text: String): Int {
        val j = JSONObject(text)
        var added = 0
        tracksFromJson(j.optJSONArray("favorites")).forEach { t ->
            if (favorites.none { it.id == t.id }) { favorites.add(t); added++ }
        }
        tracksFromJson(j.optJSONArray("history")).forEach { t ->
            if (history.none { it.id == t.id }) history.add(t)
        }
        tracksFromJson(j.optJSONArray("pinned")).forEach { t ->
            if (pinned.none { it.id == t.id }) pinned.add(t)
        }
        val pa = j.optJSONArray("playlists") ?: JSONArray()
        for (i in 0 until pa.length()) {
            val cp = Playlist.fromJson(pa.getJSONObject(i))
            val local = playlists.firstOrNull { it.name == cp.name }
            if (local == null) { playlists.add(cp); added += cp.tracks.size }
            else cp.tracks.forEach { t ->
                if (local.tracks.none { it.id == t.id }) { local.tracks.add(t); added++ }
            }
        }
        save(); return added
    }
}
