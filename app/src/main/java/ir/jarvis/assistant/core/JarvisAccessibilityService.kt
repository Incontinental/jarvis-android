package ir.jarvis.assistant.core

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent

/**
 * Tiny accessibility service used only for global actions the system does not expose to normal apps:
 * lock screen, screenshot, power menu, home/back/recents, notification shade and quick settings.
 * It never reads screen content.
 */
class JarvisAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) { /* not used */ }

    override fun onInterrupt() { /* not used */ }

    override fun onUnbind(intent: Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        @Volatile
        var instance: JarvisAccessibilityService? = null
            private set

        /** Index of the service as written to Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES. */
        const val ID = "jarvis_assistant"

        fun isEnabled(ctx: Context): Boolean {
            if (instance != null) return true
            val expected = ComponentName(ctx.applicationContext, JarvisAccessibilityService::class.java)
            return try {
                val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
                val splitter = android.text.TextUtils.SimpleStringSplitter(':')
                splitter.setString(enabled)
                for (s in splitter) {
                    val cn = ComponentName.unflattenFromString(s) ?: continue
                    if (cn == expected) return true
                }
                false
            } catch (t: Throwable) { false }
        }

        fun perform(action: Int): Boolean {
            val svc = instance ?: return false
            return try { svc.performGlobalAction(action) } catch (t: Throwable) { false }
        }

        fun canLockScreen(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && instance != null
    }
}
