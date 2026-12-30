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
import android.media.AudioManager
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
 * command, executes it and speaks the reply.
 *
 * Wake loop notes (v1.1.0):
 *  - one [RecognizerSession] (one SpeechRecognizer instance) is reused turn after turn, so the
 *    microphone is not created and torn down for every silence timeout;
 *  - silence windows are extended and only a short pause separates two turns;
 *  - while music / other audio is playing the listener steps aside instead of pulling audio focus
 *    every few seconds, and resumes on its own when the audio stops;
 *  - the wake word is acted on from final results (partials only give a buzz and wait), so a
 *    one-breath «جارویس چراغ قوه رو روشن کن» is not executed half-way.
 */
class JarvisService : Service() {

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var executor: Executor
    private var tts: TtsController? = null
    private var wakeLock: PowerManager.WakeLock? = null

    /** Persistent recogniser for the wake loop (reused across turns). */
    private var wakeSession: RecognizerSession? = null
    /** Fresh recogniser for the command turn that follows the wake word. */
    private var cmdSession: RecognizerSession? = null
    private var gen = 0

    /** Gemini Live session (AI mode); null while in classic mode. */
    private var live: LiveSession? = null
    private var liveFailures = 0
    private var aiDisabledThisRun = false
    private var liveHeard = ""
    private var liveAssistantText = StringBuilder()
    private var liveToolReply = ""
    private var pendingSleep = false

    private var active = false
    private var pausedByUser = false
    private var sleeping = false
    private var offlineUnavailable = false
    private var consecutiveErrors = 0
    private var commandAttempts = 0

    private var speakingToken = 0
    private var lastShowAt = 0L
    private var mediaActivePolls = 0
    private var mediaIdleChecks = 0

    private var graceRunnable: Runnable? = null
    private var restartRunnable: Runnable? = null
    private var watchdogRunnable: Runnable? = null
    private var mediaPollRunnable: Runnable? = null
    private var mediaRunnable: Runnable? = null
    private var foregroundStarted = false
    private var notifiedPhase: Phase? = null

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
            notifiedPhase = Phase.WAKE_LISTENING
        }
        if (!hasMicPermission()) {
            JarvisState.setNotice("دسترسی میکروفون داده نشده؛ شنونده نمی‌تونه کار کنه.")
            setPhase(Phase.IDLE)
            stopEverything()
            return START_NOT_STICKY
        }
        if (!aiWanted() && !SpeechRecognizer.isRecognitionAvailable(this)) {
            JarvisState.setNotice("سرویس تشخیص گفتار روی این گوشی در دسترس نیست. اپلیکیشن Google یا سرویس تشخیص گفتار گوشی رو نصب/فعال کن.")
            setPhase(Phase.PAUSED)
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
            liveFailures = 0
            aiDisabledThisRun = false
            beginWake()
        } else {
            updateNotification(JarvisState.phase.value)
        }
        return START_STICKY
    }

    /** True when the listener should run in Gemini Live mode for this turn. */
    private fun aiWanted(): Boolean =
        !aiDisabledThisRun && JarvisState.prefs.aiEnabled && LiveProtocol.sanitizeKey(JarvisState.prefs.geminiKey).isNotEmpty()

    private fun stopLive() {
        val l = live
        live = null
        try { l?.stop() } catch (t: Throwable) {}
        liveHeard = ""
        liveAssistantText = StringBuilder()
        liveToolReply = ""
        pendingSleep = false
    }

    private fun ensureTts() {
        if (tts == null) {
            tts = TtsController(this).also { it.init() }
        }
    }

    override fun onDestroy() {
        active = false
        cancelCallbacks()
        stopLive()
        wakeSession?.release()
        wakeSession = null
        cmdSession?.release()
        cmdSession = null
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

    // ------------------------------------------------------------------ helpers

    private fun cancelCallbacks() {
        gen++
        graceRunnable?.let { main.removeCallbacks(it) }
        restartRunnable?.let { main.removeCallbacks(it) }
        watchdogRunnable?.let { main.removeCallbacks(it) }
        mediaPollRunnable?.let { main.removeCallbacks(it) }
        mediaRunnable?.let { main.removeCallbacks(it) }
        graceRunnable = null
        restartRunnable = null
        watchdogRunnable = null
        mediaPollRunnable = null
        mediaRunnable = null
        mediaActivePolls = 0
    }

    private fun schedule(delay: Long, block: () -> Unit) {
        val r = Runnable { block() }
        restartRunnable = r
        main.postDelayed(r, delay)
    }

    /** Ends the current wake turn and schedules the next one; the recogniser instance is kept. */
    private fun scheduleNextWake(delay: Long) {
        cancelCallbacks()
        wakeSession?.abort()
        schedule(delay) { if (active) beginWake() }
    }

    private fun releaseCmd() {
        cmdSession?.release()
        cmdSession = null
    }

    private fun wakeAliases(): List<String> {
        val raw = JarvisState.prefs.wakeAliases
        if (raw.isBlank()) return emptyList()
        return raw.split(',', '،', '؛', ';').map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun effectiveOffline(): Boolean = JarvisState.prefs.offlineOnly && !offlineUnavailable

    private fun wakeLanguage(): String = "fa-IR"

    private fun mediaPlaying(): Boolean = try {
        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        am?.isMusicActive == true
    } catch (t: Throwable) { false }

    // ------------------------------------------------------------------ wake loop

    private fun beginWake() {
        if (!active) { setPhase(if (sleeping || pausedByUser) Phase.PAUSED else Phase.STOPPED); return }
        if (sleeping || pausedByUser) { setPhase(Phase.PAUSED); return }
        if (JarvisState.prefs.pauseDuringMedia && mediaPlaying()) { enterMediaWait(); return }
        if (aiWanted()) { beginLive(); return }
        cancelCallbacks()
        val myGen = gen
        val s = wakeSession ?: RecognizerSession(this).also { wakeSession = it }
        setPhase(Phase.WAKE_LISTENING)

        /** Ends this turn for good (keeps the recogniser for the next wake turn). */
        fun endTurn() {
            cancelCallbacks()
            s.abort()
        }

        /** Switches from wake listening to the command turn after the wake word. */
        fun graceTimeout() {
            graceRunnable = null
            if (myGen != gen) return
            if (JarvisState.phase.value != Phase.WAKE_LISTENING) return
            endTurn()
            beginCommand(0)
        }

        fun armGrace() {
            graceRunnable?.let { main.removeCallbacks(it) }
            val gr = Runnable { graceTimeout() }
            graceRunnable = gr
            main.postDelayed(gr, 2300L)
        }

        fun onWake(rest: String, fromFinal: Boolean) {
            if (myGen != gen) return
            onWakeHeard()
            val clean = rest.trim()
            if (fromFinal) {
                consecutiveErrors = 0
                endTurn()
                if (clean.isBlank()) {
                    beginCommand(0)
                } else if (JarvisState.prefs.oneShot && clean.count { it.isLetterOrDigit() } >= 2) {
                    handleCommand(clean)
                } else {
                    beginCommand(0)
                }
            }
        }

        s.onPartial = wakePartial@{ text ->
            if (myGen != gen) return@wakePartial
            JarvisState.setPartial(text)
            val hit = Commands.findWake(text, wakeAliases())
            if (hit.found) {
                if (graceRunnable == null) {
                    // First time the wake word shows up: buzz once, then let the user keep talking.
                    vibrate()
                    onWakeHeard()
                }
                // Wait for the final result; if the stream stays silent for a while, go to command mode.
                armGrace()
            }
        }
        s.onFinal = wakeFinal@{ text ->
            if (myGen != gen) return@wakeFinal
            val hit = Commands.findWake(text, wakeAliases())
            if (hit.found) {
                graceRunnable?.let { main.removeCallbacks(it) }
                graceRunnable = null
                onWake(hit.rest, fromFinal = true)
            } else {
                if (text.isNotBlank()) consecutiveErrors = 0
                scheduleNextWake(if (text.isBlank()) 420L else 240L)
            }
        }
        s.onError = { code -> if (myGen == gen) onWakeError(code) }
        s.onRms = { rms -> JarvisState.setRms(rms) }
        s.listen(
            wakeLanguage(), effectiveOffline(),
            completeSilenceMs = RecognizerSession.TUNING_WAKE_COMPLETE,
            possiblySilenceMs = RecognizerSession.TUNING_WAKE_POSSIBLY
        )

        // Music / video started while we were waiting? Step aside quietly and come back later.
        if (JarvisState.prefs.pauseDuringMedia) {
            val poll = object : Runnable {
                override fun run() {
                    mediaPollRunnable = null
                    if (myGen != gen) return
                    mediaActivePolls = if (mediaPlaying()) mediaActivePolls + 1 else 0
                    if (mediaActivePolls >= 2) { enterMediaWait(); return }
                    mediaPollRunnable = this
                    main.postDelayed(this, 800L)
                }
            }
            mediaPollRunnable = poll
            main.postDelayed(poll, 800L)
        }

        val wd = Runnable {
            watchdogRunnable = null
            if (myGen == gen && JarvisState.phase.value == Phase.WAKE_LISTENING) {
                // A turn that never finished: recycle the recogniser and start over.
                s.reset()
                scheduleNextWake(0L)
            }
        }
        watchdogRunnable = wd
        main.postDelayed(wd, 22000L)
    }

    private fun onWakeError(code: Int) {
        wakeSession?.abort()
        when (code) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                JarvisState.setNotice("دسترسی میکروفون داده نشده؛ شنونده نمی‌تونه کار کنه.")
                active = false
                cancelCallbacks()
                setPhase(Phase.PAUSED)
            }
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
                if (JarvisState.prefs.offlineOnly && !offlineUnavailable) {
                    offlineUnavailable = true
                    JarvisState.setNotice("تشخیص گفتار آفلاین فارسی روی این گوشی نصب نیست؛ از حالت آنلاین استفاده می‌کنم.")
                    scheduleNextWake(200L)
                } else {
                    consecutiveErrors++
                    JarvisState.setNotice("سرویس تشخیص گفتار فارسی در دسترس نیست. زبان فارسی رو در تنظیمات گفتار گوگل دانلود کن.")
                    scheduleNextWake(backoff())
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
                scheduleNextWake(backoff())
            }
            SpeechRecognizer.ERROR_AUDIO -> {
                consecutiveErrors++
                JarvisState.setNotice("میکروفون در دسترس نیست؛ شاید برنامه دیگه‌ای ازش استفاده می‌کنه.")
                wakeSession?.reset()
                scheduleNextWake(backoff())
            }
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                wakeSession?.reset()
                scheduleNextWake(900L)
            }
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                // Silence or noise: the normal case in an always-on listener. Reuse the recogniser
                // and start the next turn almost immediately.
                if (consecutiveErrors > 0) JarvisState.setNotice(null)
                scheduleNextWake(220L)
            }
            SpeechRecognizer.ERROR_CLIENT -> {
                wakeSession?.reset()
                scheduleNextWake(450L)
            }
            else -> {
                consecutiveErrors++
                scheduleNextWake(backoff())
            }
        }
    }

    private fun backoff(): Long {
        val steps = longArrayOf(1000L, 2000L, 4000L, 8000L)
        return steps[(consecutiveErrors - 1).coerceIn(0, steps.size - 1)]
    }

    // ------------------------------------------------------------------ Gemini Live (AI mode)

    private fun beginLive() {
        if (!active) { setPhase(if (sleeping || pausedByUser) Phase.PAUSED else Phase.STOPPED); return }
        if (sleeping || pausedByUser) { setPhase(Phase.PAUSED); return }
        if (JarvisState.prefs.pauseDuringMedia && mediaPlaying()) { enterMediaWait(); return }
        if (!hasMicPermission()) {
            JarvisState.setNotice("دسترسی میکروفون داده نشده؛ شنونده نمی‌تونه کار کنه.")
            setPhase(Phase.PAUSED)
            return
        }
        cancelCallbacks()
        stopLive()
        wakeSession?.abort()
        releaseCmd()
        val prefs = JarvisState.prefs
        val key = LiveProtocol.sanitizeKey(prefs.geminiKey)
        if (key.isEmpty()) {
            aiDisabledThisRun = true
            JarvisState.setNotice("کلید Gemini ثبت نشده؛ با حالت کلاسیک ادامه می‌دم.")
            if (SpeechRecognizer.isRecognitionAvailable(this)) beginWake() else setPhase(Phase.PAUSED)
            return
        }
        setPhase(Phase.WAKE_LISTENING)
        JarvisState.setPartial("")
        val session = LiveSession(this, key, prefs.aiModel, prefs.aiVoice, liveListener, ::executeLiveCommand)
        live = session
        session.start()
    }

    private val liveListener = object : LiveSession.Listener {
        override fun onReady() {
            if (live == null) return
            liveFailures = 0
            JarvisState.setNotice(null)
            val ph = JarvisState.phase.value
            if (ph != Phase.SPEAKING && ph != Phase.PROCESSING) setPhase(Phase.WAKE_LISTENING)
        }

        override fun onUserText(text: String, addressed: Boolean) {
            if (live == null) return
            JarvisState.setPartial(text)
            if (addressed) {
                liveHeard = (liveHeard + text).takeLast(300)
                onWakeHeard()
                if (JarvisState.phase.value == Phase.WAKE_LISTENING) setPhase(Phase.COMMAND_LISTENING)
            }
        }

        override fun onAssistantText(text: String) {
            if (live == null) return
            liveAssistantText.append(text)
        }

        override fun onToolStart(command: String) {
            if (live == null) return
            liveToolReply = ""
            setPhase(Phase.PROCESSING)
            JarvisState.setPartial(command)
        }

        override fun onToolDone(command: String, reply: String, ok: Boolean) {
            if (live == null) return
            liveToolReply = reply
            record(command, reply, ok)
        }

        override fun onSpeaking(playing: Boolean) {
            if (live == null) return
            if (playing) {
                if (JarvisState.phase.value != Phase.PROCESSING) setPhase(Phase.SPEAKING)
            } else if (JarvisState.phase.value == Phase.SPEAKING) {
                setPhase(Phase.WAKE_LISTENING)
            }
        }

        override fun onTurnComplete() {
            if (live == null) return
            val reply = liveAssistantText.toString().trim()
            if (liveToolReply.isEmpty() && reply.isNotEmpty() && reply.any { it.isLetterOrDigit() }) {
                record(liveHeard, reply, true)
            }
            liveHeard = ""
            liveAssistantText = StringBuilder()
            liveToolReply = ""
            JarvisState.setPartial("")
            if (pendingSleep) {
                pendingSleep = false
                sleeping = true
                stopLive()
                if (active) { setPhase(Phase.PAUSED); updateNotification(Phase.PAUSED) }
                return
            }
            if (active && !sleeping && !pausedByUser) {
                if (JarvisState.phase.value != Phase.WAKE_LISTENING) setPhase(Phase.WAKE_LISTENING)
            }
        }

        override fun onError(code: String, detail: String) {
            if (live == null) return
            live = null
            onLiveEnded(code, detail)
        }

        override fun onClosed(code: Int) {
            if (live == null) return
            live = null
            liveHeard = ""
            liveAssistantText = StringBuilder()
            liveToolReply = ""
            // clean close (session time limit / goAway): reconnect quietly
            scheduleLiveReconnect(600L)
        }
    }

    /** Runs a model-requested command through the local engine and returns the reply for the model. */
    private fun executeLiveCommand(command: String, done: (ExecResult) -> Unit) {
        val clean = command.trim()
        if (clean.isEmpty()) { done(ExecResult(false, "دستور خالی بود؛ چیزی اجرا نشد.")); return }
        val prefs = JarvisState.prefs
        val plan = try {
            CommandEngine.parse(clean, prefs.customRules, prefs.webFallback)
        } catch (t: Throwable) { null }
        if (plan == null) {
            done(ExecResult(false, "این دستور رو نفهمیدم. از کاربر بخواه ساده‌تر و در یک جمله بگه، یا بگو «کمک» تا فهرست کارها رو بگی."))
            return
        }
        if (plan is Plan.Sleep) {
            pendingSleep = true
            done(ExecResult(true, "باشه، فعلاً گوش نمی‌دم."))
            return
        }
        scope.launch {
            val r = try {
                executor.execute(plan)
            } catch (t: Throwable) {
                ExecResult(false, "انجامش ندادم؛ یه خطایی پیش اومد.")
            }
            done(r)
        }
    }

    private fun backoffLive(): Long = if (liveFailures <= 1) 700L else 1800L

    private fun scheduleLiveReconnect(delay: Long) {
        cancelCallbacks()
        schedule(delay) {
            if (active && !sleeping && !pausedByUser) {
                if (aiWanted()) beginLive() else beginWake()
            }
        }
    }

    private fun onLiveEnded(code: String, detail: String) {
        val text = LiveProtocol.errorText(code)
        val fatal = code == "auth" || code == "quota" || code == "model" || code == "no-key" || code == "mic"
        if (fatal) {
            aiDisabledThisRun = true
            liveFailures = 0
            JarvisState.setNotice(text + " تا دوباره روشن کردن شنونده، حالت کلاسیک.")
            scheduleLiveReconnect(500L)
            return
        }
        liveFailures++
        if (liveFailures > 2) {
            aiDisabledThisRun = true
            liveFailures = 0
            JarvisState.setNotice(text + " به حالت کلاسیک برمی‌گردم.")
            scheduleLiveReconnect(500L)
            return
        }
        JarvisState.setNotice(text + " دوباره وصل می‌شم… (تلاش " + liveFailures + ")")
        scheduleLiveReconnect(backoffLive())
    }

    // ------------------------------------------------------------------ media wait

    private fun enterMediaWait() {
        cancelCallbacks()
        stopLive()
        wakeSession?.abort()
        mediaIdleChecks = 0
        if (!active) return
        setPhase(Phase.MEDIA_WAIT)
        scheduleMediaPoll()
    }

    private fun scheduleMediaPoll() {
        val r = Runnable {
            mediaRunnable = null
            if (!active || sleeping || pausedByUser) { if (active) setPhase(Phase.PAUSED); return@Runnable }
            if (JarvisState.prefs.pauseDuringMedia && mediaPlaying()) {
                mediaIdleChecks = 0
            } else if (mediaIdleChecks < 1) {
                mediaIdleChecks++
            }
            if (mediaIdleChecks >= 2) beginWake() else scheduleMediaPoll()
        }
        mediaRunnable = r
        main.postDelayed(r, 1500L)
    }

    // ------------------------------------------------------------------ bring the app to the front

    /** Shows the assistant screen over whatever is open when the wake word is heard. */
    private fun onWakeHeard() {
        if (!JarvisState.prefs.showOnWake) return
        if (OverlayHelper.inForeground) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastShowAt < 2500L) return
        lastShowAt = now
        if (!OverlayHelper.canDrawOverlays(this)) {
            JarvisState.setNotice("برای اینکه با گفتن «جارویس» صفحه برنامه روی گوشی ظاهر بشه، اجازه «نمایش روی برنامه‌های دیگه» رو بده.")
            return
        }
        val i = Intent(this, MainActivity::class.java).apply {
            action = MainActivity.ACTION_SHOW_ON_WAKE
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        try { OverlayHelper.launch(this, i, null) } catch (t: Throwable) {}
    }

    // ------------------------------------------------------------------ command session

    private fun beginCommand(attempt: Int) {
        if (!active || sleeping || pausedByUser) { setPhase(Phase.PAUSED); return }
        if (JarvisState.prefs.pauseDuringMedia && mediaPlaying()) { enterMediaWait(); return }
        cancelCallbacks()
        wakeSession?.abort()
        releaseCmd()
        val myGen = gen
        val s = RecognizerSession(this)
        cmdSession = s
        commandAttempts = attempt
        setPhase(Phase.COMMAND_LISTENING)
        JarvisState.setPartial("")

        s.onPartial = cmdPartial@{ text ->
            if (myGen != gen) return@cmdPartial
            JarvisState.setPartial(text)
        }
        s.onFinal = cmdFinal@{ text ->
            if (myGen != gen) return@cmdFinal
            var clean = text.trim()
            val hit = Commands.findWake(clean, wakeAliases())
            if (hit.found) clean = hit.rest.trim()
            cancelCallbacks()
            releaseCmd()
            if (clean.isBlank()) {
                if (attempt < 1 && active && !sleeping && !pausedByUser) {
                    schedule(180L) { if (active) beginCommand(attempt + 1) }
                } else {
                    handleCommand("")
                }
            } else {
                handleCommand(clean)
            }
        }
        s.onError = { code -> if (myGen == gen) onCommandError(code, attempt) }
        s.onRms = { rms -> JarvisState.setRms(rms) }
        s.listen(
            wakeLanguage(), effectiveOffline(),
            completeSilenceMs = RecognizerSession.TUNING_COMMAND_COMPLETE,
            possiblySilenceMs = RecognizerSession.TUNING_COMMAND_POSSIBLY
        )

        val wd = Runnable {
            watchdogRunnable = null
            if (myGen == gen && JarvisState.phase.value == Phase.COMMAND_LISTENING) {
                cancelCallbacks()
                releaseCmd()
                handleCommand("")   // nothing was said → polite "نشنیدم" and back to wake
            }
        }
        watchdogRunnable = wd
        main.postDelayed(wd, 9000L)
    }

    private fun onCommandError(code: Int, attempt: Int) {
        cancelCallbacks()
        releaseCmd()
        when (code) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT, SpeechRecognizer.ERROR_CLIENT -> {
                // silence: try once more to catch the command before giving up
                if (attempt < 1) schedule(180L) { if (active) beginCommand(attempt + 1) }
                else handleCommand("")
            }
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> onWakeError(code)
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> schedule(800L) { if (active) beginCommand(attempt) }
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> {
                JarvisState.setNotice("سرویس تشخیص گفتار در دسترس نیست؛ دوباره تلاش می‌کنم.")
                scheduleNextWake(backoff())
            }
            SpeechRecognizer.ERROR_AUDIO -> {
                consecutiveErrors++
                scheduleNextWake(backoff())
            }
            else -> if (attempt < 1) schedule(300L) { if (active) beginCommand(attempt + 1) } else handleCommand("")
        }
    }

    // ------------------------------------------------------------------ command execution & speech

    private fun handleCommand(text: String) {
        cancelCallbacks()
        stopLive()
        wakeSession?.abort()
        releaseCmd()
        val clean = text.trim()
        if (clean.isEmpty()) {
            record("", "چیزی نشنیدم.", false)
            speakReply("چیزی نشنیدم. یه بار دیگه بگو.", after = { beginWake() })
            return
        }
        setPhase(Phase.PROCESSING)
        val job = scope.launch {
            val prefs = JarvisState.prefs
            val plan = try {
                CommandEngine.parse(clean, prefs.customRules, prefs.webFallback)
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
                    main.postDelayed({ if (speakingToken == token && active) after() }, 280L)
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
        stopLive()
        wakeSession?.abort()
        releaseCmd()
        tts?.stop()
        speakingToken++
        JarvisState.setPartial("")
        setPhase(Phase.PAUSED)
    }

    private fun resumeFromPause() {
        sleeping = false
        pausedByUser = false
        if (hasMicPermission() && (aiWanted() || SpeechRecognizer.isRecognitionAvailable(this))) {
            active = true
            JarvisState.setNotice(null)
            ensureTts()
            consecutiveErrors = 0
            liveFailures = 0
            beginWake()
        } else {
            setPhase(Phase.PAUSED)
        }
    }

    private fun stopEverything() {
        active = false
        cancelCallbacks()
        stopLive()
        wakeSession?.release()
        wakeSession = null
        releaseCmd()
        tts?.stop()
        speakingToken++
        JarvisState.prefs.wakeEnabled = false
        JarvisState.setPartial("")
        updateNotification(Phase.PAUSED, final = true)
        stopForegroundCompat()
        notifiedPhase = null
        stopSelf()
    }

    private fun setPhase(p: Phase) {
        JarvisState.setPhase(p)
        if (foregroundStarted && p != Phase.STOPPED && notifiedPhase != p) {
            notifiedPhase = p
            updateNotification(p)
        }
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
        val listening = phase != Phase.PAUSED && phase != Phase.STOPPED && phase != Phase.IDLE
        val text = when (phase) {
            Phase.WAKE_LISTENING -> "گوش می‌دم؛ بگو «جارویس»"
            Phase.COMMAND_LISTENING -> "بگو چی لازم داری…"
            Phase.PROCESSING -> "دارم انجام می‌دم…"
            Phase.SPEAKING -> "دارم جواب می‌دم…"
            Phase.MEDIA_WAIT -> "موسیقی در حال پخشه؛ بعد از تموم شدن ادامه می‌دم"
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
