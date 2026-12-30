package app.mjmusic.nativeapp

import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed class Route {
    data class Artist(val id: String, val name: String) : Route()
    data class Album(val id: String, val name: String, val artist: String = "",
                     val artwork: String = "") : Route()
    data class PlaylistDetail(val name: String) : Route()
    data class CollabDetail(val id: String, val name: String, val code: String,
                            val owner: Boolean) : Route()
    data class TrackListPage(val title: String, val tracks: List<Track>) : Route()
    data class GenrePage(val title: String, val query: String) : Route()
    object Notifications : Route()
    object SettingsRoot : Route()
    data class SettingsPage(val page: String) : Route()
}

class PlayerState {
    var controller by mutableStateOf<MediaController?>(null)
    var queue by mutableStateOf<List<Track>>(emptyList())
    var index by mutableIntStateOf(-1)
    var playing by mutableStateOf(false)
    var positionMs by mutableStateOf(0L)
    var durationMs by mutableStateOf(0L)
    var shuffle by mutableStateOf(false)
    var repeat by mutableIntStateOf(0) // 0 off, 1 all, 2 one
    val current: Track? get() = queue.getOrNull(index)

    fun mediaItem(t: Track, quality: String): MediaItem =
        MediaItem.Builder()
            .setUri(t.streamFor(quality))
            .setMediaId(t.id)
            .setMediaMetadata(MediaMetadata.Builder()
                .setTitle(t.title).setArtist(t.artist).setAlbumTitle(t.album)
                .setArtworkUri(if (t.artwork.startsWith("http")) Uri.parse(t.artwork) else null)
                .build())
            .build()

    fun play(tracks: List<Track>, start: Int, app: AppState) {
        val c = controller ?: return
        val playable = tracks.filter { it.streamFor(app.prefs.quality).isNotEmpty() }
        if (playable.isEmpty()) { app.toast = app.strings["error"]; return }
        val startTrack = tracks.getOrNull(start)
        val realStart = playable.indexOfFirst { it.id == startTrack?.id }
            .let { if (it < 0) 0 else it }
        queue = playable; index = realStart
        c.setMediaItems(playable.map { mediaItem(it, app.prefs.quality) }, realStart, 0)
        c.prepare(); c.play()
        playable.getOrNull(realStart)?.let { app.store.addHistory(it); app.bump() }
    }

    fun playNext(t: Track, app: AppState) {
        val c = controller ?: return
        if (queue.isEmpty()) { play(listOf(t), 0, app); return }
        val at = (index + 1).coerceIn(0, queue.size)
        c.addMediaItem(at, mediaItem(t, app.prefs.quality))
        queue = queue.toMutableList().also { it.add(at, t) }
        app.toast = app.strings["playNext"] + ": " + t.title
    }

    fun addToQueue(t: Track, app: AppState) {
        val c = controller ?: return
        if (queue.isEmpty()) { play(listOf(t), 0, app); return }
        c.addMediaItem(mediaItem(t, app.prefs.quality))
        queue = queue + t
        app.toast = app.strings["addQueue"] + ": " + t.title
    }

    fun addMany(tracks: List<Track>, app: AppState) {
        val c = controller ?: return
        val fresh = tracks.filter { t -> queue.none { it.id == t.id } }
        if (fresh.isEmpty()) return
        c.addMediaItems(fresh.map { mediaItem(it, app.prefs.quality) })
        queue = queue + fresh
    }

    fun removeAt(i: Int) {
        val c = controller ?: return
        if (i !in queue.indices) return
        c.removeMediaItem(i)
        queue = queue.toMutableList().also { it.removeAt(i) }
        if (i < index) index--
    }

    fun jumpTo(i: Int) {
        val c = controller ?: return
        if (i !in queue.indices) return
        c.seekTo(i, 0); c.play(); index = i
    }

    fun toggle() {
        val c = controller ?: return
        if (c.isPlaying) c.pause() else c.play()
    }

    fun updateShuffle(on: Boolean) {
        shuffle = on; controller?.shuffleModeEnabled = on
    }

    fun cycleRepeat() {
        repeat = (repeat + 1) % 3
        controller?.repeatMode = when (repeat) {
            1 -> Player.REPEAT_MODE_ALL
            2 -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }
}

class AppState(val store: Store, val prefs: Prefs) {
    val player = PlayerState()
    var tab by mutableIntStateOf(0) // 0 home 1 new 2 radio 3 library 4 search
    val stack = mutableStateListOf<Route>()
    var showPlayer by mutableStateOf(false)
    var menuTrack by mutableStateOf<Track?>(null)
    var toast by mutableStateOf("")
    var refresh by mutableIntStateOf(0)
    var gate by mutableStateOf("loading") // loading|auth|onboarding|banned|main
    var announcement by mutableStateOf("")
    var searchSeed by mutableStateOf("")

    val strings: Strings get() = stringsFor(detectLang(prefs.lang))
    val lang: String get() = detectLang(prefs.lang)

    fun bump() { refresh++ }
    fun push(r: Route) { stack.add(r) }
    fun pop(): Boolean {
        if (stack.isNotEmpty()) { stack.removeAt(stack.lastIndex); return true }
        return false
    }
    fun openArtist(t: Track) {
        if (t.artistId.isNotEmpty()) push(Route.Artist(t.artistId, t.artist.split(",").first().trim()))
        else searchSeed = t.artist; tab = 4
    }
    fun openAlbum(t: Track) {
        if (t.albumId.isNotEmpty()) push(Route.Album(t.albumId, t.album, t.artist, t.artwork))
        else { searchSeed = "${t.album} ${t.artist}"; tab = 4 }
    }

    fun syncLibrary(scope: CoroutineScope, quiet: Boolean = true) {
        if (!Supabase.signedIn || Supabase.banned) return
        scope.launch {
            runCatching {
                val cloud = Supabase.pullLibrary()
                if (cloud != null) store.mergeCloud(cloud)
                Supabase.pushLibrary(store.playlistsJson(),
                    tracksToJson(store.favorites), tracksToJson(store.history))
                bump()
                if (!quiet) toast = strings["syncNow"] + " ✓"
            }.onFailure { if (!quiet) toast = it.message ?: "Sync failed" }
        }
    }

    fun downloadTrack(scope: CoroutineScope, ctx: android.content.Context, t: Track,
                      onDone: (() -> Unit)? = null) {
        if (store.isDownloaded(t)) { toast = strings["downloaded"]; onDone?.invoke(); return }
        toast = strings["download"] + "… " + t.title
        scope.launch {
            runCatching {
                val f = MusicApi.download(t, java.io.File(ctx.filesDir, "downloads"),
                    prefs.quality) {}
                val local = t.copy(stream = f.absolutePath, source = "download", streams = emptyMap())
                store.downloads.removeAll { it.id == t.id }
                store.downloads.add(0, local)
                store.save(); bump()
                toast = strings["downloaded"] + ": " + t.title
            }.onFailure { toast = it.message ?: "Download failed" }
            onDone?.invoke()
        }
    }

    /** Resolve stream-less tracks (collab/import rows) then play. */
    fun playResolved(scope: CoroutineScope, tracks: List<Track>, start: Int) {
        if (tracks.all { it.stream.isNotEmpty() || it.streams.isNotEmpty() }) {
            player.play(tracks, start, this); return
        }
        toast = strings["loading"]
        scope.launch {
            val resolved = withContext(Dispatchers.IO) {
                tracks.map { t ->
                    if (t.stream.isNotEmpty()) t
                    else {
                        val sourceId = t.id.substringAfter(":", "")
                        val r = runCatching { MusicApi.resolveSong(t.source, sourceId) }.getOrNull()
                            ?.takeIf { it.title.isNotEmpty() }
                            ?: runCatching { MusicApi.resolve(t.title, t.artist) }.getOrNull()
                        r?.copy(artwork = t.artwork.ifEmpty { r.artwork }) ?: t
                    }
                }
            }
            player.play(resolved, start, this@AppState)
        }
    }
}
