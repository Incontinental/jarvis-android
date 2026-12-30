package ir.jarvis.assistant

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.lifecycleScope
import ir.jarvis.assistant.core.CommandEngine
import ir.jarvis.assistant.core.Executor
import ir.jarvis.assistant.core.ExecResult
import ir.jarvis.assistant.core.JarvisAccessibilityService
import ir.jarvis.assistant.core.JarvisDeviceAdminReceiver
import ir.jarvis.assistant.core.JarvisService
import ir.jarvis.assistant.core.JarvisState
import ir.jarvis.assistant.core.TtsController
import ir.jarvis.assistant.ui.Bg0
import ir.jarvis.assistant.ui.Bg1
import ir.jarvis.assistant.ui.BottomPill
import ir.jarvis.assistant.ui.CommandsScreen
import ir.jarvis.assistant.ui.HomeScreen
import ir.jarvis.assistant.ui.JarvisTheme
import ir.jarvis.assistant.ui.PermissionInfo
import ir.jarvis.assistant.ui.SettingsScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Single-activity host: three tabs (home / commands / settings) over the shared [JarvisState]. */
class MainActivity : ComponentActivity() {

    private lateinit var executor: Executor
    private val scope get() = lifecycleScope
    private var sampleTts: TtsController? = null
    private var pendingWake = false
    private var running = false

    /** Bumped whenever permissions may have changed so Compose re-reads them. */
    private var tick by mutableIntStateOf(0)

    private val micLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        tick++
        if (granted) {
            if (Build.VERSION.SDK_INT >= 33 && !hasNotifPermission()) {
                try { notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) } catch (t: Throwable) {}
            }
            if (pendingWake) { pendingWake = false; startWakeInternal() }
        } else {
            pendingWake = false
            JarvisState.prefs.wakeEnabled = false
            tick++
        }
    }

    private val notifLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        tick++
    }

    private val btLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        tick++
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        JarvisState.init(applicationContext)
        executor = Executor(this)

        setContent {
            JarvisTheme {
                var screen by remember { mutableIntStateOf(0) }
                val homeReq by JarvisState.homeRequests.collectAsState()
                LaunchedEffect(homeReq) { if (homeReq > 0) screen = 0 }
                val perms = remember(tick) { readPermissions() }
                val ttsNote = sampleTts?.lastError
                val lifecycleOwner = LocalLifecycleOwner.current
                DisposableEffect(lifecycleOwner) {
                    val obs = LifecycleEventObserver { _, event ->
                        if (event == Lifecycle.Event.ON_RESUME) tick++
                    }
                    lifecycleOwner.lifecycle.addObserver(obs)
                    onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Brush.verticalGradient(listOf(Bg0, Bg1, Bg0)))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .windowInsetsPadding(WindowInsets.statusBars)
                            .windowInsetsPadding(WindowInsets.navigationBars)
                            .padding(horizontal = 16.dp)
                    ) {
                        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                            when (screen) {
                                0 -> HomeScreen(
                                    perms = perms,
                                    onToggleWake = { onToggleWake(it) },
                                    onRunText = { runText(it) },
                                    onOpenSettings = { screen = 2 },
                                    onMic = { micLauncher.launch(Manifest.permission.RECORD_AUDIO) },
                                    onNotif = { openNotifSettings() },
                                    onOverlay = { openOverlaySettings() },
                                    onAccessibility = { openAccessibilitySettings() },
                                    onDeviceAdmin = { requestDeviceAdmin() },
                                    onBattery = { requestBatteryExemption() },
                                    onBluetooth = { requestBluetooth() }
                                )
                                1 -> CommandsScreen(onRunText = { runText(it) })
                                else -> SettingsScreen(
                                    perms = perms,
                                    ttsNote = ttsNote,
                                    onToggleWake = { onToggleWake(it) },
                                    onSpeakSample = { speakSample() },
                                    onOpenAccessibility = { openAccessibilitySettings() },
                                    onOpenOverlay = { openOverlaySettings() },
                                    onRequestBattery = { requestBatteryExemption() },
                                    onRequestAdmin = { requestDeviceAdmin() },
                                    onRequestMic = { micLauncher.launch(Manifest.permission.RECORD_AUDIO) },
                                    onRequestNotif = { openNotifSettings() },
                                    onRequestBt = { requestBluetooth() }
                                )
                            }
                        }
                        BottomPill(
                            items = listOf(
                                "خانه" to Icons.Filled.Home,
                                "دستورها" to Icons.Filled.Bolt,
                                "تنظیمات" to Icons.Filled.Settings
                            ),
                            selected = screen,
                            onSelect = { screen = it },
                            modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp)
                        )
                    }
                }
            }
        }
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        when (intent.action) {
            Intent.ACTION_ASSIST -> {
                intent.action = null
                onToggleWake(true)
            }
            ACTION_SHOW_ON_WAKE -> {
                // Woken up by voice while another app (or the lock screen) was in front:
                // bring the assistant to the front, over the keyguard too, and jump to home.
                intent.action = null
                try { setShowWhenLocked(true) } catch (t: Throwable) {}
                try { setTurnScreenOn(true) } catch (t: Throwable) {}
                JarvisState.requestHome()
                tick++
            }
        }
    }

    override fun onResume() {
        super.onResume()
        tick++
    }

    override fun onStop() {
        try { setShowWhenLocked(false) } catch (t: Throwable) {}
        try { setTurnScreenOn(false) } catch (t: Throwable) {}
        super.onStop()
    }

    override fun onDestroy() {
        try { sampleTts?.shutdown() } catch (t: Throwable) {}
        sampleTts = null
        super.onDestroy()
    }

    // ------------------------------------------------------------------ wake listener

    private fun onToggleWake(enabled: Boolean) {
        if (enabled) {
            if (!hasMic()) {
                pendingWake = true
                try { micLauncher.launch(Manifest.permission.RECORD_AUDIO) } catch (t: Throwable) {}
            } else {
                startWakeInternal()
            }
        } else {
            pendingWake = false
            JarvisState.prefs.wakeEnabled = false
            JarvisService.stop(this)
            tick++
        }
    }

    private fun startWakeInternal() {
        JarvisState.prefs.wakeEnabled = true
        JarvisService.startWake(this)
        tick++
    }

    // ------------------------------------------------------------------ text commands

    private fun runText(text: String) {
        if (running) return
        val clean = text.trim()
        if (clean.isEmpty()) return
        running = true
        scope.launch {
            try {
                val prefs = JarvisState.prefs
                val plan = withContext(Dispatchers.Default) {
                    try { CommandEngine.parse(clean, prefs.customRules, prefs.webFallback) } catch (t: Throwable) { null }
                }
                val result = if (plan == null) {
                    ExecResult(false, "متوجه نشدم؛ یه بار دیگه بگو یا بگو «کمک».")
                } else {
                    withContext(Dispatchers.Default) {
                        try { executor.execute(plan) } catch (t: Throwable) { ExecResult(false, "انجامش ندادم؛ یه خطایی پیش اومد.") }
                    }
                }
                JarvisState.record(clean, result.reply, result.ok, "text")
            } finally {
                running = false
                tick++
            }
        }
    }

    private fun speakSample() {
        val app = applicationContext
        val current = sampleTts
        if (current == null || (!current.ready && current.lastError != null)) {
            try { current?.shutdown() } catch (t: Throwable) {}
            val fresh = TtsController(app)
            sampleTts = fresh
            fresh.init { fresh.speak("سلام! من جارویس هستم؛ دستیار صوتی گوشی تو.") }
        } else {
            current.speak("سلام! من جارویس هستم؛ دستیار صوتی گوشی تو.")
        }
        tick++
    }

    // ------------------------------------------------------------------ permissions

    private fun hasMic(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun hasNotifPermission(): Boolean = NotificationManagerCompat.from(this).areNotificationsEnabled()

    private fun hasBt(): Boolean =
        Build.VERSION.SDK_INT < 31 || ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    private fun readPermissions(): PermissionInfo {
        val notif = NotificationManagerCompat.from(this).areNotificationsEnabled()
        val overlay = Settings.canDrawOverlays(this)
        val accessibility = JarvisAccessibilityService.isEnabled(this)
        val admin = JarvisDeviceAdminReceiver.isActive(this)
        val battery = try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isIgnoringBatteryOptimizations(packageName) == true
        } catch (t: Throwable) { false }
        return PermissionInfo(
            mic = hasMic(),
            notifications = notif,
            overlay = overlay,
            accessibility = accessibility,
            deviceAdmin = admin,
            battery = battery,
            bluetooth = hasBt()
        )
    }

    private fun openNotifSettings() {
        try {
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
            val i = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(i)
        } catch (t: Throwable) {
            try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName))) } catch (e: Throwable) {}
        }
    }

    private fun openOverlaySettings() {
        try {
            val i = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + packageName))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(i)
        } catch (t: Throwable) {
            try { startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)) } catch (e: Throwable) {}
        }
    }

    private fun openAccessibilitySettings() {
        try {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (t: Throwable) {}
    }

    private fun requestDeviceAdmin() {
        try {
            val i = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, JarvisDeviceAdminReceiver.component(this))
                .putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "برای قفل کردن گوشی با صدا و ری‌استارت (در حالت Device Owner) لازم است."
                )
            startActivity(i)
        } catch (t: Throwable) {}
    }

    private fun requestBatteryExemption() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm?.isIgnoringBatteryOptimizations(packageName) == true) return
            val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + packageName))
            startActivity(i)
        } catch (t: Throwable) {
            try { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (e: Throwable) {}
        }
    }

    private fun requestBluetooth() {
        if (Build.VERSION.SDK_INT < 31) return
        if (hasBt()) return
        try { btLauncher.launch(Manifest.permission.BLUETOOTH_CONNECT) } catch (t: Throwable) {}
    }

    companion object {
        const val ACTION_SHOW_ON_WAKE = "ir.jarvis.assistant.action.SHOW_ON_WAKE"
    }
}
