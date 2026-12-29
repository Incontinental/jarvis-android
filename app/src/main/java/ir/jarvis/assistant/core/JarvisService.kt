package ir.jarvis.assistant.core

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import ir.jarvis.assistant.JarvisApp
import ir.jarvis.assistant.MainActivity
import ir.jarvis.assistant.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Always-on listener: a microphone foreground service that waits for the wake word, listens for one
 * command, executes it and speaks the reply. The next wake listen starts automatically.
 */
class JarvisService : Service() {

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var executor: Executor
    private var tts: TtsController? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private var session: RecognizerSession? = null
    private var gen = 0

    /** Wake listening is allowed (started by the user, not paused and not asleep). */
    private var active = false
    /** User pressed pause in the notification. */
    private var pausedByUser = false
    /** User said «خاموش شو»; stays paused until resumed from the app or notification. */
    private var sleeping = false
    /** Offline was requested but the recogniser said the language is not available offline. */
    private var offlineUnavailable = false
    private var consecutiveErrors = 0
    private var commandAttempts = 0

    private var speakingToken = 0
    private var commandTurnStart = 0L
    private var wakePendingRunnable: Runnable? = null
    private var graceRunnable: Runnable? = null
    private var restartRunnable: Runnable? = null
    private var watchdogRunnable: Runnable? = null
    private var foregroundStarted = false

    override fun onCreate() {
        super.onCreate()
        JarvisState.init(this)
        instance = this
        executor = Executor(this)
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jarvis:wake")?.apply {
            setReferenceCounted(false)
            try { acquire() } catch (t: Throwable) {}
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        JarvisState.init(this)
        when (intent?.action) {
            ACTION_STOP -> { stopEverything(); return START_NOT_STICKY }
            ACTION_TOGGLE -> {
                if (sleeping || pausedByUser) resumeFromPause() else pauseByUser()
                return START_STICKY
            }
        }
        // ACTION_START (or a sticky restart with a null intent)
        if (!foregroundStarted) {
            try {
                startForegroundCompat(buildNotification(Phase.WAKE_LISTENING))
            } catch (t: Throwable) {
                JarvisState.setNotice("اجازه اجرای سرویس شنونده داده نشد.")
                stopSelf()
                return START_NOT_STICKY
            }
            foregroundStarted = true
        }
        if (!hasMicPermission()) {
            JarvisState.setNotice("دسترسی میکروفون داده نشده؛ شنونده نمی‌تونه کار کنه.")
            JarvisState.setPhase(Phase.IDLE)
            stopEverything()
            return START_NOT_STICKY
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            JarvisState.setNotice("سرویس تشخیص گفتار روی این گوشی در دسترس نیست. اپلیکیشن Google یا سرویس تشخیص گفتار گوشی رو نصب/فعال کن.")
            JarvisState.setPhase(Phase.PAUSED)
            updateNotification(Phase.PAUSED)
            return START_STICKY
        }
        val wasActive = active
        active = true
        sleeping = false
        pausedByUser = false
        JarvisState.setNotice(null)
        ensureTts()
        if (!wasActive) {
            consecutiveErrors = 0
            beginWake()
        } else {
            updateNotification(JarvisState.phase.value)
        }
        return START_STICKY
    }

    private fun ensureTts() {
        if (tts == null) {
            tts = TtsController(this).also { it.init() }
        }
    }

    override fun onDestroy() {
        active = false
        cancelCallbacks()
        session?.cancel()
        session = null
        speakingToken++
        tts?.shutdown()
        tts = null
        try { wakeLock?.release() } catch (t: Throwable) {}
        wakeLock = null
        scope.cancel()
        if (instance === this) instance = null
        JarvisState.setPhase(Phase.STOPPED)
        JarvisState.setPartial("")
        super.onDestroy()
    }

    // ------------------------------------------------------------------ wake loop

    private fun cancelCallbacks() {
        gen++
        wakePendingRunnable?.let { main.removeCallbacks(it) }
        graceRunnable?.let { main.removeCallbacks(it) }
        restartRunnable?.let { main.removeCallbacks(it) }
        watchdogRunnable?.let { main.removeCallbacks(it) }
        wakePendingRunnable = null
        graceRunnable = null
        restartRunnable = null
        watchdogRunnable = null
    }

    private fun wakeAliases(): List<String> {
        val raw = JarvisState.prefs.wakeAliases
        if (raw.isBlank()) return emptyList()
        return raw.split(',', '،', '؛', ';').map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun effectiveOffline(): Boolean = JarvisState.prefs.offlineOnly && !offlineUnavailable

    private fun initialWakeDelay(): Long = if (effectiveOffline()) 1100L else 350L

    private fun schedule(delay: Long, block: () -> Unit) {
        val r = Runnable { block() }
        restartRunnable = r
        main.postDelayed(r, delay)
    }

    private fun scheduleRestart(delay: Long) {
        cancelCallbacks()
        session?.cancel()
        session = null
        schedule(delay) { if (active) beginWake() }
    }

    private fun beginWake() {
        if (!active) { setPhase(if (sleeping || pausedByUser) Phase.PAUSED else Phase.STOPPED); return }
        if (sleeping || pausedByUser) { setPhase(Phase.PAUSED); return }
        cancelCallbacks()
        session?.cancel()
        val myGen = gen
        val s = RecognizerSession(this)
        session = s
        setPhase(Phase.WAKE_LISTENING)

        // Wake hit handling shared by partial and final results.
        fun onWake(rest: String, fromPartial: Boolean) {
            if (myGen != gen) return
            // cancel the grace timer if there is one
            graceRunnable?.let { main.removeCallbacks(it) }
            graceRunnable = null
            val clean = rest.trim()
            val strong = Commands.normalize(clean).count { it.isLetterOrDigit() } >= 3
            if (strong && JarvisState.prefs.oneShot) {
                cancelCallbacks()
                session?.cancel()
                session = null
                vibrate()
                handleCommand(clean)
            } else if (fromPartial && !strong) {
                // «جارویس…» heard in partials: give the user a short moment to continue speaking.
                if (graceRunnable == null) {
                    val gr = Runnable {
                        graceRunnable = null
                        if (myGen != gen) return@Runnable
                        cancelCallbacks()
                        session?.cancel()
                        session = null
                        vibrate()
                        beginCommand(0)
                    }
                    graceRunnable = gr
                    main.postDelayed(gr, 700L)
                }
            } else {
                cancelCallbacks()
                session?.cancel()
                session = null
                vibrate()
                beginCommand(0)
            }
        }

        s.onPartial = wakePartial@{ text ->
            if (myGen != gen) return@wakePartial
            JarvisState.setPartial(text)
            val hit = Commands.findWake(text, wakeAliases())
            if (hit.found) onWake(hit.rest, true)
        }
        s.onFinal = wakeFinal@{ text ->
            if (myGen != gen) return@wakeFinal
            wakePendingRunnable?.let { main.removeCallbacks(it) }
            wakePendingRunnable = null
            val hit = Commands.findWake(text, wakeAliases())
            if (hit.found) {
                consecutiveErrors = 0
                onWake(hit.rest, false)
            } else {
                if (text.isNotBlank()) consecutiveErrors = 0
                scheduleRestart(120L)
            }
        }
        s.onError = { code -> if (myGen == gen) onWakeError(code) }
        s.onRms = { rms -> JarvisState.setRms(rms) }
        s.start(wakeLanguage(), effectiveOffline())

        val wd = Runnable {
            if (myGen == gen && JarvisState.phase.value == Phase.WAKE_LISTENING) {
                scheduleRestart(0L)
            }
        }
        watchdogRunnable = wd
        main.postDelayed(wd, 16000L)
    }

    private fun wakeLanguage(): String = "fa-IR"

    private fun onWakeError(code: Int) {
        session?.cancel()
        session = null
        when (code) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                JarvisState.setNotice("دسترسی میکروفون داده نشده؛ شنونده نمی‌تونه کار کنه.")
                active = false
                setPhase(Phase.PAUSED)
                updateNotification(Phase.PAUSED)
            }
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
                if (JarvisState.prefs.offlineOnly && !offlineUnavailable) {
                    offlineUnavailable = true
                    JarvisState.setNotice("تشخیص گفتار آفلاین فارسی روی این گوشی نصب نیست؛ از حالت آنلاین استفاده می‌کنم.")
                    scheduleRestart(200L)
                } else {
                    consecutiveErrors++
                    JarvisState.setNotice("سرویس تشخیص گفتار فارسی در دسترس نیست. زبان فارسی رو در تنظیمات گفتار گوگل دانلود کن.")
                    scheduleRestart(backoff())
                }
            }
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> {
                consecutiveErrors++
                if (JarvisState.prefs.offlineOnly && !offlineUnavailable) {
                    offlineUnavailable = true
                    JarvisState.setNotice("حالت آفلاین جواب نداد؛ با اینترنت امتحان می‌کنم.")
                } else {
                    JarvisState.setNotice("تشخیص گفتار به اینترنت نیاز داره یا سرویسش در دسترس نیست؛ دوباره تلاش می‌کنم.")
                }
                scheduleRestart(backoff())
            }
            SpeechRecognizer.ERROR_AUDIO -> {
                consecutiveErrors++
                JarvisState.setNotice("میکروفون در دسترس نیست؛ شاید برنامه دیگه‌ای ازش استفاده می‌کنه.")
                scheduleRestart(backoff())
            }
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> scheduleRestart(600L)
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT, SpeechRecognizer.ERROR_CLIENT -> {
                if (consecutiveErrors > 0) JarvisState.setNotice(null)
                scheduleRestart(initialWakeDelay())
            }
            else -> {
                consecutiveErrors++
                scheduleRestart(backoff())
            }
        }
    }

    private fun backoff(): Long {
        val steps = longArrayOf(1000L, 2000L, 4000L, 8000L)
        return steps[(consecutiveErrors - 1).coerceIn(0, steps.size - 1)]
    }

    // ------------------------------------------------------------------ command session

    private fun beginCommand(attempt: Int) {
        if (!active || sleeping || pausedByUser) { setPhase(Phase.PAUSED); return }
        cancelCallbacks()
        session?.cancel()
        val myGen = gen
        val s = RecognizerSession(this)
        session = s
        commandAttempts = attempt
        commandTurnStart = SystemClock.elapsedRealtime()
        setPhase(Phase.COMMAND_LISTENING)
        JarvisState.setPartial("")

        s.onPartial = cmdPartial@{ text ->
            if (myGen != gen) return@cmdPartial
            JarvisState.setPartial(text)
        }
        s.onFinal = cmdFinal@{ text ->
            if (myGen != gen) return@cmdFinal
            cancelCallbacks()
            session?.cancel()
            session = null
            var clean = text.trim()
            val hit = Commands.findWake(clean, wakeAliases())
            if (hit.found) clean = hit.rest.trim()
            if (clean.isBlank()) {
                retryCommandOrGiveUp(myGen, attempt)
            } else {
                handleCommand(clean)
            }
        }
        s.onError = { code -> if (myGen == gen) onCommandError(code, attempt) }
        s.onRms = { rms -> JarvisState.setRms(rms) }
        s.start(wakeLanguage(), effectiveOffline())

        val wd = Runnable {
            if (myGen == gen && JarvisState.phase.value == Phase.COMMAND_LISTENING) {
                cancelCallbacks()
                session?.cancel()
                session = null
                handleCommand("")   // nothing was said → polite "نشنیدم" and back to wake
            }
        }
        watchdogRunnable = wd
        main.postDelayed(wd, 15000L)
    }

    private fun retryCommandOrGiveUp(myGen: Int, attempt: Int) {
        if (myGen != gen) return
        if (attempt < 2) {
            schedule(200L) { beginCommand(attempt + 1) }
        } else {
            handleCommand("")
        }
    }

    private fun onCommandError(code: Int, attempt: Int) {
        session?.cancel()
        session = null
        when (code) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT, SpeechRecognizer.ERROR_CLIENT -> {
                // silence: try to catch the command once or twice more before giving up
                if (attempt < 2) schedule(250L) { beginCommand(attempt + 1) }
                else handleCommand("")
            }
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> onWakeError(code)
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> schedule(600L) { beginCommand(attempt) }
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> {
                JarvisState.setNotice("سرویس تشخیص گفتار در دسترس نیست؛ دوباره تلاش می‌کنم.")
                scheduleRestart(backoff())
            }
            else -> schedule(300L) { beginCommand(attempt + 1) }
        }
    }

    // ------------------------------------------------------------------ command execution & speech

    private fun handleCommand(text: String) {
        cancelCallbacks()
        session?.cancel()
        session = null
        val clean = text.trim()
        if (clean.isEmpty()) {
            record("", "چیزی نشنیدم.", false)
            speakReply("چیزی نشنیدم. یه بار دیگه بگو.", after = { beginWake() })
            return
        }
        val myGen = gen
        setPhase(Phase.PROCESSING)
        val job = scope.launch {
            val plan = try {
                CommandEngine.parse(clean, JarvisState.prefs.customRules, JarvisState.prefs.webFallback)
            } catch (t: Throwable) { null }
            if (!active) return@launch
            if (plan == null) {
                record(clean, "متوجه نشدم.", false)
                speakReply("متوجه نشدم. یه بار دیگه بگو، یا بگو کمک تا بگم چه کارهایی بلدم.", after = { beginWake() })
                return@launch
            }
            if (plan is Plan.Sleep) {
                sleeping = true
                record(clean, "باشه، فعلاً گوش نمی‌دم.", true)
                speakReply("باشه، فعلاً گوش نمی‌دم.", after = {
                    if (sleeping) { setPhase(Phase.PAUSED); updateNotification(Phase.PAUSED) } else beginWake()
                })
                return@launch
            }
            val result = try { executor.execute(plan) } catch (t: Throwable) { ExecResult(false, "انجامش ندادم؛ یه خطایی پیش اومد.") }
            if (!active) return@launch
            record(clean, result.reply, result.ok)
            speakReply(result.reply, after = { if (active) beginWake() })
        }
        // safety: if the job dies unexpectedly, come back to wake listening
        job.invokeOnCompletion { cause ->
            if (cause != null) main.post { if (active && JarvisState.phase.value == Phase.PROCESSING) beginWake() }
        }
    }

    private fun record(heard: String, reply: String, ok: Boolean) {
        JarvisState.record(heard, reply, ok)
        JarvisState.setPartial("")
    }

    private fun speakReply(text: String, after: () -> Unit) {
        val prefs = JarvisState.prefs
        if (!prefs.ttsEnabled) {
            JarvisState.setPhase(Phase.IDLE)
            main.postDelayed({ after() }, 250L)
            return
        }
        ensureTts()
        val engine = tts
        val token = ++speakingToken
        setPhase(Phase.SPEAKING)
        var done = false
        // hard stop in case the TTS engine never calls back
        val failsafe = Runnable {
            if (speakingToken == token) {
                speakingToken++
                after()
            }
        }
        main.postDelayed(failsafe, 18000L)
        val finish = {
            if (!done) {
                done = true
                main.removeCallbacks(failsafe)
                if (speakingToken == token) {
                    main.postDelayed({ if (speakingToken == token && active) after() else if (!active) Unit }, 280L)
                }
            }
        }
        if (engine == null || (!engine.ready && engine.lastError == null)) {
            // engine still starting: give it a moment, then speak or skip
            main.postDelayed({
                if (speakingToken != token) return@postDelayed
                if (engine != null && engine.ready) engine.speak(text) { finish() } else finish()
            }, 700L)
        } else if (!engine.ready) {
            // engine failed to initialise → skip voice, keep going
            finish()
        } else {
            engine.speak(text) { finish() }
        }
    }

    // ------------------------------------------------------------------ pause / resume / stop

    private fun pauseByUser() {
        pausedByUser = true
        cancelCallbacks()
        session?.cancel()
        session = null
        tts?.stop()
        speakingToken++
        setPhase(Phase.PAUSED)
        updateNotification(Phase.PAUSED)
    }

    private fun resumeFromPause() {
        sleeping = false
        pausedByUser = false
        if (hasMicPermission() && SpeechRecognizer.isRecognitionAvailable(this)) {
            active = true
            JarvisState.setNotice(null)
            ensureTts()
            consecutiveErrors = 0
            beginWake()
        } else {
            setPhase(Phase.PAUSED)
            updateNotification(Phase.PAUSED)
        }
    }

    private fun stopEverything() {
        active = false
        cancelCallbacks()
        session?.cancel()
        session = null
        tts?.stop()
        speakingToken++
        JarvisState.prefs.wakeEnabled = false
        updateNotification(Phase.PAUSED, final = true)
        stopForegroundCompat()
        stopSelf()
    }

    private fun setPhase(p: Phase) {
        JarvisState.setPhase(p)
        if (foregroundStarted) updateNotification(p)
    }

    // ------------------------------------------------------------------ notification

    private fun hasMicPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun startForegroundCompat(n: Notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIF_ID, n)
        }
    }

    private fun stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
        } catch (t: Throwable) {}
        foregroundStarted = false
    }

    private fun pendingService(action: String, requestCode: Int): PendingIntent {
        val i = Intent(this, JarvisService::class.java).setAction(action)
        return PendingIntent.getService(this, requestCode, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun buildNotification(phase: Phase): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val listening = phase == Phase.WAKE_LISTENING || phase == Phase.COMMAND_LISTENING || phase == Phase.PROCESSING || phase == Phase.SPEAKING
        val text = when (phase) {
            Phase.WAKE_LISTENING -> "گوش می‌دم؛ بگو «جارویس»"
            Phase.COMMAND_LISTENING -> "بگو چی لازم داری…"
            Phase.PROCESSING -> "دارم انجام می‌دم…"
            Phase.SPEAKING -> "دارم جواب می‌دم…"
            Phase.PAUSED -> "شنونده متوقفه؛ برای ادامه بزن «شروع»"
            else -> "غیرفعال"
        }
        val toggleLabel = if (listening) "توقف" else "شروع"
        val toggleIcon = if (listening) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val builder = NotificationCompat.Builder(this, JarvisApp.CH_WAKE)
            .setSmallIcon(R.drawable.ic_stat_jarvis)
            .setContentTitle("JARVIS")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(toggleIcon, toggleLabel, pendingService(ACTION_TOGGLE, 11))
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "بستن", pendingService(ACTION_STOP, 12))
        if (Build.VERSION.SDK_INT >= 31) {
            builder.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    private fun updateNotification(phase: Phase, final: Boolean = false) {
        if (!foregroundStarted) return
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (final) nm.cancel(NOTIF_ID) else nm.notify(NOTIF_ID, buildNotification(phase))
        } catch (t: Throwable) {}
    }

    private fun vibrate() {
        try {
            if (!JarvisState.prefs.wakeEnabled) return
            val pattern = longArrayOf(0, 35)
            if (Build.VERSION.SDK_INT >= 31) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                val v = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                v?.vibrate(VibrationEffect.createWaveform(pattern, -1))
            }
        } catch (t: Throwable) {}
    }

    companion object {
        const val ACTION_START = "ir.jarvis.assistant.action.START"
        const val ACTION_STOP = "ir.jarvis.assistant.action.STOP"
        const val ACTION_TOGGLE = "ir.jarvis.assistant.action.TOGGLE"
        const val NOTIF_ID = 1001

        @Volatile
        var instance: JarvisService? = null
            private set

        fun startWake(ctx: Context) {
            val i = Intent(ctx, JarvisService::class.java).setAction(ACTION_START)
            try {
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (t: Throwable) { /* caller shows a message */ }
        }

        fun stop(ctx: Context) {
            val i = Intent(ctx, JarvisService::class.java).setAction(ACTION_STOP)
            try { ctx.startService(i) } catch (t: Throwable) {
                try { ctx.stopService(Intent(ctx, JarvisService::class.java)) } catch (e: Throwable) {}
            }
        }

        fun toggle(ctx: Context) {
            val i = Intent(ctx, JarvisService::class.java).setAction(ACTION_TOGGLE)
            try { ctx.startService(i) } catch (t: Throwable) {}
        }
    }
}
