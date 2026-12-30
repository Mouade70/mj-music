package app.mjmusic.android;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MjPlayerPlugin.class);
        registerPlugin(MjUpdatePlugin.class);
        registerPlugin(MjAuthPlugin.class);
        registerPlugin(MjNativePlugin.class);
        NativeIntents.capture(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        try {
            // Hardware acceleration for the whole window (manifest
            // already sets it; explicit here so a theme change can
            // never silently drop the WebView to software rendering).
            getWindow().setFlags(
                android.view.WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                android.view.WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
            android.webkit.WebView wv = getBridge().getWebView();
            android.webkit.WebSettings ws = wv.getSettings();
            ws.setMediaPlaybackRequiresUserGesture(false);
            ws.setDomStorageEnabled(true);
            ws.setDatabaseEnabled(true);
            ws.setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
            // Smoothness: pre-raster offscreen content (scrolling
            // shelves paint before they enter), no pinch-zoom
            // re-layout (app UI, viewport is fixed), no text-zoom
            // reflow, images load eagerly at the HTML level (the
            // app itself lazy-loads covers), mixed content stays
            // blocked (matches capacitor.config allowMixedContent).
            ws.setSupportZoom(false);
            ws.setBuiltInZoomControls(false);
            ws.setDisplayZoomControls(false);
            ws.setTextZoom(100);
            ws.setLoadsImagesAutomatically(true);
            ws.setBlockNetworkImage(false);
            ws.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            ws.setSafeBrowsingEnabled(true);
            wv.setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null);
            // No scroll-edge glow / overscroll repaint in the shell.
            wv.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
            wv.setVerticalScrollBarEnabled(false);
            wv.setHorizontalScrollBarEnabled(false);
        } catch (Exception ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Shortcut / share tapped while running (singleTask): the web
        // layer drains this on the resume that follows.
        NativeIntents.capture(intent);
    }
}

/**
 * Google sign-in outside the WebView (Google blocks OAuth in embedded
 * WebViews). Opens the Supabase authorize URL in a Chrome Custom Tab —
 * the system browser when no Custom Tabs provider exists — and
 * Supabase redirects back via app.mjmusic.android://auth-callback
 * (manifest intent filter; Capacitor appUrlOpen/getLaunchUrl deliver
 * the PKCE code to the web layer). Built on the raw Custom Tabs intent
 * protocol so no extra AndroidX dependency is needed.
 * Only the exact Supabase Google authorize URL for our own deep link
 * is accepted; this is not a generic open-URL bridge.
 */
@CapacitorPlugin(name = "MjAuth")
class MjAuthPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        if (!isAuthorizeUrl(uri)) {
            call.reject("bad-url");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                boolean customTab = openCustomTab(uri);
                call.resolve(new JSObject().put("opened", true).put("customTab", customTab));
            } catch (Exception e) {
                // Custom Tab launch failed (provider vanished, etc.):
                // the plain system browser still completes the flow.
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addCategory(Intent.CATEGORY_BROWSABLE);
                    getActivity().startActivity(intent);
                    call.resolve(new JSObject().put("opened", true).put("customTab", false));
                } catch (Exception e2) {
                    call.reject(String.valueOf(e2.getMessage()));
                }
            }
        });
    }

    private boolean isAuthorizeUrl(Uri uri) {
        return "https".equals(uri.getScheme())
            && uri.getHost() != null
            && "/auth/v1/authorize".equals(uri.getPath())
            && "google".equals(uri.getQueryParameter("provider"))
            && ("https://mj-music-zeta.vercel.app/auth-return.html"
                    .equals(uri.getQueryParameter("redirect_to"))
                || "app.mjmusic.android://auth-callback"
                    .equals(uri.getQueryParameter("redirect_to")));
    }

    /** Returns true when a Custom Tabs provider handled the intent. */
    private boolean openCustomTab(Uri uri) {
        String pkg = customTabPackage();
        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        // Custom Tabs protocol extras (androidx.browser constants,
        // inlined): a null session binder marks this as a Custom Tab.
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        intent.putExtras(extras);
        intent.putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", 0xFF000000);
        intent.putExtra("android.support.customtabs.extra.TITLE_VISIBILITY", 1);
        intent.putExtra("android.support.customtabs.extra.ENABLE_URLBAR_HIDING", true);
        intent.putExtra(Intent.EXTRA_REFERRER,
            Uri.parse("android-app://" + getContext().getPackageName()));
        if (pkg != null) intent.setPackage(pkg);
        getActivity().startActivity(intent);
        return pkg != null;
    }

    /** Default browser if it supports Custom Tabs, else any provider. */
    private String customTabPackage() {
        PackageManager pm = getContext().getPackageManager();
        List<ResolveInfo> services = pm.queryIntentServices(
            new Intent("android.support.customtabs.action.CustomTabsService"), 0);
        if (services.isEmpty()) return null;
        ResolveInfo def = pm.resolveActivity(
            new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")),
            PackageManager.MATCH_DEFAULT_ONLY);
        if (def != null) {
            for (ResolveInfo service : services) {
                if (service.serviceInfo.packageName.equals(def.activityInfo.packageName))
                    return def.activityInfo.packageName;
            }
        }
        return services.get(0).serviceInfo.packageName;
    }
}
