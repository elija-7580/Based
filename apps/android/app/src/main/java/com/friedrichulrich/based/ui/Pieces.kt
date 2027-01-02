// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.Lead
import com.friedrichulrich.based.model.Note
import com.friedrichulrich.based.model.Press
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section
import java.text.BreakIterator
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the bars cover above and below. A list begins and ends there, and scrolls through behind them. */
data class Room(val top: Dp, val bottom: Dp)
/** Here the finger pushes from tab to tab, also on a row. What the row can do stands in its menu. */
val LocalStill = compositionLocalOf { false }
val LocalRoom = compositionLocalOf { Room(0.dp, 0.dp) }
/** The margin of every list. */
val Margin = 16.dp
val CardShape = RoundedCornerShape(22.dp)

@Composable
fun Words(
    text: String, modifier: Modifier = Modifier, style: TextStyle = LocalTextStyle.current, color: Color = LocalContentColor.current,
    lines: Int = Int.MAX_VALUE, align: TextAlign? = null,
) = Text(text, modifier, color = color, style = style, maxLines = lines, overflow = TextOverflow.Ellipsis, textAlign = align)

// What one can press

/** The least a finger needs on Android. What is drawn may be smaller. */
val Finger = 48.dp

/** Gives way under the finger, as cards do. */
@Composable
fun Modifier.press(enabled: Boolean = true, label: String? = null, role: Role = Role.Button, act: () -> Unit): Modifier {
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    val alpha by animateFloatAsState(if (down) 0.55f else 1f, label = "press")
    return this.alpha(alpha).clickable(source, null, enabled, label, role, act)
}

@Composable
fun SignButton(name: String, label: String, modifier: Modifier = Modifier, size: Dp = 23.dp, color: Color = LocalContentColor.current, on: Boolean = false, enabled: Boolean = true, act: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    Box(modifier.size(Finger).clickable(source, null, enabled, role = Role.Button, onClick = act).semantics { contentDescription = label }.alpha(if (enabled) 1f else 0.4f), Alignment.Center) {
        // Only the sign of a touch is round. Cut off like this, the dot beside a large sign would be gone.
        Box(Modifier.matchParentSize().clip(CircleShape).indication(source, LocalIndication.current))
        ControlSign(name, on, size, color)
    }
}
/** A sign to press. On, it carries a small blue dot instead of turning into another sign. */
@Composable
fun ControlSign(name: String, on: Boolean = false, size: Dp = 23.dp, color: Color = LocalContentColor.current) {
    Box {
        SignView(name, size = size, color = color)
        if (on) Box(Modifier.align(Alignment.TopEnd).offset(3.dp, (-2).dp).size(8.dp).background(palette.action, CircleShape))
    }
}

@Composable
private fun Capsule(label: String, back: Color, front: Color, modifier: Modifier, enabled: Boolean, busy: Boolean, height: Dp, style: TextStyle, pad: Dp, act: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    // A lower one takes the finger above and below itself too.
    val rim = ((Finger - height) / 2).coerceAtLeast(0.dp)
    Box(modifier.clickable(source, null, enabled && !busy, role = Role.Button, onClick = act).padding(vertical = rim).heightIn(min = height).clip(CircleShape).background(back.copy(alpha = back.alpha * if (enabled || busy) 1f else 0.4f)).indication(source, LocalIndication.current).padding(horizontal = pad, vertical = 6.dp), Alignment.Center) {
        Words(label, Modifier.alpha(if (busy) 0f else if (enabled) 1f else 0.5f), style, front, align = TextAlign.Center)
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), front, 2.dp)
    }
}
/** The one blue button of a decision. */
@Composable
fun MainButton(label: String, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false, act: () -> Unit) = Capsule(label, palette.action, Color.White, modifier, enabled, busy, 50.dp, Type.body.semi(), 20.dp, act)
/** The quiet one beside it. */
@Composable
fun SoftButton(label: String, modifier: Modifier = Modifier, enabled: Boolean = true, danger: Boolean = false, busy: Boolean = false, act: () -> Unit) =
    Capsule(label, palette.raised, if (danger) palette.danger else palette.text, modifier, enabled, busy, 50.dp, Type.body.semi(), 20.dp, act)
/** Buttons at a hint or a message. */
@Composable
fun SmallButton(model: Press, act: () -> Unit) {
    val quiet = model.quiet == true && model.primary != true
    Capsule(model.label, if (model.primary == true) palette.action else if (quiet) Color.Transparent else palette.raised, if (model.primary == true) Color.White else if (quiet) palette.quiet else palette.text,
        Modifier, model.disabled != true, false, 38.dp, Type.sub.semi(), if (quiet) 8.dp else 15.dp, act)
}
@Composable
fun TextButton(label: String, modifier: Modifier = Modifier, color: Color = palette.text, style: TextStyle = Type.body.medium(), enabled: Boolean = true, act: () -> Unit) =
    Capsule(label, Color.Transparent, color, modifier, enabled, false, Finger, style, 8.dp, act)

/** What opens a menu and stands as a name: "Today ⌄". */
@Composable
fun Pill(label: String, modifier: Modifier = Modifier, symbol: String? = null, menu: Boolean = true, act: () -> Unit) {
    Box(modifier.heightIn(min = Finger).clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = act), Alignment.Center) {
        Row(Modifier.heightIn(min = 36.dp).background(palette.raised, RoundedCornerShape(22.dp)).padding(horizontal = 14.dp, vertical = 4.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
            symbol?.let { SignView(it, size = 18.dp) }
            // What is shown is read whole, on two lines if it must be.
            Words(label, Modifier.weight(1f, false), Type.sub.semi(), lines = 2)
            if (menu) SignView("chevron.down", size = 13.dp, color = palette.quiet)
        }
    }
}

// Menus

/** An entry of a menu. Without a label it divides, with a heading it names what follows. */
class Entry(
    val label: String? = null, val symbol: String? = null, val detail: String? = null, val heading: String? = null, val on: Boolean? = null,
    val danger: Boolean = false, val enabled: Boolean = true, val choices: List<Entry>? = null, val stays: Boolean = false,
    /** A small field of this colour instead of a sign, and the colour of its edge. */
    val swatch: Pair<Color, Color>? = null, val pick: () -> Unit = {},
)

/** The entry whose choices are shown after these steps into the menu. Two may have the same name, so a step is a place and a name. */
fun List<Entry>.below(way: List<Pair<Int, String>>): Entry? = way.fold(null as Entry?) { at, (index, label) -> (if (at == null) this else at.choices.orEmpty()).getOrNull(index)?.takeIf { it.label == label } }

/** The edge has the ink of the same colour, or the pale ones look alike. */
@Composable
fun SwatchView(swatch: Pair<Color, Color>) = Box(Modifier.size(20.dp).background(swatch.first, RoundedCornerShape(5.dp)).border(1.dp, swatch.second.copy(alpha = 0.55f), RoundedCornerShape(5.dp)))

@Composable
fun EntryMenu(open: Boolean, entries: List<Entry>, offset: IntOffset = IntOffset.Zero, close: () -> Unit) {
    var way by remember(open) { mutableStateOf(emptyList<Pair<Int, String>>()) }
    val density = LocalDensity.current
    val at = with(density) { androidx.compose.ui.unit.DpOffset(offset.x.toDp(), offset.y.toDp()) }
    // In the dark a shadow doesn't show, and over a sheet the menu has the colour of what lies behind it.
    val edge = if (palette.dark) androidx.compose.foundation.BorderStroke(1.dp, palette.line) else null
    DropdownMenu(open && entries.isNotEmpty(), close, Modifier.widthIn(min = 220.dp, max = 320.dp), at, shape = RoundedCornerShape(18.dp), containerColor = palette.panel, shadowElevation = 10.dp, border = edge) {
        val inside = entries.below(way)
        if (inside != null) {
            MenuLine(Entry(inside.label, "chevron.backward")) { way = way.dropLast(1) }
            HorizontalDivider(color = palette.line)
        }
        (inside?.choices ?: entries).forEachIndexed { index, entry ->
            if (entry.label == null) {
                if (index > 0) HorizontalDivider(Modifier.padding(vertical = 4.dp), color = palette.line)
                entry.heading?.takeIf { it.isNotEmpty() }?.let { Words(it, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), Type.foot.semi(), palette.quiet) }
            } else MenuLine(entry) {
                if (entry.choices != null) way = way + (index to entry.label) else { entry.pick(); if (!entry.stays) close() }
            }
        }
    }
}

@Composable
private fun MenuLine(entry: Entry, act: () -> Unit) {
    val color = if (entry.danger) palette.danger else palette.text
    DropdownMenuItem(
        { Column(Modifier.padding(vertical = 8.dp)) { Words(entry.label ?: "", style = Type.body, color = color); entry.detail?.takeIf { it.isNotEmpty() }?.let { Words(it, style = Type.foot, color = palette.quiet) } } },
        act, Modifier.alpha(if (entry.enabled) 1f else 0.4f).semantics { if (entry.on == true) stateDescription = "Selected" },
        leadingIcon = entry.swatch?.let { { SwatchView(it) } } ?: entry.symbol?.let { { SignView(it, size = 21.dp, color = color) } },
        trailingIcon = if (entry.choices != null) { { SignView("chevron.forward", size = 15.dp, color = palette.quiet) } } else if (entry.on == true) { { SignView("checkmark", size = 19.dp, color = palette.accent) } } else null,
        enabled = entry.enabled, contentPadding = PaddingValues(horizontal = 16.dp),
    )
}

/** A button with its menu. `entries` are asked for when it opens. */
@Composable
fun MenuBox(entries: () -> List<Entry>, modifier: Modifier = Modifier, content: @Composable (open: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        content { open = true }
        EntryMenu(open, if (open) entries() else emptyList()) { open = false }
    }
}

// Marks

/** Empty, half, waiting, done, failed or stopped. Always the same circle, the one sign for the state of a task, a run or a step. */
@Composable
fun StateDisc(state: String, size: Dp = 20.dp) {
    val color = if (state == "needs") palette.action else if (state == "failed") palette.danger else palette.quiet
    val paper = palette.card
    Canvas(Modifier.size(size * LocalDensity.current.fontScale.coerceAtMost(1.6f))) {
        val unit = this.size.width / 20
        val line = Stroke(unit * 1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        val sign = Path()
        fun move(x: Float, y: Float) = sign.moveTo(x * unit, y * unit)
        fun line(x: Float, y: Float) = sign.lineTo(x * unit, y * unit)
        when (state) {
            "done", "failed", "stopped" -> {
                drawCircle(color, unit * 9.2f)
                when (state) {
                    "done" -> { move(6.2f, 10.4f); line(8.9f, 13f); line(13.8f, 7.6f) }
                    "failed" -> { move(7.2f, 7.2f); line(12.8f, 12.8f); move(12.8f, 7.2f); line(7.2f, 12.8f) }
                    else -> { move(6.6f, 10f); line(13.4f, 10f) }
                }
                drawPath(sign, paper, style = line)
            }
            else -> {
                drawCircle(color, unit * 8.6f, style = line)
                if (state == "needs") drawCircle(color, unit * 5.2f)
                if (state == "running") drawArc(color, -90f, 180f, true, Offset(unit * 4.8f, unit * 4.8f), Size(unit * 10.4f, unit * 10.4f))
            }
        }
    }
}
@Composable
fun StateMark(state: String, size: Dp = 20.dp) { if (state == "running") Ring(size) else StateDisc(state, size) }
@Composable
fun Ring(size: Dp = 20.dp, modifier: Modifier = Modifier) = CircularProgressIndicator(modifier.size(size), palette.quiet, 2.dp)

/** How far a project is: the circle closes. */
@Composable
fun PartRing(part: Double) {
    val seen by animateFloatAsState(part.toFloat().coerceIn(0f, 1f), label = "part")
    val (back, front) = palette.raised to palette.text
    Canvas(Modifier.size(22.dp).padding(2.dp)) {
        val line = Stroke(3.5.dp.toPx(), cap = StrokeCap.Round)
        drawCircle(back, style = line)
        if (seen > 0) drawArc(front, -90f, 360 * seen, false, style = line)
    }
}
@Composable
fun LetterMark(letter: String, size: Dp = 28.dp, color: String? = null) {
    Box(Modifier.size(size).background(if (color == null) palette.well else palette.desk(color), CircleShape).clearAndSetSemantics {}, Alignment.Center) {
        Words(letter, style = (if (size > 40.dp) Type.strong else Type.foot).semi(), color = if (color == null) palette.text else palette.ink, lines = 1)
    }
}
@Composable
fun LeadView(lead: Lead?, modifier: Modifier = Modifier) {
    // As on the cards of Home: a page carries its colour wherever it is named.
    val tile = lead?.tone?.let { Modifier.background(palette.desk(it), RoundedCornerShape(9.dp)) } ?: Modifier
    Box(modifier.size(28.dp).then(tile).clearAndSetSemantics {}, Alignment.Center) {
        when {
            lead?.symbol != null -> SignView(lead.symbol, color = if (lead.tone == null) palette.quiet else palette.ink)
            lead?.emoji != null -> Words(lead.emoji, style = if (lead.tone == null) Type.strong else Type.body, lines = 1)
            lead?.letter != null -> LetterMark(lead.letter)
            lead?.part != null -> PartRing(lead.part)
            lead?.state != null -> StateMark(lead.state)
        }
    }
}

/** Ticks a task off. It fills and says so at once; the workspace lets it stand for a moment before the row leaves (`afterTick` in nativeTicks.ts). */
@Composable
fun CheckButton(store: Store, title: String, on: Boolean, done: (Boolean) -> Unit) {
    /** What the hand said, until the workspace says the same. */
    var said by remember(on) { mutableStateOf<Boolean?>(null) }
    val scope = rememberCoroutineScope()
    val ticked = said ?: on
    // As wide in its row as a sign with its gap, so all titles stand on one edge.
    Box(Modifier.width(40.dp).offset((-6).dp).requiredSize(Finger).clip(CircleShape).clickable(said == null, role = Role.Checkbox) {
        val next = !on
        said = next
        store.haptics.play(if (next) Haptics.Kind.Medium else Haptics.Kind.Light)
        done(next)
        scope.launch { delay(2400); said = null }
    }.semantics { contentDescription = (if (ticked) "Reopen " else "Complete ") + title }, Alignment.Center) { StateDisc(if (ticked) "done" else "open", 23.dp) }
}

/** The first letter as one sees it: a rocket or a letter with its accent is more than one character. */
fun firstLetter(name: String): String = BreakIterator.getCharacterInstance().run { setText(name); val end = next(); if (end == BreakIterator.DONE) "" else name.substring(0, end).uppercase() }

// Rows

fun toneOf(colors: Palette, row: RowModel) = when { row.tone == "danger" -> colors.danger; row.tone == "needs" -> colors.accent; row.until != null -> colors.text; else -> colors.quiet }

/** One row of a list: sign, title with a second line, and a short word on the right. */
@Composable
fun RowLine(row: RowModel, modifier: Modifier = Modifier, lines: Int = 1, lead: Boolean = true, chosen: Boolean = false) {
    val said = if (lead) stateWord(row) else null
    // Two words fit on a line of large text: three requests all said "Move to Trash: …".
    val lines = if (largeText()) maxOf(lines, 3) else lines
    Row(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        if (lead && row.lead != null) LeadView(row.lead)
        row.tint?.let { Box(Modifier.width(4.dp).height(34.dp).background(palette.inks[it] ?: palette.quiet, CircleShape)) }
        val done = row.lead?.on == true
        val words = @Composable { modifier: Modifier -> Column(modifier, Arrangement.spacedBy(1.dp)) {
            Text(row.title, if (said == null) Modifier else Modifier.semantics { contentDescription = row.title + ", " + said }, color = if (done) palette.quiet else palette.text, style = if (row.unread == true || row.strong == true) Type.body.semi() else Type.body,
                textDecoration = if (done) TextDecoration.LineThrough else null, maxLines = if (row.detail == null) maxOf(2, lines) else lines, overflow = TextOverflow.Ellipsis)
            row.detail?.let { Words(it, style = Type.sub, color = palette.quiet, lines = lines) }
        } }
        val end = row.end
        if (end == null) words(Modifier.weight(1f)) else Beside(Modifier.weight(1f), first = { words(Modifier) }) {
            Column(horizontalAlignment = Alignment.End) {
                Words(end, style = Type.sub.digits(), color = toneOf(palette, row))
                row.until?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
            }
        }
        if (row.unread == true) Box(Modifier.size(8.dp).background(palette.action, CircleShape).semantics { contentDescription = "Unread" })
        if (chosen) SignView("checkmark", size = 20.dp, color = palette.action)
    }
}

/** The state or the progress of the sign in front, for a screen reader, unless the words beside it name it already. */
internal fun stateWord(row: RowModel): String? {
    val lead = row.lead?.takeIf { it.symbol == null && it.emoji == null && it.letter == null } ?: return null
    val words = listOfNotNull(row.detail, row.end)
    lead.part?.let { part -> return if (words.any { "%" in it }) null else "${(part.coerceIn(0.0, 1.0) * 100).roundToInt()} percent done" }
    val word = when (lead.state) { "running" -> "Running"; "needs" -> "Needs you"; "done" -> "Done"; "failed" -> "Failed"; "stopped" -> "Stopped"; else -> return null }
    return word.takeIf { words.none { line -> line.contains(word, true) } }
}

/** From here on text needs lines of its own: beside something else only its first letters had room. */
@Composable
fun largeText(): Boolean = LocalDensity.current.fontScale > 1.5f

/** A name and what belongs to it. They stand beside each other while the second fits on one line and leaves the first room to be
 *  read, otherwise it goes below. Neither loses its end. `whole`: the first needs its full width, not only enough to read. */
@Composable
fun Beside(modifier: Modifier = Modifier, whole: Boolean = false, gap: Dp = 8.dp, between: Dp = 2.dp, first: @Composable () -> Unit, second: @Composable () -> Unit) =
    Layout({ Box { first() }; Box { second() } }, modifier) { (one, other), room ->
        val beside = other.maxIntrinsicWidth(Constraints.Infinity)
        val name = one.maxIntrinsicWidth(Constraints.Infinity)
        if (!room.hasBoundedWidth) {
            val (left, right) = one.measure(Constraints()) to other.measure(Constraints())
            val height = maxOf(left.height, right.height, room.minHeight)
            return@Layout layout(left.width + gap.roundToPx() + right.width, height) { left.placeRelative(0, (height - left.height) / 2); right.placeRelative(left.width + gap.roundToPx(), (height - right.height) / 2) }
        }
        val rest = room.maxWidth - beside - gap.roundToPx()
        if (rest >= if (whole) name else minOf(name, maxOf((room.maxWidth * 0.4f).toInt(), 120.sp.roundToPx()))) {
            val right = other.measure(Constraints(maxWidth = beside))
            val left = one.measure(Constraints(minWidth = rest, maxWidth = rest))
            val height = maxOf(left.height, right.height, room.minHeight)
            layout(room.maxWidth, height) { left.placeRelative(0, (height - left.height) / 2); right.placeRelative(room.maxWidth - right.width, (height - right.height) / 2) }
        } else {
            val all = Constraints(maxWidth = room.maxWidth)
            val top = one.measure(all)
            val below = other.measure(all)
            val high = top.height + between.roundToPx() + below.height
            layout(room.maxWidth, maxOf(high, room.minHeight)) { val from = (maxOf(high, room.minHeight) - high) / 2; top.placeRelative(0, from); below.placeRelative(0, from + high - below.height) }
        }
    }

/** One line in full, or not at all. */
fun Modifier.whole(): Modifier = layout { line, room ->
    if (line.maxIntrinsicWidth(room.maxHeight) > room.maxWidth) layout(0, 0) {} else line.measure(room).let { layout(it.width, it.height) { it.placeRelative(0, 0) } }
}

private val MarkWords = mapOf("paperclip" to "Has attachments", "clock" to "Reminder set", "bell.slash" to "Muted", "flag.fill" to "Flagged")

/** A conversation: who and when, what it is about, how it begins. The place for the dot stays free, so all names stand on one edge. */
@Composable
fun LetterLine(row: RowModel, modifier: Modifier = Modifier) {
    Row(modifier.padding(vertical = 3.dp)) {
        Box(Modifier.offset((-9).dp, 7.dp).size(9.dp).then(if (row.unread == true) Modifier.background(palette.action, CircleShape).semantics { contentDescription = "Unread" } else Modifier))
        Column(Modifier.weight(1f), Arrangement.spacedBy(1.dp)) {
            val large = largeText()
            val lines = if (large) 3 else 1
            if (large) Words(row.title, style = if (row.unread == true) Type.body.semi() else Type.body, lines = lines)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (!large) Words(row.title, Modifier.weight(1f), if (row.unread == true) Type.body.semi() else Type.body, lines = 1)
                row.marks?.forEach { mark -> Box(MarkWords[mark]?.let { said -> Modifier.semantics { contentDescription = said } } ?: Modifier) { SignView(mark, size = 15.dp, color = palette.quiet) } }
                row.end?.let { Words(it, style = Type.sub.digits(), color = if (row.unread == true) palette.accent else palette.quiet, lines = 1) }
            }
            row.detail?.let { Words(it, style = if (row.unread == true) Type.sub.medium() else Type.sub, lines = lines) }
            row.preview?.let { Words(it, style = Type.sub, color = palette.quiet, lines = lines) }
        }
    }
}

fun holdEntries(store: Store, part: Part, row: RowModel, extra: List<Entry> = emptyList(), seat: String? = store.seat(part)): List<Entry> = row.actions.orEmpty().map { action ->
    Entry(action.label, action.symbol ?: "circle", danger = action.danger == true, choices = action.choices?.map { choice ->
        Entry(choice.label, choice.symbol, on = choice.on, enabled = choice.disabled != true) { store.run(action, row, part, choice.id, seat) }
    }) { store.run(action, row, part, seat = seat) }
} + if (extra.isEmpty()) extra else listOf(Entry()) + extra

/** What a row can do when it is held, and the same for a screen reader. */
@Composable
fun HoldBox(store: Store, part: Part, row: RowModel, modifier: Modifier = Modifier, extra: () -> List<Entry> = { emptyList() }, seat: String? = store.seat(part), content: @Composable BoxScope.() -> Unit) {
    var open by remember { mutableStateOf(false) }
    val holds = !row.actions.isNullOrEmpty() || extra().isNotEmpty()
    Box(modifier.combinedClickable(role = Role.Button, onLongClick = if (holds) { { store.haptics.play(Haptics.Kind.Medium); open = true } } else null) { store.tap(part, row, seat) }) {
        content()
        if (holds) EntryMenu(open, if (open) holdEntries(store, part, row, extra(), seat) else emptyList()) { open = false }
    }
}

/** A row in a list with what it can do: tap, swipe, hold. */
@Composable
fun ListRow(store: Store, part: Part, row: RowModel, lines: Int = 1, letter: Boolean = false, pad: Dp = 16.dp, back: Color = palette.card, chosen: Boolean = false, seat: String? = store.seat(part), extra: () -> List<Entry> = { emptyList() }) {
    SwipeBox(store, part, row, seat) {
        Row(Modifier.background(back), verticalAlignment = Alignment.CenterVertically) {
            if (row.lead?.check == true) Box(Modifier.padding(start = pad)) {
                CheckButton(store, row.title, row.lead.on == true) { on ->
                    store.act(part, "check", row.id, on, seat = seat)
                }
            }
            HoldBox(store, part, row, Modifier.weight(1f).semantics { testTag = "row"; if (chosen) selected = true }, extra, seat) {
                val inside = Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = if (row.lead?.check == true) 0.dp else pad, end = pad, top = 8.dp, bottom = 8.dp)
                if (letter) LetterLine(row, inside) else RowLine(row, inside, lines, row.lead?.check != true, chosen)
            }
        }
    }
}

/** How far a row must be pushed to do its outer action: well beyond the place where its actions stand open, or closing them again would do it. */
internal fun swipeEnd(width: Float, one: Float, count: Int): Float = maxOf(width * 0.55f, minOf(one * (count + 0.5f), width * 0.95f))

/** Pushed aside, a row shows its quick actions. Pushed all the way, the outer one is done. */
@Composable
fun SwipeBox(store: Store, part: Part, row: RowModel, seat: String? = store.seat(part), content: @Composable () -> Unit) {
    val leading = row.actions.orEmpty().filter { it.edge == "leading" }
    val trailing = row.actions.orEmpty().filter { it.edge == "trailing" }
    if (leading.isEmpty() && trailing.isEmpty()) { content(); return }
    if (LocalStill.current) {
        Box(Modifier.semantics { customActions = (leading + trailing).map { action -> CustomAccessibilityAction(action.label) { store.run(action, row, part, seat = seat); true } } }) { content() }
        return
    }
    val scope = rememberCoroutineScope()
    val at = remember(row.id) { Animatable(0f) }
    var width by remember { mutableFloatStateOf(1f) }
    val one = with(LocalDensity.current) { 80.dp.toPx() }
    var past by remember { mutableStateOf(false) }
    fun close() { scope.launch { at.animateTo(0f) } }
    Box(Modifier.height(IntrinsicSize.Min).onSizeChanged { width = it.width.toFloat() }.clipToBounds().semantics {
        customActions = (leading + trailing).map { action -> CustomAccessibilityAction(action.label) { store.run(action, row, part, seat = seat); true } }
    }.draggable(rememberDraggableState { by ->
        val next = (at.value + by).coerceIn(if (trailing.isEmpty()) 0f else -width, if (leading.isEmpty()) 0f else width)
        val far = abs(next) > swipeEnd(width, one, if (next > 0) leading.size else trailing.size)
        if (far != past) { past = far; store.haptics.play(Haptics.Kind.Selection) }
        scope.launch { at.snapTo(next) }
    }, Orientation.Horizontal, onDragStopped = { speed ->
        val side = if (at.value > 0) leading else trailing
        val open = one * side.size
        past = false
        when {
            side.isEmpty() -> close()
            abs(at.value) > swipeEnd(width, one, side.size) -> { store.run(side.first(), row, part, seat = seat); at.animateTo(0f) }
            abs(at.value) > one * 0.5f && (speed == 0f || speed > 0 == at.value > 0 || abs(speed) < 400) -> at.animateTo(if (at.value > 0) open else -open, spring())
            else -> close()
        }
    })) {
        if (at.value != 0f) {
            val left = at.value > 0
            val side = if (left) leading else trailing.reversed()
            Row(Modifier.fillMaxSize(), if (left) Arrangement.Start else Arrangement.End) {
                val room = with(LocalDensity.current) { (abs(at.value) / side.size.coerceAtLeast(1)).toDp() }
                side.forEach { action ->
                    val color = if (action.danger == true) palette.danger.takeIf { !palette.dark } ?: Color(0xFFB3261E) else if (left || action.quiet == true) palette.swipeQuiet else palette.action
                    Column(Modifier.width(room).fillMaxHeight().background(color).clickable { close(); store.run(action, row, part, seat = seat) }.clearAndSetSemantics {}, Arrangement.Center, Alignment.CenterHorizontally) {
                        SignView(action.symbol ?: "circle", color = Color.White)
                        Words(action.label, style = Type.tiny.semi(), color = Color.White, lines = 1)
                    }
                }
            }
        }
        Box(Modifier.offset { IntOffset(at.value.roundToInt(), 0) }) { content() }
    }
}

// Lists

/** Every list of Based on Android: groups on the ground of Based. The bars know from it whether its title has gone. */
@Composable
fun ScreenList(shell: Shell, name: String, part: Part?, state: LazyListState = rememberLazyListState(), gap: Dp = 0.dp, content: LazyListScope.() -> Unit) {
    Follow(shell, name, state)
    val room = LocalRoom.current
    val list = @Composable {
        LazyColumn(Modifier.fillMaxSize().overKeys().semantics { testTag = "screen-" + name.substringBefore(':') }, state, PaddingValues(top = room.top + 6.dp, bottom = roomBelow() + 20.dp), verticalArrangement = Arrangement.spacedBy(gap), content = content)
    }
    if (part == null) list() else Refreshed(shell, part, (room.top - 8.dp).coerceAtLeast(0.dp)) { list() }
}

/** A list ends where the keyboard begins. Only then does it bring the field that is written in back into sight: room at its end alone
 *  would let one roll there, but nobody would. */
@Composable
internal fun Modifier.overKeys(): Modifier = padding(bottom = WindowInsets.ime.asPaddingValues().calculateBottomPadding())
/** What of the row at the bottom still lies over such a list. */
@Composable
internal fun roomBelow(): Dp = (LocalRoom.current.bottom - WindowInsets.ime.asPaddingValues().calculateBottomPadding()).coerceAtLeast(0.dp)

/** Pulled down, the workspace looks again. */
@Composable
fun Refreshed(shell: Shell, part: Part, top: Dp, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    var looks by remember { mutableStateOf(false) }
    val pull = rememberPullToRefreshState()
    PullToRefreshBox(looks, { looks = true; shell.haptics.play(Haptics.Kind.Light); scope.launch { shell.store.refresh(part); looks = false } }, state = pull, indicator = {
        PullToRefreshDefaults.Indicator(pull, looks, Modifier.align(Alignment.TopCenter).padding(top = top), containerColor = palette.panel, color = palette.quiet)
    }) { content() }
}

/** Ties a list to the bars: the small title once the large one has gone, and to the top at a second tap on its place. */
@Composable
fun Follow(shell: Shell, name: String, state: LazyListState) {
    // The large title grows with the size of the text.
    val edge = with(LocalDensity.current) { maxOf(44.dp.roundToPx(), 40.sp.roundToPx()) }
    val gone by remember(state, edge) { derivedStateOf { state.firstVisibleItemIndex > 0 || state.firstVisibleItemScrollOffset > edge } }
    val open = shell.screen == name
    LaunchedEffect(gone, open) { if (open) shell.scrolled = gone }
    val first = remember { shell.tops }
    LaunchedEffect(shell.tops) { if (open && shell.tops != first) state.animateScrollToItem(0) }
}

/** The same for a screen that is one long column. */
@Composable
fun Follow(shell: Shell, name: String, state: ScrollState, end: (() -> Int)? = null) {
    val edge = with(LocalDensity.current) { 44.dp.roundToPx() }
    val last by rememberUpdatedState(end)
    val gone by remember(state, edge) { derivedStateOf { state.value > (last?.invoke() ?: edge) } }
    val open = shell.screen == name
    LaunchedEffect(gone, open) { if (open) shell.scrolled = gone }
    val first = remember { shell.tops }
    LaunchedEffect(shell.tops) { if (open && shell.tops != first) state.animateScrollTo(0) }
}

fun groupShape(first: Boolean, last: Boolean): Shape =
    if (!first && !last) RectangleShape else RoundedCornerShape(if (first) 20.dp else 0.dp, if (first) 20.dp else 0.dp, if (last) 20.dp else 0.dp, if (last) 20.dp else 0.dp)

/** A row of a group: rounded at its ends, a fine line between. */
@Composable
fun GroupPiece(first: Boolean, last: Boolean, inset: Dp = 16.dp, color: Color = palette.card, margin: Dp = Margin, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val line = palette.line
    Box(modifier.padding(horizontal = margin).fillMaxWidth().clip(groupShape(first, last)).background(color)) {
        content()
        if (!first) Box(Modifier.align(Alignment.TopStart).padding(start = inset).fillMaxWidth().height(0.7.dp).background(line))
    }
}

fun insetOf(row: RowModel, letter: Boolean = false): Dp = if (letter) 25.dp else if (row.lead != null) 56.dp else 16.dp

/** A group of rows, one item each, so a long one costs nothing. */
fun LazyListScope.rows(store: Store, part: Part, id: String, rows: List<RowModel>, lines: Int = 1, letter: Boolean = false, last: Boolean = true, seat: String? = store.seat(part), extra: (List<RowModel>, Int) -> List<Entry> = { _, _ -> emptyList() }) {
    val all = rows.distinctBy { it.id }
    items(all.size, { "$id/${all[it].id}" }, { "row" }) { index ->
        val row = all[index]
        GroupPiece(index == 0, last && index == all.lastIndex, if (index == 0) 0.dp else insetOf(row, letter), modifier = Modifier.animateItem()) { ListRow(store, part, row, lines, letter, seat = seat) { extra(all, index) } }
    }
}
fun LazyListScope.section(store: Store, part: Part, section: Section, lines: Int = 1) {
    val rows = store.rows(section.rows)
    if (rows.isEmpty()) return
    title(section.id, section.title)
    rows(store, part, section.id, rows, lines)
    gap(section.id)
}
fun LazyListScope.title(id: String, text: String?) { if (text != null) item("$id-title", "title") { SectionTitle(text) } }
fun LazyListScope.gap(id: String, size: Dp = 22.dp) = item("$id-gap", "gap") { Spacer(Modifier.height(size)) }

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) = Words(text, modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 8.dp).semantics { heading() }, Type.sub.semi(), palette.quiet)

/** The large title of a screen below the start of a place. It scrolls with the list; the bar shows the small one afterwards.
 *  `rename`: a tap on it changes the name. */
@Composable
fun ScreenTitle(title: String, detail: String? = null, icon: String? = null, rename: (() -> Unit)? = null, trailing: @Composable RowScope.() -> Unit = {}) {
    Column(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 12.dp)) {
        icon?.let { Words(it, style = Type.huge) }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            val name = Modifier.weight(1f).semantics { heading(); testTag = "screen-title" }
            Box(if (rename == null) name else name.heightIn(min = 48.dp).press(label = "Rename", act = rename), Alignment.CenterStart) { Words(title, style = Type.title) }
            trailing()
        }
        detail?.let { Words(it, Modifier.padding(top = 2.dp), Type.sub, palette.quiet) }
    }
}

/** Nothing here. Where a place is empty because all is done or nothing has begun, a figure says so. A search without results
 *  and an error stay plain. */
@Composable
fun EmptyScreen(shell: Shell, model: Empty, symbol: String, figure: Pair<String, String>? = null, other: Pair<String, () -> Unit>? = null, press: () -> Unit = {}) {
    // While one searches the keyboard takes the lower half: what was not found is said right below the field.
    if (symbol == "magnifyingglass" && model.symbol?.startsWith("exclamationmark") != true) {
        Column(Modifier.fillMaxWidth().padding(horizontal = if (largeText()) Margin else 32.dp, vertical = if (largeText()) 0.dp else 16.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
            Words(model.title, Modifier.semantics { heading() }, Type.head, align = TextAlign.Center)
            Words(model.text, style = Type.sub, color = palette.quiet, align = TextAlign.Center)
            model.button?.let { SoftButton(it, Modifier.padding(top = 8.dp)) { shell.haptics.play(Haptics.Kind.Soft); press() } }
        }
        return
    }
    val shown = if (symbol == "magnifyingglass" || model.symbol?.startsWith("exclamationmark") == true) null else figure ?: if (model.symbol == "person") "crew" to "sky" else null
    Column(Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (shown != null) FigureDesk(shown.first, shown.second, Modifier.widthIn(max = 300.dp)) else SignView(model.symbol ?: symbol, size = 36.dp, color = palette.quiet)
        Words(model.title, Modifier.padding(top = 20.dp).semantics { heading() }, Type.strong, align = TextAlign.Center)
        Words(model.text, Modifier.padding(top = 6.dp), Type.sub, palette.quiet, align = TextAlign.Center)
        model.button?.let { SoftButton(it, Modifier.padding(top = 20.dp)) { shell.haptics.play(Haptics.Kind.Soft); press() } }
        other?.let { (label, act) -> TextButton(label, Modifier.padding(top = 4.dp)) { shell.haptics.play(Haptics.Kind.Soft); act() } }
    }
}

/** A hint and what can be done about it. It stands in a group of its own, as quiet as a row. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NoteCard(store: Store, note: Note, modifier: Modifier = Modifier, press: (Press) -> Unit) {
    Row(modifier, Arrangement.spacedBy(12.dp)) {
        note.symbol?.let { SignView(it, color = if (note.danger == true) palette.danger else palette.quiet) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            note.title?.let { Words(it, style = Type.body.semi()) }
            note.lines.forEach { Words(it, style = Type.sub, color = if (note.title == null) palette.text else palette.quiet) }
            note.warn?.let {
                Row(Modifier.padding(top = 4.dp).background(palette.grounds["orange"]!!, RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
                    SignView("exclamationmark.triangle", size = 18.dp); Words(it, style = Type.sub.medium())
                }
            }
            if (note.buttons.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                note.buttons.forEach { button -> SmallButton(button) { store.haptics.play(Haptics.Kind.Soft); press(button) } }
            }
        }
    }
}

/** Something that went wrong, in one line. */
@Composable
fun Trouble(text: String, modifier: Modifier = Modifier) = Row(modifier, Arrangement.spacedBy(8.dp)) {
    SignView("exclamationmark.triangle", size = 18.dp, color = palette.danger); Words(text, style = Type.sub, color = palette.danger)
}

@Composable fun ColumnScope.Fill() = Spacer(Modifier.weight(1f))
@Composable fun RowScope.Fill() = Spacer(Modifier.weight(1f))
