package ir.jarvis.assistant.core

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.TextView

/**
 * Android 10+ blocks activities started from the background. A tiny visible overlay window
 * gives the process a foreground window for a moment, which lets the launch go through on most
 * devices; when even that is refused we post a notification with a PendingIntent instead.
 */
object OverlayHelper : Application.ActivityLifecycleCallbacks {

    @Volatile private var started = 0
    @Volatile private var stopped = 0
    val inForeground: Boolean get() = started > stopped

    private val handler = Handler(Looper.getMainLooper())

    fun register(app: Application) {
        app.registerActivityLifecycleCallbacks(this)
    }

    private fun canOverlay(ctx: Context): Boolean = try { Settings.canDrawOverlays(ctx) } catch (t: Throwable) { false }

    /**
     * Starts [intent]; returns true when the system accepted the call.
     * [onFail] runs on the main thread when the launch was refused.
     */
    fun launch(ctx: Context, intent: Intent, onFail: (() -> Unit)? = null): Boolean {
        val app = ctx.applicationContext
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (inForeground) {
            return try { app.startActivity(intent); true } catch (t: Throwable) { onFail?.invoke(); false }
        }
        // Try directly first — some OEMs still allow it, and it works when a foreground service UI is visible.
        try {
            app.startActivity(intent)
            return true
        } catch (t: Throwable) { /* fall through */ }

        if (canOverlay(ctx)) {
            showFlashOverlay(app)
            handler.postDelayed({
                try {
                    app.startActivity(intent)
                } catch (e: Throwable) {
                    onFail?.invoke()
                }
            }, 130)
            return true
        }
        onFail?.invoke()
        return false
    }

    private var overlayView: View? = null
    private var overlayParams: WindowManager.LayoutParams? = null

    /** A 1px-wide, semi-transparent strip that vanishes after ~0.7 s. */
    private fun showFlashOverlay(ctx: Context) {
        try {
            val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
            removeOverlay(ctx)
            val dot = TextView(ctx).apply {
                text = ""
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor("#38BDF8"))
                }
                alpha = 0.06f
            }
            val lp = WindowManager.LayoutParams(
                8, 8,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                android.graphics.PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = 4
                y = 4
            }
            wm.addView(dot, lp)
            overlayView = dot
            overlayParams = lp
            handler.postDelayed({ removeOverlay(ctx) }, 900)
        } catch (t: Throwable) { /* overlay refused; nothing else to do */ }
    }

    fun removeOverlay(ctx: Context) {
        val v = overlayView ?: return
        overlayView = null
        try {
            val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
            wm?.removeView(v)
        } catch (t: Throwable) { /* already gone */ }
    }

    override fun onActivityStarted(activity: Activity) { started++ }
    override fun onActivityStopped(activity: Activity) { stopped++; if (started < stopped) stopped = started }
    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityResumed(activity: Activity) {}
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
