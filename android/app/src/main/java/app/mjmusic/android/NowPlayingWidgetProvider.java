package app.mjmusic.android;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/** Home-screen now-playing widget: title/artist from the last state
 *  PlaybackService published, play/pause + next wired straight to
 *  the live ExoPlayer in PlaybackService. If playback is not running
 *  (process was killed), tapping opens the app instead of pretending
 *  to resume a queue that no longer exists. */
public class NowPlayingWidgetProvider extends AppWidgetProvider {
    public static final String PREFS = "mj_widget";
    private static final String ACTION_TOGGLE = "app.mjmusic.android.widget.TOGGLE";
    private static final String ACTION_NEXT = "app.mjmusic.android.widget.NEXT";

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        updateAll(context);
    }

    @Override public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (!ACTION_TOGGLE.equals(action) && !ACTION_NEXT.equals(action)) return;
        PlaybackService service = PlaybackService.instance;
        if (service == null || service.player == null) {
            Intent open = new Intent(context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(open);
            return;
        }
        if (ACTION_TOGGLE.equals(action)) {
            if (service.player.isPlaying()) service.player.pause();
            else service.player.play();
        } else {
            service.player.seekToNextMediaItem();
        }
        service.publishWidgetState();
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(
            new ComponentName(context, NowPlayingWidgetProvider.class));
        if (ids.length == 0) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String title = prefs.getString("title", "");
        String artist = prefs.getString("artist", "");
        boolean playing = prefs.getBoolean("playing", false);
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(),
                R.layout.widget_now_playing);
            views.setTextViewText(R.id.widget_title,
                title == null || title.isEmpty() ? "MJ Music" : title);
            views.setTextViewText(R.id.widget_artist, artist == null ? "" : artist);
            views.setImageViewResource(R.id.widget_play_pause,
                playing ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play);
            views.setOnClickPendingIntent(R.id.widget_root, openApp(context));
            views.setOnClickPendingIntent(R.id.widget_play_pause,
                broadcast(context, ACTION_TOGGLE, 1));
            views.setOnClickPendingIntent(R.id.widget_next,
                broadcast(context, ACTION_NEXT, 2));
            manager.updateAppWidget(id, views);
        }
    }

    private static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent broadcast(Context context, String action, int code) {
        Intent intent = new Intent(context, NowPlayingWidgetProvider.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(context, code, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
