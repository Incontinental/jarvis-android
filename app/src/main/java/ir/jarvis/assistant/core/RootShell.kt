package ir.jarvis.assistant.core

import java.util.concurrent.TimeUnit

/** Minimal root (su) helper. Never called on the main thread. */
object RootShell {
    @Volatile private var cached: Boolean? = null

    fun reset() { cached = null }

    fun available(): Boolean {
        cached?.let { return it }
        val ok = try {
            val p = ProcessBuilder("su", "-c", "id").redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().use { it.readText() }
            p.waitFor(4, TimeUnit.SECONDS)
            p.destroy()
            out.contains("uid=0")
        } catch (t: Throwable) { false }
        cached = ok
        return ok
    }

    /** Runs a shell command as root. Returns (exitCode, output); exitCode -1 when su failed. */
    fun run(command: String): Pair<Int, String> {
        if (!available()) return Pair(-1, "no root")
        return try {
            val p = ProcessBuilder("su", "-c", command).redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().use { it.readText() }
            val done = p.waitFor(8, TimeUnit.SECONDS)
            if (!done) { p.destroy(); return Pair(-1, "timeout") }
            Pair(p.exitValue(), out.trim())
        } catch (t: Throwable) {
            reset()
            Pair(-1, t.message ?: "root error")
        }
    }
}
