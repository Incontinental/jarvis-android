package ir.jarvis.assistant.core

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Runs listening turns of the system speech recogniser (with partial results).
 *
 * The same [SpeechRecognizer] instance is reused across turns of a wake loop so the microphone
 * session is not torn down and recreated for every silence timeout. That avoids the classic
 * "restart storm" (microphone indicator and audio focus flickering several times per minute).
 * A turn reports exactly one terminal event (onFinal or onError); aborted/cancelled turns stay
 * silent even if the system delivers late callbacks for them.
 */
class RecognizerSession(private val context: Context) {

    var onPartial: ((String) -> Unit)? = null
    var onFinal: ((String) -> Unit)? = null
    var onError: ((Int) -> Unit)? = null
    var onRms: ((Float) -> Unit)? = null

    private var recognizer: SpeechRecognizer? = null
    private var finished = true
    private var turn = 0

    private fun makeListener(myTurn: Int) = object : android.speech.RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) { if (myTurn == turn && !finished) onRms?.invoke(rmsdB) }
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onError(error: Int) {
            if (finished || myTurn != turn) return
            finished = true
            onError?.invoke(error)
        }

        override fun onResults(results: Bundle?) {
            if (finished || myTurn != turn) return
            finished = true
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            onFinal?.invoke(text)
        }

        override fun onPartialResults(partialResults: Bundle?) {
            if (finished || myTurn != turn) return
            val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            if (text.isNotEmpty()) onPartial?.invoke(text)
        }
    }

    /**
     * Starts a listening turn, reusing the existing recogniser when possible. Pass [reset] first
     * (or when the recogniser misbehaves) to force a fresh instance.
     *
     * [completeSilenceMs] and [possiblySilenceMs] are the (best effort) extra time the recogniser
     * waits after speech before it ends the turn; longer windows mean fewer restarts.
     */
    fun listen(
        language: String,
        offline: Boolean,
        completeSilenceMs: Long = 0L,
        possiblySilenceMs: Long = 0L
    ) {
        abort()
        val r = try {
            recognizer ?: SpeechRecognizer.createSpeechRecognizer(context).also { recognizer = it }
        } catch (t: Throwable) {
            finished = true
            onError?.invoke(SpeechRecognizer.ERROR_CLIENT)
            return
        }
        val myTurn = ++turn
        finished = false
        try {
            r.setRecognitionListener(makeListener(myTurn))
        } catch (t: Throwable) {
            finished = true
            onError?.invoke(SpeechRecognizer.ERROR_CLIENT)
            return
        }
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            if (offline) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            if (completeSilenceMs > 0) putExtra(EXTRA_COMPLETE_SILENCE, completeSilenceMs)
            if (possiblySilenceMs > 0) putExtra(EXTRA_POSSIBLY_COMPLETE_SILENCE, possiblySilenceMs)
        }
        try {
            r.startListening(intent)
        } catch (t: Throwable) {
            if (!finished) {
                finished = true
                onError?.invoke(SpeechRecognizer.ERROR_CLIENT)
            }
        }
    }

    val isListening: Boolean get() = !finished && recognizer != null

    /** Stops this turn silently; no callbacks fire for it afterwards. The recogniser is kept. */
    fun abort() {
        finished = true
        turn++
        val r = recognizer ?: return
        try { r.cancel() } catch (t: Throwable) {}
    }

    /** Aborts the turn and destroys the recogniser; the next turn creates a fresh one. */
    fun reset() {
        abort()
        val r = recognizer
        recognizer = null
        if (r != null) {
            try { r.destroy() } catch (t: Throwable) {}
        }
    }

    /** Aborts the turn and destroys the recogniser; the session cannot be used afterwards. */
    fun release() = reset()

    companion object {
        const val TUNING_WAKE_COMPLETE = 2200L
        const val TUNING_WAKE_POSSIBLY = 1300L
        const val TUNING_COMMAND_COMPLETE = 1400L
        const val TUNING_COMMAND_POSSIBLY = 900L

        private const val EXTRA_COMPLETE_SILENCE = "android.speech.extras.SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS"
        private const val EXTRA_POSSIBLY_COMPLETE_SILENCE = "android.speech.extras.SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS"
    }
}
