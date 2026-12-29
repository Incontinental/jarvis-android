package ir.jarvis.assistant.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import ir.jarvis.assistant.R

// ---------------------------------------------------------------- palette
val Bg0 = Color(0xFF04060E)
val Bg1 = Color(0xFF0A1026)
val Bg2 = Color(0xFF101736)
val SurfaceA = Color(0xFF0E1633)
val SurfaceB = Color(0xFF151F45)
val Stroke1 = Color(0x5538BDF8)
val Stroke2 = Color(0x338B5CF6)
val Cyan = Color(0xFF38BDF8)
val Teal = Color(0xFF22D3EE)
val Violet = Color(0xFF8B5CF6)
val VioletSoft = Color(0xFFA78BFA)
val TextMain = Color(0xFFE9EFFF)
val TextDim = Color(0xFF93A5CB)
val TextFaint = Color(0xFF5F7099)
val Good = Color(0xFF34D399)
val Warn = Color(0xFFFBBF24)
val Bad = Color(0xFFF87171)
val Ink = Color(0xFF03101D)

val Vazirmatn = FontFamily(
    Font(R.font.vazirmatn_light, FontWeight.Light),
    Font(R.font.vazirmatn_regular, FontWeight.Normal),
    Font(R.font.vazirmatn_medium, FontWeight.Medium),
    Font(R.font.vazirmatn_bold, FontWeight.Bold)
)

private fun ts(size: Int, weight: FontWeight, line: Int = size + 9, spacing: Double = 0.0) = TextStyle(
    fontFamily = Vazirmatn,
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = line.sp,
    letterSpacing = spacing.sp
)

val JarvisType = Typography(
    displayLarge = ts(44, FontWeight.Bold, 58),
    displayMedium = ts(36, FontWeight.Bold, 50),
    displaySmall = ts(30, FontWeight.Bold, 44),
    headlineLarge = ts(28, FontWeight.Bold, 40),
    headlineMedium = ts(24, FontWeight.Bold, 36),
    headlineSmall = ts(21, FontWeight.Bold, 32),
    titleLarge = ts(19, FontWeight.Bold, 30),
    titleMedium = ts(16, FontWeight.Medium, 28),
    titleSmall = ts(14, FontWeight.Medium, 24),
    bodyLarge = ts(16, FontWeight.Normal, 29),
    bodyMedium = ts(14, FontWeight.Normal, 26),
    bodySmall = ts(12, FontWeight.Normal, 22),
    labelLarge = ts(14, FontWeight.Medium, 22),
    labelMedium = ts(12, FontWeight.Medium, 20),
    labelSmall = ts(11, FontWeight.Medium, 18)
)

private val JarvisColors = darkColorScheme(
    primary = Cyan,
    onPrimary = Ink,
    primaryContainer = Color(0xFF12365C),
    onPrimaryContainer = Color(0xFFD8F0FF),
    secondary = Violet,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFF2B1F58),
    onSecondaryContainer = Color(0xFFE9DEFF),
    tertiary = Teal,
    onTertiary = Ink,
    background = Bg0,
    onBackground = TextMain,
    surface = SurfaceA,
    onSurface = TextMain,
    surfaceVariant = SurfaceB,
    onSurfaceVariant = TextDim,
    outline = Color(0xFF2A3766),
    outlineVariant = Color(0xFF1C274E),
    error = Bad,
    onError = Ink,
    scrim = Color(0xCC000000)
)

@Composable
fun JarvisTheme(content: @Composable () -> Unit) {
    @Suppress("UNUSED_VARIABLE") val dark = isSystemInDarkTheme()
    MaterialTheme(colorScheme = JarvisColors, typography = JarvisType) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl, content = content)
    }
}

/** Horizontal gradient used for primary buttons and highlights. */
val PrimaryBrush: androidx.compose.ui.graphics.Brush
    get() = androidx.compose.ui.graphics.Brush.horizontalGradient(listOf(Teal, Cyan, Violet))
