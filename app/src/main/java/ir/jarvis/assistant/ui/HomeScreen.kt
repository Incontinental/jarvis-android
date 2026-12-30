package ir.jarvis.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ir.jarvis.assistant.core.JarvisState
import ir.jarvis.assistant.core.Phase

/** Snapshot of the permissions / special accesses the assistant uses. */
data class PermissionInfo(
    val mic: Boolean = false,
    val notifications: Boolean = false,
    val overlay: Boolean = false,
    val accessibility: Boolean = false,
    val deviceAdmin: Boolean = false,
    val battery: Boolean = false,
    val bluetooth: Boolean = false
)

private val QUICK_COMMANDS = listOf(
    "چراغ قوه رو روشن کن", "چراغ قوه رو خاموش کن", "گوشی رو قفل کن", "وای فای رو خاموش کن",
    "بلوتوث رو روشن کن", "هات اسپات رو روشن کن", "اسکرین شات بگیر", "ساعت چنده",
    "شارژ گوشی چقدره", "یوتیوب رو باز کن", "هواشناسی فردا رو جستجو کن", "آهنگ بعدی"
)

fun phaseTitle(phase: Phase): String = when (phase) {
    Phase.WAKE_LISTENING -> "شنونده فعاله"
    Phase.COMMAND_LISTENING -> "بگو چی لازم داری…"
    Phase.PROCESSING -> "دارم انجام می‌دم…"
    Phase.SPEAKING -> "دارم جواب می‌دم…"
    Phase.PAUSED -> "شنونده متوقفه"
    Phase.MEDIA_WAIT -> "موسیقی در حال پخشه"
    else -> "شنونده خاموشه"
}

fun phaseHint(phase: Phase): String = when (phase) {
    Phase.WAKE_LISTENING -> "کافیه بگی «جارویس»؛ بعدش دستورت رو بگو."
    Phase.COMMAND_LISTENING -> "مثلاً «چراغ قوه رو روشن کن» یا «وای‌فای رو خاموش کن»."
    Phase.PROCESSING -> "یه لحظه صبر کن."
    Phase.SPEAKING -> "جواب رو برات می‌خونم."
    Phase.PAUSED -> "برای ادامه، دکمه پایین یا «شروع» توی اعلان رو بزن."
    Phase.MEDIA_WAIT -> "برای اینکه صدا قطع و وصل نشه شنونده مکث کرد؛ تموم شد خودش ادامه می‌ده."
    else -> "برای بیدار شدن با صدا، شنونده رو روشن کن."
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HomeScreen(
    perms: PermissionInfo,
    onToggleWake: (Boolean) -> Unit,
    onRunText: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onMic: () -> Unit,
    onNotif: () -> Unit,
    onOverlay: () -> Unit,
    onAccessibility: () -> Unit,
    onDeviceAdmin: () -> Unit,
    onBattery: () -> Unit,
    onBluetooth: () -> Unit
) {
    val phase by JarvisState.phase.collectAsStateWithLifecycle()
    val rms by JarvisState.rms.collectAsStateWithLifecycle()
    val partial by JarvisState.partial.collectAsStateWithLifecycle()
    val notice by JarvisState.notice.collectAsStateWithLifecycle()
    val lastHeard by JarvisState.lastHeard.collectAsStateWithLifecycle()
    val lastReply by JarvisState.lastReply.collectAsStateWithLifecycle()
    val active = phase == Phase.WAKE_LISTENING || phase == Phase.COMMAND_LISTENING || phase == Phase.PROCESSING || phase == Phase.SPEAKING

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 6.dp, bottom = 14.dp)
    ) {
        // ------------------------------------------------ header
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Box(
                modifier = Modifier.size(46.dp).clip(RoundedCornerShape(15.dp)).background(PrimaryBrush),
                contentAlignment = Alignment.Center
            ) { Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = Ink, modifier = Modifier.size(24.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("JARVIS", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, color = TextMain)
                Text("دستیار صوتی هوشمند گوشی", style = MaterialTheme.typography.bodySmall, color = TextDim)
            }
            CircleIconButton(Icons.Filled.Settings, onClick = onOpenSettings, onClickLabel = "تنظیمات")
        }

        Spacer(Modifier.height(10.dp))

        // ------------------------------------------------ orb + status
        Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            ReactorOrb(phase = phase, rms = rms, size = 268.dp)
        }
        Text(
            text = phaseTitle(phase),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = TextMain,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = if (partial.isNotBlank() && (phase == Phase.WAKE_LISTENING || phase == Phase.COMMAND_LISTENING)) "«" + partial + "»" else phaseHint(phase),
            style = MaterialTheme.typography.bodyMedium,
            color = if (partial.isNotBlank() && (phase == Phase.WAKE_LISTENING || phase == Phase.COMMAND_LISTENING)) Cyan else TextDim,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp)
        )

        Spacer(Modifier.height(14.dp))
        if (active) {
            SoftButton(
                text = "توقف شنونده",
                onClick = { onToggleWake(false) },
                icon = Icons.Filled.Stop,
                tint = Bad,
                modifier = Modifier.fillMaxWidth().height(54.dp)
            )
        } else {
            GradientButton(
                text = "روشن کردن شنونده",
                onClick = { onToggleWake(true) },
                icon = Icons.Filled.Mic,
                modifier = Modifier.fillMaxWidth()
            )
        }

        // ------------------------------------------------ notice
        if (!notice.isNullOrBlank()) {
            Spacer(Modifier.height(12.dp))
            GlassCard(modifier = Modifier.fillMaxWidth(), padding = 14.dp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.MicOff, contentDescription = null, tint = Warn, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(10.dp))
                    Text(notice.orEmpty(), style = MaterialTheme.typography.bodySmall, color = Color(0xFFFDE68A))
                }
            }
        }

        // ------------------------------------------------ permissions
        Spacer(Modifier.height(16.dp))
        SectionTitle("دسترسی‌ها")
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            StatusChip("میکروفون", perms.mic, onMic)
            StatusChip("اعلان", perms.notifications, onNotif)
            StatusChip("دسترس‌پذیری", perms.accessibility, onAccessibility)
            StatusChip("مدیریت دستگاه", perms.deviceAdmin, onDeviceAdmin)
            StatusChip("نمایش روی برنامه‌ها", perms.overlay, onOverlay)
            StatusChip("باتری", perms.battery, onBattery)
            StatusChip("بلوتوث", perms.bluetooth, onBluetooth)
        }

        // ------------------------------------------------ last exchange
        if (lastHeard.isNotBlank() || lastReply.isNotBlank()) {
            Spacer(Modifier.height(16.dp))
            GlassCard(modifier = Modifier.fillMaxWidth(), glow = true) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TinyBadge("آخرین دستور", Cyan)
                        Spacer(Modifier.width(8.dp))
                        Text("همین حالا", style = MaterialTheme.typography.labelSmall, color = TextFaint)
                    }
                    Spacer(Modifier.height(8.dp))
                    if (lastHeard.isNotBlank()) {
                        Text("«" + lastHeard + "»", style = MaterialTheme.typography.titleMedium, color = TextMain, fontWeight = FontWeight.Medium)
                        Spacer(Modifier.height(6.dp))
                    }
                    Row(verticalAlignment = Alignment.Top) {
                        Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = VioletSoft, modifier = Modifier.size(16.dp).padding(top = 4.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(lastReply, style = MaterialTheme.typography.bodyMedium, color = TextDim)
                    }
                }
            }
        }

        // ------------------------------------------------ quick commands
        Spacer(Modifier.height(16.dp))
        SectionTitle("دستورهای سریع")
        GlassCard(modifier = Modifier.fillMaxWidth(), padding = 14.dp) {
            Column {
                Text(
                    "روی هر کدوم بزن تا همون لحظه اجرا بشه (بدون نیاز به صدا).",
                    style = MaterialTheme.typography.bodySmall, color = TextDim
                )
                Spacer(Modifier.height(10.dp))
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    QUICK_COMMANDS.forEach { cmd ->
                        QuickChip(cmd) { onRunText(cmd) }
                    }
                }
            }
        }

        Spacer(Modifier.height(18.dp))
        Text(
            "نسخه ۱.۱.۰ • پردازش روی خود گوشی",
            style = MaterialTheme.typography.labelSmall, color = TextFaint, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun QuickChip(text: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(50)
    Box(
        modifier = Modifier
            .clip(shape)
            .background(Cyan.copy(alpha = 0.08f))
            .then(Modifier)
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 8.dp)
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium, color = TextMain)
    }
}
