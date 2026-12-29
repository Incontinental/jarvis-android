package ir.jarvis.assistant.core

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo

/** Finds installed apps by (Persian or English) name. */
object AppLauncher {

    data class AppEntry(val pkg: String, val label: String, val norm: String)

    /** Persian/English everyday name → fragment of the package or the English label. */
    private val ALIASES: Map<String, List<String>> = mapOf(
        "تلگرام" to listOf("telegram"), "تیلگرام" to listOf("telegram"),
        "واتساپ" to listOf("whatsapp"), "واتس اپ" to listOf("whatsapp"), "واستاپ" to listOf("whatsapp"),
        "اینستاگرام" to listOf("instagram"), "اینستا" to listOf("instagram"),
        "یوتیوب" to listOf("youtube"),
        "کروم" to listOf("chrome"), "گوگل کروم" to listOf("chrome"),
        "فایرفاکس" to listOf("firefox"),
        "مرورگر" to listOf("browser", "chrome", "firefox", "opera", "brave"),
        "جیمیل" to listOf("gmail"),
        "گوگل مپ" to listOf("maps"), "مپ" to listOf("maps"), "نقشه" to listOf("maps"),
        "دوربین" to listOf("camera"),
        "گالری" to listOf("gallery", "photos"), "عکس ها" to listOf("photos", "gallery"),
        "ماشین حساب" to listOf("calculator", "calc"),
        "ساعت" to listOf("clock", "deskclock"),
        "تقویم" to listOf("calendar"),
        "تنظیمات" to listOf("settings"),
        "پلی استور" to listOf("vending", "play"),
        "کافه بازار" to listOf("bazaar", "cafebazaar"),
        "تلگرام ایکس" to listOf("telegram"),
        "اسپاتیفای" to listOf("spotify"),
        "نتفلیکس" to listOf("netflix"),
        "دیجی کالا" to listOf("digikala"),
        "آپارات" to listOf("aparat"),
        "اسنپ" to listOf("snapp"),
        "تپسی" to listOf("tapsi"),
        "بانک" to listOf("bank"),
        "پیامک" to listOf("messaging", "sms", "messages"), "پیام ها" to listOf("messaging", "sms"),
        "مخاطبین" to listOf("contacts", "dialer"), "دفترچه تلفن" to listOf("contacts"),
        "تلفن" to listOf("dialer", "phone"), "دیالر" to listOf("dialer"),
        "فایل" to listOf("documents", "files"), "مدیر فایل" to listOf("documents", "files"),
        "یادداشت" to listOf("keep", "notes", "memo"),
        "مترجم" to listOf("translate"),
        "موسیقی" to listOf("music"),
        "پادکست" to listOf("podcast"),
        "هوا" to listOf("weather"),
        "کد" to listOf("termux")
    )

    private fun norm(s: String) = Commands.normalize(s).replace(" ", "")

    fun installed(ctx: Context): List<AppEntry> {
        val pm = ctx.packageManager
        val intent = Intent(Intent.ACTION_MAIN, null).addCategory(Intent.CATEGORY_LAUNCHER)
        val list: List<ResolveInfo> = try {
            pm.queryIntentActivities(intent, PackageManager.MATCH_ALL)
        } catch (t: Throwable) { emptyList() }
        val seen = HashSet<String>()
        val out = ArrayList<AppEntry>(list.size)
        for (ri in list) {
            val pkg = ri.activityInfo?.packageName ?: continue
            if (pkg == ctx.packageName || pkg == ctx.packageName + ".debug") continue
            if (!seen.add(pkg)) continue
            val label = try { ri.loadLabel(pm)?.toString() ?: pkg } catch (t: Throwable) { pkg }
            out.add(AppEntry(pkg, label, norm(label)))
        }
        return out.sortedBy { it.label.lowercase() }
    }

    /** Ranked package candidates for a spoken app name. Empty list = nothing plausible. */
    fun resolve(ctx: Context, query: String): List<AppEntry> {
        val qRaw = Commands.canonical(query).replace(" ", "")
        if (qRaw.isEmpty()) return emptyList()
        val apps = installed(ctx)
        if (apps.isEmpty()) return emptyList()

        val targets = LinkedHashSet<String>()
        targets.add(qRaw)
        ALIASES[qRaw]?.let { targets.addAll(it) }
        // also try without the Persian suffix marks
        val qAscii = qRaw

        val scored = ArrayList<Pair<Int, AppEntry>>()
        for (app in apps) {
            var best = 0
            val pkgNorm = app.pkg.substringAfterLast('.').replace("_", "").lowercase()
            val labelNorm = app.norm
            for (t in targets) {
                val tt = t.replace(" ", "").lowercase()
                if (tt.isEmpty()) continue
                val score = when {
                    labelNorm == tt || pkgNorm == tt -> 100
                    labelNorm.startsWith(tt) && tt.length >= 3 -> 86
                    pkgNorm.startsWith(tt) && tt.length >= 3 -> 84
                    labelNorm.contains(tt) && tt.length >= 3 -> 74
                    tt.contains(labelNorm) && labelNorm.length >= 4 -> 70
                    pkgNorm.contains(tt) && tt.length >= 4 -> 66
                    else -> 0
                }
                if (score > best) best = score
            }
            if (best > 0) scored.add(best to app)
        }
        return scored.sortedWith(compareByDescending<Pair<Int, AppEntry>> { it.first }.thenBy { it.second.label.length })
            .map { it.second }
    }

    /** Full launch intent for a package, or null. */
    fun launchIntent(ctx: Context, pkg: String): Intent? {
        return try { ctx.packageManager.getLaunchIntentForPackage(pkg) } catch (t: Throwable) { null }
    }
}
