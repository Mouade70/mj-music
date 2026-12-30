package app.mjmusic.android;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import org.json.JSONObject;

@CapacitorPlugin(name = "MjPlayer", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class MjPlayerPlugin extends Plugin {
    private PlaybackService service() {
        if (PlaybackService.instance == null) {
            Intent intent = new Intent(getContext(), PlaybackService.class);
            ContextCompat.startForegroundService(getContext(), intent);
            // Service onCreate runs on main thread queue; wait briefly.
            for (int i = 0; i < 50 && PlaybackService.instance == null; i++) {
                try { Thread.sleep(20); } catch (InterruptedException ignored) {}
            }
        }
        PlaybackService s = PlaybackService.instance;
        if (s != null) {
            s.listener = (type, data) -> {
                JSObject obj = new JSObject();
                obj.put("type", type);
                try {
                    java.util.Iterator<String> keys = data.keys();
                    while (keys.hasNext()) { String k = keys.next(); obj.put(k, data.get(k)); }
                } catch (Exception ignored) {}
                notifyListeners("state", obj);
            };
        }
        return s;
    }
    private void run(PluginCall call, Runnable r) {
        getActivity().runOnUiThread(() -> {
            try { r.run(); call.resolve(); }
            catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
        });
    }

    @PluginMethod public void loadQueue(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 &&
            getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "loadQueueAfterPermission");
            return;
        }
        doLoad(call);
    }
    @com.getcapacitor.annotation.PermissionCallback
    private void loadQueueAfterPermission(PluginCall call) { doLoad(call); }
    private void doLoad(PluginCall call) {
        run(call, () -> {
            try {
                PlaybackService s = service();
                if (s == null) throw new IllegalStateException("service unavailable");
                s.loadQueue(call.getArray("items"), call.getInt("start", 0),
                    call.getString("repeat", "off"), Boolean.TRUE.equals(call.getBoolean("shuffle", false)));
                if (call.getData().has("eq")) s.setEq(call.getArray("eq"));
            } catch (Exception e) { throw new RuntimeException(e); }
        });
    }
    @PluginMethod public void play(PluginCall call) { run(call, () -> { PlaybackService s = service(); if (s != null) s.player.play(); }); }
    @PluginMethod public void pause(PluginCall call) { run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.player.pause(); }); }
    @PluginMethod public void next(PluginCall call) { run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.player.seekToNextMediaItem(); }); }
    @PluginMethod public void prev(PluginCall call) { run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.player.seekToPreviousMediaItem(); }); }
    @PluginMethod public void seek(PluginCall call) {
        double sec = call.getDouble("seconds", 0.0);
        run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.player.seekTo((long) (sec * 1000)); });
    }
    @PluginMethod public void setRepeat(PluginCall call) { run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.setRepeat(call.getString("repeat", "off")); }); }
    @PluginMethod public void setShuffle(PluginCall call) { run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) s.player.setShuffleModeEnabled(Boolean.TRUE.equals(call.getBoolean("shuffle", false))); }); }
    @PluginMethod public void setEq(PluginCall call) {
        run(call, () -> { try { PlaybackService s = PlaybackService.instance; if (s != null) s.setEq(call.getArray("eq")); } catch (Exception ignored) {} });
    }
    @PluginMethod public void stop(PluginCall call) {
        run(call, () -> { PlaybackService s = PlaybackService.instance; if (s != null) { s.player.stop(); s.player.clearMediaItems(); } });
    }
    @PluginMethod public void getState(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            PlaybackService s = PlaybackService.instance;
            if (s == null) { call.resolve(new JSObject().put("playing", false)); return; }
            JSONObject d = s.stateJson();
            JSObject obj = new JSObject();
            try {
                java.util.Iterator<String> keys = d.keys();
                while (keys.hasNext()) { String k = keys.next(); obj.put(k, d.get(k)); }
            } catch (Exception ignored) {}
            call.resolve(obj);
        });
    }
}
