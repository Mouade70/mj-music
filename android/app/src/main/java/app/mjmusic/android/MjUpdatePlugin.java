package app.mjmusic.android;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;

/** OTA updates: download a newer APK from GitHub Releases into the
 *  app-private cache and install it through a PackageInstaller
 *  session. Downloads resume from the partial file (HTTP Range),
 *  are verified against the release SHA-256 (when published), the
 *  expected size, and the archive's package name / versionCode
 *  before anything is installed. On Android 12+ the session asks
 *  for no user action, so a self-update installs silently when
 *  Android permits it (installer-of-record); otherwise the system
 *  shows its one confirmation prompt via MjInstallReceiver.
 *  Only GitHub hosts are accepted, redirects included. */
@CapacitorPlugin(name = "MjUpdate")
public class MjUpdatePlugin extends Plugin {
    private static volatile MjUpdatePlugin instance;
    private final AtomicBoolean busy = new AtomicBoolean(false);

    @Override public void load() { instance = this; }

    /** Called by MjInstallReceiver with the session outcome. */
    static void onInstallResult(String status, String message) {
        MjUpdatePlugin p = instance;
        if (p == null) return;
        JSObject out = new JSObject().put("status", status);
        if (message != null) out.put("message", message);
        p.notifyListeners("installStatus", out);
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), 0);
            JSObject out = new JSObject();
            out.put("versionName", info.versionName);
            out.put("versionCode", Build.VERSION.SDK_INT >= 28
                ? info.getLongVersionCode() : info.versionCode);
            out.put("canInstall", canInstall());
            call.resolve(out);
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26
            || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url", "");
        String fileName = call.getString("fileName", "mj-music-update.apk");
        String sha256 = call.getString("sha256", "");
        long size = call.getData().optLong("size", 0);
        boolean auto = Boolean.TRUE.equals(call.getBoolean("auto", false));
        if (!isAllowedUrl(url) || !fileName.toLowerCase().endsWith(".apk")
                || (!sha256.isEmpty() && !sha256.matches("(?i)[0-9a-f]{64}"))) {
            call.reject("bad-url"); return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.resolve(new JSObject().put("status", "installing")); return;
        }
        String safeName = fileName.replaceAll("[^A-Za-z0-9._-]", "_");
        new Thread(() -> {
            try {
                File apk = fetchVerified(url, safeName, sha256.toLowerCase(), size);
                if (!canInstall()) {
                    // Android 8+: per-app "install unknown apps" allowance.
                    // The verified APK stays cached, so the next tap (after
                    // allowing) installs instantly. An unattended auto
                    // download never opens Settings by itself.
                    if (!auto) {
                        Intent settings = new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getContext().getPackageName()));
                        settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(settings);
                    }
                    call.resolve(new JSObject().put("status", "needs-permission"));
                    return;
                }
                progress(100, apk.length(), apk.length(), "installing");
                String status = installSession(apk);
                call.resolve(new JSObject().put("status", status));
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            } finally {
                busy.set(false);
            }
        }, "mj-ota").start();
    }

    private boolean isAllowedUrl(String url) {
        try {
            URL u = new URL(url);
            String host = u.getHost();
            return "https".equals(u.getProtocol())
                && (host.equals("github.com") || host.endsWith(".githubusercontent.com"));
        } catch (Exception e) { return false; }
    }

    private void progress(int percent, long done, long total, String phase) {
        JSObject out = new JSObject();
        out.put("percent", percent);
        out.put("downloaded", done);
        out.put("total", total);
        out.put("phase", phase);
        notifyListeners("progress", out);
    }

    /** Download (resuming) + verify; returns the ready-to-install APK. */
    private File fetchVerified(String url, String fileName, String sha256, long size)
            throws Exception {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("no-cache-dir");
        File apk = new File(dir, fileName);
        File part = new File(dir, fileName + ".part");
        // A previously verified download (e.g. waiting on the install
        // permission) is reused as-is.
        if (apk.isFile() && verify(apk, sha256, size, false)) {
            progress(100, apk.length(), apk.length(), "verifying");
            cleanup(dir, apk);
            return apk;
        }
        if (apk.exists() && !apk.delete()) throw new IllegalStateException("cache-locked");
        download(url, part, size);
        progress(100, part.length(), size > 0 ? size : part.length(), "verifying");
        if (!verify(part, sha256, size, true)) throw new IllegalStateException("verify-failed");
        if (!part.renameTo(apk)) throw new IllegalStateException("cache-locked");
        cleanup(dir, apk);
        return apk;
    }

    private void cleanup(File dir, File keep) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) if (!f.equals(keep)) f.delete();
    }

    /** Size + SHA-256 (when known) + archive identity. With
     *  {@code strict} a bad file is deleted so a retry starts clean;
     *  an incomplete file is kept for resume. */
    private boolean verify(File file, String sha256, long size, boolean strict) {
        try {
            long len = file.length();
            if (len < 100000) { if (strict) file.delete(); return false; }
            if (size > 0 && len != size) {
                if (strict && len > size) file.delete();
                if (strict && len < size) throw new IllegalStateException("incomplete");
                return false;
            }
            if (!sha256.isEmpty() && !sha256.equals(sha256Of(file))) {
                if (strict) { file.delete(); throw new IllegalStateException("sha256-mismatch"); }
                return false;
            }
            PackageInfo archive = getContext().getPackageManager()
                .getPackageArchiveInfo(file.getAbsolutePath(), 0);
            PackageInfo current = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), 0);
            long archiveCode = archive == null ? -1
                : Build.VERSION.SDK_INT >= 28 ? archive.getLongVersionCode() : archive.versionCode;
            long currentCode = Build.VERSION.SDK_INT >= 28
                ? current.getLongVersionCode() : current.versionCode;
            boolean ok = archive != null
                && getContext().getPackageName().equals(archive.packageName)
                && archiveCode > currentCode;
            if (!ok && strict) { file.delete(); throw new IllegalStateException("bad-apk"); }
            return ok;
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            if (strict) file.delete();
            return false;
        }
    }

    private String sha256Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[65536]; int n;
            while ((n = in.read(buf)) != -1) digest.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /** Resumable download into {@code part}: a partial file from an
     *  earlier attempt continues with a Range request; a server that
     *  ignores Range (200) restarts the file cleanly. */
    private void download(String url, File part, long expectedSize) throws Exception {
        if (expectedSize > 0 && part.length() > expectedSize) part.delete();
        if (expectedSize > 0 && part.length() == expectedSize) return; // already complete
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            long offset = part.isFile() ? part.length() : 0;
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "MJ-Music-OTA");
            if (offset > 0) conn.setRequestProperty("Range", "bytes=" + offset + "-");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = conn.getHeaderField("Location");
                conn.disconnect();
                if (next == null || !isAllowedUrl(next)) throw new IllegalStateException("bad-redirect");
                current = next;
                continue;
            }
            if (code == 416 && offset > 0) { // range unsatisfiable: stale partial
                conn.disconnect();
                part.delete();
                download(url, part, expectedSize);
                return;
            }
            if (code != 200 && code != 206) {
                conn.disconnect();
                throw new IllegalStateException("http-" + code);
            }
            boolean append = code == 206 && offset > 0;
            long total = expectedSize;
            if (total <= 0) {
                long len = conn.getContentLengthLong();
                total = len > 0 ? (append ? offset + len : len) : 0;
            }
            long done = append ? offset : 0;
            int lastPercent = -1;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream fos = new FileOutputStream(part, append)) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) != -1) {
                    fos.write(buf, 0, n); done += n;
                    if (total > 0) {
                        int percent = (int) Math.min(99, done * 100 / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            progress(percent, done, total, "downloading");
                        }
                    }
                }
                fos.flush();
            } finally { conn.disconnect(); }
            if (total > 0 && done < total) throw new IllegalStateException("incomplete");
            return;
        }
        throw new IllegalStateException("too-many-redirects");
    }

    /** Commit a PackageInstaller session. Returns "installing"; the
     *  final outcome (or the one system confirmation prompt) arrives
     *  through MjInstallReceiver. Falls back to the classic installer
     *  intent if the session route is unavailable on this device. */
    private String installSession(File apk) {
        try {
            PackageInstaller installer = getContext().getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getContext().getPackageName());
            params.setSize(apk.length());
            if (Build.VERSION.SDK_INT >= 31) {
                // Silent self-update when Android allows it; otherwise
                // STATUS_PENDING_USER_ACTION brings the prompt once.
                params.setRequireUserAction(
                    PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            }
            int sessionId = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                try (OutputStream out = session.openWrite("mj-music.apk", 0, apk.length());
                     InputStream in = new FileInputStream(apk)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    session.fsync(out);
                }
                Intent result = new Intent(getContext(), MjInstallReceiver.class);
                result.setAction(MjInstallReceiver.ACTION_INSTALL_RESULT);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pending = PendingIntent.getBroadcast(
                    getContext(), sessionId, result, flags);
                session.commit(pending.getIntentSender());
            }
            return "installing";
        } catch (Exception e) {
            Uri uri = FileProvider.getUriForFile(getContext(),
                getContext().getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return "needs-confirmation";
        }
    }
}
