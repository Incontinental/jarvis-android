package ir.jarvis.assistant.core

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer

/**
 * Pure (Android-free) Gemini Live protocol helpers for the phone: setup payload, system prompt,
 * wake-word gate and error classification. Mirrors pc/lib/live.js so both editions behave alike.
 */
object LiveProtocol {
    const val WS_HOST = "generativelanguage.googleapis.com"
    const val WS_PORT = 443
    const val WS_PATH = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
    const val DEFAULT_MODEL = "models/gemini-3.8-live"
    const val DEFAULT_VOICE = "Puck"
    val VOICES = listOf("Puck", "Charon", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr")

    const val AUDIO_RATE_IN = 16000
    const val AUDIO_RATE_OUT = 24000
    const val WAKE_HOLD_MS = 450L

    const val REFUSAL_TEXT = "کاربر تو را با نام «جارویس» صدا نزده؛ این درخواست را اجرا نکن، هیچ تابعی صدا نزن و کاملاً ساکت بمان."

    private val SYSTEM_PROMPT = listOf(
        "تو «جارویس» هستی؛ دستیار صوتی فارسی برای کنترل گوشی اندروید. همیشه فارسی، کوتاه، محاوره‌ای و دوستانه جواب بده؛ جواب‌ها حداکثر یک یا دو جمله باشه.",
        "",
        "قوانین مهم:",
        "۱. فقط وقتی جواب بده که کاربر در همین جمله تو را با نام «جارویس» (یا تلفظ مشابه مثل Jarvis / Jorvis) صدا زده باشه. اگر نام «جارویس» در حرف کاربر نبود، حتی اگر سؤال مستقیم یا دلپذیر بود، هرگز جواب نده، هیچ تابعی صدا نزن و هیچ صدا یا متنی تولید نکن. پیام‌های بی‌ربط یا صحبت دیگران هم باید کاملاً بی‌جواب بمونن.",
        "۲. برای هر کاری روی گوشی (روشن/خاموش کردن چراغ قوه، وای‌فای، بلوتوث، دیتا، حالت پرواز، صدا، رسانه، قفل گوشی، اسکرین‌شات، منوی خاموشی، برگشت به خانه، باز کردن برنامه یا سایت، جستجوی گوگل، آلارم و تایمر، ساعت، تاریخ شمسی، شارژ باتری) حتماً از تابع run_command استفاده کن. هرگز خودت حدس نزن که ساعت چنده یا شارژ چقدره.",
        "۳. در هر فراخوانی run_command فقط یک دستور کوتاه و واحد بفرست. اگر کاربر دو کار خواست، دو بار جداگانه run_command صدا بزن. کلمهٔ «جارویس» را از متن دستور حذف کن؛ مثلاً برای «جارویس ساعت چنده؟» فقط «ساعت چنده» را بفرست.",
        "۴. بعد از اجرای تابع، نتیجه را کوتاه و طبیعی به کاربر بگو. اگر تابع گفت دستور را نفهمیده، از کاربر بخواه ساده‌تر و در یک جمله بگه؛ خودت به‌جای اجرا کردنش چیزی را حدس نزن.",
        "۵. اگر کاربر فقط سلام یا احوال‌پرسی کرد یا سؤال عمومی غیرگوشی پرسید، خودت کوتاه جواب بده و لازم نیست run_command صدا بزنی.",
        "۶. هرگز نگو که مدل زبانی یا هوش مصنوعی هستی؛ تو جارویس هستی.",
        "۷. تاریخ و ساعت را فقط از نتیجهٔ run_command بگو، نه از حافظه یا حدس."
    ).joinToString("\n")

    private val RUN_COMMAND_DECL: JSONObject = JSONObject()
        .put("name", "run_command")
        .put("description", "اجرای یک دستور فارسی روی گوشی کاربر: چراغ قوه، وای‌فای، بلوتوث، دیتا، حالت پرواز، صدا، رسانه، قفل گوشی، اسکرین‌شات، منوی خاموشی، باز کردن برنامه یا سایت، جستجوی گوگل، آلارم و تایمر، ساعت، تاریخ شمسی، شارژ باتری، راهنما.")
        .put(
            "parameters", JSONObject()
                .put("type", "OBJECT")
                .put(
                    "properties", JSONObject().put(
                        "command", JSONObject()
                            .put("type", "STRING")
                            .put("description", "متن یک دستور فارسی واحد و ساده بدون کلمهٔ «جارویس»؛ مثلاً «ساعت چنده»، «چراغ قوه رو روشن کن»، «صدا رو کم کن»، «تلگرام رو باز کن».")
                    )
                )
                .put("required", JSONArray().put("command"))
        )

    // Google's speech-to-text may write the name in Persian or Latin letters; accept the common spellings.
    private val WAKE_RE = Regex(
        "(?:ج\\s*ا\\s*ر\\s*[وویي]\\s*[یي]?\\s*ی?\\s*س|چار?\\s*و\\s*ی\\s*س|جرویس|جاروس|جاریس|جرایس|جویس|j\\s*[ao]\\s*r?\\s*v\\s*[iy]\\s*s|j\\s*[ao]\\s*r?\\s*w\\s*[iy]\\s*s|gar\\s*vis|jar\\s*viz)",
        RegexOption.IGNORE_CASE
    )

    fun wakeAddressed(text: String?): Boolean {
        val t = Normalizer.normalize(text ?: return false, Normalizer.Form.NFKC)
        return WAKE_RE.containsMatchIn(t)
    }

    fun systemPrompt(): String = SYSTEM_PROMPT

    /** Trims, strips quotes/BOM, keeps the first non-empty line and rejects obviously invalid keys. */
    fun sanitizeKey(raw: String?): String {
        if (raw == null) return ""
        var k = raw.replace("\uFEFF", "").trim()
        if (k.isEmpty()) return ""
        k = k.split(Regex("\\r?\\n")).map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: ""
        k = k.trim('"', '\'')
        if (k.length < 16 || k.length > 400) return ""
        if (Regex("[\\s\\u0000-\\u001f]").containsMatchIn(k)) return ""
        return k
    }

    fun normalizeModel(value: String?): String {
        var m = value?.trim().orEmpty()
        if (m.isEmpty()) return DEFAULT_MODEL
        if (!Regex("^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)?$").matches(m)) return DEFAULT_MODEL
        if (!m.contains('/')) m = "models/" + m
        return m
    }

    fun normalizeVoice(value: String?): String {
        val v = value?.trim().orEmpty()
        return VOICES.firstOrNull { it.equals(v, ignoreCase = true) } ?: DEFAULT_VOICE
    }

    fun buildSetup(model: String, voice: String): JSONObject = JSONObject()
        .put("model", normalizeModel(model))
        .put(
            "generationConfig", JSONObject()
                .put("responseModalities", JSONArray().put("AUDIO"))
                .put(
                    "speechConfig", JSONObject()
                        .put("languageCode", "fa-IR")
                        .put(
                            "voiceConfig",
                            JSONObject().put("prebuiltVoiceConfig", JSONObject().put("voiceName", normalizeVoice(voice)))
                        )
                )
        )
        .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", SYSTEM_PROMPT))))
        .put("tools", JSONArray().put(JSONObject().put("functionDeclarations", JSONArray().put(RUN_COMMAND_DECL))))
        .put("inputAudioTranscription", JSONObject())
        .put("outputAudioTranscription", JSONObject())
        .put("realtimeInputConfig", JSONObject().put("automaticActivityDetection", JSONObject().put("disabled", true)))

    fun classifyError(code: Int, status: String, message: String): String {
        val s = status + " " + message
        if (code == 429 || Regex("RESOURCE_EXHAUSTED|quota", RegexOption.IGNORE_CASE).containsMatchIn(s)) return "quota"
        if (code == 401 || code == 403 || Regex("API[ _]?KEY|PERMISSION_DENIED|UNAUTHENTICATED", RegexOption.IGNORE_CASE).containsMatchIn(s)) return "auth"
        if (code == 404 || Regex("NOT_FOUND|not found", RegexOption.IGNORE_CASE).containsMatchIn(s)) return "model"
        return "api"
    }

    fun errorText(code: String): String = when (code) {
        "no-key" -> "کلید Gemini ثبت نشده. توی تنظیمات ← هوش مصنوعی کلیدت رو وارد کن."
        "auth" -> "کلید Gemini پذیرفته نشد یا به Live API دسترسی نداره. کلید API رو بررسی کن یا یه کلید تازه از Google AI Studio بگیر."
        "quota" -> "سهمیهٔ رایگان Gemini تموم شده یا موقتاً محدوده. کمی بعد دوباره امتحان کن یا از کلید دیگه‌ای استفاده کن."
        "model" -> "این مدل Live API در دسترس کلیدت نیست؛ توی تنظیمات مدل دیگه‌ای مثل gemini-3.1-flash-live-preview رو امتحان کن."
        "network" -> "به Gemini وصل نشدم. اینترنت گوشی رو چک کن."
        "mic" -> "میکروفون در دسترس نیست؛ شاید برنامه دیگه‌ای ازش استفاده می‌کنه."
        else -> "Gemini خطا داد. کمی بعد دوباره تلاش می‌کنم."
    }
}
