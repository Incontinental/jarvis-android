package ir.jarvis.assistant.core

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat

/** Restarts the listener after a reboot or app update when the user had it switched on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        JarvisState.init(context)
        val prefs = JarvisState.prefs
        if (!prefs.wakeEnabled || !prefs.autoStart) return
        val mic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!mic) return
        // Android 14+ may refuse a microphone foreground service started from BOOT_COMPLETED;
        // the service then simply stays off and the user can start it from the app.
        try { JarvisService.startWake(context) } catch (t: Throwable) { /* ignored by system */ }
    }
}
