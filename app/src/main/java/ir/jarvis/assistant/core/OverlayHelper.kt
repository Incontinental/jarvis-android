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
 * Helps start activities from the background (Android 10+ blocks plain background launches).
 *
 * When the app holds the "display over other apps" permission we show a tiny, non-touchable
 * overlay window for a moment. That makes the process the owner of a visible window, which lets
 * the launch go through on most devices; the launch is retried a few times while the window is
 * visible. Without the permission we do one best-effort try and tell the caller so it can fall
 * back to a tappable notification.
 */
object OverlayHelper : Application.ActivityLifecycleCallbacks {

    @Volatile private var started = 0
    @Volatile private var stopped = 0
    val inForeground: Boolean get() = started > stopped

    private val handler = Handler(Looper.getMainLooper())
    private var overlayView: View? = null
    private var overlayRemover: Runnable? = null
    private var launchToken = 0
    private var pendingAttempt: Runnable? = null

    fun register(app: Application) {
        app.registerActivityLifecycleCallbacks(this)
    }

    fun canDrawOverlays(ctx: Context): Boolean = try { Settings.canDrawOverlays(ctx) } catch (t: Throwable) { false }

    /**
     * Starts [intent] (must be safe to start more than once). Returns true when the request was
     * queued or started, false when there is no way to show it from the background (then [onFail]
     * is invoked on the main thread as well).
     */
    fun launch(ctx: Context, intent: Intent, onFail: (() -> Unit)? = null): Boolean {
        val app = ctx.applicationContext
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val fg = inForeground
        val overlay = canDrawOverlays(ctx)
        handler.post { launchOnMain(app, intent, fg, overlay, onFail) }
        return fg || overlay
    }

    private fun launchOnMain(app: Context, intent: Intent, wasForeground: Boolean, overlay: Boolean, onFail: (() -> Unit)?) {
        if (wasForeground || inForeground) {
            try { app.startActivity(intent) } catch (t: Throwable) { onFail?.invoke() }
            return
        }
        if (overlay) {
            val token = ++launchToken
            pendingAttempt?.let { handler.removeCallbacks(it) }
            showOverlayWindow(app, 2600L)
            val attempt = object : Runnable {
                var tries = 0
                override fun run() {
                    if (token != launchToken) return
                    if (inForeground) return                       // the activity arrived
                    if (tries >= 3) { onFail?.invoke(); removeOverlay(app); return }
                    tries++
                    try { app.startActivity(intent) } catch (t: Throwable) {}
                    handler.postDelayed(this, 420L)
                }
            }
            pendingAttempt = attempt
            handler.postDelayed(attempt, 160L)
            return
        }
        // No overlay permission: one best-effort try, then report failure so the caller can notify.
        try { app.startActivity(intent) } catch (t: Throwable) {}
        onFail?.invoke()
    }

    /** A tiny visible dot in the corner; not touchable, not focusable, gone after [ms]. */
    private fun showOverlayWindow(ctx: Context, ms: Long) {
        try {
            val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
            removeOverlay(ctx)
            val dot = TextView(ctx).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor("#38BDF8"))
                }
                alpha = 0.08f
            }
            val lp = WindowManager.LayoutParams(
                10, 10,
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
            val r = Runnable { removeOverlay(ctx) }
            overlayRemover = r
            handler.postDelayed(r, ms)
        } catch (t: Throwable) { /* overlay refused; nothing else to do */ }
    }

    fun removeOverlay(ctx: Context) {
        overlayRemover?.let { handler.removeCallbacks(it) }
        overlayRemover = null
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
