// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Press
import com.friedrichulrich.based.model.StartModel
import com.friedrichulrich.based.model.Told
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** The room a step has. */
class StartRoom(val width: Dp, val height: Dp, val top: Dp, val bottom: Dp, val keys: Dp) {
    /** A small phone is lower than this. There the height belongs to the text (screens/welcome.css). */
    val isTall: Boolean get() = height >= 704.dp
    val inside: Dp get() = width - Side * 2
    companion object { val Side = 20.dp }
}

/** Large text needs the height for itself: figures give way. */
val bigText: Boolean @Composable get() = LocalDensity.current.fontScale >= 1.5f

object StartInk {
    /** The quieter words on a table: ink that lets a little of its colour through. */
    val soft: Color @Composable get() = palette.ink.copy(alpha = 0.76f)
    /** The blue of the pen. On dark ground the ink needs more light, as in the workspace. */
    fun pen(light: Boolean): Color {
        val more = if (light) 1f else 1.7f
        fun part(shift: Int) = ((StartPaths.ink shr shift and 0xFF) / 255f * more).coerceAtMost(1f)
        return Color(part(16), part(8), part(0))
    }
}

/** A figure in the scale of the drawing, and never wider than its place. */
@Composable
fun StartFigure(name: String, unit: Float, modifier: Modifier = Modifier, most: Dp = Dp.Infinity) {
    val drawing = FigurePaths.all[name] ?: return
    Box(modifier) { Figure(name, (drawing.height * minOf(unit.toDouble(), most.value / drawing.width)).dp) }
}

/** Words written by hand. */
@Composable
fun PenWords(name: String, height: Dp, modifier: Modifier = Modifier) {
    val pen = StartPaths.pens[name] ?: return
    val ink = StartInk.pen(!palette.dark)
    Canvas(modifier.size(height * (pen.width / pen.height), height)) {
        val by = size.height / pen.height
        scale(by, by, Offset.Zero) {
            val path = Strokes.path(pen.path)
            if (pen.filled) drawPath(path, ink)
            drawPath(path, ink, style = Stroke(pen.line))
        }
    }
}

/** The pen through a printed word, as long as the word is. Its ends run a little over. */
private fun Modifier.struck(em: Float) = drawWithContent {
    drawContent()
    val pen = StartPaths.pens["strike"] ?: return@drawWithContent
    val over = em * 0.1f
    val path = Path().apply {
        addPath(Strokes.path(pen.path))
        transform(Matrix().apply { translate(-over, over); scale((size.width + over * 2) / pen.width, (size.height - over) / pen.height) })
    }
    drawPath(path, StartInk.pen(true), style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
}

/** The title of a step. Where something printed is wrong, the pen has corrected it; read aloud is only what is right. */
@Composable
fun StartTitle(step: StartModel.Step) {
    val fix = step.fix
    if (fix == null) { Words(step.title, Modifier.semantics { heading() }, Type.huge, palette.ink); return }
    val em = with(LocalDensity.current) { Type.huge.fontSize.toPx() }
    val written = with(LocalDensity.current) { (em * 0.88f).toDp() }
    Layout({
        fix.before.split(' ').filter { it.isNotEmpty() }.forEach { Words(it, style = Type.huge, color = palette.ink) }
        Words(fix.wrong, Modifier.struck(em), Type.huge, palette.ink)
        PenWords(fix.pen, written, Modifier.rotate(-4f))
    }, Modifier.clearAndSetSemantics { contentDescription = step.title; heading() }) { all, room ->
        // Words side by side on one line of writing, on to the next line where they don't fit.
        class Word(val view: Placeable, val rise: Int)
        val gap = (em * 0.24f).roundToInt()
        val lines = arrayListOf(ArrayList<Word>())
        var left = 0
        for (one in all) {
            val view = one.measure(Constraints(maxWidth = room.maxWidth))
            val base = view[FirstBaseline]
            if (left > 0 && left + view.width > room.maxWidth) { lines.add(ArrayList()); left = 0 }
            lines.last().add(Word(view, if (base in 0..view.height) base else view.height - (em * 0.08f).roundToInt()))
            left += view.width + gap
        }
        val heights = lines.map { line -> (line.maxOfOrNull { it.rise } ?: 0) + (line.maxOfOrNull { it.view.height - it.rise } ?: 0) }
        layout(lines.maxOf { line -> (line.sumOf { it.view.width + gap } - gap).coerceAtLeast(0) }.coerceIn(room.minWidth, room.maxWidth), heights.sum()) {
            var y = 0
            lines.forEachIndexed { at, line ->
                val rise = line.maxOfOrNull { it.rise } ?: 0
                var x = 0
                for (word in line) { word.view.place(x, y + rise - word.rise); x += word.view.width + gap }
                y += heights[at]
            }
        }
    }
}

/** Once per launch: it does not walk in again on every way back. */
private var walked = false

/** The B walks in once and stays. The same walk as in the workspace (components/logoTimeline.ts). Where Android moves nothing,
 *  it stands there at once. */
@Composable
fun StartLogo(modifier: Modifier = Modifier) {
    val time = remember { Animatable(if (walked) StartPaths.Walk.duration else 0f) }
    LaunchedEffect(Unit) {
        if (walked) { time.snapTo(StartPaths.Walk.duration); return@LaunchedEffect }
        walked = true
        time.animateTo(StartPaths.Walk.duration, tween(StartPaths.Walk.duration.toInt(), easing = LinearEasing))
    }
    val ink = palette.ink
    Canvas(modifier.size(68.dp).semantics { contentDescription = "Based"; role = Role.Image }) {
        val by = size.width / 100
        val walk = StartPaths.Walk
        val part = (time.value / walk.duration).coerceIn(0f, 1f)
        val way = 1 - (1 - part).pow(1.7f)
        val crossed = if (part < 1) (1 - cos(2 * PI.toFloat() * way * walk.steps)) / 2 else 0f
        val color = ink.copy(alpha = if (part < 1) (time.value / walk.fade).coerceIn(0f, 1f) else 1f)
        withTransform({ scale(by, by, Offset.Zero); translate((way - 1) * walk.steps * walk.stride, -crossed * walk.lift) }) {
            leg(StartPaths.back, crossed * walk.back, color)
            leg(StartPaths.front, crossed * walk.front, color)
            drawPath(Strokes.path(StartPaths.body), color)
        }
    }
}

private fun DrawScope.leg(leg: StartPaths.Leg, turned: Float, color: Color) = withTransform({ rotate(turned, Offset(leg.hipX, leg.hipY)) }) {
    drawPath(Strokes.path(leg.path), color, style = Stroke(StartPaths.legWidth, cap = StrokeCap.Round, join = StrokeJoin.Round))
    withTransform({ translate(leg.x, leg.y); rotate(leg.turn, Offset.Zero); scale(leg.scale, leg.scale, Offset.Zero) }) {
        val shoe = Strokes.path(StartPaths.shoe)
        drawPath(shoe, color)
        drawPath(shoe, color, style = Stroke(StartPaths.shoeEdge, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** How far the tour is. */
@Composable
fun StartDots(at: Int, of: Int, modifier: Modifier = Modifier) = Row(modifier.clearAndSetSemantics { contentDescription = "Step $at of $of" }, Arrangement.spacedBy(8.dp)) {
    repeat(of.coerceIn(0, 12)) { Box(Modifier.size(8.dp).background(palette.ink.copy(alpha = if (it + 1 == at) 1f else 0.25f), CircleShape)) }
}

/** The step that is drawn. A tap belongs to the one it was made on: a second one on "Continue" must not skip the next. */
val LocalStep = staticCompositionLocalOf<String?> { null }

/** The blue one, the one beside it on a table, and the quiet ones below. */
@Composable
fun StartButton(shell: Shell, model: Press, modifier: Modifier = Modifier, busy: Boolean = false) {
    val main = model.primary == true
    val quiet = model.quiet == true && !main
    val on = !busy && model.disabled != true
    val seat = LocalStep.current
    val front = if (main) Color.White else if (quiet) palette.text else palette.ink
    Box(modifier.press(on) { shell.haptics.play(if (main) Haptics.Kind.Medium else Haptics.Kind.Soft); shell.store.act(Part.start, "press", model.id, seat = seat) }.fillMaxWidth().heightIn(min = if (quiet) 48.dp else 50.dp)
        .alpha(if (on || busy && main) 1f else 0.4f).clip(CircleShape).background(if (main) palette.action else if (quiet) Color.Transparent else palette.card).padding(horizontal = 20.dp, vertical = 8.dp)
        .semantics { testTag = "start-" + model.id; if (busy && main) stateDescription = "In progress" }, Alignment.Center) {
        Words(model.label, Modifier.alpha(if (busy && main) 0f else 1f), if (quiet) Type.body else Type.body.semi(), front, align = TextAlign.Center)
        if (busy && main) CircularProgressIndicator(Modifier.size(20.dp), front, 2.dp)
    }
}

/** A quiet way beside the fields. */
@Composable
fun StartPill(shell: Shell, label: String, id: String, enabled: Boolean = true, press: () -> Unit) =
    Box(Modifier.press(enabled) { shell.haptics.play(Haptics.Kind.Soft); press() }.heightIn(min = 48.dp).clip(CircleShape).background(palette.card.copy(alpha = 0.55f)).padding(horizontal = 16.dp, vertical = 8.dp).semantics { testTag = "start-$id" }, Alignment.Center) {
        Words(label, Modifier.alpha(if (enabled) 1f else 0.4f), Type.sub.medium(), palette.ink)
    }

/** One field on the table. What is typed goes out at once, what comes back is only taken when it is something else. `last`: that
 *  one sends, the others lead on. */
@Composable
fun StartField(shell: Shell, field: StartModel.Field, spot: FocusRequester, last: Boolean, focused: (Boolean) -> Unit, done: () -> Unit) {
    val draft = remember { Draft(field.value) }
    val told = remember { Told() }
    val seat = LocalStep.current
    LaunchedEffect(draft.text, field.value) { delay(1000); if (field.value == draft.text) told.rest() }
    LaunchedEffect(field.value) { if (told.isNews(field.value, draft.text)) draft.put(field.value) }
    /** Whether the field was covered when it was touched. It stays so, and its keyboard with it: one that changes under the hand drops letters. */
    var held by remember { mutableStateOf<Boolean?>(null) }
    val on = field.disabled != true
    // A short code is typed in the open. Once it turns out to be a token it is covered at once, as in the browser.
    val secret = field.keys == "secret" || on && held == true
    val keys = when { (if (on) held else null) ?: secret -> KeyboardType.Password; field.keys == "url" -> KeyboardType.Uri; field.keys == "email" -> KeyboardType.Email; field.keys == "code" || field.keys == "secret" -> KeyboardType.Ascii; else -> KeyboardType.Text }
    val soft = StartInk.soft
    Column(Modifier.alpha(if (on) 1f else 0.6f), Arrangement.spacedBy(6.dp)) {
        Words(field.label, Modifier.clearAndSetSemantics {}, Type.sub.medium(), palette.ink)
        BasicTextField(draft.value, { draft.type(it) { text, _ -> told.add(text); shell.store.act(Part.start, "set", field.id, text, seat = seat) } },
            Modifier.fillMaxWidth().fills(field.fill).focusRequester(spot).onFocusChanged { held = if (it.isFocused) held ?: (field.keys == "secret") else null; focused(it.isFocused) }.semantics { contentDescription = field.label; testTag = "start-field-" + field.id },
            on, textStyle = Type.body.copy(color = palette.ink), cursorBrush = SolidColor(palette.accent), singleLine = true, visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, keys, if (last) ImeAction.Go else ImeAction.Next), keyboardActions = KeyboardActions { done() },
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth().background(palette.card, RoundedCornerShape(12.dp)).heightIn(min = 50.dp).padding(horizontal = 14.dp, vertical = 8.dp), Alignment.CenterStart) {
                    if (draft.text.isEmpty()) Words(field.placeholder ?: "", color = soft, lines = 1)
                    inner()
                }
            })
        field.hint?.let { Words(it, style = Type.foot, color = soft) }
    }
}
