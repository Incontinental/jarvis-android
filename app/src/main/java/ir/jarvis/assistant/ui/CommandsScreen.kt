package ir.jarvis.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.AirplanemodeActive
import androidx.compose.material.icons.filled.BatteryChargingFull
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.FlashlightOn
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material.icons.filled.VolumeDown
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material.icons.filled.WifiTethering
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ir.jarvis.assistant.core.CustomRule
import ir.jarvis.assistant.core.JarvisState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val KINDS = listOf(
    CustomRule.OPEN_APP to "باز کردن برنامه",
    CustomRule.OPEN_URL to "باز کردن سایت",
    CustomRule.SAY to "گفتن جمله",
    CustomRule.COMMAND to "اجرای دستور"
)

private fun kindLabel(kind: String): String = KINDS.firstOrNull { it.first == kind }?.second ?: kind

private data class Example(val icon: ImageVector, val text: String)
private data class ExampleGroup(val title: String, val items: List<Example>)

private val EXAMPLES = listOf(
    ExampleGroup(
        "چراغ، قفل و برق", listOf(
            Example(Icons.Filled.FlashlightOn, "چراغ قوه رو روشن کن"),
            Example(Icons.Filled.FlashlightOn, "چراغ قوه رو خاموش کن"),
            Example(Icons.Filled.Lock, "گوشی رو قفل کن"),
            Example(Icons.Filled.PowerSettingsNew, "منوی خاموشی رو باز کن"),
            Example(Icons.Filled.PowerSettingsNew, "گوشی رو خاموش کن"),
            Example(Icons.Filled.PowerSettingsNew, "گوشی رو ری‌استارت کن")
        )
    ),
    ExampleGroup(
        "اتصالات", listOf(
            Example(Icons.Filled.Wifi, "وای فای رو روشن کن"),
            Example(Icons.Filled.WifiOff, "وای فای رو خاموش کن"),
            Example(Icons.Filled.WifiTethering, "هات اسپات رو روشن کن"),
            Example(Icons.Filled.WifiTethering, "هات اسپات رو خاموش کن"),
            Example(Icons.Filled.Bluetooth, "بلوتوث رو روشن کن"),
            Example(Icons.Filled.AirplanemodeActive, "حالت پرواز رو خاموش کن"),
            Example(Icons.Filled.MyLocation, "مکان رو روشن کن")
        )
    ),
    ExampleGroup(
        "صدا و رسانه", listOf(
            Example(Icons.Filled.VolumeUp, "صدا رو زیاد کن"),
            Example(Icons.Filled.VolumeDown, "صدا رو کم کن"),
            Example(Icons.Filled.VolumeOff, "صدا رو قطع کن"),
            Example(Icons.Filled.PlayArrow, "آهنگ بعدی"),
            Example(Icons.Filled.Pause, "موسیقی رو نگه دار"),
            Example(Icons.Filled.Bolt, "گوشی رو لرزشی کن"),
            Example(Icons.Filled.Bolt, "گوشی رو بی صدا کن")
        )
    ),
    ExampleGroup(
        "برنامه، جستجو و سیستم", listOf(
            Example(Icons.Filled.Mic, "تلگرام رو باز کن"),
            Example(Icons.Filled.Apps, "تنظیمات رو باز کن"),
            Example(Icons.Filled.Apps, "یوتیوب رو باز کن"),
            Example(Icons.Filled.Search, "هواشناسی فردا رو جستجو کن"),
            Example(Icons.Filled.PhotoCamera, "اسکرین شات بگیر"),
            Example(Icons.Filled.Alarm, "ساعت ۷ و نیم آلارم بذار"),
            Example(Icons.Filled.Timer, "تایمر ۵ دقیقه"),
            Example(Icons.Filled.Schedule, "ساعت چنده"),
            Example(Icons.Filled.DateRange, "امروز چندمه"),
            Example(Icons.Filled.BatteryChargingFull, "شارژ گوشی چقدره"),
            Example(Icons.Filled.Apps, "برگرد"),
            Example(Icons.Filled.Apps, "برو خونه")
        )
    )
)

private val fieldColors @Composable get() = OutlinedTextFieldDefaults.colors(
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CommandsScreen(onRunText: (String) -> Unit) {
    val prefs = JarvisState.prefs
    var rules by remember { mutableStateOf(prefs.customRules) }
    var phrase by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf(CustomRule.OPEN_APP) }
    var value by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val history by JarvisState.history.collectAsStateWithLifecycle()
    val timeFmt = remember { SimpleDateFormat("HH:mm", Locale.US) }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 8.dp, bottom = 14.dp)
    ) {
        Text("دستورها و کلمات کلیدی", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = TextMain)
        Spacer(Modifier.height(4.dp))
        Text("هر عبارتی که بخوای رو به یه کار وصل کن؛ یا دستور آماده رو انتخاب کن تا همون لحظه اجرا بشه.", style = MaterialTheme.typography.bodySmall, color = TextDim)
        Spacer(Modifier.height(10.dp))

        // ------------------------------------------------ custom keyword form
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 16.dp) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TinyBadge("کلمه کلیدی خودت", VioletSoft)
                    Spacer(Modifier.width(8.dp))
                    Text("وقتی این عبارت رو بگی، JARVIS کاری که گفتی رو انجام می‌ده.", style = MaterialTheme.typography.labelSmall, color = TextFaint)
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = phrase, onValueChange = { phrase = it; error = null },
                    label = { Text("عبارت (چی بگی)") },
                    placeholder = { Text("مثلاً سایت خودم", color = TextFaint) },
                    singleLine = true, shape = RoundedCornerShape(14.dp), colors = fieldColors,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    KINDS.forEach { (k, label) ->
                        val sel = kind == k
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(if (sel) Cyan.copy(alpha = 0.22f) else Color(0xFF111A3A))
                                .clickable { kind = k }
                                .padding(horizontal = 12.dp, vertical = 7.dp)
                        ) {
                            Text(label, style = MaterialTheme.typography.labelMedium, color = if (sel) Cyan else TextDim, fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal)
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = value, onValueChange = { value = it; error = null },
                    label = { Text("مقدار") },
                    placeholder = {
                        Text(
                            when (kind) {
                                CustomRule.OPEN_APP -> "اسم برنامه یا پکیج؛ مثلاً تلگرام یا com.whatsapp"
                                CustomRule.OPEN_URL -> "آدرس سایت؛ مثلاً https://example.com"
                                CustomRule.SAY -> "جمله‌ای که JARVIS بگه؛ مثلاً صبح بخیر!"
                                else -> "دستور داخلی؛ مثلاً چراغ قوه رو روشن کن"
                            }, color = TextFaint
                        )
                    },
                    singleLine = true, shape = RoundedCornerShape(14.dp), colors = fieldColors,
                    modifier = Modifier.fillMaxWidth()
                )
                if (error != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(error.orEmpty(), style = MaterialTheme.typography.labelMedium, color = Bad)
                }
                Spacer(Modifier.height(10.dp))
                GradientButton(
                    text = "افزودن کلمه کلیدی", icon = Icons.Filled.Add,
                    onClick = {
                        val p = phrase.trim(); val v = value.trim()
                        if (p.isEmpty() || v.isEmpty()) { error = "هم عبارت و هم مقدار رو پر کن."; return@GradientButton }
                        val updated = rules + CustomRule(p, kind, v)
                        rules = updated
                        prefs.customRules = updated
                        phrase = ""; value = ""; error = null
                    },
                    modifier = Modifier.fillMaxWidth(), height = 48.dp
                )
            }
        }

        // ------------------------------------------------ rules list
        if (rules.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            rules.forEachIndexed { index, rule ->
                GlassCard(modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp), padding = 14.dp) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("«" + rule.phrase + "»", style = MaterialTheme.typography.titleMedium, color = TextMain, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(3.dp))
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                TinyBadge(kindLabel(rule.kind), Cyan)
                                Spacer(Modifier.width(8.dp))
                                Text(rule.value, style = MaterialTheme.typography.bodySmall, color = TextDim, maxLines = 1)
                            }
                        }
                        CircleIconButton(Icons.Filled.Delete, onClick = {
                            val updated = rules.filterIndexed { i, _ -> i != index }
                            rules = updated
                            prefs.customRules = updated
                        }, tint = Bad, onClickLabel = "حذف")
                    }
                }
            }
        }

        // ------------------------------------------------ built-in examples
        Spacer(Modifier.height(8.dp))
        SectionTitle("دستورهای آماده")
        EXAMPLES.forEach { group ->
            GlassCard(modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp), padding = 14.dp) {
                Column {
                    Text(group.title, style = MaterialTheme.typography.titleSmall, color = Cyan, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(6.dp))
                    group.items.forEach { ex ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { onRunText(ex.text) }.padding(vertical = 8.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                Modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(Violet.copy(alpha = 0.14f)),
                                contentAlignment = Alignment.Center
                            ) { Icon(ex.icon, contentDescription = null, tint = VioletSoft, modifier = Modifier.size(17.dp)) }
                            Spacer(Modifier.width(10.dp))
                            Text(ex.text, style = MaterialTheme.typography.bodyMedium, color = TextMain, modifier = Modifier.weight(1f))
                            Icon(Icons.Filled.PlayArrow, contentDescription = "اجرا", tint = TextFaint, modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
        }

        // ------------------------------------------------ history
        Spacer(Modifier.height(4.dp))
        SectionTitle("تاریخچه", trailing = {
            if (history.isNotEmpty()) {
                SoftButton(text = "پاک کردن", onClick = { JarvisState.clearHistory() }, icon = Icons.Filled.Delete, tint = Bad)
            }
        })
        if (history.isEmpty()) {
            GlassCard(modifier = Modifier.fillMaxWidth(), padding = 16.dp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.History, contentDescription = null, tint = TextFaint, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("هنوز دستوری اجرا نشده. بگو «جارویس» یا یکی از دستورهای بالا رو بزن.", style = MaterialTheme.typography.bodySmall, color = TextDim)
                }
            }
        } else {
            GlassCard(modifier = Modifier.fillMaxWidth(), padding = 6.dp) {
                Column {
                    history.forEach { h ->
                        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.Top) {
                            Box(
                                Modifier.size(8.dp).clip(RoundedCornerShape(50)).background(if (h.ok) Good else Warn).padding(top = 4.dp)
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(if (h.heard.isBlank()) "—" else "«" + h.heard + "»", style = MaterialTheme.typography.bodyMedium, color = TextMain, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                    Text(timeFmt.format(Date(h.time)), style = MaterialTheme.typography.labelSmall, color = TextFaint)
                                }
                                Text(h.reply, style = MaterialTheme.typography.bodySmall, color = TextDim)
                            }
                        }
                    }
                }
            }
        }
    }
}
