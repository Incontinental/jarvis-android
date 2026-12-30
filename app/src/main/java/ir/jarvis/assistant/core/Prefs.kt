package ir.jarvis.assistant.core

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Persistent settings + custom keywords. */
class Prefs(context: Context) {

    private val sp = context.getSharedPreferences("jarvis_prefs", Context.MODE_PRIVATE)

    var wakeEnabled: Boolean
        get() = sp.getBoolean("wake_enabled", false)
        set(v) = sp.edit().putBoolean("wake_enabled", v).apply()

    var ttsEnabled: Boolean
        get() = sp.getBoolean("tts_enabled", true)
        set(v) = sp.edit().putBoolean("tts_enabled", v).apply()

    /** Ask the recogniser to stay offline when possible (privacy, no data usage). */
    var offlineOnly: Boolean
        get() = sp.getBoolean("offline_only", false)
        set(v) = sp.edit().putBoolean("offline_only", v).apply()

    /** Gemini Live AI mode: natural voice conversation through Google's Live API. */
    var aiEnabled: Boolean
        get() = sp.getBoolean("ai_enabled", false)
        set(v) = sp.edit().putBoolean("ai_enabled", v).apply()

    /** Gemini API key entered by the user in Settings (never shipped inside the APK). */
    var geminiKey: String
        get() = sp.getString("gemini_key", "") ?: ""
        set(v) = sp.edit().putString("gemini_key", v.trim()).apply()

    var aiModel: String
        get() = LiveProtocol.normalizeModel(sp.getString("ai_model", LiveProtocol.DEFAULT_MODEL))
        set(v) = sp.edit().putString("ai_model", LiveProtocol.normalizeModel(v)).apply()

    var aiVoice: String
        get() = LiveProtocol.normalizeVoice(sp.getString("ai_voice", LiveProtocol.DEFAULT_VOICE))
        set(v) = sp.edit().putString("ai_voice", LiveProtocol.normalizeVoice(v)).apply()

    /** Use root (su) for toggles that Android hides from normal apps. */
    var useRoot: Boolean
        get() = sp.getBoolean("use_root", false)
        set(v) = sp.edit().putBoolean("use_root", v).apply()

    /** Execute the command right inside the wake phrase («جارویس وایفای رو خاموش کن»). */
    var oneShot: Boolean
        get() = sp.getBoolean("one_shot", true)
        set(v) = sp.edit().putBoolean("one_shot", v).apply()

    /** When nothing matches, search the web with the phrase. */
    var webFallback: Boolean
        get() = sp.getBoolean("web_fallback", true)
        set(v) = sp.edit().putBoolean("web_fallback", v).apply()

    /** Bring the assistant screen to the front when the wake word is heard while another app is open. */
    var showOnWake: Boolean
        get() = sp.getBoolean("show_on_wake", true)
        set(v) = sp.edit().putBoolean("show_on_wake", v).apply()

    /** Pause wake listening while music / other audio is playing so playback is not cut or ducked. */
    var pauseDuringMedia: Boolean
        get() = sp.getBoolean("pause_during_media", true)
        set(v) = sp.edit().putBoolean("pause_during_media", v).apply()

    /** Extra wake phrases separated by commas (e.g. «هی جارویس»). */
    var wakeAliases: String
        get() = sp.getString("wake_aliases", "") ?: ""
        set(v) = sp.edit().putString("wake_aliases", v).apply()

    /** Hotspot credentials used when toggling via root. Empty = open the panel instead. */
    var hotspotSsid: String
        get() = sp.getString("hotspot_ssid", "") ?: ""
        set(v) = sp.edit().putString("hotspot_ssid", v).apply()
    var hotspotPass: String
        get() = sp.getString("hotspot_pass", "") ?: ""
        set(v) = sp.edit().putString("hotspot_pass", v).apply()

    var autoStart: Boolean
        get() = sp.getBoolean("auto_start", true)
        set(v) = sp.edit().putBoolean("auto_start", v).apply()

    var history: List<HistoryItem>
        get() = parseHistory(sp.getString("history", "[]") ?: "[]")
        set(v) = sp.edit().putString("history", historyToJson(v.take(40))).apply()

    var customRules: List<CustomRule>
        get() = parseRules(sp.getString("custom_rules", "[]") ?: "[]")
        set(v) = sp.edit().putString("custom_rules", rulesToJson(v)).apply()

    fun addHistory(item: HistoryItem): List<HistoryItem> {
        val list = (listOf(item) + history).take(40)
        sp.edit().putString("history", historyToJson(list)).apply()
        return list
    }

    fun clearHistory() { sp.edit().remove("history").apply() }

    private fun parseRules(json: String): List<CustomRule> = try {
        val arr = JSONArray(json)
        (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val phrase = o.optString("phrase", "").trim()
            val kind = o.optString("kind", "")
            val value = o.optString("value", "").trim()
            if (phrase.isEmpty() || value.isEmpty()) null else CustomRule(phrase, kind, value)
        }
    } catch (t: Throwable) { emptyList() }

    private fun rulesToJson(rules: List<CustomRule>): String {
        val arr = JSONArray()
        for (r in rules) arr.put(JSONObject().put("phrase", r.phrase).put("kind", r.kind).put("value", r.value))
        return arr.toString()
    }

    private fun parseHistory(json: String): List<HistoryItem> = try {
        val arr = JSONArray(json)
        (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            HistoryItem(o.optLong("t", 0L), o.optString("h", ""), o.optString("r", ""), o.optBoolean("ok", true), o.optString("s", "voice"))
        }
    } catch (t: Throwable) { emptyList() }

    private fun historyToJson(items: List<HistoryItem>): String {
        val arr = JSONArray()
        for (h in items) arr.put(JSONObject().put("t", h.time).put("h", h.heard).put("r", h.reply).put("ok", h.ok).put("s", h.source))
        return arr.toString()
    }
}
