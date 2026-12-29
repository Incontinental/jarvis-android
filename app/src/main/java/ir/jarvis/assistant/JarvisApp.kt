package ir.jarvis.assistant

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import ir.jarvis.assistant.core.JarvisState
import ir.jarvis.assistant.core.OverlayHelper

class JarvisApp : Application() {

    override fun onCreate() {
        super.onCreate()
        JarvisState.init(this)
        OverlayHelper.register(this)
        val nm = getSystemService(NotificationManager::class.java)
        val wake = NotificationChannel(CH_WAKE, getString(R.string.channel_wake), NotificationManager.IMPORTANCE_LOW).apply {
            description = getString(R.string.channel_wake_desc)
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }
        val alert = NotificationChannel(CH_ALERT, getString(R.string.channel_alert), NotificationManager.IMPORTANCE_HIGH).apply {
            description = getString(R.string.channel_alert_desc)
        }
        nm.createNotificationChannel(wake)
        nm.createNotificationChannel(alert)
    }

    companion object {
        const val CH_WAKE = "jarvis_wake"
        const val CH_ALERT = "jarvis_alert"
    }
}
