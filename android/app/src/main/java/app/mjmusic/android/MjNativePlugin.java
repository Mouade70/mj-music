package app.mjmusic.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Bridge for Android-exclusive entry points (app shortcuts and the
 *  share target). The web layer drains the pending intent on launch
 *  and on resume; an empty object means nothing was pending. */
@CapacitorPlugin(name = "MjNative")
public class MjNativePlugin extends Plugin {
    @PluginMethod
    public void getLaunchIntent(PluginCall call) {
        String[] pending = NativeIntents.drain();
        JSObject out = new JSObject();
        if (pending[0] != null) out.put("tab", pending[0]);
        if (pending[1] != null) out.put("text", pending[1]);
        call.resolve(out);
    }
}
