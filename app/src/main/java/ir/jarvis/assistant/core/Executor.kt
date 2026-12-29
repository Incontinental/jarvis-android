package ir.jarvis.assistant.core

import android.Manifest
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.provider.AlarmClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import ir.jarvis.assistant.JarvisApp
import ir.jarvis.assistant.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Calendar

data class ExecResult(val ok: Boolean, val reply: String)

/** Runs a [Plan] against the Android system and returns a short Persian reply. */
class Executor(context: Context) {

    private val app: Context = context.applicationContext
    private val audio: AudioManager? get() = app.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    @Volatile private var torchOn = false
    @Volatile private var torchCameraId: String? = null

    suspend fun execute(plan: Plan): ExecResult = when (plan) {
        is Plan.Flashlight -> flashlight(if (plan.toggle) !torchOn else plan.on)
        Plan.Lock -> lock()
        Plan.PowerMenu -> global(6, "منوی خاموشی باز شد.", ACCESS_MSG)
        Plan.PowerOff -> powerOff()
        Plan.Reboot -> reboot()
        is Plan.Wifi -> wifi(plan.on)
        is Plan.Hotspot -> hotspot(plan.on)
        is Plan.Bluetooth -> bluetooth(plan.on)
        is Plan.Airplane -> airplane(plan.on)
        is Plan.MobileData -> mobileData(plan.on)
        is Plan.Location -> location(plan.on)
        is Plan.Volume -> volume(plan.action)
        is Plan.Ringer -> ringer(plan.mode)
        is Plan.Media -> media(plan.action)
        Plan.Screenshot -> screenshot()
        Plan.GoHome -> goHome()
        Plan.Back -> global(1, "برگشتم عقب.", ACCESS_MSG)
        Plan.Recents -> global(3, "برنامه‌های اخیر باز شد.", ACCESS_MSG)
        Plan.QuickSettings -> global(5, "تنظیمات سریع باز شد.", ACCESS_MSG)
        Plan.Notifications -> global(4, "نوار اعلان‌ها باز شد.", ACCESS_MSG)
        is Plan.OpenApp -> openApp(plan.query)
        is Plan.WebSearch -> webSearch(plan.query)
        is Plan.OpenUrl -> openUrl(plan.url)
        is Plan.OpenSettings -> openSettings(plan.page)
        is Plan.Alarm -> setAlarm(plan.hour, plan.minute)
        is Plan.Timer -> setTimer(plan.seconds)
        Plan.Time -> sayTime()
        Plan.Date -> sayDate()
        Plan.Battery -> sayBattery()
        is Plan.Say -> ExecResult(true, plan.text)
        Plan.Greet -> ExecResult(true, greeting())
        Plan.Thanks -> ExecResult(true, "خواهش می‌کنم! کاری بود در خدمتم.")
        Plan.Who -> ExecResult(true, "من جارویس هستم؛ دستیار صوتی گوشیت. بگو «کمک» تا بگم چه کارهایی بلدم.")
        Plan.Help -> ExecResult(true, HELP)
        Plan.Sleep -> ExecResult(true, "باشه، فعلاً گوش نمی‌دم. برای برگشتن، توی برنامه یا اعلان، شنونده رو دوباره روشن کن.")
    }

    // ------------------------------------------------------------------ flashlight & lock

    private fun flashlight(on: Boolean): ExecResult {
        val cm = app.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: return ExecResult(false, "دوربین گوشی در دسترس نیست.")
        return try {
            val id = torchCameraId ?: cm.cameraIdList.firstOrNull { cam ->
                try { cm.getCameraCharacteristics(cam).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } catch (t: Throwable) { false }
            } ?: return ExecResult(false, "این گوشی چراغ قوه نداره.")
            torchCameraId = id
            cm.setTorchMode(id, on)
            torchOn = on
            ExecResult(true, if (on) "چراغ قوه روشن شد." else "چراغ قوه خاموش شد.")
        } catch (t: Throwable) {
            ExecResult(false, "چراغ قوه الان در دسترس نیست؛ ممکنه دوربین در حال استفاده باشه.")
        }
    }

    private fun lock(): ExecResult {
        val dpm = app.getSystemService(Context.DEVICE_POLICY_SERVICE) as? android.app.admin.DevicePolicyManager
        if (dpm != null && JarvisDeviceAdminReceiver.isActive(app)) {
            return try {
                dpm.lockNow()
                ExecResult(true, "گوشی قفل شد.")
            } catch (t: Throwable) { lockViaAccessibility() }
        }
        return lockViaAccessibility()
    }

    private fun lockViaAccessibility(): ExecResult {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && JarvisAccessibilityService.perform(8)) {
            return ExecResult(true, "صفحه قفل شد.")
        }
        return ExecResult(false, "برای قفل کردن گوشی، توی JARVIS «مدیریت دستگاه» یا «دسترس‌پذیری» رو فعال کن.")
    }

    private fun global(action: Int, okMsg: String, failMsg: String): ExecResult =
        if (JarvisAccessibilityService.perform(action)) ExecResult(true, okMsg) else ExecResult(false, failMsg)

    private fun screenshot(): ExecResult {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return ExecResult(false, "گرفتن اسکرین‌شات با صدا از اندروید ۹ به بعد ممکنه.")
        return global(9, "اسکرین‌شات گرفته شد.", "برای گرفتن اسکرین‌شات، سرویس دسترس‌پذیری JARVIS رو روشن کن.")
    }

    private fun goHome(): ExecResult {
        if (JarvisAccessibilityService.perform(2)) return ExecResult(true, "برگشتم به صفحه اصلی.")
        return try {
            val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            app.startActivity(home)
            ExecResult(true, "برگشتم به صفحه اصلی.")
        } catch (t: Throwable) { ExecResult(false, ACCESS_MSG) }
    }

    // ------------------------------------------------------------------ power

    private fun useRoot(): Boolean = JarvisState.prefs.useRoot

    private suspend fun rootRun(command: String): Pair<Int, String> = withContext(Dispatchers.IO) {
        if (!useRoot()) return@withContext Pair(-1, "root off")
        RootShell.run(command)
    }

    private suspend fun powerOff(): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("svc power shutdown")
            if (code == 0) return ExecResult(true, "دارم گوشی رو خاموش می‌کنم.")
        }
        if (JarvisDeviceAdminReceiver.isDeviceOwner(app)) {
            val dpm = app.getSystemService(Context.DEVICE_POLICY_SERVICE) as? android.app.admin.DevicePolicyManager
            return try {
                if (dpm != null) { dpm.reboot(JarvisDeviceAdminReceiver.component(app)); ExecResult(true, "گوشی در حال ری‌استارت شدنه.") } else ExecResult(false, "ری‌استارت انجام نشد.")
            } catch (t: Throwable) { ExecResult(false, "ری‌استارت انجام نشد.") }
        }
        if (JarvisAccessibilityService.perform(6)) {
            return ExecResult(false, "خاموش کردن مستقیم گوشی فقط با روت یا Device Owner ممکنه. منوی خاموشی رو باز کردم؛ «خاموش» رو بزن.")
        }
        return ExecResult(false, "خاموش کردن مستقیم گوشی از یک برنامه فقط با روت یا Device Owner ممکنه. از دکمه پاور گوشی استفاده کن.")
    }

    private suspend fun reboot(): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("reboot")
            if (code == 0) return ExecResult(true, "گوشی داره ری‌استارت میشه.")
        }
        if (JarvisDeviceAdminReceiver.isDeviceOwner(app)) {
            val dpm = app.getSystemService(Context.DEVICE_POLICY_SERVICE) as? android.app.admin.DevicePolicyManager
            return try {
                if (dpm != null) { dpm.reboot(JarvisDeviceAdminReceiver.component(app)); ExecResult(true, "گوشی داره ری‌استارت میشه.") } else ExecResult(false, "ری‌استارت انجام نشد.")
            } catch (t: Throwable) { ExecResult(false, "ری‌استارت انجام نشد.") }
        }
        if (JarvisAccessibilityService.perform(6)) {
            return ExecResult(false, "ری‌استارت مستقیم فقط با روت یا Device Owner ممکنه. منوی خاموشی رو باز کردم؛ «ری‌استارت» رو بزن.")
        }
        return ExecResult(false, "ری‌استارت مستقیم فقط با روت یا Device Owner ممکنه.")
    }

    // ------------------------------------------------------------------ connectivity toggles

    private suspend fun wifi(on: Boolean): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("svc wifi " + if (on) "enable" else "disable")
            if (code == 0) return ExecResult(true, if (on) "وای‌فای روشن شد." else "وای‌فای خاموش شد.")
        }
        val wm = app.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val cur = try { wm?.isWifiEnabled } catch (t: Throwable) { null }
        if (cur == on) return ExecResult(true, if (on) "وای‌فای همین الان روشنه." else "وای‌فای همین الان خاموشه.")
        val intent = if (Build.VERSION.SDK_INT >= 29) Intent(Settings.Panel.ACTION_WIFI) else Intent(Settings.ACTION_WIFI_SETTINGS)
        openPanel(intent, "وای‌فای")
        return ExecResult(true, "اندروید اجازه نمی‌ده برنامه مستقیم وای‌فای رو " + (if (on) "روشن" else "خاموش") + " کنه؛ پنلش رو باز کردم، خودت تأیید کن.")
    }

    private suspend fun mobileData(on: Boolean): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("svc data " + if (on) "enable" else "disable")
            if (code == 0) return ExecResult(true, if (on) "دیتای موبایل روشن شد." else "دیتای موبایل خاموش شد.")
        }
        val intent = if (Build.VERSION.SDK_INT >= 29) Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY) else Intent(Settings.ACTION_WIRELESS_SETTINGS)
        openPanel(intent, "دیتای موبایل")
        return ExecResult(true, "برای " + (if (on) "روشن" else "خاموش") + " کردن دیتای موبایل باید خودت تأیید کنی؛ پنل اینترنت باز شد.")
    }

    private suspend fun bluetooth(on: Boolean): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("cmd bluetooth_manager " + if (on) "enable" else "disable")
            if (code == 0) return ExecResult(true, if (on) "بلوتوث روشن شد." else "بلوتوث خاموش شد.")
        }
        val adapter = (app.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        val canRead = Build.VERSION.SDK_INT < 31 || ContextCompat.checkSelfPermission(app, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        val cur = if (canRead) try { adapter?.isEnabled } catch (t: Throwable) { null } else null
        if (cur == on) return ExecResult(true, if (on) "بلوتوث همین الان روشنه." else "بلوتوث همین الان خاموشه.")

        if (on && adapter != null && canRead) {
            try {
                val intent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)
                openPanel(intent, "بلوتوث")
                return ExecResult(true, "برای روشن کردن بلوتوث تأیید کن؛ پنجره‌اش باز شد.")
            } catch (t: Throwable) { /* fall through to settings */ }
        }
        if (!on && Build.VERSION.SDK_INT <= 30 && adapter != null) {
            try {
                @Suppress("DEPRECATION")
                val ok = adapter.disable()
                if (ok) return ExecResult(true, "بلوتوث خاموش شد.")
            } catch (t: Throwable) { /* fall through */ }
        }
        openPanel(Intent(Settings.ACTION_BLUETOOTH_SETTINGS), "بلوتوث")
        return ExecResult(true, "برای " + (if (on) "روشن" else "خاموش") + " کردن بلوتوث باید خودت تأیید کنی؛ تنظیمات بلوتوث باز شد.")
    }

    private suspend fun airplane(on: Boolean): ExecResult {
        if (useRoot()) {
            val (code, out) = rootRun("cmd connectivity airplane-mode " + if (on) "enable" else "disable")
            if (code == 0 && !out.contains("Unknown command", ignoreCase = true) && !out.contains("Exception", ignoreCase = true)) {
                return ExecResult(true, if (on) "حالت پرواز روشن شد." else "حالت پرواز خاموش شد.")
            }
        }
        val cur = try { Settings.Global.getInt(app.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1 } catch (t: Throwable) { false }
        if (cur == on) return ExecResult(true, if (on) "حالت پرواز همین الان روشنه." else "حالت پرواز همین الان خاموشه.")
        openPanel(Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS), "حالت پرواز")
        return ExecResult(true, "برای " + (if (on) "روشن" else "خاموش") + " کردن حالت پرواز باید خودت تأیید کنی؛ تنظیماتش باز شد.")
    }

    private suspend fun hotspot(on: Boolean): ExecResult {
        val prefs = JarvisState.prefs
        if (useRoot() && prefs.hotspotSsid.isNotBlank()) {
            val cmd = if (on) "cmd wifi start-softap " + prefs.hotspotSsid + " wpa2 " + prefs.hotspotPass else "cmd wifi stop-softap"
            val (code, _) = rootRun(cmd)
            if (code == 0) return ExecResult(true, if (on) "هات‌اسپات روشن شد." else "هات‌اسپات خاموش شد.")
        }
        if (!on && useRoot()) {
            val (code, _) = rootRun("cmd wifi stop-softap")
            if (code == 0) return ExecResult(true, "هات‌اسپات خاموش شد.")
        }
        openPanel(Intent(Settings.ACTION_WIRELESS_SETTINGS), "هات‌اسپات")
        val extra = if (on && useRoot()) " اگه اسم و رمز هات‌اسپات رو توی تنظیمات JARVIS وارد کنی، با روت خودکار روشنش می‌کنم." else ""
        return ExecResult(true, "برای " + (if (on) "روشن" else "خاموش") + " کردن هات‌اسپات باید خودت تأیید کنی؛ تنظیماتش باز شد." + extra)
    }

    private suspend fun location(on: Boolean): ExecResult {
        if (useRoot()) {
            val (code, _) = rootRun("cmd location set-location-enabled " + on)
            if (code == 0) return ExecResult(true, if (on) "مکان روشن شد." else "مکان خاموش شد.")
            val (code2, _) = rootRun("settings put secure location_mode " + if (on) "3" else "0")
            if (code2 == 0) return ExecResult(true, if (on) "مکان روشن شد." else "مکان خاموش شد.")
        }
        openPanel(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), "مکان")
        return ExecResult(true, "برای " + (if (on) "روشن" else "خاموش") + " کردن مکان باید خودت تأیید کنی؛ تنظیمات موقعیت مکانی باز شد.")
    }

    // ------------------------------------------------------------------ sound

    private fun volume(action: Plan.VolumeAction): ExecResult {
        val am = audio ?: return ExecResult(false, "سیستم صدا در دسترس نیست.")
        return try {
            when (action) {
                Plan.VolumeAction.UP -> { am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI); ExecResult(true, "صدا زیاد شد.") }
                Plan.VolumeAction.DOWN -> { am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI); ExecResult(true, "صدا کم شد.") }
                Plan.VolumeAction.MAX -> { am.setStreamVolume(AudioManager.STREAM_MUSIC, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC), AudioManager.FLAG_SHOW_UI); ExecResult(true, "صدا روی حداکثر قرار گرفت.") }
                Plan.VolumeAction.MUTE -> {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI)
                    if (!am.isStreamMute(AudioManager.STREAM_MUSIC)) {
                        @Suppress("DEPRECATION") am.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
                    }
                    ExecResult(true, "صدا قطع شد.")
                }
                Plan.VolumeAction.UNMUTE -> {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI)
                    if (am.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) am.setStreamVolume(AudioManager.STREAM_MUSIC, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC) / 2, 0)
                    ExecResult(true, "صدا وصل شد.")
                }
            }
        } catch (t: Throwable) { ExecResult(false, "تغییر صدا انجام نشد.") }
    }

    private fun ringer(mode: Plan.RingerMode): ExecResult {
        val am = audio ?: return ExecResult(false, "سیستم صدا در دسترس نیست.")
        return try {
            when (mode) {
                Plan.RingerMode.VIBRATE -> { am.ringerMode = AudioManager.RINGER_MODE_VIBRATE; ExecResult(true, "گوشی روی لرزشی قرار گرفت.") }
                Plan.RingerMode.NORMAL -> { am.ringerMode = AudioManager.RINGER_MODE_NORMAL; ExecResult(true, "حالت عادی و زنگ برگشت.") }
                Plan.RingerMode.SILENT -> {
                    am.ringerMode = AudioManager.RINGER_MODE_SILENT
                    if (am.ringerMode == AudioManager.RINGER_MODE_SILENT) ExecResult(true, "گوشی بی‌صدا شد.")
                    else { am.ringerMode = AudioManager.RINGER_MODE_VIBRATE; ExecResult(false, "برای بی‌صدا کردن کامل، دسترسی «مزاحمت نده» لازمه؛ فعلاً روی لرزشی گذاشتم.") }
                }
            }
        } catch (t: Throwable) { ExecResult(false, "تغییر حالت صدا انجام نشد؛ ممکنه دسترسی «مزاحمت نده» لازم باشه.") }
    }

    private fun media(action: Plan.MediaAction): ExecResult {
        val am = audio ?: return ExecResult(false, "سیستم صدا در دسترس نیست.")
        val code: Int
        val reply: String
        when (action) {
            Plan.MediaAction.PLAY -> { code = KeyEvent.KEYCODE_MEDIA_PLAY; reply = "پخش شد." }
            Plan.MediaAction.PAUSE -> { code = KeyEvent.KEYCODE_MEDIA_PAUSE; reply = "پخش متوقف شد." }
            Plan.MediaAction.NEXT -> { code = KeyEvent.KEYCODE_MEDIA_NEXT; reply = "آهنگ بعدی." }
            Plan.MediaAction.PREVIOUS -> { code = KeyEvent.KEYCODE_MEDIA_PREVIOUS; reply = "آهنگ قبلی." }
        }
        return try {
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
            ExecResult(true, reply)
        } catch (t: Throwable) { ExecResult(false, "کنترل پخش موسیقی انجام نشد.") }
    }

    // ------------------------------------------------------------------ apps, web, settings

    private fun openApp(query: String): ExecResult {
        val q = query.trim()
        if (q.isEmpty()) return ExecResult(false, "اسم برنامه رو نگفتی.")
        val candidates = AppLauncher.resolve(app, q)
        if (candidates.isEmpty()) {
            val site = webForApp(q)
            if (site != null) return openUrl(site, label = q, okMsg = "برنامه «" + q + "» نصب نبود؛ نسخه وبش رو باز کردم.")
            return ExecResult(false, "برنامه‌ای به اسم «" + q + "» پیدا نکردم.")
        }
        val target = candidates.first()
        val intent = AppLauncher.launchIntent(app, target.pkg) ?: return ExecResult(false, "برنامه «" + target.label + "» باز نشد.")
        launchWithFallback(intent, target.label)
        return ExecResult(true, "«" + target.label + "» باز شد.")
    }

    /** Well-known websites for apps that may not be installed; keeps «تلگرام رو باز کن» useful. */
    private fun webForApp(q: String): String? {
        val k = q.lowercase()
        fun has(vararg w: String) = w.any { k.contains(it) }
        return when {
            has("telegram", "تلگرام") -> "https://web.telegram.org"
            has("whatsapp", "واتساپ", "واتس اپ", "واتس") -> "https://web.whatsapp.com"
            has("instagram", "اینستاگرام", "اینستا") -> "https://www.instagram.com"
            has("youtube", "یوتیوب") -> "https://www.youtube.com"
            has("google", "گوگل") && !has("translate", "مترجم") -> "https://www.google.com"
            has("digikala", "دیجی کالا") -> "https://www.digikala.com"
            has("aparat", "آپارات") -> "https://www.aparat.com"
            has("wikipedia", "ویکی پدیا") -> "https://fa.wikipedia.org"
            has("github", "گیت هاب") -> "https://github.com"
            else -> null
        }
    }

    private fun webSearch(query: String): ExecResult {
        val url = "https://www.google.com/search?q=" + Uri.encode(query)
        return openUrl(url, "جستجو: " + query, "دارم «" + query + "» رو جستجو می‌کنم.")
    }

    private fun openUrl(url: String, label: String? = null, okMsg: String = "سایت باز شد."): ExecResult {
        val fixed = if (url.startsWith("http://") || url.startsWith("https://")) url else "https://" + url
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(fixed))
            launchWithFallback(intent, label ?: "سایت")
            ExecResult(true, okMsg)
        } catch (t: Throwable) { ExecResult(false, "مرورگری برای باز کردن لینک پیدا نشد.") }
    }

    private fun openSettings(page: SettingsPage): ExecResult {
        val action = when (page) {
            SettingsPage.WIFI -> Settings.ACTION_WIFI_SETTINGS
            SettingsPage.HOTSPOT -> Settings.ACTION_WIRELESS_SETTINGS
            SettingsPage.BLUETOOTH -> Settings.ACTION_BLUETOOTH_SETTINGS
            SettingsPage.DATA -> if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_WIRELESS_SETTINGS
            SettingsPage.AIRPLANE -> Settings.ACTION_AIRPLANE_MODE_SETTINGS
            SettingsPage.SOUND -> Settings.ACTION_SOUND_SETTINGS
            SettingsPage.DISPLAY -> Settings.ACTION_DISPLAY_SETTINGS
            SettingsPage.BATTERY -> "android.settings.BATTERY_SAVER_SETTINGS"
            SettingsPage.APPS -> Settings.ACTION_APPLICATION_SETTINGS
            SettingsPage.LOCATION -> Settings.ACTION_LOCATION_SOURCE_SETTINGS
            SettingsPage.DATE -> Settings.ACTION_DATE_SETTINGS
            SettingsPage.ABOUT -> Settings.ACTION_DEVICE_INFO_SETTINGS
            SettingsPage.ACCESSIBILITY -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            SettingsPage.NOTIFICATIONS -> Settings.ACTION_SETTINGS
            SettingsPage.HOME -> Settings.ACTION_SETTINGS
        }
        return try {
            launchWithFallback(Intent(action), "تنظیمات")
            ExecResult(true, "تنظیمات باز شد.")
        } catch (t: Throwable) { ExecResult(false, "باز کردن تنظیمات انجام نشد.") }
    }

    private fun setAlarm(hour: Int, minute: Int): ExecResult {
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, minute)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            .putExtra(AlarmClock.EXTRA_MESSAGE, "JARVIS")
        return try {
            launchWithFallback(intent, "آلارم")
            ExecResult(true, "آلارم برای ساعت " + Commands.two(hour) + ":" + Commands.two(minute) + " تنظیم شد.")
        } catch (t: Throwable) { ExecResult(false, "برنامه ساعت روی گوشی پیدا نشد.") }
    }

    private fun setTimer(seconds: Int): ExecResult {
        val intent = Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            .putExtra(AlarmClock.EXTRA_MESSAGE, "تایمر JARVIS")
        return try {
            launchWithFallback(intent, "تایمر")
            ExecResult(true, "تایمر برای " + durationText(seconds) + " تنظیم شد.")
        } catch (t: Throwable) { ExecResult(false, "برنامه ساعت روی گوشی پیدا نشد.") }
    }

    private fun durationText(seconds: Int): String {
        val h = seconds / 3600
        val m = (seconds % 3600) / 60
        val s = seconds % 60
        val parts = ArrayList<String>()
        if (h > 0) parts.add(Commands.faNum(h) + " ساعت")
        if (m > 0) parts.add(Commands.faNum(m) + " دقیقه")
        if (s > 0) parts.add(Commands.faNum(s) + " ثانیه")
        return if (parts.isEmpty()) "صفر ثانیه" else parts.joinToString(" و ")
    }

    // ------------------------------------------------------------------ information

    private fun sayTime(): ExecResult {
        val c = Calendar.getInstance()
        val h = c.get(Calendar.HOUR_OF_DAY)
        val m = c.get(Calendar.MINUTE)
        return ExecResult(true, "الان ساعت " + Commands.two(h) + " و " + Commands.faNum(m) + " دقیقه‌ست.")
    }

    private fun sayDate(): ExecResult {
        val c = Calendar.getInstance()
        val j = Commands.toJalali(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
        val gMonths = arrayOf("ژانویه", "فوریه", "مارس", "آوریل", "مه", "ژوئن", "ژوئیه", "اوت", "سپتامبر", "اکتبر", "نوامبر", "دسامبر")
        val g = Commands.faNum(c.get(Calendar.DAY_OF_MONTH)) + " " + gMonths[c.get(Calendar.MONTH)] + " " + Commands.faNum(c.get(Calendar.YEAR))
        return ExecResult(true, "امروز " + Commands.faNum(j.day) + " " + Commands.jalaliMonthName(j.month) + " " + Commands.faNum(j.year) + " است؛ برابر با " + g + " میلادی.")
    }

    private fun sayBattery(): ExecResult {
        var pct = -1
        var charging = false
        try {
            val bm = app.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            val sticky = app.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val status = sticky?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            if (pct < 0) {
                val level = sticky?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
                val scale = sticky?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
                if (level >= 0 && scale > 0) pct = (level * 100) / scale
            }
        } catch (t: Throwable) { /* keep -1 */ }
        if (pct < 0) return ExecResult(false, "نتونستم میزان شارژ رو بخونم.")
        val extra = if (charging) " و در حال شارژه" else ""
        return ExecResult(true, "شارژ گوشی " + Commands.faNum(pct) + " درصده" + extra + ".")
    }

    private fun greeting(): String {
        val h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        val part = when (h) { in 5..11 -> "صبح بخیر!"; in 12..16 -> "ظهر بخیر!"; in 17..20 -> "عصر بخیر!"; else -> "شب بخیر!" }
        return part + " جارویس در خدمته. چی لازم داری؟"
    }

    // ------------------------------------------------------------------ launching from background

    private fun openPanel(intent: Intent, label: String) {
        launchWithFallback(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), label)
    }

    /** Starts an activity; if Android refuses (background start on 10+), posts a tappable notification. */
    private fun launchWithFallback(intent: Intent, label: String) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pending = PendingIntent.getActivity(
            app, (label.hashCode() and 0xFFFF),
            Intent(intent), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val started = try {
            OverlayHelper.launch(app, intent) { notifyOpen(label, pending) }
        } catch (t: Throwable) { false }
        if (!started) notifyOpen(label, pending)
    }

    private fun notifyOpen(label: String, pending: PendingIntent) {
        try {
            if (!NotificationManagerCompat.from(app).areNotificationsEnabled()) return
            val n = NotificationCompat.Builder(app, JarvisApp.CH_ALERT)
                .setSmallIcon(R.drawable.ic_stat_jarvis)
                .setContentTitle("JARVIS")
                .setContentText("برای ادامه بزن: " + label)
                .setContentIntent(pending)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .build()
            NotificationManagerCompat.from(app).notify(2001 + (label.hashCode() and 0xFF), n)
        } catch (t: Throwable) { /* notifications unavailable */ }
    }

    companion object {
        private const val ACCESS_MSG = "برای این کار سرویس دسترس‌پذیری JARVIS رو روشن کن (توی برنامه، بخش دسترس‌پذیری)."

        const val HELP = "این کارها رو بلدم: چراغ قوه رو روشن یا خاموش کنم، گوشی رو قفل کنم، وای‌فای، بلوتوث، هات‌اسپات، دیتا، حالت پرواز و مکان رو کنترل کنم، صدا و موسیقی رو تنظیم کنم، اسکرین‌شات بگیرم، برنامه‌ها و سایت‌ها رو باز کنم، توی گوگل جستجو کنم، آلارم و تایمر بذارم، و ساعت، تاریخ و شارژ رو بگم. با روت می‌تونم گوشی رو هم خاموش کنم."
    }
}
