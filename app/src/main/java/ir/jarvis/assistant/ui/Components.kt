package ir.jarvis.assistant.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ir.jarvis.assistant.core.Phase
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

// ---------------------------------------------------------------- glass card

@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    padding: Dp = 18.dp,
    glow: Boolean = false,
    content: @Composable () -> Unit
) {
    val shape = RoundedCornerShape(24.dp)
    Box(
        modifier = modifier
            .clip(shape)
            .background(
                Brush.verticalGradient(
                    listOf(
                        if (glow) Color(0xFF16255A) else SurfaceA.copy(alpha = 0.92f),
                        if (glow) Color(0xFF101A42) else Color(0xFF0A112B).copy(alpha = 0.92f)
                    )
                )
            )
            .border(BorderStroke(1.dp, Brush.linearGradient(listOf(Stroke1, Stroke2, Color(0x2238BDF8)))), shape)
            .padding(padding)
    ) { content() }
}

// ---------------------------------------------------------------- buttons

@Composable
fun GradientButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    height: Dp = 54.dp
) {
    val shape = RoundedCornerShape(18.dp)
    val brush = if (enabled) PrimaryBrush else Brush.horizontalGradient(listOf(Color(0xFF2A3554), Color(0xFF232C48)))
    Box(
        modifier = modifier
            .height(height)
            .clip(shape)
            .background(brush)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            if (icon != null) {
                Icon(icon, contentDescription = null, tint = if (enabled) Ink else TextFaint, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(
                text = text,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (enabled) Ink else TextFaint,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
fun SoftButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    tint: Color = Cyan,
    enabled: Boolean = true
) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier = modifier
            .clip(shape)
            .background(tint.copy(alpha = 0.12f))
            .border(1.dp, tint.copy(alpha = 0.35f), shape)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = if (enabled) tint else TextFaint, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge, color = if (enabled) tint else TextFaint, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun CircleIconButton(icon: ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = TextMain, onClickLabel: String? = null) {
    Box(
        modifier = modifier
            .size(42.dp)
            .clip(CircleShape)
            .background(Color.White.copy(alpha = 0.06f))
            .border(1.dp, Color.White.copy(alpha = 0.09f), CircleShape)
            .clickable(onClickLabel = onClickLabel, onClick = onClick),
        contentAlignment = Alignment.Center
    ) { Icon(icon, contentDescription = onClickLabel, tint = tint, modifier = Modifier.size(20.dp)) }
}

// ---------------------------------------------------------------- labels

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier = modifier.fillMaxWidth().padding(top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 4.dp, height = 18.dp).clip(RoundedCornerShape(2.dp)).background(PrimaryBrush))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = TextMain, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

@Composable
fun TinyBadge(text: String, color: Color, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(color.copy(alpha = 0.14f))
            .padding(horizontal = 8.dp, vertical = 2.dp)
    ) { Text(text, style = MaterialTheme.typography.labelSmall, color = color, fontWeight = FontWeight.Medium) }
}

@Composable
fun StatusChip(label: String, ok: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val color = if (ok) Good else Warn
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(50))
            .background(color.copy(alpha = 0.10f))
            .border(1.dp, color.copy(alpha = 0.38f), RoundedCornerShape(50))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(7.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, color = if (ok) TextMain else Color(0xFFFDE68A))
        if (ok) {
            Spacer(Modifier.width(5.dp))
            Icon(Icons.Filled.Check, contentDescription = null, tint = color, modifier = Modifier.size(13.dp))
        }
    }
}

@Composable
fun SwitchPill(checked: Boolean, onCheckedChange: (Boolean) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        enabled = enabled,
        modifier = modifier,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Ink,
            checkedTrackColor = Cyan,
            checkedBorderColor = Cyan,
            uncheckedThumbColor = TextDim,
            uncheckedTrackColor = Color(0xFF1B2548),
            uncheckedBorderColor = Color(0xFF2C3A68),
            disabledCheckedTrackColor = Color(0xFF1E3350),
            disabledUncheckedTrackColor = Color(0xFF151D3A)
        )
    )
}

// ---------------------------------------------------------------- reactor orb

/**
 * The animated core of the app: nested glowing rings, rotating arcs and a radial spectrum that
 * reacts to the microphone level (or moves on its own while thinking / speaking).
 */
@Composable
fun ReactorOrb(phase: Phase, rms: Float, modifier: Modifier = Modifier, size: Dp = 250.dp) {
    val active = phase == Phase.WAKE_LISTENING || phase == Phase.COMMAND_LISTENING || phase == Phase.PROCESSING || phase == Phase.SPEAKING
    val command = phase == Phase.COMMAND_LISTENING
    val speaking = phase == Phase.SPEAKING
    val processing = phase == Phase.PROCESSING

    val accentA = when {
        speaking -> Good
        command -> VioletSoft
        processing -> Teal
        active -> Cyan
        else -> Color(0xFF475A8C)
    }
    val accentB = when {
        speaking -> Teal
        command -> Color(0xFFC084FC)
        else -> Violet
    }

    val transition = rememberInfiniteTransition(label = "orb")
    val spin by transition.animateFloat(0f, 360f, infiniteRepeatable(tween(if (processing) 2200 else 9000, easing = LinearEasing), RepeatMode.Restart), label = "spin")
    val spinBack by transition.animateFloat(360f, 0f, infiniteRepeatable(tween(14000, easing = LinearEasing), RepeatMode.Restart), label = "spinBack")
    val pulse by transition.animateFloat(0f, 1f, infiniteRepeatable(tween(if (command) 850 else 2100, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "pulse")
    val flicker by transition.animateFloat(0.55f, 1f, infiniteRepeatable(tween(520, easing = LinearEasing), RepeatMode.Reverse), label = "flicker")

    // smoothed microphone level (dB from the recogniser: roughly -2 .. 10)
    val level by animateFloatAsState(
        targetValue = if (phase == Phase.COMMAND_LISTENING) ((rms + 2f) / 12f).coerceIn(0f, 1f) else ((rms + 2f) / 14f).coerceIn(0f, 0.6f),
        animationSpec = tween(140), label = "level"
    )

    // bars for speaking mode (pseudo-random, smooth)
    val barPhase = remember { Animatable(0f) }
    LaunchedEffect(speaking) {
        if (speaking) {
            while (true) {
                barPhase.animateTo(barPhase.value + 1f, tween(900, easing = LinearEasing))
                barPhase.snapTo(barPhase.value % 1f)
            }
        }
    }

    Canvas(modifier = modifier.size(size)) {
        val c = Offset(this.size.width / 2f, this.size.height / 2f)
        val r = this.size.minDimension / 2f

        // halo
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(accentB.copy(alpha = if (active) 0.30f + 0.10f * pulse else 0.08f), accentA.copy(alpha = 0.10f), Color.Transparent),
                center = c, radius = r
            ),
            radius = r, center = c
        )

        // outer thin ring
        drawCircle(color = Color(0xFF2B3A6B).copy(alpha = 0.55f), radius = r * 0.93f, center = c, style = Stroke(width = r * 0.012f))
        // rotating dashed outer arcs
        rotate(spin, c) {
            val stroke = r * 0.030f
            drawArc(color = accentA.copy(alpha = if (active) 0.95f else 0.35f), startAngle = 0f, sweepAngle = 70f, useCenter = false,
                topLeft = Offset(c.x - r * 0.84f, c.y - r * 0.84f), size = Size(r * 1.68f, r * 1.68f), style = Stroke(stroke, cap = StrokeCap.Round))
            drawArc(color = accentB.copy(alpha = if (active) 0.85f else 0.30f), startAngle = 170f, sweepAngle = 46f, useCenter = false,
                topLeft = Offset(c.x - r * 0.84f, c.y - r * 0.84f), size = Size(r * 1.68f, r * 1.68f), style = Stroke(stroke, cap = StrokeCap.Round))
            drawArc(color = accentA.copy(alpha = if (active) 0.55f else 0.2f), startAngle = 255f, sweepAngle = 24f, useCenter = false,
                topLeft = Offset(c.x - r * 0.84f, c.y - r * 0.84f), size = Size(r * 1.68f, r * 1.68f), style = Stroke(stroke, cap = StrokeCap.Round))
        }
        // counter-rotating middle ring
        rotate(spinBack, c) {
            val rr = r * 0.70f
            val stroke = r * 0.018f
            drawArc(color = accentB.copy(alpha = if (active) 0.75f else 0.25f), startAngle = 20f, sweepAngle = 110f, useCenter = false,
                topLeft = Offset(c.x - rr, c.y - rr), size = Size(rr * 2f, rr * 2f), style = Stroke(stroke, cap = StrokeCap.Round))
            drawArc(color = accentA.copy(alpha = if (active) 0.65f else 0.2f), startAngle = 200f, sweepAngle = 70f, useCenter = false,
                topLeft = Offset(c.x - rr, c.y - rr), size = Size(rr * 2f, rr * 2f), style = Stroke(stroke, cap = StrokeCap.Round))
        }
        // static faint ticks ring
        val ticks = 48
        for (i in 0 until ticks) {
            val a = (i.toFloat() / ticks) * 2f * PI.toFloat()
            val r1 = r * 0.775f
            val r2 = r * (if (i % 4 == 0) 0.815f else 0.80f)
            drawLine(
                color = Color(0xFF6E86C9).copy(alpha = if (active) 0.35f else 0.18f),
                start = Offset(c.x + cos(a) * r1, c.y + sin(a) * r1),
                end = Offset(c.x + cos(a) * r2, c.y + sin(a) * r2),
                strokeWidth = r * 0.010f, cap = StrokeCap.Round
            )
        }

        // radial spectrum bars
        val bars = 56
        val inner = r * 0.445f
        for (i in 0 until bars) {
            val a = (i.toFloat() / bars) * 2f * PI.toFloat() - PI.toFloat() / 2f
            val sym = kotlin.math.abs(sin((i * 7).toDouble())).toFloat()      // deterministic shape per bar
            val sym2 = kotlin.math.abs(cos((i * 3.3).toDouble())).toFloat()
            val amp: Float = when {
                speaking -> (0.25f + 0.75f * kotlin.math.abs(sin((barPhase.value * 2f * PI + i * 0.55f).toDouble())).toFloat()) * sym2
                processing -> (0.25f + 0.35f * sym) * (0.6f + 0.4f * pulse)
                command -> 0.14f + level * 1.05f * sym
                active -> 0.10f + level * 0.45f * sym
                else -> 0.04f + 0.03f * flicker * sym
            }
            val len = (r * 0.035f + r * 0.20f * amp.coerceIn(0f, 1f))
            val p1 = Offset(c.x + cos(a) * inner, c.y + sin(a) * inner)
            val p2 = Offset(c.x + cos(a) * (inner + len), c.y + sin(a) * (inner + len))
            val col = if (i % 2 == 0) accentA else accentB
            drawLine(col.copy(alpha = if (active) 0.30f + 0.6f * amp else 0.22f), p1, p2, strokeWidth = r * 0.022f, cap = StrokeCap.Round)
        }

        // inner glass disc
        drawCircle(
            brush = Brush.radialGradient(
                listOf(Color(0xFF17255A).copy(alpha = 0.96f), Color(0xFF0A112C).copy(alpha = 0.98f)),
                center = c, radius = r * 0.42f
            ),
            radius = r * 0.42f, center = c
        )
        drawCircle(color = accentA.copy(alpha = 0.55f), radius = r * 0.42f, center = c, style = Stroke(width = r * 0.012f))

        // pulsing core
        val coreR = r * (0.115f + 0.02f * pulse + (if (command) 0.05f * level else 0f))
        drawCircle(brush = Brush.radialGradient(listOf(Color.White.copy(alpha = 0.95f), accentA.copy(alpha = 0.85f), accentB.copy(alpha = 0.0f)), center = c, radius = coreR * 2.1f), radius = coreR * 2.1f, center = c)
        drawCircle(color = Color.White.copy(alpha = if (active) 0.95f else 0.6f), radius = coreR * 0.46f, center = c)
        if (processing) {
            rotate(spin, c) {
                drawArc(color = Color.White.copy(alpha = 0.9f), startAngle = 0f, sweepAngle = 90f, useCenter = false,
                    topLeft = Offset(c.x - r * 0.30f, c.y - r * 0.30f), size = Size(r * 0.60f, r * 0.60f), style = Stroke(r * 0.03f, cap = StrokeCap.Round))
            }
        }
    }
}

/** A slim animated audio-level bar used on cards. */
@Composable
fun MiniWave(rms: Float, color: Color, modifier: Modifier = Modifier, bars: Int = 14) {
    val transition = rememberInfiniteTransition(label = "wave")
    val t by transition.animateFloat(0f, 1f, infiniteRepeatable(tween(1100, easing = LinearEasing), RepeatMode.Restart), label = "t")
    val lvl by animateFloatAsState(((rms + 2f) / 12f).coerceIn(0f, 1f), tween(120), label = "lvl")
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val gap = w / bars
        for (i in 0 until bars) {
            val base = kotlin.math.abs(sin((t * 2f * PI + i * 0.6f).toDouble())).toFloat()
            val fh = (h * (0.18f + 0.82f * (0.35f * base + 0.65f * lvl * kotlin.math.abs(cos((i * 1.7).toDouble())).toFloat()))).coerceIn(h * 0.12f, h)
            drawRoundRect(
                color = color.copy(alpha = 0.45f + 0.5f * (fh / h)),
                topLeft = Offset(i * gap + gap * 0.25f, h - fh),
                size = Size(gap * 0.5f, fh),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(gap * 0.25f)
            )
        }
    }
}

/** Pill bottom navigation bar. */
@Composable
fun BottomPill(
    items: List<Pair<String, ImageVector>>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(50)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Color(0xF20B132E))
            .border(1.dp, Brush.linearGradient(listOf(Stroke1, Stroke2)), shape)
            .padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        items.forEachIndexed { index, (label, icon) ->
            val sel = index == selected
            val bg = if (sel) Modifier.clip(RoundedCornerShape(50)).background(PrimaryBrush) else Modifier.clip(RoundedCornerShape(50))
            Row(
                modifier = Modifier.weight(1f).then(bg).clickable { onSelect(index) }.padding(vertical = 11.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(icon, contentDescription = label, tint = if (sel) Ink else TextDim, modifier = Modifier.size(19.dp))
                Spacer(Modifier.width(6.dp))
                Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium, color = if (sel) Ink else TextDim)
            }
        }
    }
}
