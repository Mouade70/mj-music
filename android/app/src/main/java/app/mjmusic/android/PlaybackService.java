package app.mjmusic.android;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.media.audiofx.BassBoost;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native playback: ExoPlayer in a foreground MediaSessionService.
 *  Survives WebView/background, lock-screen + notification controls,
 *  audio-focus handling, and a 512MB stream cache for offline replay. */
public class PlaybackService extends MediaSessionService {
    public static PlaybackService instance;
    public ExoPlayer player;
    private MediaSession session;
    private SimpleCache cache;
    private Equalizer equalizer;
    private BassBoost bassBoost;
    public interface Listener { void onEvent(String type, JSONObject data); }
    public Listener listener;

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(
                "playback", "Playback", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        File dir = new File(getCacheDir(), "media-cache");
        cache = new SimpleCache(dir, new LeastRecentlyUsedCacheEvictor(512L * 1024 * 1024),
            new StandaloneDatabaseProvider(this));
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent("MJMusic/3.3 Android")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000).setReadTimeoutMs(20000);
        CacheDataSource.Factory cached = new CacheDataSource.Factory()
            .setCache(cache).setUpstreamDataSourceFactory(http)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(cached))
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();
        player.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean playing) {
                emit("state"); publishWidgetState();
            }
            @Override public void onPlaybackStateChanged(int state) {
                emit(state == Player.STATE_ENDED ? "ended" : "state");
            }
            @Override public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                emit("transition"); publishWidgetState();
            }
            @Override public void onPlayerError(androidx.media3.common.PlaybackException e) {
                JSONObject d = stateJson();
                try { d.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
                if (listener != null) listener.onEvent("error", d);
            }
        });
        session = new MediaSession.Builder(this, player).build();
        addSession(session);
        setMediaNotificationProvider(
            new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId("playback").build());
    }

    public JSONObject stateJson() {
        JSONObject d = new JSONObject();
        try {
            MediaItem item = player != null ? player.getCurrentMediaItem() : null;
            d.put("playing", player != null && player.isPlaying());
            d.put("loading", player != null && player.getPlaybackState() == Player.STATE_BUFFERING);
            d.put("position", player != null ? player.getCurrentPosition() / 1000.0 : 0);
            long dur = player != null ? player.getDuration() : C.TIME_UNSET;
            d.put("duration", dur == C.TIME_UNSET ? 0 : dur / 1000.0);
            d.put("mediaId", item != null ? item.mediaId : "");
            d.put("index", player != null ? player.getCurrentMediaItemIndex() : -1);
        } catch (Exception ignored) {}
        return d;
    }
    private void emit(String type) { if (listener != null) listener.onEvent(type, stateJson()); }

    /** Mirror now-playing into the home-screen widget (title/artist/
     *  playing). Cheap: one prefs write + RemoteViews refresh, only
     *  on track/play-state changes, never on position ticks. */
    public void publishWidgetState() {
        try {
            MediaItem item = player != null ? player.getCurrentMediaItem() : null;
            CharSequence title = item != null ? item.mediaMetadata.title : null;
            CharSequence artist = item != null ? item.mediaMetadata.artist : null;
            getSharedPreferences(NowPlayingWidgetProvider.PREFS, MODE_PRIVATE).edit()
                .putString("title", title == null ? "" : title.toString())
                .putString("artist", artist == null ? "" : artist.toString())
                .putBoolean("playing", player != null && player.isPlaying())
                .apply();
            NowPlayingWidgetProvider.updateAll(this);
        } catch (Exception ignored) { /* widget is best-effort */ }
    }

    public void loadQueue(JSONArray items, int start, String repeat, boolean shuffle) throws Exception {
        List<MediaItem> list = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject o = items.getJSONObject(i);
            MediaMetadata.Builder md = new MediaMetadata.Builder()
                .setTitle(o.optString("title")).setArtist(o.optString("artist"))
                .setAlbumTitle(o.optString("album", "MJ Music"));
            String art = o.optString("artwork");
            if (!art.isEmpty()) md.setArtworkUri(Uri.parse(art));
            list.add(new MediaItem.Builder()
                .setMediaId(o.optString("id")).setUri(o.getString("url"))
                .setMediaMetadata(md.build()).build());
        }
        setRepeat(repeat);
        player.setShuffleModeEnabled(shuffle);
        player.setMediaItems(list, Math.max(0, Math.min(start, list.size() - 1)), 0);
        player.prepare();
        player.play();
        emit("state");
    }
    public void setRepeat(String repeat) {
        if (player == null) return;
        player.setRepeatMode("one".equals(repeat) ? Player.REPEAT_MODE_ONE
            : "all".equals(repeat) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF);
    }
    /** 5-band EQ via Android audio effects on the ExoPlayer session. */
    public void setEq(JSONArray gainsDb) {
        try {
            int sessionId = player.getAudioSessionId();
            if (equalizer == null) {
                equalizer = new Equalizer(0, sessionId);
                bassBoost = new BassBoost(0, sessionId);
            }
            equalizer.setEnabled(true);
            int bands = equalizer.getNumberOfBands();
            int[] targetHz = {60, 230, 910, 3600, 14000};
            short[] range = equalizer.getBandLevelRange();
            for (int i = 0; i < Math.min(5, gainsDb.length()); i++) {
                int best = 0; int bestDiff = Integer.MAX_VALUE;
                for (int b = 0; b < bands; b++) {
                    int hz = equalizer.getCenterFreq((short) b) / 1000;
                    int diff = Math.abs(hz - targetHz[i]);
                    if (diff < bestDiff) { bestDiff = diff; best = b; }
                }
                short level = (short) Math.max(range[0],
                    Math.min(range[1], (int) (gainsDb.optDouble(i) * 100)));
                equalizer.setBandLevel((short) best, level);
            }
            double bass = gainsDb.length() > 0 ? gainsDb.optDouble(0) : 0;
            bassBoost.setEnabled(bass > 0);
            if (bass > 0) bassBoost.setStrength((short) Math.min(1000, bass * 80));
        } catch (Exception ignored) { /* effects unavailable on some devices */ }
    }

    @Nullable @Override public MediaSession onGetSession(MediaSession.ControllerInfo info) {
        return session;
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        return START_STICKY;
    }
    @Override public void onTaskRemoved(Intent rootIntent) {
        // Keep playing when the app is swiped away; stop only if paused.
        if (player == null || !player.isPlaying()) stopSelf();
    }
    @Override public void onDestroy() {
        if (session != null) { session.release(); session = null; }
        if (equalizer != null) equalizer.release();
        if (bassBoost != null) bassBoost.release();
        if (player != null) { player.release(); player = null; }
        if (cache != null) { cache.release(); cache = null; }
        instance = null;
        super.onDestroy();
    }
}
