// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * The colours of Based on Android. The values come from packages/design-tokens/tokens.json, and a test compares them
 * (apps/web/src/mobile/nativePalette.test.ts).
 */
class Palette(val dark: Boolean) {
    val ground = pair(0xF7F7F6, 0x141517) // phone-ground
    /** Behind a page with text. */
    val paper = pair(0xFFFFFF, 0x141517) // phone-paper
    val card = pair(0xFFFFFF, 0x1C1D20) // phone-card
    val panel = pair(0xFFFFFF, 0x202125) // phone-panel
    val well = pair(0xF1F1EF, 0x2B2D31) // phone-panel-well
    val raised = pair(0xE9E9E6, 0x383A40) // phone-panel-raised
    val quiet = pair(0x66666A, 0x9B9CA3) // phone-quiet
    /** For areas behind white text; `accent` is for blue words and marks on the ground. */
    val action = pair(0x0A66F0, 0x1470F5) // button
    val accent = pair(0x0A66F0, 0x5CA3FF) // accent
    val danger = pair(0xB3261E, 0xF2867E) // danger
    val text = if (dark) Color(0xFFF2F2F3) else Color(0xFF1D1D1F)
    /** Text on a table: ink in the dark too. */
    val ink = Color(0xFF1D1D1F)
    /** Behind white text on the leading swipe. */
    val swipeQuiet = Color(0xFF6E6E73)
    val line = text.copy(alpha = 0.1f)
    /** The open one among capsules: paper in the light, a step brighter in the dark. */
    val chosen = if (dark) raised else card

    /** The colours of blocks and words. */
    val inks: Map<String, Color> = mapOf(
        "brown" to pair(0x9F6B53, 0xBA856F), // block-brown-text
        "orange" to pair(0xD9730D, 0xC77D48), // block-orange-text
        "yellow" to pair(0xCB912F, 0xCA9849), // block-yellow-text
        "green" to pair(0x448361, 0x529E72), // block-green-text
        "blue" to pair(0x337EA9, 0x379AD3), // block-blue-text
        "purple" to pair(0x9065B0, 0x9D68D3), // block-purple-text
        "pink" to pair(0xC14C8A, 0xD15796), // block-pink-text
        "red" to pair(0xD44C47, 0xDF5452), // block-red-text
        "gray" to quiet
    )
    val grounds: Map<String, Color> = mapOf(
        "brown" to pair(0xF4EEEE, 0x4A3228), // block-brown
        "orange" to pair(0xFBECDD, 0x5C3B23), // block-orange
        "yellow" to pair(0xFBF3DB, 0x564328), // block-yellow
        "green" to pair(0xEDF3EC, 0x243D30), // block-green
        "blue" to pair(0xE7F3F8, 0x143A4E), // block-blue
        "purple" to pair(0xF6F3F9, 0x3C2D49), // block-purple
        "pink" to pair(0xFAF1F5, 0x4E2C3C), // block-pink
        "red" to pair(0xFDEBEC, 0x522E2A), // block-red
        "gray" to well
    )
    /** The tables of the first start. On Home they give the cards their colour, in empty places the figures stand on them. */
    private val desks: Map<String, Color> = mapOf(
        "sun" to pair(0xFFDF7E, 0xF3CD62), // desk-sun
        "mint" to pair(0xC4EBD0, 0xABDDBB), // desk-mint
        "sky" to pair(0xCBE2FF, 0xB4D2FA), // desk-sky
        "peach" to pair(0xFFD9BC, 0xF8C5A0), // desk-peach
        "lilac" to pair(0xDDD3FF, 0xCCBEFA) // desk-lilac
    )
    fun desk(tone: String?): Color = desks[tone] ?: grounds[tone] ?: well

    private fun pair(light: Long, dark: Long): Color = Color(0xFF000000 or if (this.dark) dark else light)
}

val LocalPalette = staticCompositionLocalOf { Palette(false) }
/** The palette of where one stands: a mail with colours of its own is always light. */
val palette: Palette @Composable @ReadOnlyComposable get() = LocalPalette.current

/** The sizes of Based on the phone. They follow the text size of the system. */
object Type {
    /** The words of Based are English, whatever the phone speaks: on an Arabic one "Share…" stood there as "…Share". What someone
     *  wrote goes by its own first letter. */
    private fun of(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, textDirection = TextDirection.ContentOrLtr)
    val huge = of(32, 38, FontWeight.Bold)
    val title = of(28, 34, FontWeight.Bold)
    val head = of(22, 28, FontWeight.Bold)
    val strong = of(19, 25, FontWeight.SemiBold)
    val body = of(16, 23)
    val sub = of(14, 20)
    val foot = of(13, 18)
    val tiny = of(11, 15)
}
fun TextStyle.semi() = copy(fontWeight = FontWeight.SemiBold)
fun TextStyle.medium() = copy(fontWeight = FontWeight.Medium)
fun TextStyle.digits() = copy(fontFeatureSettings = "tnum")

@Composable
fun BasedTheme(dark: Boolean, content: @Composable () -> Unit) {
    val colors = androidx.compose.runtime.remember(dark) { Palette(dark) }
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = colors.action, onPrimary = Color.White, background = colors.ground, onBackground = colors.text, surface = colors.panel, onSurface = colors.text,
        surfaceVariant = colors.well, onSurfaceVariant = colors.quiet, surfaceContainer = colors.panel, surfaceContainerHigh = colors.panel,
        surfaceContainerHighest = colors.raised, surfaceContainerLow = colors.panel, surfaceContainerLowest = colors.card, secondaryContainer = colors.raised,
        onSecondaryContainer = colors.text, primaryContainer = colors.raised, onPrimaryContainer = colors.text, tertiaryContainer = colors.raised,
        onTertiaryContainer = colors.text, error = colors.danger, outline = colors.quiet, outlineVariant = colors.raised, surfaceTint = Color.Transparent,
    )
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(LocalPalette provides colors, LocalContentColor provides colors.text, LocalTextStyle provides Type.body, content = content)
    }
}

/** Reads the ways signs.mjs writes: M, L, C and Z with absolute numbers, everything apart by one space. */
internal object Strokes {
    private val read = HashMap<String, Path>()

    fun path(text: String): Path = read.getOrPut(text) {
        Path().apply {
            val parts = text.split(' ')
            var at = 0
            fun number() = parts.getOrNull(at++)?.toFloatOrNull() ?: 0f
            while (at < parts.size) when (parts[at++]) {
                "M" -> moveTo(number(), number())
                "L" -> lineTo(number(), number())
                "C" -> cubicTo(number(), number(), number(), number(), number(), number())
                "Z" -> close()
            }
        }
    }
}

/** The signs of Based by the names the workspace has for them: a round line, the same as on the Mac and on the iPhone. */
internal object Sign {
    /** Signs that stay readable as a surface. All others are lines, also when they are on. */
    private val surfaces = SignPaths.cuts.keys + setOf("star", "flag", "folder", "bubble.left", "play")

    class Drawn(val line: Path, val cut: Path?, val filled: Boolean, val width: Float)

    fun of(name: String): Drawn? {
        val width = if (name == "ellipsis") 3f else 2f
        SignPaths.lines[name]?.let { return Drawn(Strokes.path(it), null, false, width) }
        val base = name.removeSuffix(".fill")
        if (base != name) return SignPaths.lines[base]?.let { Drawn(Strokes.path(it), SignPaths.cuts[base]?.let(Strokes::path), base in surfaces, width) }
        // The ring around a sign belongs to iOS: here the sign stands alone.
        if (name.endsWith(".circle")) return of(name.removeSuffix(".circle"))
        return null
    }
}

/** A sign. It grows with the text beside it. One that nobody has drawn is a small circle, never an empty spot. "logo.openai" is the logo of a provider, in its own colour whatever the place. */
@Composable
fun SignView(name: String, modifier: Modifier = Modifier, size: Dp = 22.dp, color: Color = LocalContentColor.current) {
    val grown = size * LocalDensity.current.fontScale.coerceAtMost(1.6f)
    LogoParts.all[if (name.startsWith("logo.")) name.removePrefix("logo.") else ""]?.let { parts ->
        val text = palette.text
        val paths = remember(parts) { parts.map { Strokes.path(it.path) } }
        Canvas(modifier.size(grown).padding(grown / 12)) { scale(this.size.width / 24, this.size.height / 24, Offset.Zero) {
            parts.forEachIndexed { at, part ->
                val own = part.color?.let { Color(0xFF000000 or it) } ?: text
                if (part.line != null) drawPath(paths[at], own, style = Stroke(part.line, join = StrokeJoin.Round)) else drawPath(paths[at], own)
            }
        } }
        return
    }
    val logo = if (name.startsWith("logo.")) LogoPaths.all[name.removePrefix("logo.")] else null
    if (logo != null) {
        val path = remember(logo) { Strokes.path(logo.path).apply { fillType = if (logo.evenOdd) PathFillType.EvenOdd else PathFillType.NonZero } }
        val own = logo.color?.let { Color(0xFF000000 or it) } ?: palette.text
        // A little air, so a full surface is no heavier than the lines beside it.
        Canvas(modifier.size(grown).padding(grown / 12)) { scale(this.size.width / 24, this.size.height / 24, Offset.Zero) { drawPath(path, own) } }
        return
    }
    val sign = Sign.of(name)
    Canvas(modifier.size(grown).graphicsLayer { compositingStrategy = if (sign?.cut != null) CompositingStrategy.Offscreen else CompositingStrategy.Auto }) {
        if (sign == null) { drawCircle(color, this.size.minDimension * 0.3f, style = Stroke(this.size.minDimension / 12)); return@Canvas }
        val line = Stroke(sign.width, cap = StrokeCap.Round, join = StrokeJoin.Round)
        scale(this.size.width / 24, this.size.height / 24, Offset.Zero) {
            if (sign.filled) drawPath(sign.line, color)
            drawPath(sign.line, color, style = line)
            if (sign.filled && sign.cut != null) drawPath(sign.cut, Color.Black, style = line, blendMode = BlendMode.Clear)
        }
    }
}

/**
 * One of the paper figures of Based (docs/design/README.md, "Einstieg"). They stand where there is nothing to do yet: an
 * empty list, the first question, the start. Never beside work.
 */
@Composable
fun Figure(name: String, height: Dp = 112.dp) {
    val drawing = FigurePaths.all[name] ?: return
    Canvas(Modifier.size(height * (drawing.width / drawing.height).toFloat(), height)) {
        val by = (size.height / drawing.height).toFloat()
        scale(by, by, Offset.Zero) {
            for (ink in drawing.inks) {
                val path = Strokes.path(ink.path)
                fun of(hex: Long) = Color(0xFF000000 or hex).copy(alpha = ink.faint.toFloat())
                ink.fill?.let { drawPath(path, of(it)) }
                ink.line?.let { drawPath(path, of(it), style = Stroke(ink.width.toFloat(), cap = StrokeCap.Round, join = StrokeJoin.Round)) }
            }
        }
    }
}

/** A figure on its coloured table. The table stays light in the dark: paper needs light to be paper. */
@Composable
fun FigureDesk(name: String, tone: String, modifier: Modifier = Modifier, height: Dp = 112.dp) {
    Box(modifier.fillMaxWidth().background(palette.desk(tone), RoundedCornerShape(24.dp)).padding(top = 20.dp, bottom = 14.dp), Alignment.Center) { Figure(name, height) }
}
