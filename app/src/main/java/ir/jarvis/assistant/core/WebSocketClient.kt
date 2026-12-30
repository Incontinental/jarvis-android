package ir.jarvis.assistant.core

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Minimal RFC 6455 WebSocket client (JVM sockets + TLS, no third-party libraries) used to talk to
 * the Gemini Live API directly from the phone. Client frames are masked; server frames may be
 * fragmented and are reassembled; pings are answered with pongs.
 *
 * Call [connect] on a background thread (it blocks during the TLS + HTTP upgrade handshake and
 * then reads frames on the calling thread until the socket closes).
 */
class WebSocketClient(
    private val host: String,
    private val port: Int,
    private val pathWithQuery: String,
    private val listener: Listener
) {
    interface Listener {
        fun onOpen()
        fun onMessage(text: String)
        /** The server closed the connection (or the stream ended) on its own. */
        fun onClosed(code: Int, reason: String)
        /** Connect/handshake/read failed before the server closed cleanly. */
        fun onFailure(error: Throwable)
    }

    private var socket: SSLSocket? = null
    private var input: InputStream? = null
    private var output: OutputStream? = null
    private val writeLock = Any()
    private val random = SecureRandom()

    @Volatile private var opened = false
    @Volatile private var stopped = false
    private val closedNotified = AtomicBoolean(false)

    val isOpen: Boolean get() = opened && !stopped

    /** Blocks: TLS handshake, HTTP upgrade, then the frame read loop. */
    fun connect(timeoutMs: Int = 15000) {
        try {
            val raw = SSLSocketFactory.getDefault().createSocket() as SSLSocket
            raw.connect(InetSocketAddress(host, port), timeoutMs)
            raw.soTimeout = timeoutMs
            raw.startHandshake()
            socket = raw
            input = raw.inputStream
            output = raw.outputStream

            val keyBytes = ByteArray(16)
            random.nextBytes(keyBytes)
            val key = Base64.getEncoder().encodeToString(keyBytes)
            val req = "GET " + pathWithQuery + " HTTP/1.1\r\n" +
                "Host: " + host + "\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Key: " + key + "\r\n" +
                "Sec-WebSocket-Version: 13\r\n\r\n"
            val out = output!!
            out.write(req.toByteArray(Charsets.UTF_8))
            out.flush()

            val head = readHttpHead(input!!)
            val statusLine = head.substringBefore("\r\n")
            val code = Regex("^HTTP/\\d\\.\\d\\s+(\\d{3})").find(statusLine)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            if (code != 101) {
                try { raw.close() } catch (t: Throwable) {}
                stopped = true
                listener.onFailure(IOException("HTTP " + code))
                return
            }
            val headers = HashMap<String, String>()
            head.split("\r\n").drop(1).forEach { line ->
                val i = line.indexOf(':')
                if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
            }
            val expected = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).toByteArray(Charsets.UTF_8))
            )
            if (headers["sec-websocket-accept"] != expected) {
                try { raw.close() } catch (t: Throwable) {}
                stopped = true
                listener.onFailure(IOException("bad handshake"))
                return
            }
            raw.soTimeout = 0
            opened = true
            listener.onOpen()
            readLoop(input!!)
        } catch (t: Throwable) {
            if (!stopped) {
                stopped = true
                listener.onFailure(t)
            }
        } finally {
            closeSocketQuietly()
        }
    }

    private fun readHttpHead(ins: InputStream): String {
        val buf = ByteArrayOutputStream()
        var state = 0
        while (buf.size() < 16384) {
            val b = ins.read()
            if (b < 0) throw IOException("EOF during handshake")
            buf.write(b)
            state = when {
                state == 0 && b == '\r'.code -> 1
                state == 1 && b == '\n'.code -> 2
                state == 2 && b == '\r'.code -> 3
                state == 3 && b == '\n'.code -> 4
                b == '\r'.code -> 1
                else -> 0
            }
            if (state == 4) return String(buf.toByteArray(), Charsets.ISO_8859_1)
        }
        throw IOException("handshake too large")
    }

    private fun readLoop(ins: InputStream) {
        val frag = ByteArrayOutputStream()
        try {
            while (!stopped) {
                val b0 = ins.read()
                if (b0 < 0) break
                val b1 = ins.read()
                if (b1 < 0) break
                val fin = (b0 and 0x80) != 0
                val opcode = b0 and 0x0f
                val masked = (b1 and 0x80) != 0
                var len = (b1 and 0x7f).toLong()
                if (len == 126L) {
                    val hi = ins.read(); val lo = ins.read()
                    if (lo < 0) break
                    len = (((hi and 0xff) shl 8) or (lo and 0xff)).toLong()
                } else if (len == 127L) {
                    len = 0
                    for (i in 0 until 8) {
                        val x = ins.read()
                        if (x < 0) throw IOException("EOF")
                        len = (len shl 8) or (x and 0xff).toLong()
                    }
                }
                if (len < 0 || len > MAX_FRAME) throw IOException("frame too large")
                val mask = if (masked) readN(ins, 4) else null
                val payload = readN(ins, len.toInt())
                if (mask != null) for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
                when (opcode) {
                    0x1, 0x2, 0x0 -> {
                        if (frag.size() + payload.size > MAX_MESSAGE) throw IOException("message too large")
                        frag.write(payload)
                        if (fin) {
                            val text = String(frag.toByteArray(), Charsets.UTF_8)
                            frag.reset()
                            if (!stopped) listener.onMessage(text)
                        }
                    }
                    0x9 -> sendFrame(0xA, payload)
                    0xA -> {}
                    0x8 -> {
                        val code = if (payload.size >= 2) ((payload[0].toInt() and 0xff) shl 8) or (payload[1].toInt() and 0xff) else 1005
                        val reason = if (payload.size > 2) String(payload, 2, payload.size - 2, Charsets.UTF_8) else ""
                        try { sendFrame(0x8, payload.copyOfRange(0, minOf(payload.size, 2))) } catch (t: Throwable) {}
                        stopped = true
                        notifyClosed(code, reason)
                        return
                    }
                    else -> {}
                }
            }
            if (!stopped) {
                stopped = true
                notifyClosed(1006, "")
            }
        } catch (t: Throwable) {
            if (!stopped) {
                stopped = true
                listener.onFailure(t)
            }
        }
    }

    private fun notifyClosed(code: Int, reason: String) {
        if (closedNotified.compareAndSet(false, true)) listener.onClosed(code, reason)
    }

    private fun readN(ins: InputStream, n: Int): ByteArray {
        val out = ByteArray(n)
        var off = 0
        while (off < n) {
            val r = ins.read(out, off, n - off)
            if (r < 0) throw IOException("EOF")
            off += r
        }
        return out
    }

    /** Sends a text message; returns false when the socket is not usable. */
    fun sendText(text: String): Boolean {
        if (!isOpen) return false
        return try {
            sendFrame(0x1, text.toByteArray(Charsets.UTF_8))
            true
        } catch (t: Throwable) {
            false
        }
    }

    private fun sendFrame(opcode: Int, payload: ByteArray) {
        synchronized(writeLock) {
            val out = output ?: throw IOException("closed")
            val header = ByteArrayOutputStream(payload.size + 14)
            header.write(0x80 or (opcode and 0x0f))
            val n = payload.size
            when {
                n <= 125 -> header.write(0x80 or n)
                n <= 0xffff -> {
                    header.write(0x80 or 126)
                    header.write((n shr 8) and 0xff)
                    header.write(n and 0xff)
                }
                else -> {
                    header.write(0x80 or 127)
                    for (i in 7 downTo 0) header.write(((n.toLong() shr (8 * i)) and 0xff).toInt())
                }
            }
            val mask = ByteArray(4)
            random.nextBytes(mask)
            header.write(mask)
            val masked = ByteArray(n)
            for (i in 0 until n) masked[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
            header.write(masked)
            out.write(header.toByteArray())
            out.flush()
        }
    }

    /** Client-initiated close: sends a close frame (code 1000) and closes the socket. */
    fun close(code: Int = 1000, reason: String = "") {
        if (stopped) { closeSocketQuietly(); return }
        stopped = true
        try {
            if (opened) {
                val r = reason.toByteArray(Charsets.UTF_8)
                val p = ByteArray(2 + minOf(r.size, 100))
                p[0] = ((code shr 8) and 0xff).toByte()
                p[1] = (code and 0xff).toByte()
                System.arraycopy(r, 0, p, 2, p.size - 2)
                sendFrame(0x8, p)
            }
        } catch (t: Throwable) {}
        closeSocketQuietly()
    }

    private fun closeSocketQuietly() {
        opened = false
        try { socket?.close() } catch (t: Throwable) {}
        socket = null
        input = null
        output = null
    }

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val MAX_FRAME = 4 * 1024 * 1024
        private const val MAX_MESSAGE = 8 * 1024 * 1024
    }
}
