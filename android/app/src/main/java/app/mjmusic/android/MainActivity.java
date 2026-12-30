package app.mjmusic.android;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MjPlayerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        try {
            android.webkit.WebView wv = getBridge().getWebView();
            wv.getSettings().setMediaPlaybackRequiresUserGesture(false);
            wv.getSettings().setDomStorageEnabled(true);
            wv.getSettings().setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
            wv.setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null);
        } catch (Exception ignored) {}
    }
}
