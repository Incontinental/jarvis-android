package ir.jarvis.assistant.core

/** User-defined keyword: phrase → action. */
data class CustomRule(val phrase: String, val kind: String, val value: String) {
    companion object {
        const val OPEN_APP = "OPEN_APP"
        const val OPEN_URL = "OPEN_URL"
        const val SAY = "SAY"
        const val COMMAND = "COMMAND"
    }
}

enum class SettingsPage { WIFI, HOTSPOT, BLUETOOTH, DATA, AIRPLANE, SOUND, DISPLAY, BATTERY, APPS, LOCATION, DATE, ABOUT, ACCESSIBILITY, NOTIFICATIONS, HOME }

/** Everything the assistant can do. Produced by [CommandEngine.parse], executed by the Android layer. */
sealed class Plan {
    data class Flashlight(val on: Boolean, val toggle: Boolean = false) : Plan()
    object Lock : Plan()
    object PowerMenu : Plan()
    object PowerOff : Plan()
    object Reboot : Plan()
    data class Wifi(val on: Boolean) : Plan()
    data class Hotspot(val on: Boolean) : Plan()
    data class Bluetooth(val on: Boolean) : Plan()
    data class Airplane(val on: Boolean) : Plan()
    data class MobileData(val on: Boolean) : Plan()
    data class Location(val on: Boolean) : Plan()
    data class Volume(val action: VolumeAction) : Plan()
    enum class VolumeAction { UP, DOWN, MAX, MUTE, UNMUTE }
    data class Ringer(val mode: RingerMode) : Plan()
    enum class RingerMode { NORMAL, VIBRATE, SILENT }
    data class Media(val action: MediaAction) : Plan()
    enum class MediaAction { PLAY, PAUSE, NEXT, PREVIOUS }
    object Screenshot : Plan()
    object GoHome : Plan()
    object Back : Plan()
    object Recents : Plan()
    object QuickSettings : Plan()
    object Notifications : Plan()
    data class OpenApp(val query: String) : Plan()
    data class WebSearch(val query: String) : Plan()
    data class OpenUrl(val url: String) : Plan()
    data class OpenSettings(val page: SettingsPage) : Plan()
    data class Alarm(val hour: Int, val minute: Int) : Plan()
    data class Timer(val seconds: Int) : Plan()
    object Time : Plan()
    object Date : Plan()
    object Battery : Plan()
    data class Say(val text: String) : Plan()
    object Greet : Plan()
    object Thanks : Plan()
    object Help : Plan()
    object Who : Plan()
    object Sleep : Plan()
}

/**
 * Pure Kotlin intent parser: recognised text → [Plan]. No Android imports, unit-testable on the JVM.
 */
object CommandEngine {

    private val APP_VERBS = setOf("باز", "بازش", "اوپن", "اجرا", "بازکن", "بازکنید", "استارت")
    private val NOISE = setOf("رو", "و", "یه", "یک", "لطفا", "لطفن", "برام", "برای", "من", "بهم", "برا", "دیگه", "الان", "سریع", "جارویس", "کن", "کنی", "کنید", "کنه", "بکن", "بکنی", "بده", "بشه", "شه", "بیار", "بزن", "بنداز", "بفرست", "بفرستش", "میخوام", "میخام", "خوام", "خواستم", "میشه", "میتونی", "میتونم", "بگو", "بگو", "بگین", "بگو", "بگو", "لطفا")

    private val WEB_PREFIX = setOf(
        "جستجو", "جستجو کن", "جستجو کن برام", "سرچ", "جست و جو", "جستجو کن", "پیدا", "بگرد", "بگرد برام",
        "بگو", "بگو", "بهم بگو", "برام بگو", "بگو برام", "بگو بهم", "بگو", "بگو", "بگو",
        "در مورد", "درباره", "درباره ی", "راجع به", "در باره", "دربارش", "درمورد", "در مورد", "از", "از گوگل", "توی گوگل", "تو گوگل", "گوگل", "سرچ کن", "search"
    )

    private val BUILTIN_APPS = mapOf(
        "دوربین" to "دوربین", "camera" to "camera",
        "گالری" to "گالری", "gallery" to "gallery", "عکس ها" to "gallery",
        "تلفن" to "تلفن", "phone" to "phone", "دیالر" to "dialer", "dialer" to "dialer",
        "تنظیمات" to "settings", "settings" to "settings",
        "ساعت" to "clock", "clock" to "clock", "زنگ ساعت" to "clock",
        "پیام" to "پیام", "پیام ها" to "پیام", "sms" to "sms", "مسیج" to "پیام", "messages" to "sms",
        "مخاطبین" to "contacts", "مخاطبین" to "contacts", "contacts" to "contacts",
        "تقویم" to "calendar", "calendar" to "calendar", "تقویم" to "calendar",
        "ماشین حساب" to "calculator", "calculator" to "calculator", "calc" to "calculator",
        "کروم" to "chrome", "chrome" to "chrome", "گوگل کروم" to "chrome",
        "مرورگر" to "browser", "browser" to "browser", "اینترنت" to "browser",
        "واتساپ" to "whatsapp", "whatsapp" to "whatsapp", "واستاپ" to "whatsapp", "وتساپ" to "whatsapp",
        "تلگرام" to "telegram", "telegram" to "telegram",
        "اینستاگرام" to "instagram", "instagram" to "instagram", "اینستا" to "instagram",
        "یوتیوب" to "youtube", "youtube" to "youtube",
        "جیمیل" to "gmail", "gmail" to "gmail", "ایمیل" to "gmail",
        "نقشه" to "maps", "گوگل مپ" to "maps", "maps" to "maps", "مپ" to "maps",
        "فایل" to "files", "فایل ها" to "files", "مدیر فایل" to "files", "files" to "files",
        "موسیقی" to "music", "music" to "music",
        "مارکت" to "market", "پلی استور" to "market", "play store" to "market", "گوگل پلی" to "market", "market" to "market",
        "کافه بازار" to "bazaar", "بازار" to "bazaar",
        "دفترچه یادداشت" to "notes", "یادداشت" to "notes", "notes" to "notes",
        "مترجم" to "translate", "translate" to "translate", "ترجمه" to "translate",
        "صفحه کلید" to "keyboard"
    )

    private val SITE_PREFIX = mapOf(
        "یوتیوب" to "https://www.youtube.com", "youtube" to "https://www.youtube.com",
        "اینستاگرام" to "https://www.instagram.com", "instagram" to "https://www.instagram.com", "اینستا" to "https://www.instagram.com",
        "تلگرام" to "https://web.telegram.org", "telegram" to "https://web.telegram.org",
        "واتساپ" to "https://web.whatsapp.com", "whatsapp" to "https://web.whatsapp.com",
        "گوگل" to "https://www.google.com", "google" to "https://www.google.com",
        "دیجی کالا" to "https://www.digikala.com", "digikala" to "https://www.digikala.com",
        "آپارات" to "https://www.aparat.com", "aparat" to "https://www.aparat.com",
        "ویکی پدیا" to "https://fa.wikipedia.org", "wikipedia" to "https://fa.wikipedia.org",
        "گیت هاب" to "https://github.com", "github" to "https://github.com"
    )

    private fun isOffVerb(t: String): Boolean =
        t.startsWith("خاموش") || t == "قطع" || t == "قطعش" || t.startsWith("ببند") || t == "بند" || t == "بستن" ||
            t.startsWith("غيرفعال") || t.startsWith("غیرفعال") || t == "off" || t == "disable" || t == "stop" || t == "close" || t == "خفه"

    private fun isOnVerb(t: String): Boolean =
        t == "روشن" || t == "روشنش" || t == "فعال" || t == "فعالش" || t == "استارت" || t == "on" || t == "enable" || t == "start"

    private fun isOpenVerb(t: String): Boolean = t in APP_VERBS || t.startsWith("بازکن") || t == "open"

    fun parse(raw: String, rules: List<CustomRule> = emptyList(), allowWebSearch: Boolean = true): Plan? =
        parseInner(raw, rules, allowWebSearch, 0)

    private fun parseInner(raw: String, rules: List<CustomRule>, allowWebSearch: Boolean, depth: Int): Plan? {
        val canon = Commands.canonical(raw)
        if (canon.isEmpty()) return null
        val tk = canon.split(' ').filter { it.isNotEmpty() }
        val s = " $canon "

        // ---- 0) user-defined keywords (highest priority)
        for (r in rules) {
            val p = Commands.canonical(r.phrase)
            if (p.isNotEmpty() && s.contains(" $p ")) {
                when (r.kind) {
                    CustomRule.OPEN_APP -> return Plan.OpenApp(r.value)
                    CustomRule.OPEN_URL -> return Plan.OpenUrl(r.value)
                    CustomRule.SAY -> return Plan.Say(r.value)
                    CustomRule.COMMAND -> if (depth < 3) parseInner(r.value, rules, false, depth + 1)?.let { return it }
                }
            }
        }

        fun hasAny(vararg w: String) = w.any { it in tk }
        fun hasAll(vararg w: String) = w.all { it in tk }
        fun phrase(p: String) = s.contains(" $p ")
        fun hasOff() = tk.any { isOffVerb(it) }
        fun hasOn() = tk.any { isOnVerb(it) }
        fun hasOpen() = tk.any { isOpenVerb(it) }
        fun wantedOn() = hasOn() || hasOpen()

        val first = tk.first()

        // ---- 1) small talk
        if (tk.size <= 5) {
            if (first == "سلام" || first == "درود" || first == "سلامتی" || phrase("صبح بخیر") || phrase("شب بخیر") ||
                phrase("وقت بخیر") || phrase("ظهر بخیر") || phrase("عصر بخیر") || phrase("چطوری") || phrase("حالت چطوره") ||
                phrase("خوبی") || phrase("چه خبر") || phrase("خوب هستی")
            ) return Plan.Greet
            if (hasAny("ممنون", "مرسی", "متشکرم", "تشکر", "مرسس", "ممنونم") || phrase("دستت درد نکنه") || phrase("دست درد نکنه") || phrase("لطف کردی")) return Plan.Thanks
        }
        if (phrase("خاموش شو") || phrase("خاموش باش") || phrase("بخواب") || tk.any { it.startsWith("بخواب") } || phrase("فعلا خاموش") ||
            phrase("گوش نده") || phrase("گوش نده") || phrase("دیگه گوش نده") || phrase("ساکت شو") || phrase("برو بخواب")
        ) return Plan.Sleep
        if (hasAny("کمک", "راهنما", "راهنمایی", "help") || phrase("چیکارا") || phrase("چی کارا") || phrase("چه کارایی") || phrase("چی بلدی") || phrase("چه کارهایی") || phrase("چه کارهایی بلدی") || phrase("چی میتوانی") || phrase("چیکار میتونی")) return Plan.Help
        if (phrase("کی هستی") || phrase("اسمت چیه") || phrase("اسم تو") || phrase("اسم تو چیه") || phrase("تو کی") || phrase("who are you")) return Plan.Who

        // ---- 2) battery / time / date
        if (hasAny("شارژ", "باتری", "باتریو") || phrase("چند درصد")) return Plan.Battery

        // alarm & timer must be checked before plain "ساعت"
        if (hasAny("آلارم", "الارم", "alarm", "زنگ") || (hasAny("ساعت") && hasAny("کوک", "تنظیم", "بزار", "بذار", "بنداز", "بزن")) || phrase("منو بیدار کن") || phrase("بیدارم کن")) {
            val (h, m) = parseClock(tk) ?: return Plan.Say("ساعت آلارم را متوجه نشدم. مثلاً بگو «ساعت ۷ و نیم آلارم بذار».")
            if (h in 0..23 && m in 0..59) return Plan.Alarm(h, m)
        }
        if (hasAny("تایمر", "timer") || phrase("زمان سنج")) {
            val secs = parseDuration(tk)
            if (secs != null && secs > 0) return Plan.Timer(secs)
            return Plan.Say("مدت تایمر را متوجه نشدم. مثلاً بگو «تایمر ۵ دقیقه».")
        }
        if (hasAny("ساعت", "زمان", "time") && !hasAny("آلارم", "الارم")) return Plan.Time
        if (hasAny("تاریخ", "date") || phrase("امروز چندمه") || phrase("چندمه") || phrase("چندم") || phrase("چند شنبه") || phrase("چندشنبه")) return Plan.Date

        // ---- 3) power menu / shutdown / reboot / lock (before generic toggles)
        if (phrase("منوی خاموشی") || phrase("منوی پاور") || phrase("دکمه پاور") || phrase("پاور منو") || phrase("منو خاموشی") || phrase("منو قدرت") || phrase("power menu")) return Plan.PowerMenu
        if (hasAny("ریستارت", "ریبوت", "ریست") && (hasAny("گوشی", "موبایل", "گوشیو", "دستگاه", "سیستم") || hasAny("کن", "کنی", "بده", "کنید") || tk.size <= 2)) return Plan.Reboot

        // Screen / phone lock
        if (tk.any { it.startsWith("قفل") || it == "لاک" || it == "lock" }) return Plan.Lock
        val saysScreen = hasAny("صفحه", "نمایشگر", "اسکرین", "صفحرو", "صفحه رو")
        val saysPhone = tk.any { it.startsWith("گوشی") || it.startsWith("موبایل") || it == "phone" || it == "دستگاه" }

        // device toggles need verb info
        val wantsOff = hasOff()
        val wantsOn = wantedOn()

        val hasFlash = hasAny("چراغقوه")
        val hasWifi = hasAny("وایفای", "وایفایو", "وایفایم")
        val hasHotspot = hasAny("هاتاسپات", "هاتاسپاتو")
        val hasBt = hasAny("بلوتوث", "بلوتوثو")
        val hasAirplane = phrase("حالت پرواز") || hasAll("حالت", "پرواز") || hasAll("پرواز", "روشن") || hasAll("پرواز", "خاموش") || hasAll("پرواز", "فعال") || hasAll("پرواز", "قطع")
        val hasData = hasAny("دیتا", "دیتام", "دیتارو") && !hasWifi && !(hasAny("وایفای"))
        val hasLoc = hasAny("مکان", "مکان یابی", "لوکیشن")

        // «صفحه رو خاموش کن» = lock the screen (not power off)
        if (saysScreen && wantsOff && !hasFlash && !hasWifi && !hasHotspot && !hasBt && !hasAirplane && !hasData) return Plan.Lock

        // power off phone: phone object + خاموش, or a bare «خاموش کن»
        val onlyPowerWords = tk.all { it in NOISE || isOffVerb(it) || isOnVerb(it) || it == "خاموش" || it == "گوشیو" || it == "گوشی" || it == "موبایل" || it == "دستگاه" || it == "گوشیم" }
        if ((saysPhone && tk.any { it.startsWith("خاموش") } && onlyPowerWords) || (phrase("خاموش کن") && onlyPowerWords)) return Plan.PowerOff

        // «تنظیمات بلوتوث رو باز کن» wants the settings page, not a toggle
        if (hasOpen() && hasAny("تنظیمات", "settings", "صفحه", "صفحرو") && !hasAny("سریع", "quick")) {
            val pg = settingsPage(tk)
            if (pg != null) return Plan.OpenSettings(pg)
        }

        // ---- 4) toggles
        if (hasFlash) {
            return when {
                wantsOff -> Plan.Flashlight(false)
                wantsOn -> Plan.Flashlight(true)
                else -> Plan.Flashlight(true, toggle = true)
            }
        }
        if (hasHotspot) return Plan.Hotspot(!wantsOff)
        if (hasWifi) return Plan.Wifi(!wantsOff)
        if (hasBt) return Plan.Bluetooth(!wantsOff)
        if (hasAirplane) return Plan.Airplane(!wantsOff)
        if (hasData) return Plan.MobileData(!wantsOff)
        if (hasLoc) return Plan.Location(!wantsOff)

        // ---- 5) ringer / volume
        if (hasAny("لرزش", "لرزشی", "ویبره", "vibrate", "لرزان", "ویبره ای") && !hasAny("چراغ")) return Plan.Ringer(Plan.RingerMode.VIBRATE)
        if ((hasAny("بیصدا", "سایلنت", "silent") && (saysPhone || hasAny("حالت", "کن", "بذار", "بزار"))) || phrase("گوشی رو بیصدا")) return Plan.Ringer(Plan.RingerMode.SILENT)
        if (hasAny("عادی", "normal") && hasAny("حالت")) return Plan.Ringer(Plan.RingerMode.NORMAL)
        if (hasAny("بیصدا", "ولوم", "صدا", "صدام", "صداش") || phrase("صدا رو")) {
            return when {
                hasAny("برگردون", "وصل", "در بیار", "باز کن", "بازش کن", " unmute") -> Plan.Volume(Plan.VolumeAction.UNMUTE)
                hasAny("بیصدا", "ساکت") && !hasAny("کم", "زیاد", "بلند", "کمتر", "بیشتر") -> Plan.Volume(Plan.VolumeAction.MUTE)
                hasAny("قطع", "ببند", "بند", "خفه", "بسه") && !hasAny("کم", "زیاد", "بلند") -> Plan.Volume(Plan.VolumeAction.MUTE)
                hasAny("نهایت", "حداکثر", "فول", "max", "تا اخر", "تا ته") -> Plan.Volume(Plan.VolumeAction.MAX)
                hasAny("کم", "پایین", "آهسته", "اروم", "ارام", "down", "lower", "کمتر") -> Plan.Volume(Plan.VolumeAction.DOWN)
                else -> Plan.Volume(Plan.VolumeAction.UP)
            }
        }

        // ---- 6) media
        if (hasAny("اهنگ", "موسیقی", "مدیا", "موزیک", "music", "song", "ترک", "پادکست")) {
            return when {
                hasAny("بعدی", "بعد", "next") -> Plan.Media(Plan.MediaAction.NEXT)
                hasAny("قبلی", "عقب", "previous", "prev") -> Plan.Media(Plan.MediaAction.PREVIOUS)
                hasAny("نگه", "توقف", "pause", "بس", "قطع") -> Plan.Media(Plan.MediaAction.PAUSE)
                else -> Plan.Media(Plan.MediaAction.PLAY)
            }
        }

        // ---- 7) system UI
        if (hasAny("اسکرینشات", "اسکرینشارت") || phrase("عکس بگیر") || phrase("عکس صفحه بگیر")) return Plan.Screenshot
        if (hasAny("اعلان", "اعلانها", "نوتیفیکیشن", "notification") && (hasOpen() || hasAny("نوار", "باز", "نشون", "نشون بده", "ببینم", "بکش"))) return Plan.Notifications
        if (phrase("تنظیمات سریع") || phrase("نوار وضعیت") || phrase("نوار بالا رو بکش") || phrase("نوار اعلان") || phrase("پنل سریع") || phrase("quick settings")) return Plan.QuickSettings
        if (phrase("برو خونه") || phrase("خونه برو") || phrase("برگرد خونه") || phrase("صفحه اول") || phrase("صفحه اصلی") || phrase("صفحه هوم") || phrase("دکمه هوم") || phrase("home")) return Plan.GoHome
        if (phrase("برنامه های اخیر") || phrase("برنامه های باز") || phrase("برنامه های اخیر رو") || phrase("recent")) return Plan.Recents
        if (tk.contains("برگرد") || phrase("عقب برو") || phrase("بک برو") || phrase("یک صفحه عقب") || phrase("برگرد عقب") || tk.contains("back")) return Plan.Back

        // ---- 8) web search
        val searchIdx = tk.indexOfFirst { it in setOf("جستجو", "سرچ", "جست", "search", "گوگل", "بگرد", "پیدا") }
        if (hasAny("جستجو", "سرچ", "search", "جست") || phrase("پیدا کن") || phrase("بگرد برام") || phrase("برام بگرد") || phrase("بگرد") && tk.size > 1) {
            var q = tk.toMutableList()
            q.removeAll(setOf("جستجو", "جستجو", "سرچ", "search", "جست", "کن", "کنی", "کنید", "برام", "بهم", "یه", "یک", "لطفا", "تو", "توی", "در", "مورد", "درباره", "راجع", "به", "از", "گوگل", "بگرد", "پیدا", "کن", "برام", "میخوام", "میخام", "بگو", "بگو", "لطفا", "چی", "چیه", "چیست", "رو", "و", "دربارش", "درباره‌اش", "درمورد", "برا", "من", "کمک", "با"))
            val query = q.joinToString(" ").trim()
            if (query.isNotEmpty()) return Plan.WebSearch(query)
            if (searchIdx >= 0) return Plan.Say("چی رو جستجو کنم؟")
        }

        // ---- 9) open a website / app / settings / url
        val siteKey = tk.firstOrNull { it in SITE_PREFIX }
        if (siteKey != null && (hasOpen() || tk.size <= 2 || hasAny("سایت", "وبسایت", "سایتش"))) {
            // Apps that also have a website (telegram, youtube, …) are opened as apps first;
            // the executor falls back to the website when the app is not installed.
            if (hasAny("سایت", "وبسایت", "سایتش") || BUILTIN_APPS[siteKey] == null) return Plan.OpenUrl(SITE_PREFIX[siteKey]!!)
            val appQ = appTarget(tk)
            if (appQ.isNotEmpty()) return Plan.OpenApp(appQ)
            return Plan.OpenUrl(SITE_PREFIX[siteKey]!!)
        }
        if (hasOpen() || phrase("باز شه") || phrase("بازش کن") || tk.firstOrNull() == "باز") {
            // settings sub pages first
            val page = settingsPage(tk)
            if (page != null && hasAny("تنظیمات", "settings", "صفحه", "صفحرو")) {
                // «وای فای رو باز کن» is a toggle, not a settings page; toggles were already handled above.
                return Plan.OpenSettings(page)
            }
            val target = appTarget(tk)
            if (target.isNotEmpty()) {
                return if (target.startsWith("http://") || target.startsWith("https://")) Plan.OpenUrl(target) else Plan.OpenApp(target)
            }
            return Plan.Say("چی رو باز کنم؟")
        }

        // ---- 10) fallback: a remaining phrase is treated as a web search when enabled
        if (allowWebSearch) {
            val q = tk.filter { it !in NOISE }.joinToString(" ").trim()
            if (q.isNotEmpty() && q.count { it == ' ' } >= 0 && tk.size >= 1 && !isOnlyNoise(tk)) return Plan.WebSearch(q)
        }
        return null
    }

    private fun isOnlyNoise(tk: List<String>): Boolean = tk.all { it in NOISE }

    private fun settingsPage(tk: List<String>): SettingsPage? {
        val has = { w: String -> w in tk }
        return when {
            has("وایفای") || has("وایفایو") -> SettingsPage.WIFI
            has("هاتاسپات") -> SettingsPage.HOTSPOT
            has("بلوتوث") || has("بلوتوثو") -> SettingsPage.BLUETOOTH
            has("دیتا") -> SettingsPage.DATA
            has("پرواز") -> SettingsPage.AIRPLANE
            has("صدا") || has("زنگ") || has("ولوم") || has("لرزش") -> SettingsPage.SOUND
            has("نمایش") || has("نمایشگر") || has("روشنایی") || has("نور") || has("دیوار") -> SettingsPage.DISPLAY
            has("باتری") || has("شارژ") -> SettingsPage.BATTERY
            has("برنامه") || has("اپ") || has("اپلیکیشن") || has("اپ ها") -> SettingsPage.APPS
            has("مکان") || has("لوکیشن") -> SettingsPage.LOCATION
            has("تاریخ") || has("زمان") || has("ساعت") -> SettingsPage.DATE
            has("درباره") || has("گوشی") || has("دستگاه") || has("about") -> SettingsPage.ABOUT
            has("دسترس") || has("دسترسی") || has("accessibility") -> SettingsPage.ACCESSIBILITY
            has("اعلان") || has("اعلانها") -> SettingsPage.NOTIFICATIONS
            has("تنظیمات") || has("settings") -> SettingsPage.HOME
            else -> null
        }
    }

    private val APP_NOISE = setOf(
        "باز", "بازش", "کن", "کنی", "کنید", "کنه", "بکن", "اوپن", "اجرا", "رو", "و", "یه", "یک", "لطفا", "برام", "برای", "من",
        "بهم", "برا", "اپ", "اپلیکیشن", "برنامه", "نرم افزار", "بازکن", "بازکنید", "استارت", "باز", "شه", "بشه", "لطفن", "بکن"
    )

    /** Remaining words after stripping open-verbs. Returns URL if a link is spoken, otherwise the app name. */
    fun appTarget(tk: List<String>): String {
        val words = tk.filter { it !in APP_NOISE }
        val joined = words.joinToString(" ")
        // URL / domain spoken: example.com, https://..., site.ir
        val domainish = words.firstOrNull { it.contains('.') && it.length >= 4 && !it.startsWith('.') && !it.endsWith('.') }
        if (domainish != null) {
            val d = domainish.lowercase()
            return if (d.startsWith("http")) d else "https://$d"
        }
        return joined.trim()
    }

    /** «ساعت ۷ و نیم» / «۷ و ۳۰» / «ساعت 7:30» / «ساعت 7» → (hour, minute) in 24h. */
    fun parseClock(tk: List<String>): Pair<Int, Int>? {
        val cleaned = tk.map { it.replace(":", " ") }.flatMap { it.split(' ') }.filter { it.isNotEmpty() }
        // direct "7 30" or "7:30" pattern first
        for (i in cleaned.indices) {
            val n = cleaned[i].toIntOrNull() ?: continue
            if (n in 0..24) {
                var minute = 0
                val next = cleaned.getOrNull(i + 1)
                if (next != null && next != "و" && next != "و" && next != "نیم" && next != "ربع") {
                    val m = next.toIntOrNull()
                    if (m != null && m in 0..59 && next.length <= 2) { minute = m; return to24(n, minute, tk) }
                }
                when {
                    cleaned.getOrNull(i + 1) == "و" && cleaned.getOrNull(i + 2) == "نیم" -> minute = 30
                    cleaned.getOrNull(i + 1) == "نیم" -> minute = 30
                    cleaned.getOrNull(i + 1) == "ربع" -> minute = 15
                    cleaned.getOrNull(i + 1) == "و" && cleaned.getOrNull(i + 2) == "ربع" -> minute = 15
                    cleaned.getOrNull(i + 1) == "و" -> {
                        val m = cleaned.getOrNull(i + 2)?.toIntOrNull()
                        if (m != null && m in 0..59) minute = m
                    }
                }
                return to24(n, minute, tk)
            }
        }
        // Persian number words
        val words = cleaned.map { if (it == "و") "+" else it }
        val digitWords = tk.map { it }.filter { it != "و" }
        var hour: Int? = null
        var minute = 0
        var afterPlus = false
        for (w in words) {
            if (w == "+") { if (hour != null) afterPlus = true; continue }
            if (afterPlus && minute == 0 && (w == "نیم" || w == "نیمه")) { minute = 30; continue }
            if (afterPlus && minute == 0 && w == "ربع") { minute = 15; continue }
            val v = Commands.parseNumber(w) ?: continue
            if (hour == null) { if (v in 0..24) hour = v } else if (afterPlus && minute == 0) minute = v
        }
        if (hour != null) return to24(hour, minute, tk)
        if (tk.any { it == "نصف" || it == "نصف شب" } || tk.contains("شب")) {
            return if (tk.contains("شب")) Pair(0, 0) else null
        }
        return null
    }

    private fun to24(hour: Int, minute: Int, tk: List<String>): Pair<Int, Int> {
        var h = hour
        val hasEvening = tk.any { it == "عصر" || it == "شب" || it == "بعدازظهر" || it == "بعد از ظهر" || it == "pm" }
        val hasMorning = tk.any { it == "صبح" || it == "بامداد" || it == "am" }
        if (hasEvening && h in 1..11) h += 12
        if (hasMorning && h == 12) h = 0
        if (h == 24) h = 0
        return Pair(h, minute)
    }

    /** «۵ دقیقه» → 300، «یک ساعت» → 3600، «۲ ساعت و نیم» → 9000، «۳۰ ثانیه» → 30. */
    fun parseDuration(tk: List<String>): Int? {
        val unitMinute = tk.any { it.startsWith("دقیقه") }
        val unitHour = tk.any { it.startsWith("ساعت") }
        val unitSecond = tk.any { it.startsWith("ثانیه") }
        var total = 0
        var found = false
        for (i in tk.indices) {
            val t = tk[i]
            val n = t.toIntOrNull() ?: Commands.parseNumber(t)
            if (n != null) {
                val next = tk.getOrNull(i + 1) ?: ""
                val next2 = tk.getOrNull(i + 2) ?: ""
                when {
                    next.startsWith("ساعت") -> {
                        total += n * 3600; found = true
                        val after = if (next2 == "و") tk.getOrNull(i + 3) ?: "" else next2
                        if (after == "نیم" || after == "نیمه") total += 1800
                        else if (after == "ربع") total += 900
                    }
                    next.startsWith("دقیقه") -> {
                        total += n * 60; found = true
                        val after = if (next2 == "و") tk.getOrNull(i + 3) ?: "" else next2
                        if (after == "نیم" || after == "نیمه") total += 30
                    }
                    next.startsWith("ثانیه") -> { total += n; found = true }
                }
            }
        }
        if (!found) {
            // «نیم ساعت» / «یک ربع»
            if (tk.any { it == "نیم" } && unitHour) return 1800
            if (tk.any { it == "ربع" } && unitHour) return 900
            if (tk.any { it == "نیم" } && unitMinute) return 30
        }
        // "نیم ساعت" also produces found=false because hour word precedes نیم
        if (!found && unitHour && tk.any { it == "نیم" }) return 1800
        return if (found) total else null
    }
}
