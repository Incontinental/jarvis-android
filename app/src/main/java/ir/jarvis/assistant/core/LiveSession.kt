package ir.jarvis.assistant.core

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.sqrt

/**
 * One Gemini Live session on the phone: opens the upstream WebSocket, streams microphone audio
 * (16 kHz PCM, manual VAD), plays the model's 24 kHz PCM answer and runs run_command calls through
 * the local command engine.
 *
 * The wake-word gate mirrors the PC bridge: model output (audio, text, tool calls) is held for a
 * moment until the user's transcript shows «جارویس»; otherwise it is dropped and tool calls are
 * refused silently. All gate state is touched on the main thread only.
 */
class LiveSession(
    context: Context,
    private val key: String,
    private val model: String,
    private val voice: String,
    private val listener: Listener,
    private val onToolExecute: (String, (ExecResult) -> Unit) -> Unit
) {
    interface Listener {
        fun onReady()
        fun onUserText(text: String, addressed: Boolean)
        fun onAssistantText(text: String)
        fun onToolStart(command: String)
        fun onToolDone(command: String, reply: String, ok: Boolean)
        /** true when the model's voice started playing, false when the phone went quiet again. */
        fun onSpeaking(playing: Boolean)
        fun onTurnComplete()
        fun onError(code: String, detail: String)
        /** Clean close from the server side (the service should reconnect). */
        fun onClosed(code: Int)
    }

    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())

    @Volatile private var stopped = false
    private var ws: WebSocketClient? = null
    private var wsThread: Thread? = null
    private var micThread: Thread? = null
    private var playThread: Thread? = null

    @Volatile private var ready = false
    @Volatile private var speakUntil = 0L
    @Volatile private var playingNotified = false

    // audio playback queue (24 kHz PCM16 mono)
    private val audioQueue = LinkedBlockingQueue<ByteArray>()
    private val playGen = AtomicInteger(0)
    private var track: AudioTrack? = null
    private val sentinel = ByteArray(0)

    // wake gate (main thread only)
    private val turnUser = StringBuilder()
    private var turnState = 0 // 0 = unknown, 1 = addressed, 2 = ignored
    private val held = ArrayList<() -> Unit>()
    private var holdPosted = false
    private val holdRunnable = Runnable { holdPosted = false; settleDecision() }

    // tool/turn bookkeeping (main thread only)
    private var pendingTools = 0
    private var awaitingOutput = false
    private var sawOutput = false

    val isReady: Boolean get() = ready && !stopped

    fun start() {
        val client = WebSocketClient(
            LiveProtocol.WS_HOST, LiveProtocol.WS_PORT,
            LiveProtocol.WS_PATH + "?key=" + key,
            wsListener
        )
        ws = client
        wsThread = Thread({ client.connect(15000) }, "jarvis-live-ws").also { it.isDaemon = true; it.start() }
    }

    /** Client-initiated stop; no listener callbacks after this. */
    fun stop() {
        if (stopped) return
        stopped = true
        releaseAll()
    }

    private fun releaseAll() {
        main.removeCallbacks(holdRunnable)
        holdPosted = false
        held.clear()
        audioQueue.clear()
        audioQueue.offer(sentinel)
        try { ws?.close(1000) } catch (t: Throwable) {}
        try { micThread?.interrupt() } catch (t: Throwable) {}
        try { wsThread?.interrupt() } catch (t: Throwable) {}
    }

    // ------------------------------------------------------------------ upstream socket

    private val wsListener = object : WebSocketClient.Listener {
        override fun onOpen() {
            val setup = LiveProtocol.buildSetup(model, voice).toString()
            ws?.sendText(setup)
        }

        override fun onMessage(text: String) {
            main.post { if (!stopped) handleServerMessage(text) }
        }

        override fun onClosed(code: Int, reason: String) {
            main.post {
                if (stopped) return@post
                stopped = true
                releaseAll()
                listener.onClosed(code)
            }
        }

        override fun onFailure(error: Throwable) {
            val msg = error.message ?: "network"
            val m = Regex("HTTP (\\d{3})").find(msg)
            val code = m?.groupValues?.get(1)?.toIntOrNull()
            val cls = when {
                code == 429 -> "quota"
                code == 404 -> "model"
                code == 400 || code == 401 || code == 403 -> "auth"
                code != null -> "api"
                else -> "network"
            }
            main.post { fail(cls, msg) }
        }
    }

    private fun fail(code: String, detail: String) {
        if (stopped) return
        stopped = true
        releaseAll()
        listener.onError(code, detail)
    }

    private fun send(json: JSONObject): Boolean = ws?.sendText(json.toString()) ?: false

    // ------------------------------------------------------------------ wake gate

    private fun resetTurn() {
        turnUser.setLength(0)
        turnState = 0
        main.removeCallbacks(holdRunnable)
        holdPosted = false
        held.clear()
    }

    private fun settleDecision() {
        if (turnState != 0) return
        turnState = if (LiveProtocol.wakeAddressed(turnUser.toString())) 1 else 2
        flushHeld()
    }

    private fun flushHeld() {
        main.removeCallbacks(holdRunnable)
        holdPosted = false
        val list = ArrayList(held)
        held.clear()
        for (fn in list) {
            try { fn() } catch (t: Throwable) {}
        }
    }

    private fun holdOrRun(fn: () -> Unit) {
        if (turnState != 0) { fn(); return }
        held.add(fn)
        if (!holdPosted) {
            holdPosted = true
            main.postDelayed(holdRunnable, LiveProtocol.WAKE_HOLD_MS)
        }
    }

    // ------------------------------------------------------------------ server messages (main thread)

    private fun handleServerMessage(text: String) {
        val obj = try { JSONObject(text) } catch (t: Throwable) { return }
        if (obj.has("setupComplete")) {
            ready = true
            listener.onReady()
            startAudio()
            return
        }
        obj.optJSONObject("serverContent")?.let { handleServerContent(it) }
        obj.optJSONObject("toolCall")?.let { handleToolCall(it) }
        obj.optJSONObject("error")?.let { err ->
            val code = err.optInt("code", 0)
            val status = err.optString("status", "")
            val message = err.optString("message", "")
            fail(LiveProtocol.classifyError(code, status, message), status)
            return
        }
        if (obj.has("goAway")) {
            // The server will close soon; reconnect through the normal closed path.
            try { ws?.close(1000) } catch (t: Throwable) {}
            if (!stopped) {
                stopped = true
                releaseAll()
                listener.onClosed(1000)
            }
        }
    }

    private fun handleServerContent(sc: JSONObject) {
        val ut = sc.optJSONObject("inputTranscription")?.optString("text").orEmpty()
        if (ut.isNotEmpty()) {
            turnUser.append(ut)
            val addressed = turnState == 1 || LiveProtocol.wakeAddressed(turnUser.toString())
            listener.onUserText(ut, addressed)
            if (turnState == 0 && addressed) {
                turnState = 1
                flushHeld()
            }
        }
        if (sc.optBoolean("interrupted", false)) {
            dropPlayback()
        }

        data class Out(val audio: ByteArray?, val text: String?)
        val outs = ArrayList<Out>()
        val parts = sc.optJSONObject("modelTurn")?.optJSONArray("parts")
        if (parts != null) {
            for (i in 0 until parts.length()) {
                val p = parts.optJSONObject(i) ?: continue
                val inline = p.optJSONObject("inlineData")
                val data = inline?.optString("data").orEmpty()
                if (data.isNotEmpty()) {
                    val bytes = try { Base64.decode(data, Base64.DEFAULT) } catch (t: Throwable) { null }
                    if (bytes != null && bytes.isNotEmpty()) outs.add(Out(bytes, null))
                } else {
                    val t = p.optString("text", "")
                    if (t.isNotEmpty()) outs.add(Out(null, t))
                }
            }
        }
        val outText = sc.optJSONObject("outputTranscription")?.optString("text").orEmpty()
        val hasOut = outs.isNotEmpty() || outText.isNotEmpty()
        val turnComplete = sc.optBoolean("turnComplete", false)
        if (!hasOut && !turnComplete) return

        holdOrRun {
            if (hasOut && turnState == 1) {
                sawOutput = true
                for (o in outs) {
                    if (o.audio != null) queueAudio(o.audio) else if (o.text != null) listener.onAssistantText(o.text)
                }
                if (outText.isNotEmpty()) listener.onAssistantText(outText)
            }
            if (turnComplete) {
                if (pendingTools > 0) return@holdOrRun
                if (awaitingOutput) {
                    if (!sawOutput) return@holdOrRun
                    awaitingOutput = false
                }
                listener.onTurnComplete()
                resetTurn()
            }
        }
    }

    private fun handleToolCall(tc: JSONObject) {
        val arr = tc.optJSONArray("functionCalls") ?: return
        val calls = ArrayList<Triple<String, String, String>>()
        for (i in 0 until arr.length()) {
            val c = arr.optJSONObject(i) ?: continue
            val args = c.optJSONObject("args")
            calls.add(Triple(c.optString("id", ""), c.optString("name", "unknown"), args?.optString("command", "").orEmpty()))
        }
        if (calls.isEmpty()) return
        holdOrRun {
            if (turnState != 1) {
                refuseSilently(calls)
                return@holdOrRun
            }
            pendingTools += calls.size
            val results = arrayOfNulls<JSONObject>(calls.size)
            var remaining = calls.size
            fun complete() {
                remaining--
                pendingTools--
                if (pendingTools < 0) pendingTools = 0
                if (remaining > 0 || stopped) return
                val responses = JSONArray()
                for (r in results) if (r != null) responses.put(r)
                sawOutput = false
                awaitingOutput = true
                send(JSONObject().put("toolResponse", JSONObject().put("functionResponses", responses)))
            }
            for ((index, call) in calls.withIndex()) {
                val (id, name, command) = call
                if (name != "run_command") {
                    results[index] = toolResponse(id, name, "این تابع تعریف نشده؛ فقط run_command در دسترسه.")
                    complete()
                    continue
                }
                listener.onToolStart(command)
                var finished = false
                try {
                    onToolExecute(command) { r ->
                        if (finished) return@onToolExecute
                        finished = true
                        main.post {
                            if (stopped) return@post
                            listener.onToolDone(command, r.reply, r.ok)
                            results[index] = toolResponse(id, name, r.reply)
                            complete()
                        }
                    }
                } catch (t: Throwable) {
                    if (!finished) {
                        finished = true
                        results[index] = toolResponse(id, name, "انجامش ندادم؛ یه خطایی پیش اومد.")
                        complete()
                    }
                }
            }
        }
    }

    private fun toolResponse(id: String, name: String, result: String): JSONObject =
        JSONObject().put("id", id).put("name", name).put("response", JSONObject().put("result", result))

    private fun refuseSilently(calls: List<Triple<String, String, String>>) {
        val responses = JSONArray()
        for ((id, name, _) in calls) responses.put(toolResponse(id, name, LiveProtocol.REFUSAL_TEXT))
        // no awaitingOutput here: the ignored turn should close with the next turnComplete
        send(JSONObject().put("toolResponse", JSONObject().put("functionResponses", responses)))
    }

    // ------------------------------------------------------------------ audio in (microphone)

    @SuppressLint("MissingPermission")
    private fun startAudio() {
        if (stopped || micThread != null) return
        val t = Thread({ micLoop() }, "jarvis-live-mic")
        t.isDaemon = true
        micThread = t
        t.start()
        val p = Thread({ playLoop() }, "jarvis-live-play")
        p.isDaemon = true
        playThread = p
        p.start()
    }

    private fun sendAudioFrame(pcm: ByteArray) {
        val b64 = Base64.encodeToString(pcm, Base64.NO_WRAP)
        send(
            JSONObject().put(
                "realtimeInput",
                JSONObject().put(
                    "audio", JSONObject()
                        .put("data", b64)
                        .put("mimeType", "audio/pcm;rate=" + LiveProtocol.AUDIO_RATE_IN)
                )
            )
        )
    }

    private fun sendActivityStart() { send(JSONObject().put("realtimeInput", JSONObject().put("activityStart", JSONObject()))) }
    private fun sendActivityEnd() { send(JSONObject().put("realtimeInput", JSONObject().put("activityEnd", JSONObject()))) }

    private fun micLoop() {
        val frameSamples = 1024 // 64 ms at 16 kHz, same as the PC client
        val frameBytes = frameSamples * 2
        var rec: AudioRecord? = null
        try {
            val minBuf = AudioRecord.getMinBufferSize(
                LiveProtocol.AUDIO_RATE_IN, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
            )
            val bufSize = maxOf(minBuf, frameBytes * 4)
            val fmt = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(LiveProtocol.AUDIO_RATE_IN)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .build()
            rec = AudioRecord.Builder()
                .setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(bufSize)
                .build()
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                main.post { fail("mic", "AudioRecord init failed") }
                return
            }
            rec.startRecording()
            val buf = ShortArray(frameSamples)
            val out = ByteArray(frameBytes)
            var noise = 0.01f
            val preRoll = ArrayDeque<ByteArray>()
            var inSpeech = false
            var startCount = 0
            var quiet = 0

            while (!stopped && !Thread.currentThread().isInterrupted) {
                val n = rec.read(buf, 0, frameSamples)
                if (n <= 0) { if (n < 0) break else continue }
                // Do not feed the model's own voice back into the microphone stream.
                if (SystemClock.elapsedRealtime() < speakUntil) {
                    if (inSpeech) { inSpeech = false; sendActivityEnd(); preRoll.clear() }
                    startCount = 0; quiet = 0
                    continue
                }
                var sum = 0.0
                for (i in 0 until n) {
                    val s = buf[i].toInt()
                    sum += (s * s).toDouble()
                    out[i * 2] = (s and 0xff).toByte()
                    out[i * 2 + 1] = ((s shr 8) and 0xff).toByte()
                }
                val rms = (sqrt(sum / n) / 32768.0).toFloat()
                JarvisState.setRms(rms)
                val speechThresh = minOf(0.06f, maxOf(0.011f, noise * 2.6f))
                val above = rms > speechThresh
                val chunk = out.copyOf(n * 2)
                if (!inSpeech) {
                    if (rms < speechThresh) noise = noise * 0.97f + rms * 0.03f
                    preRoll.addLast(chunk)
                    if (preRoll.size > 3) preRoll.removeFirst()
                    if (above) {
                        startCount++
                        if (startCount >= 2) {
                            inSpeech = true
                            quiet = 0
                            startCount = 0
                            main.post { if (!stopped) resetTurn() }
                            sendActivityStart()
                            while (preRoll.isNotEmpty()) sendAudioFrame(preRoll.removeFirst())
                        }
                    } else startCount = 0
                } else {
                    sendAudioFrame(chunk)
                    if (!above) {
                        quiet++
                        if (quiet >= 11) {
                            inSpeech = false
                            quiet = 0
                            preRoll.clear()
                            sendActivityEnd()
                        }
                    } else quiet = 0
                }
            }
        } catch (t: Throwable) {
            main.post { fail("mic", t.message ?: "mic") }
        } finally {
            try { rec?.stop() } catch (t: Throwable) {}
            try { rec?.release() } catch (t: Throwable) {}
        }
    }

    // ------------------------------------------------------------------ audio out (speaker)

    private fun queueAudio(pcm: ByteArray) {
        if (stopped || pcm.isEmpty()) return
        audioQueue.offer(pcm)
        if (!playingNotified) {
            playingNotified = true
            listener.onSpeaking(true)
        }
    }

    private fun dropPlayback() {
        playGen.incrementAndGet()
        audioQueue.clear()
        try {
            val t = track
            if (t != null) {
                t.pause(); t.flush(); t.play()
            }
        } catch (x: Throwable) {}
        speakUntil = 0L
        if (playingNotified) {
            playingNotified = false
            listener.onSpeaking(false)
        }
    }

    private fun playLoop() {
        var tr: AudioTrack? = null
        try {
            val minBuf = AudioTrack.getMinBufferSize(
                LiveProtocol.AUDIO_RATE_OUT, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT
            )
            val fmt = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(LiveProtocol.AUDIO_RATE_OUT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build()
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            val t = AudioTrack.Builder()
                .setAudioAttributes(attrs)
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(maxOf(minBuf, 24000))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            if (t.state != AudioTrack.STATE_INITIALIZED) {
                main.post { fail("api", "AudioTrack init failed") }
                return
            }
            tr = t
            track = t
            t.play()
            while (!stopped) {
                val chunk = audioQueue.take()
                if (chunk === sentinel) break
                if (chunk.isEmpty()) continue
                val ms = chunk.size / 48 + 90 // 24 kHz * 2 bytes = 48 bytes per ms
                speakUntil = SystemClock.elapsedRealtime() + ms
                var off = 0
                while (off < chunk.size && !stopped) {
                    val w = t.write(chunk, off, chunk.size - off)
                    if (w <= 0) break
                    off += w
                }
                if (audioQueue.isEmpty() && SystemClock.elapsedRealtime() >= speakUntil) {
                    if (playingNotified) {
                        playingNotified = false
                        main.post { if (audioQueue.isEmpty() && SystemClock.elapsedRealtime() >= speakUntil) listener.onSpeaking(false) }
                    }
                }
            }
        } catch (t: Throwable) {
            if (!stopped && t !is InterruptedException) main.post { fail("api", t.message ?: "audio") }
        } finally {
            try { tr?.stop() } catch (t: Throwable) {}
            try { tr?.release() } catch (t: Throwable) {}
            track = null
        }
    }
}
