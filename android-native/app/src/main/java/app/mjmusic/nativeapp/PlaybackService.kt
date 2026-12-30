package app.mjmusic.nativeapp

import android.content.Context
import android.content.Intent
import android.media.audiofx.Equalizer
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.io.File

/**
 * Native playback: Media3 foreground service (background, lock screen,
 * notification), 512MB stream cache, gapless queue, audio focus,
 * 5-band equalizer from settings. Local files (incl. FLAC via the
 * platform decoder) play through the default data source.
 */
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private var equalizer: Equalizer? = null
    companion object { private var cache: SimpleCache? = null }

    override fun onCreate() {
        super.onCreate()
        if (cache == null) {
            cache = SimpleCache(
                File(cacheDir, "media-cache"),
                LeastRecentlyUsedCacheEvictor(512L * 1024 * 1024),
                androidx.media3.database.StandaloneDatabaseProvider(this),
            )
        }
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent("MJMusic-Android/4.1")
            .setConnectTimeoutMs(15000).setReadTimeoutMs(30000)
            .setAllowCrossProtocolRedirects(true)
        val cacheFactory = CacheDataSource.Factory()
            .setCache(cache!!)
            .setUpstreamDataSourceFactory(DefaultDataSource.Factory(this, http))
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(cacheFactory))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) applyEqualizer(player)
            }
            override fun onMediaItemTransition(
                item: androidx.media3.common.MediaItem?, reason: Int) {
                applyEqualizer(player)
            }
        })
        session = MediaSession.Builder(this, player).build()
    }

    private fun applyEqualizer(player: ExoPlayer) {
        runCatching {
            val prefs = getSharedPreferences("mj-prefs", Context.MODE_PRIVATE)
            val bands = (prefs.getString("eqBands", "0,0,0,0,0") ?: "0,0,0,0,0")
                .split(",").mapNotNull { it.toFloatOrNull() }
            if (bands.all { it == 0f }) {
                equalizer?.enabled = false
                return
            }
            val sessionId = player.audioSessionId
            if (sessionId == 0) return
            if (equalizer == null) {
                equalizer = Equalizer(0, sessionId)
            }
            val eq = equalizer ?: return
            val range = eq.bandLevelRange
            val count = minOf(eq.numberOfBands.toInt(), bands.size)
            for (i in 0 until count) {
                val mb = (bands[i] * 100).toInt()
                    .coerceIn(range[0].toInt(), range[1].toInt())
                eq.setBandLevel(i.toShort(), mb.toShort())
            }
            eq.enabled = true
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = session?.player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        runCatching { equalizer?.release() }
        equalizer = null
        session?.run { player.release(); release() }
        session = null
        super.onDestroy()
    }
}
