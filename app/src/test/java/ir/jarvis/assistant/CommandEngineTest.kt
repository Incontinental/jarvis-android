package ir.jarvis.assistant

import ir.jarvis.assistant.core.CommandEngine
import ir.jarvis.assistant.core.Commands
import ir.jarvis.assistant.core.CustomRule
import ir.jarvis.assistant.core.Plan
import ir.jarvis.assistant.core.SettingsPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandEngineTest {

    private fun p(text: String, rules: List<CustomRule> = emptyList(), web: Boolean = true): Plan? =
        CommandEngine.parse(text, rules, web)

    // ---------- normalisation
    @Test fun normalisesArabicLettersDigitsAndZwnj() {
        assertEquals("وایفای", Commands.canonical("وای‌فای"))
        assertEquals("وایفای", Commands.canonical("وای فای"))
        assertEquals("وایفای", Commands.canonical("WiFi"))
        assertEquals("123", Commands.normalize("۱۲۳"))
        assertEquals("کتاب", Commands.normalize("كتاب"))
        assertEquals("چراغقوه", Commands.canonical("چراغ قوه"))
        assertEquals("هاتاسپات", Commands.canonical("هات اسپات"))
    }

    // ---------- the examples the user asked for
    @Test fun flashlight() {
        assertEquals(Plan.Flashlight(true), p("چراغ قوه رو روشن کن"))
        assertEquals(Plan.Flashlight(false), p("چراغ قوه رو خاموش کن"))
        assertEquals(Plan.Flashlight(true), p("فلاش رو روشن کن"))
        assertEquals(Plan.Flashlight(false), p("چراغ‌قوه را خاموش کن"))
        assertEquals(Plan.Flashlight(true), p("flashlight on"))
        assertEquals(Plan.Flashlight(false), p("torch off"))
        assertEquals(Plan.Flashlight(true, toggle = true), p("چراغ قوه"))
        assertEquals(Plan.Flashlight(true), p("چراغقوه رو روشنش کن"))
    }

    @Test fun lockAndPower() {
        assertEquals(Plan.Lock, p("گوشی رو قفل کن"))
        assertEquals(Plan.Lock, p("قفل کن"))
        assertEquals(Plan.Lock, p("صفحه رو خاموش کن"))
        assertEquals(Plan.Lock, p("قفلش کن"))
        assertEquals(Plan.PowerOff, p("گوشی رو خاموش کن"))
        assertEquals(Plan.PowerOff, p("گوشیو خاموش کن"))
        assertEquals(Plan.PowerOff, p("خاموش کن"))
        assertEquals(Plan.Reboot, p("گوشی رو ریستارت کن"))
        assertEquals(Plan.PowerMenu, p("منوی خاموشی رو باز کن"))
    }

    @Test fun toggles() {
        assertEquals(Plan.Wifi(true), p("وای فای رو روشن کن"))
        assertEquals(Plan.Wifi(false), p("وای فای رو خاموش کن"))
        assertEquals(Plan.Wifi(true), p("وایفای رو فعال کن"))
        assertEquals(Plan.Wifi(false), p("wifi off"))
        assertEquals(Plan.MobileData(false), p("اینترنت رو قطع کن"))
        assertEquals(Plan.Hotspot(true), p("هات اسپات رو روشن کن"))
        assertEquals(Plan.Hotspot(false), p("هات اسپات رو خاموش کن"))
        assertEquals(Plan.Hotspot(true), p("hotspot on"))
        assertEquals(Plan.Bluetooth(true), p("بلوتوث رو روشن کن"))
        assertEquals(Plan.Bluetooth(false), p("بلوتوث رو خاموش کن"))
        assertEquals(Plan.Bluetooth(false), p("بلوتوس رو خاموش کن"))
        assertEquals(Plan.Bluetooth(true), p("bluetooth on"))
        assertEquals(Plan.Airplane(true), p("حالت پرواز رو روشن کن"))
        assertEquals(Plan.Airplane(false), p("حالت پرواز رو خاموش کن"))
        assertEquals(Plan.MobileData(false), p("دیتا رو قطع کن"))
        assertEquals(Plan.MobileData(true), p("اینترنت موبایل رو روشن کن"))
        assertEquals(Plan.Location(true), p("مکان رو روشن کن"))
    }

    @Test fun volumeMediaRinger() {
        assertEquals(Plan.Volume(Plan.VolumeAction.UP), p("صدا رو زیاد کن"))
        assertEquals(Plan.Volume(Plan.VolumeAction.DOWN), p("صدا رو کم کن"))
        assertEquals(Plan.Volume(Plan.VolumeAction.MUTE), p("صدا رو قطع کن"))
        assertEquals(Plan.Volume(Plan.VolumeAction.MAX), p("صدا رو تا نهایت زیاد کن"))
        assertEquals(Plan.Media(Plan.MediaAction.NEXT), p("آهنگ بعدی"))
        assertEquals(Plan.Media(Plan.MediaAction.PREVIOUS), p("آهنگ قبلی رو بزن"))
        assertEquals(Plan.Media(Plan.MediaAction.PAUSE), p("موسیقی رو نگه دار"))
        assertEquals(Plan.Media(Plan.MediaAction.PLAY), p("موسیقی رو پخش کن"))
        assertEquals(Plan.Ringer(Plan.RingerMode.VIBRATE), p("گوشی رو لرزشی کن"))
        assertEquals(Plan.Ringer(Plan.RingerMode.SILENT), p("گوشی رو بی صدا کن"))
    }

    @Test fun systemUi() {
        assertEquals(Plan.Screenshot, p("اسکرین شات بگیر"))
        assertEquals(Plan.Screenshot, p("screenshot"))
        assertEquals(Plan.GoHome, p("برو خونه"))
        assertEquals(Plan.Back, p("برگرد"))
        assertEquals(Plan.Recents, p("برنامه های اخیر"))
        assertEquals(Plan.Notifications, p("نوار اعلان رو باز کن"))
        assertEquals(Plan.QuickSettings, p("تنظیمات سریع رو باز کن"))
    }

    @Test fun webAndApps() {
        assertEquals(Plan.WebSearch("هواشناسی فردا"), p("هواشناسی فردا رو جستجو کن"))
        assertEquals(Plan.WebSearch("هواشناسی فردا"), p("سرچ کن هواشناسی فردا"))
        assertEquals(Plan.OpenApp("یوتیوب"), p("یوتیوب رو باز کن"))
        assertEquals(Plan.OpenApp("تلگرام"), p("تلگرام رو باز کن"))
        assertEquals(Plan.OpenApp("تلگرام"), p("برنامه تلگرام رو باز کن"))
        assertEquals(Plan.OpenSettings(SettingsPage.BLUETOOTH), p("تنظیمات بلوتوث رو باز کن"))
        assertEquals(Plan.OpenSettings(SettingsPage.HOME), p("تنظیمات رو باز کن"))
        assertEquals(Plan.OpenSettings(SettingsPage.WIFI), p("صفحه وای فای رو باز کن"))
        assertEquals(Plan.Alarm(7, 30), p("ساعت ۷ و نیم آلارم بذار"))
        assertEquals(Plan.Alarm(6, 45), p("برای ساعت 6:45 بیدارم کن"))
        assertEquals(Plan.Timer(300), p("تایمر ۵ دقیقه"))
        assertEquals(Plan.Timer(5400), p("تایمر یک ساعت و نیم"))
    }

    @Test fun infoAndSmallTalk() {
        assertEquals(Plan.Time, p("ساعت چنده"))
        assertEquals(Plan.Date, p("امروز چندمه"))
        assertEquals(Plan.Battery, p("شارژ گوشی چقدره"))
        assertEquals(Plan.Greet, p("سلام جارویس"))
        assertEquals(Plan.Thanks, p("ممنون"))
        assertEquals(Plan.Help, p("چه کارایی بلدی"))
        assertEquals(Plan.Sleep, p("خاموش شو"))
    }

    @Test fun customRules() {
        val rules = listOf(
            CustomRule("سایت خودم", CustomRule.OPEN_URL, "https://example.com"),
            CustomRule("مامان", CustomRule.OPEN_APP, "com.whatsapp"),
            CustomRule("جمله صبح", CustomRule.SAY, "صبح بخیر"),
            CustomRule("نور اتاق", CustomRule.COMMAND, "چراغ قوه رو روشن کن")
        )
        assertEquals(Plan.OpenUrl("https://example.com"), p("سایت خودم رو باز کن", rules))
        assertEquals(Plan.OpenApp("com.whatsapp"), p("به مامان زنگ بزن", rules))
        assertEquals(Plan.Say("صبح بخیر"), p("جمله صبح", rules))
        assertEquals(Plan.Flashlight(true), p("نور اتاق", rules))
        // built-ins still work alongside rules
        assertEquals(Plan.Wifi(false), p("وای فای رو خاموش کن", rules))
    }

    @Test fun wakeMatching() {
        assertTrue(Commands.findWake("جارویس").found)
        assertTrue(Commands.findWake("سلام جارویس چراغ قوه رو روشن کن").found)
        assertEquals("چراغقوه رو روشن کن", Commands.findWake("سلام جارویس چراغ قوه رو روشن کن").rest)
        assertTrue(Commands.findWake("hey jarvis turn on wifi").found)
        assertTrue(Commands.findWake("جاروس").found)
        assertTrue(Commands.findWake("جرویس").found)
        assertFalse(Commands.findWake("سلام خوبی").found)
        assertEquals("", Commands.findWake("جارویس").rest)
        // v1.1.0: common recogniser spelling drift and two-token splits
        assertTrue(Commands.findWake("چارویس").found)
        assertTrue(Commands.findWake("جرویز").found)
        assertTrue(Commands.findWake("جار ویس").found)
        assertTrue(Commands.findWake("جا رویس").found)
        assertEquals("", Commands.findWake("جا رویس").rest)
        val split = Commands.findWake("جا رویس چراغ قوه رو روشن کن")
        assertTrue(split.found)
        assertEquals("چراغقوه رو روشن کن", split.rest)
        val oneShot = Commands.findWake("سلام جارویس چراغ قوه رو روشن کن")
        assertEquals("چراغقوه رو روشن کن", oneShot.rest)
    }

    @Test fun jalali() {
        val j = Commands.toJalali(2026, 3, 21)
        assertEquals(1405, j.year); assertEquals(1, j.month); assertEquals(1, j.day)
        val j2 = Commands.toJalali(2024, 3, 20)
        assertEquals(1403, j2.year)
        assertEquals("فروردین", Commands.jalaliMonthName(1))
    }

    @Test fun webDisabledReturnsNullForNoise() {
        assertNull(p("بلابلا", emptyList(), web = false))
    }
}
