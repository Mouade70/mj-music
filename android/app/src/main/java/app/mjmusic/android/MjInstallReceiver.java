package app.mjmusic.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** PackageInstaller session outcome. When Android requires the user
 *  to confirm (not a permitted silent self-update), it delivers a
 *  confirmation intent here — launch it once; the final result
 *  comes back through this same receiver and is forwarded to JS. */
public class MjInstallReceiver extends BroadcastReceiver {
    public static final String ACTION_INSTALL_RESULT =
        "app.mjmusic.android.INSTALL_RESULT";

    @Override public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS,
            PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(confirm);
            }
            MjUpdatePlugin.onInstallResult("needs-confirmation", message);
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            MjUpdatePlugin.onInstallResult("installed", message);
        } else {
            MjUpdatePlugin.onInstallResult("failed",
                message != null ? message : "status-" + status);
        }
    }
}
