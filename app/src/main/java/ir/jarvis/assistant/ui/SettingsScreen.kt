package ir.jarvis.assistant.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import ir.jarvis.assistant.core.JarvisState
import ir.jarvis.assistant.core.LiveProtocol
import ir.jarvis.assistant.core.RootShell
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Lock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
private fun settingsFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Cyan,
    unfocusedBorderColor = Color(0xFF2B3968),
    focusedTextColor = TextMain,
    unfocusedTextColor = TextMain,
    cursorColor = Cyan,
    focusedContainerColor = Color(0xFF0C1430),
    unfocusedContainerColor = Color(0xFF0C1430),
    focusedLabelColor = Cyan,
    unfocusedLabelColor = TextDim
)

@Composable
fun SettingsScreen(
    perms: PermissionInfo,
    ttsNote: String?,
    onToggleWake: (Boolean) -> Unit,
    onSpeakSample: () -> Unit,
    onOpenAccessibility: () -> Unit,
    onOpenOverlay: () -> Unit,
    onRequestBattery: () -> Unit,
    onRequestAdmin: () -> Unit,
    onRequestMic: () -> Unit,
    onRequestNotif: () -> Unit,
    onRequestBt: () -> Unit
) {
    val prefs = JarvisState.prefs
    var wake by remember { mutableStateOf(prefs.wakeEnabled) }
    var tts by remember { mutableStateOf(prefs.ttsEnabled) }
    var offline by remember { mutableStateOf(prefs.offlineOnly) }
    var oneShot by remember { mutableStateOf(prefs.oneShot) }
    var showOnWake by remember { mutableStateOf(prefs.showOnWake) }
    var pauseMedia by remember { mutableStateOf(prefs.pauseDuringMedia) }
    var webFallback by remember { mutableStateOf(prefs.webFallback) }
    var autoStart by remember { mutableStateOf(prefs.autoStart) }
    var useRoot by remember { mutableStateOf(prefs.useRoot) }
    var aliases by remember { mutableStateOf(prefs.wakeAliases) }
    var ssid by remember { mutableStateOf(prefs.hotspotSsid) }
    var pass by remember { mutableStateOf(prefs.hotspotPass) }
    var aiEnabled by remember { mutableStateOf(prefs.aiEnabled) }
    var aiKey by remember { mutableStateOf(prefs.geminiKey) }
    var aiModel by remember { mutableStateOf(prefs.aiModel) }
    var aiVoice by remember { mutableStateOf(prefs.aiVoice) }

    var rootCheck by remember { mutableIntStateOf(0) }
    var rootState by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(rootCheck) {
        rootState = null
        rootState = withContext(Dispatchers.IO) {
            if (rootCheck > 0) RootShell.reset()
            if (RootShell.available()) "روت در دسترسه؛ کنترل کامل فعال میشه." else "روت در دسترس نیست (su پیدا نشد)."
        }
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 8.dp, bottom = 14.dp)
    ) {
        Text("تنظیمات", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = TextMain)
        Spacer(Modifier.height(4.dp))
        Text("شنونده، دسترسی‌ها و کنترل کامل گوشی رو از این‌جا تنظیم کن.", style = MaterialTheme.typography.bodySmall, color = TextDim)
        Spacer(Modifier.height(8.dp))

        // ------------------------------------------------ listener
        SectionTitle("شنونده")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 8.dp) {
            Column {
                ToggleRow(Icons.Filled.Mic, "شنونده همیشه‌روشن", "با گفتن «جارویس» بیدار می‌شه و دستورت رو می‌شنوه.", wake) {
                    wake = it
                    onToggleWake(it)
                }
                Divider()
                ToggleRow(Icons.Filled.Bolt, "اجرای دستور توی همون جمله", "مثلاً «جارویس چراغ قوه رو روشن کن» یک‌ضرب اجرا می‌شه.", oneShot) {
                    oneShot = it; prefs.oneShot = it
                }
                Divider()
                ToggleRow(Icons.Filled.Visibility, "نمایش صفحه وقتی صدا می‌زنم", "با گفتن «جارویس» از هر برنامه‌ای که باشی، صفحه جارویس روی گوشی ظاهر می‌شه. (نیاز به اجازه «نمایش روی برنامه‌های دیگه»)", showOnWake) {
                    showOnWake = it; prefs.showOnWake = it
                }
                Divider()
                ToggleRow(Icons.Filled.MusicNote, "مکث شنونده هنگام پخش موسیقی", "وقتی آهنگ یا ویدیو پخش می‌شه شنونده کنار می‌ره تا صدا قطع و وصل نشه؛ تموم شد خودش برمی‌گرده.", pauseMedia) {
                    pauseMedia = it; prefs.pauseDuringMedia = it
                }
                Divider()
                ToggleRow(Icons.Filled.Language, "فقط آفلاین", "بدون اینترنت و با مدل آفلاین گوشی؛ اگر فارسی آفلاین نصب نباشه خودکار آنلاین می‌شه.", offline) {
                    offline = it; prefs.offlineOnly = it
                }
                Divider()
                ToggleRow(Icons.Filled.Search, "جستجوی گوگل وقتی نفهمید", "اگر دستور با هیچ کاری جور نبود، عبارت رو توی گوگل جستجو می‌کنه.", webFallback) {
                    webFallback = it; prefs.webFallback = it
                }
                Divider()
                ToggleRow(Icons.Filled.Tune, "پاسخ صوتی", "بعد از هر دستور، نتیجه رو با صدای فارسی می‌خونه.", tts) {
                    tts = it; prefs.ttsEnabled = it
                }
            }
        }

        Spacer(Modifier.height(10.dp))
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 14.dp) {
            Column {
                OutlinedTextField(
                    value = aliases, onValueChange = { aliases = it; prefs.wakeAliases = it },
                    label = { Text("کلمات بیدارسازی اضافه") },
                    placeholder = { Text("با ویرگول جدا کن؛ مثلاً: هی جارویس، جارویس جان", color = TextFaint) },
                    singleLine = false, shape = RoundedCornerShape(14.dp), colors = settingsFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                SoftButton(text = "پخش صدای نمونه", onClick = onSpeakSample, icon = Icons.Filled.PlayArrow, tint = Cyan)
                if (!ttsNote.isNullOrBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(ttsNote.orEmpty(), style = MaterialTheme.typography.labelSmall, color = Color(0xFFFDE68A))
                }
            }
        }

        // ------------------------------------------------ AI (Gemini Live)
        Spacer(Modifier.height(10.dp))
        SectionTitle("هوش مصنوعی (Gemini Live)")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 14.dp) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("حالت هوش مصنوعی", style = MaterialTheme.typography.titleSmall, color = TextMain, fontWeight = FontWeight.Bold)
                        Text("به‌جای تشخیص گفتار گوشی، مستقیم با Gemini Live حرف می‌زنی؛ مدل خودش فارسی جواب صوتی می‌ده و دستورها رو با همون موتور امن JARVIS اجرا می‌کنه. فقط وقتی جواب می‌ده که «جارویس» بگی.", style = MaterialTheme.typography.bodySmall, color = TextDim)
                    }
                    Spacer(Modifier.width(8.dp))
                    SwitchPill(checked = aiEnabled, onCheckedChange = { aiEnabled = it; prefs.aiEnabled = it })
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = aiKey, onValueChange = { aiKey = it; prefs.geminiKey = it },
                    label = { Text("کلید Gemini API") },
                    placeholder = { Text("از Google AI Studio (aistudio.google.com) بگیر و این‌جا بچسبون", color = TextFaint) },
                    singleLine = true, shape = RoundedCornerShape(14.dp), colors = settingsFieldColors(),
                    visualTransformation = PasswordVisualTransformation(),
                    leadingIcon = { Icon(Icons.Filled.Key, contentDescription = null, tint = TextDim) },
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = aiModel, onValueChange = { aiModel = it; prefs.aiModel = it },
                    label = { Text("مدل") },
                    placeholder = { Text(LiveProtocol.DEFAULT_MODEL, color = TextFaint) },
                    singleLine = true, shape = RoundedCornerShape(14.dp), colors = settingsFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SoftButton(text = "صدا: " + aiVoice, onClick = {
                        val i = LiveProtocol.VOICES.indexOf(aiVoice)
                        aiVoice = LiveProtocol.VOICES[(i + 1) % LiveProtocol.VOICES.size]
                        prefs.aiVoice = aiVoice
                    }, icon = Icons.Filled.GraphicEq, tint = VioletSoft)
                    Text("با هر بار زدن، صدای مدل عوض می‌شه.", style = MaterialTheme.typography.labelMedium, color = TextDim)
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    "• کلید فقط روی همین گوشی ذخیره می‌شه و داخل APK نیست. چون APK عمومیه، کلیدت رو در اختیار کسی نذار و اگه لو رفت از AI Studio کلید تازه بگیر.\n" +
                    "• در این حالت صدای میکروفون به سرورهای Google (Gemini API) فرستاده می‌شه و به اینترنت نیاز داری؛ در حالت خاموش، تشخیص گفتار همون سرویس گوشیه.\n" +
                    "• سهمیهٔ رایگان Gemini محدوده؛ اگه تموم بشه یا کلید قبول نشه، پیام می‌ده و موقتاً به حالت کلاسیک برمی‌گرده.\n" +
                    "• بعد از عوض کردن این تنظیمات، شنونده رو یه بار خاموش و دوباره روشن کن.",
                    style = MaterialTheme.typography.labelSmall, color = TextDim
                )
            }
        }

        // ------------------------------------------------ access
        Spacer(Modifier.height(10.dp))
        SectionTitle("دسترسی‌ها")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 8.dp) {
            Column {
                AccessRow(Icons.Filled.Mic, "میکروفون", "برای شنیدن کلمه بیدارسازی و دستورها", perms.mic, "اجازه بده", onRequestMic)
                Divider()
                AccessRow(Icons.Filled.AutoAwesome, "اعلان‌ها", "نوار وضعیت شنونده و پیام‌های «برای ادامه بزن»", perms.notifications, "فعال کن", onRequestNotif)
                Divider()
                AccessRow(Icons.Filled.Tune, "دسترس‌پذیری", "قفل صفحه، اسکرین‌شات، منوی خاموشی، برگشت به خانه، نوار اعلان", perms.accessibility, "باز کن", onOpenAccessibility)
                Divider()
                AccessRow(Icons.Filled.Check, "مدیریت دستگاه", "قفل کردن گوشی حتی بدون دسترس‌پذیری", perms.deviceAdmin, "فعال کن", onRequestAdmin)
                Divider()
                AccessRow(Icons.Filled.AutoAwesome, "نمایش روی برنامه‌های دیگه", "تا با گفتن «جارویس» صفحه برنامه روی گوشی ظاهر بشه و برنامه‌ها از پس‌زمینه سریع‌تر باز بشن", perms.overlay, "اجازه بده", onOpenOverlay)
                Divider()
                AccessRow(Icons.Filled.Bolt, "معاف از بهینه‌سازی باتری", "تا شنونده در پس‌زمینه متوقف نشه", perms.battery, "تنظیم کن", onRequestBattery)
                Divider()
                AccessRow(Icons.Filled.Check, "بلوتوث", "برای خوندن وضعیت بلوتوث روی اندروید ۱۲ به بعد", perms.bluetooth, "اجازه بده", onRequestBt)
            }
        }

        // ------------------------------------------------ root
        Spacer(Modifier.height(10.dp))
        SectionTitle("کنترل کامل (روت)")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 14.dp) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("استفاده از روت (su)", style = MaterialTheme.typography.titleSmall, color = TextMain, fontWeight = FontWeight.Bold)
                        Text("با روت، وای‌فای، دیتا، بلوتوث، حالت پرواز، مکان و خاموش کردن گوشی مستقیم انجام می‌شه.", style = MaterialTheme.typography.bodySmall, color = TextDim)
                    }
                    Spacer(Modifier.width(8.dp))
                    SwitchPill(checked = useRoot, onCheckedChange = { useRoot = it; prefs.useRoot = it })
                }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SoftButton(text = "بررسی روت", onClick = { rootCheck++ }, icon = Icons.Filled.Terminal, tint = VioletSoft)
                    Text(rootState ?: "برای بررسی بزن «بررسی روت».", style = MaterialTheme.typography.labelMedium, color = if (rootState?.contains("در دسترسه") == true) Good else TextDim)
                }
                if (useRoot) {
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = ssid, onValueChange = { ssid = it; prefs.hotspotSsid = it },
                        label = { Text("اسم هات‌اسپات (برای روشن کردن خودکار با روت)") },
                        singleLine = true, shape = RoundedCornerShape(14.dp), colors = settingsFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = pass, onValueChange = { pass = it; prefs.hotspotPass = it },
                        label = { Text("رمز هات‌اسپات") },
                        singleLine = true, shape = RoundedCornerShape(14.dp), colors = settingsFieldColors(),
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }

        // ------------------------------------------------ about
        Spacer(Modifier.height(10.dp))
        SectionTitle("درباره")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 8.dp) {
            Column {
                ToggleRow(Icons.Filled.AutoAwesome, "اجرای خودکار بعد از روشن شدن گوشی", "اگر شنونده روشن بوده، بعد از ری‌استارت دوباره خودش شروع می‌کنه.", autoStart) {
                    autoStart = it; prefs.autoStart = it
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            "JARVIS for Android • نسخه ۱.۲.۰\nدستیار صوتی روی گوشی. در حالت کلاسیک بدون سرور و آفلاین؛ در حالت هوش مصنوعی (اختیاری) صدا فقط وقتی شنونده فعاله به Gemini Live فرستاده می‌شه.",
            style = MaterialTheme.typography.labelSmall, color = TextFaint, modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun Divider() {
    Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp).height(1.dp).then(Modifier)) {}
}

@Composable
private fun ToggleRow(icon: ImageVector, title: String, subtitle: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = TextMain, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = TextDim)
        }
        Spacer(Modifier.width(10.dp))
        SwitchPill(checked = checked, onCheckedChange = onChange)
    }
}

@Composable
private fun AccessRow(icon: ImageVector, title: String, subtitle: String, ok: Boolean, actionLabel: String, onClick: () -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = if (ok) Good else Warn, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = TextMain, fontWeight = FontWeight.Bold)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = TextDim)
        }
        Spacer(Modifier.width(8.dp))
        if (ok) {
            TinyBadge("فعال", Good)
        } else {
            SoftButton(text = actionLabel, onClick = onClick, tint = Cyan)
        }
    }
}
