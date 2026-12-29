package ir.jarvis.assistant.core

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * One listening turn of the system speech recogniser with partial results.
 * Every callback is delivered on the main thread. A session reports exactly one terminal event
 * (onFinal or onError) unless it is cancelled.
 */
class RecognizerSession(private val context: Context) {

    var onPartial: ((String) -> Unit)? = null
    var onFinal: ((String) -> Unit)? = null
    var onError: ((Int) -> Unit)? = null
    var onRms: ((Float) -> Unit)? = null

    private var recognizer: SpeechRecognizer? = null
    private var finished = false
    private var listening = false

    val isListening: Boolean get() = listening

    fun start(language: String, offline: Boolean) {
        destroy()
        finished = false
        val r = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        r.setRecognitionListener(object : android.speech.RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) { listening = true }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) { onRms?.invoke(rmsdB) }
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onError(error: Int) {
                if (finished) return
                finished = true
                listening = false
                onError?.invoke(error)
            }

            override fun onResults(results: Bundle?) {
                if (finished) return
                finished = true
                listening = false
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                onFinal?.invoke(text)
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (finished) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                if (text.isNotEmpty()) onPartial?.invoke(text)
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            if (offline) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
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

    /** Stops this turn silently; no callbacks fire after this. */
    fun cancel() {
        finished = true
        listening = false
        val r = recognizer
        recognizer = null
        if (r != null) {
            try { r.cancel() } catch (t: Throwable) {}
            try { r.destroy() } catch (t: Throwable) {}
        }
    }

    private fun destroy() = cancel()
}
