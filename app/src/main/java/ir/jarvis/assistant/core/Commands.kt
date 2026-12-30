package ir.jarvis.assistant.core

import java.util.Locale

/**
 * Text normalisation and pure helpers shared by the wake-word matcher and the command engine.
 * No Android classes are used here so everything can be unit-tested on a plain JVM.
 */
object Commands {

    /** Persian digits → ASCII, Arabic letter variants → Persian, lowercase Latin. */
    fun digitsToAscii(input: String): String {
        val sb = StringBuilder(input.length)
        for (ch in input) {
            val c = when (ch) {
                in '\u06F0'..'\u06F9' -> ('0' + (ch - '\u06F0'))
                in '\u0660'..'\u0669' -> ('0' + (ch - '\u0660'))
                else -> ch
            }
            sb.append(c)
        }
        return sb.toString()
    }

    fun normalize(raw: String): String {
        val sb = StringBuilder(raw.length)
        for (ch in raw) {
            val c = when (ch) {
                '\u064A', '\u0649', '\u0626' -> '\u06CC' // ي، ى، ئ → ی
                '\u0643' -> '\u06A9'                       // ك → ک
                '\u0629' -> '\u0647'                       // ة → ه
                '\u0623', '\u0625', '\u0622' -> '\u0627' // أ إ آ → ا
                '\u0624' -> '\u0648'                       // ؤ → و
                in '\u06F0'..'\u06F9' -> ('0' + (ch - '\u06F0'))
                in '\u0660'..'\u0669' -> ('0' + (ch - '\u0660'))
                '\u200C', '\u200D', '\u200E', '\u200F', '\u00A0',
                '\u202A', '\u202B', '\u202C', '\u202D', '\u202E',
                '\u2066', '\u2067', '\u2068', '\u2069' -> ' '
                else -> if (ch in 'A'..'Z') ('a' + (ch - 'A')) else ch
            }
            sb.append(c)
        }
        // Keep only letters, digits, spaces and the few symbols used in URLs/numbers.
        val out = StringBuilder(sb.length)
        for (ch in sb) {
            val keep = ch.isLetterOrDigit() || ch == ' ' || ch == '.' || ch == '+' || ch == ':' || ch == '/' || ch == '%' || ch == '@' || ch == '_'
            out.append(if (keep) ch else ' ')
        }
        return out.toString().replace(Regex("\\s+"), " ").trim()
    }

    /** Canonical spellings: multi-word and borrowed words collapse to one token. */
    private val REPLACEMENTS: List<Pair<String, String>> = listOf(
        // Wi-Fi
        " وای فای " to " وایفای ", " وایفاى " to " وایفای ", " وای فایم " to " وایفای ",
        " wifi " to " وایفای ", " wi fi " to " وایفای ", " wireles " to " وایفای ", " wireless " to " وایفای ", " وایرلس " to " وایفای ",
        " وایفای " to " وایفای ",
        // Hotspot
        " هات اسپات " to " هاتاسپات ", " هاتسپات " to " هاتاسپات ", " هات اسپت " to " هاتاسپات ", " hotspot " to " هاتاسپات ", " hot spot " to " هاتاسپات ", " هاتاسپات " to " هاتاسپات ",
        // Flashlight
        " چراغ قوه " to " چراغقوه ", " چراغقوه " to " چراغقوه ", " فلاش " to " چراغقوه ", " فلش " to " چراغقوه ", " چراغ " to " چراغقوه ",
        " flashlight " to " چراغقوه ", " torch " to " چراغقوه ", " flash light " to " چراغقوه ",
        // Screenshot
        " اسکرین شات " to " اسکرینشات ", " اسکرینشات " to " اسکرینشات ", " اسکرین شات " to " اسکرینشات ", " اسکرینشات " to " اسکرینشات ",
        " screenshot " to " اسکرینشات ", " screen shot " to " اسکرینشات ", " اسکرین شات " to " اسکرینشات ", " عکس صفحه " to " اسکرینشات ",
        // Bluetooth
        " بلوتوس " to " بلوتوث ", " بلو توت " to " بلوتوث ", " بلوتوث " to " بلوتوث ", " bluetooth " to " بلوتوث ", " bt " to " بلوتوث ",
        // Airplane
        " airplane mode " to " حالت پرواز ", " airplane " to " حالت پرواز ", " flight mode " to " حالت پرواز ", " ایرپلین " to " حالت پرواز ",
        // Mobile data
        " mobile data " to " دیتا ", " cellular data " to " دیتا ", " cellular " to " دیتا ", " دیتا موبایل " to " دیتا ", " data " to " دیتا ", " اینترنت " to " دیتا ",
        // Location
        " location " to " مکان ", " gps " to " مکان ", " لوکیشن " to " مکان ", " جی پی اس " to " مکان ", " موقعیت مکانی " to " مکان ",
        // Media
        " media " to " مدیا ", " آهنگ " to " اهنگ ",
        // Lock screen
        " صفحه قفل " to " قفل ",
        // Quick settings / notifications
        " quick settings " to " تنظیمات سریع ", " پنل اعلان " to " نوار اعلان ", " پنل اعلانات " to " نوار اعلان ", " notification " to " اعلان ", " notifications " to " اعلان ",
        // home / back / recents
        " صفحه اصلی " to " خونه ", " صفحه اصلي " to " خونه ", " home screen " to " خونه ", " go home " to " برو خونه ",
        " recent apps " to " برنامه های اخیر ", " برنامه ها اخیر " to " برنامه های اخیر ", " برنامه های باز " to " برنامه های اخیر ",
        // greetings
        " hello " to " سلام ", " hi " to " سلام ", " hey " to " سلام ", " thanks " to " ممنون ", " thank you " to " ممنون ", " ok google " to " سلام ",
        // volume
        " volume " to " صدا ", " mute " to " بیصدا ", " بی صدا " to " بیصدا ", " unmute " to " بیصدا ",
        // power
        " power off " to " خاموش کن ", " shut down " to " خاموش کن ", " shutdown " to " خاموش کن ", " turn off " to " خاموش کن ", " turn on " to " روشن کن ", " switch off " to " خاموش کن ", " switch on " to " روشن کن ", " reboot " to " ریستارت ", " restart " to " ریستارت ",
        // open
        " open " to " باز کن ", " بازش کن " to " باز کن ", " بازم کن " to " باز کن ", " اجرا کن " to " باز کن ", " اجراش کن " to " باز کن ", " باز کنش " to " باز کن ",
        " close " to " ببند "
    )

    private fun pad(s: String) = " " + s + " "

    /** Normalise, then collapse known phrases. Input and output are single-spaced lowercase. */
    fun canonical(raw: String): String {
        var s = pad(normalize(raw))
        for ((from, to) in REPLACEMENTS) s = s.replace(from, to)
        return s.replace(Regex("\\s+"), " ").trim()
    }

    fun tokens(raw: String): List<String> = canonical(raw).split(' ').filter { it.isNotEmpty() }

    /** Latin/Persian number words → Int (0..1000); returns null when not a number. */
    fun parseNumber(token: String): Int? {
        token.toIntOrNull()?.let { return it }
        val words = mapOf(
            "صفر" to 0, "یه" to 1, "یک" to 1, "دو" to 2, "سه" to 3, "چهار" to 4, "پنج" to 5, "شش" to 6, "شیش" to 6,
            "هفت" to 7, "هشت" to 8, "نه" to 9, "ده" to 10, "یازده" to 11, "دوازده" to 12, "پانزده" to 15, "بیست" to 20,
            "سی" to 30, "چهل" to 40, "پنجاه" to 50, "شصت" to 60, "هفتاد" to 70, "هشتاد" to 80, "نود" to 90, "صد" to 100
        )
        val t = normalize(token)
        words[t]?.let { return it }
        // "پنج دقیقه" / "ده دقیقه" is handled by the caller; here only plain numbers.
        return null
    }

    // ---------------------------------------------------------------- calendar
    private val JALALI_MONTHS = arrayOf(
        "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
        "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"
    )

    data class Jalali(val year: Int, val month: Int, val day: Int)

    /** Gregorian → Jalali (algorithm by Kazimierz M. Borkowski / jalaali-js). */
    fun toJalali(gy0: Int, gm0: Int, gd0: Int): Jalali {
        var gy = gy0
        val gdm = intArrayOf(0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)
        var jy = if (gy > 1600) 979 else 0
        gy -= if (gy > 1600) 1600 else 621
        val gy2 = if (gm0 > 2) gy + 1 else gy
        var days = 365 * gy + (gy2 + 3) / 4 - (gy2 + 99) / 100 + (gy2 + 399) / 400 - 80 + gd0 + gdm[gm0 - 1]
        jy += 33 * (days / 12053)
        days %= 12053
        jy += 4 * (days / 1461)
        days %= 1461
        if (days > 365) {
            jy += (days - 1) / 365
            days = (days - 1) % 365
        }
        val jm: Int
        val jd: Int
        if (days < 186) {
            jm = 1 + days / 31
            jd = 1 + days % 31
        } else {
            jm = 7 + (days - 186) / 30
            jd = 1 + (days - 186) % 30
        }
        return Jalali(jy, jm, jd)
    }

    fun jalaliMonthName(month: Int): String = JALALI_MONTHS[(month - 1).coerceIn(0, 11)]

    private val FA_DIGITS = charArrayOf('۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹')
    fun faNum(n: Int): String = n.toString().map { if (it in '0'..'9') FA_DIGITS[it - '0'] else it }.joinToString("")
    fun faNum(n: String): String = faNum(n.toIntOrNull() ?: 0)

    fun two(n: Int): String = if (n < 10) "۰" + faNum(n) else faNum(n)

    // ---------------------------------------------------------------- wake word
    private val WAKE_TOKENS = setOf(
        "جارویس", "جاروس", "جرویس", "جارویز", "جرویز", "جارویس", "چارویس", "چارویز", "چاروس",
        "jarvis", "jarviz", "jarves", "jarwis", "javes", "jervis", "charvis"
    )

    /** Spellings the recogniser often splits into two tokens, e.g. «جا رویس». */
    private val WAKE_PAIRS = setOf(
        "جا رویس", "جا رویز", "جا روبس", "جار ویس", "جار ویز", "چار ویس", "چار ویز"
    )

    fun isWakeToken(t: String): Boolean {
        if (t in WAKE_TOKENS) return true
        // tolerate speech recogniser spelling drift: جار/چار + یس/ویس/وس/ویز and jarvi* / charvi*
        if (t.startsWith("جار") && t.length in 5..7 && (t.endsWith("یس") || t.endsWith("ویز") || t.endsWith("وس") || t.endsWith("ویس") || t.endsWith("یز"))) return true
        if (t.startsWith("جرو") && t.length in 4..6 && (t.endsWith("یس") || t.endsWith("ویز") || t.endsWith("وس") || t.endsWith("یز"))) return true
        if (t.startsWith("چار") && t.length in 5..7 && (t.endsWith("یس") || t.endsWith("ویز") || t.endsWith("وس") || t.endsWith("ویس") || t.endsWith("یز"))) return true
        if (t.startsWith("jarvi") || t.startsWith("jarve") || t.startsWith("jarwi") || t.startsWith("charvi") || t.startsWith("jervi")) return true
        return false
    }

    data class WakeHit(val found: Boolean, val rest: String)

    /**
     * Looks for the wake word inside recognised text.
     * "rest" is whatever follows the wake word (used for one-shot commands: «جارویس چراغ قوه رو روشن کن»).
     */
    fun findWake(raw: String, extraWakeWords: List<String> = emptyList()): WakeHit {
        val toks = tokens(raw)
        if (toks.isEmpty()) return WakeHit(false, "")
        val extras = extraWakeWords.map { normalize(it) }.filter { it.isNotEmpty() }.flatMap { it.split(' ') }
        var idx = -1
        for ((i, t) in toks.withIndex()) {
            if (isWakeToken(t)) { idx = i; break }
        }
        if (idx < 0 && toks.size >= 2) {
            // Two-token split spellings such as «جا رویس» (the wake word ends at the second token).
            for (i in 0 until toks.size - 1) {
                if ((toks[i] + " " + toks[i + 1]) in WAKE_PAIRS) { idx = i + 1; break }
            }
        }
        if (idx < 0 && extras.isNotEmpty()) {
            // Match a multi-token custom wake phrase.
            val phrase = extras.joinToString(" ")
            val joined = toks.joinToString(" ")
            val at = joined.indexOf(phrase)
            if (at >= 0) {
                val beforeCount = joined.substring(0, at).split(' ').count { it.isNotEmpty() }
                val afterCount = phrase.split(' ').size
                idx = beforeCount + afterCount - 1
            }
        }
        if (idx < 0) return WakeHit(false, "")
        val rest = toks.drop(idx + 1).joinToString(" ")
        return WakeHit(true, rest)
    }
}
