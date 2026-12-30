package app.mjmusic.android;

import android.content.Intent;
import android.net.Uri;

/** Pending launcher-shortcut / share-target intent, captured by
 *  MainActivity (cold start and onNewIntent) and drained once by
 *  MjNativePlugin when the web layer is ready / the app resumes. */
final class NativeIntents {
    private static volatile String pendingTab;
    private static volatile String pendingText;

    private NativeIntents() {}

    static void capture(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)
                && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String joined = ((subject == null ? "" : subject) + " "
                + (text == null ? "" : text)).trim();
            if (!joined.isEmpty()) {
                pendingText = joined.length() > 2000 ? joined.substring(0, 2000) : joined;
                pendingTab = null;
            }
            return;
        }
        Uri data = intent.getData();
        if (Intent.ACTION_VIEW.equals(action) && data != null
                && "app.mjmusic.android".equals(data.getScheme())
                && "tab".equals(data.getHost())) {
            String tab = data.getLastPathSegment();
            if (tab != null && !tab.isEmpty()) {
                pendingTab = tab;
                pendingText = null;
            }
        }
    }

    /** Consume-once: returns {tab, text}, either may be null. */
    static String[] drain() {
        String[] out = { pendingTab, pendingText };
        pendingTab = null;
        pendingText = null;
        return out;
    }
}
