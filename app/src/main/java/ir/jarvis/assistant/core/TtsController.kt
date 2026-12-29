package ir.jarvis.assistant.core

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** Offline/online Persian speech output through the system TextToSpeech engine. */
class TtsController(context: Context) {

    private var tts: TextToSpeech? = null
    private val appCtx = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())

    @Volatile var ready = false
        private set
    @Volatile var hasPersian = false
        private set
    @Volatile var lastError: String? = null
        private set

    private var pending: String? = null
    private var onDone: (() -> Unit)? = null

    fun init(onReady: (() -> Unit)? = null) {
        if (tts != null) { onReady?.invoke(); return }
        tts = TextToSpeech(appCtx) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val engine = tts ?: return@TextToSpeech
                val res = try { engine.setLanguage(Locale("fa", "IR")) } catch (t: Throwable) { TextToSpeech.LANG_NOT_SUPPORTED }
                hasPersian = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
                if (!hasPersian) {
                    engine.setLanguage(Locale.getDefault())
                    lastError = "صدای فارسی روی این گوشی نصب نیست؛ از زبان پیش‌فرض استفاده می‌شود."
                }
                engine.setSpeechRate(1.02f)
                engine.setPitch(1.0f)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { finish() }
                    @Deprecated("legacy")
                    override fun onError(utteranceId: String?) { finish() }
                    override fun onError(utteranceId: String?, errorCode: Int) { finish() }
                })
                ready = true
                pending?.let { speak(it, onDone) }
                pending = null
                onReady?.invoke()
            } else {
                ready = false
                lastError = "موتور گفتار گوشی در دسترس نیست."
                onReady?.invoke()
            }
        }
    }

    private fun finish() {
        val cb = onDone
        onDone = null
        handler.post { cb?.invoke() }
    }

    fun speak(text: String, done: (() -> Unit)? = null) {
        if (text.isBlank()) { done?.invoke(); return }
        val engine = tts
        if (engine == null) {
            init { speak(text, done) }
            return
        }
        if (!ready) { done?.invoke(); return }
        onDone = done
        try {
            engine.stop()
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis-" + System.nanoTime())
        } catch (t: Throwable) {
            finish()
        }
    }

    fun stop() {
        try { tts?.stop() } catch (t: Throwable) {}
        onDone = null
    }

    fun shutdown() {
        try { tts?.stop(); tts?.shutdown() } catch (t: Throwable) {}
        tts = null
        ready = false
    }
}
