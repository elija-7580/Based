// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.ChartModel
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/** The chart in its card and, once a value is chosen, its rows below. */
internal fun LazyListScope.chart(store: Store, title: String, chart: ChartModel, seat: String?) {
    val pick = { id: String -> store.haptics.play(Haptics.Kind.Selection); store.act(Part.list, "pick", id, seat = seat) }
    item("chart") { Box(Modifier.padding(horizontal = Margin).fillMaxWidth().background(palette.card, CardShape).padding(16.dp)) { ChartPlot(title, chart, chart.picked?.id, pick) } }
    if (chart.caption != null || chart.note != null) item("chart-foot") {
        Column(Modifier.padding(horizontal = Margin + 4.dp).padding(top = 8.dp), Arrangement.spacedBy(4.dp)) { listOfNotNull(chart.caption, chart.note).forEach { Words(it, style = Type.foot, color = palette.quiet) } }
    }
    gap("chart", 18.dp)
    val picked = chart.picked ?: return
    item("chart-picked") {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = Margin + 4.dp, end = Margin), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            // The rows appear below, out of earshot: their name is said.
            Words(picked.title, Modifier.weight(1f).semantics { heading(); liveRegion = LiveRegionMode.Polite }, Type.sub.semi())
            TextButton("Close", Modifier.heightIn(min = 48.dp).semantics { testTag = "chart-close" }, palette.accent, Type.sub.medium()) { pick(picked.id) }
        }
    }
    rows(store, Part.list, "picked", store.rows(picked.rows), seat = seat)
    gap("picked", 18.dp)
}

/** How wide the ring of a donut is, of its radius. */
private const val RING = 0.42f
/** So many values are named where a chart only shows. */
private const val FEW = 5
/** So many values can each have an action of their own for TalkBack. */
private const val MOST = 24

/** One chart of any kind. Without `pick` it only shows, and what lies around it takes the tap. */
@Composable
internal fun ChartPlot(title: String, chart: ChartModel, picked: String? = null, pick: ((String) -> Unit)? = null) {
    val number = chart.number
    if (number != null) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { testTag = "chart-number" }, Arrangement.spacedBy(2.dp)) {
            Words(number.text, style = Type.huge.semi().digits(), lines = 1)
            Words(number.label, style = Type.sub, color = palette.quiet)
        }
        return
    }
    if (chart.marks.isEmpty()) return
    when (chart.kind) {
        "pie", "donut" -> Round(title, chart, picked, pick)
        "horizontalBar" -> Lying(title, chart, picked, pick)
        else -> Standing(title, chart, picked, pick)
    }
}

/** What TalkBack reads of a chart, and a way to every value without aiming at it. Too many for a list of actions are gone through
 *  by swiping up and down, like the steps of a slider. */
@Composable
private fun Modifier.chartWords(title: String, chart: ChartModel, pick: ((String) -> Unit)?): Modifier {
    /** The value TalkBack stands on. A filter may have moved it or taken it away. */
    var at by remember { mutableStateOf<String?>(null) }
    val marks = chart.marks
    val names = chartNames(marks)
    // It stands on the first one until somebody goes on.
    val place = maxOf(0, marks.indexOfFirst { it.id == at })
    return clearAndSetSemantics {
        contentDescription = "Chart of $title"
        testTag = "chart-plot"
        val steps = pick != null && marks.size > MOST
        stateDescription = when {
            steps -> (if (at == null) chartSummary(marks, names) + " " else "") + names[place] + ", " + marks[place].text
            pick == null && marks.size in 2..MOST -> chartSummary(marks, names) + " " + chartValues(marks, names)
            else -> chartSummary(marks, names)
        }
        if (pick == null) return@clearAndSetSemantics
        if (!steps) { customActions = marks.mapIndexed { index, mark -> CustomAccessibilityAction("Show ${names[index]}, ${mark.text}") { pick(mark.id); true } }; return@clearAndSetSemantics }
        progressBarRangeInfo = ProgressBarRangeInfo(place.toFloat(), 0f..marks.lastIndex.toFloat(), marks.size - 2)
        setProgress { to -> at = marks[to.roundToInt().coerceIn(0, marks.lastIndex)].id; true }
        onClick("show the rows") { pick(marks[place].id); true }
    }
}

/** Two groups may have the same name. TalkBack tells them apart by nothing else, so here each one has its own. */
internal fun chartNames(marks: List<ChartModel.Mark>): List<String> {
    val taken = marks.mapTo(HashSet()) { it.label }
    val seen = HashSet<String>()
    /** The next number to try for a name. */
    val next = HashMap<String, Int>()
    return marks.map { mark ->
        if (seen.add(mark.label)) return@map mark.label
        var n = next[mark.label] ?: 2
        while (!taken.add("${mark.label} ($n)")) n++
        next[mark.label] = n + 1
        "${mark.label} ($n)"
    }
}

internal fun chartSummary(marks: List<ChartModel.Mark>, names: List<String> = chartNames(marks)): String {
    val most = marks.indices.maxByOrNull { marks[it].value } ?: return ""
    val words = names[most] + ", " + marks[most].text
    return if (marks.size == 1) words else "${marks.size} values. Highest: $words."
}

/** Every value with its name, where none of them can be gone to. */
internal fun chartValues(marks: List<ChartModel.Mark>, names: List<String> = chartNames(marks)) = marks.indices.joinToString("; ", postfix = ".") { names[it] + ", " + marks[it].text }

/** What a chart that only shows leaves out. */
@Composable
private fun Others(chart: ChartModel, pick: ((String) -> Unit)?) { if (pick == null && chart.marks.size > FEW) Words("${chart.marks.size - FEW} more", style = Type.foot, color = palette.quiet) }

/** Values share the plot evenly, so the place of the finger says which one it is. Nobody has to hit a small bar. */
internal fun markAt(part: Float, count: Int): Int? = if (count == 0 || !part.isFinite()) null else (part * count).toInt().coerceIn(0, count - 1)

/** The slice under a finger, clockwise from the top. `x` and `y` are counted from the middle, `hole` is what a ring leaves free there. */
internal fun sliceAt(x: Double, y: Double, radius: Double, values: List<Double>, hole: Double = 0.0): Int? {
    val sum = values.sumOf { maxOf(0.0, it) }
    if (sum <= 0 || hypot(x, y) > radius || hypot(x, y) < hole) return null
    var turn = atan2(x, -y) / (2 * PI)
    if (turn < 0) turn += 1
    var seen = 0.0
    values.forEachIndexed { at, value -> seen += maxOf(0.0, value) / sum; if (value > 0 && turn < seen) return at }
    // The parts rarely add up to exactly one.
    return values.indexOfLast { it > 0 }
}

/** `at`: which value lies there, in a plot of this size. */
@Composable
private fun Modifier.picks(chart: ChartModel, pick: ((String) -> Unit)?, at: (Offset, Size) -> Int?): Modifier {
    val now by rememberUpdatedState(pick)
    val marks by rememberUpdatedState(chart.marks)
    val find by rememberUpdatedState(at)
    if (pick == null) return this
    // Other values move what lies under the finger: a tap that began before them counts for nothing.
    return pointerInput(chart.marks) { detectTapGestures { place -> find(place, Size(size.width.toFloat(), size.height.toFloat()))?.let { marks.getOrNull(it) }?.let { now?.invoke(it.id) } } }
}

private fun toneOf(colors: Palette, chart: ChartModel, mark: ChartModel.Mark): Color {
    val color = when (mark.tone) {
        "calm" -> colors.text.copy(alpha = 0.55f)
        "blue" -> colors.accent
        // "synced" in packages/design-tokens/tokens.json.
        "green" -> if (colors.dark) Color(0xFF5DB07E) else Color(0xFF3F8A5C)
        "red" -> colors.danger
        "gray" -> colors.quiet
        "orange" -> colors.inks["orange"] ?: colors.quiet
        "pink" -> colors.inks["purple"] ?: colors.quiet
        else -> colors.text.copy(alpha = 0.78f)
    }
    return if (chart.soft == true) color.copy(alpha = color.alpha * 0.72f) else color
}

private fun highest(chart: ChartModel) = maxOf(1.0, chart.marks.maxOfOrNull { it.value } ?: 1.0)
private fun lowest(chart: ChartModel) = minOf(0.0, chart.marks.minOfOrNull { it.value } ?: 0.0)
/** How far up a value stands between the lowest and the highest one. Zero is always among them. */
internal fun chartPart(value: Double, low: Double, most: Double): Float = ((value / 2 - low / 2) / (most / 2 - low / 2)).toFloat()
private fun plotHeight(chart: ChartModel) = chart.height.toFloat().coerceIn(160f, 420f).dp

private fun DrawScope.words(measure: TextMeasurer, text: String, style: TextStyle, wide: Float = Float.MAX_VALUE, lines: Int = 1) =
    measure.measure(text, style, TextOverflow.Ellipsis, maxLines = lines, constraints = if (wide > 100_000f) Constraints() else Constraints(maxWidth = wide.toInt().coerceAtLeast(1)))

/** Bars side by side, a line or an area, with the names below. A bar needs room for its own value and name: when all of them
 *  don't fit, they are pushed sideways. */
@Composable
private fun Standing(title: String, chart: ChartModel, picked: String?, pick: ((String) -> Unit)?) {
    val colors = palette
    val measure = rememberTextMeasurer()
    val letters = if (chart.values) chart.marks.maxOf { it.text.length } else 0
    val need = (letters * 7 + 12).coerceIn(44, 180).dp * LocalDensity.current.fontScale
    val runs = chart.kind == "line" || chart.kind == "area"
    val marks = chart.marks
    BoxWithConstraints(Modifier.fillMaxWidth().height(plotHeight(chart)).chartWords(title, chart, pick)) {
        val width = if (pick == null || runs) maxWidth else maxOf(maxWidth, need * marks.size)
        Box(Modifier.fillMaxSize().horizontalScroll(rememberScrollState(), width > maxWidth)) {
            Canvas(Modifier.width(width).fillMaxHeight().picks(chart, pick) { at, size -> markAt(at.x / size.width, marks.size) }) {
                val slot = size.width / marks.size
                val values = Type.tiny.medium().digits().copy(color = colors.text)
                val names = Type.tiny.copy(color = colors.quiet)
                // Where names would stand on each other, only every second or third is there.
                val every = maxOf(1, ceil(need.toPx() / slot).toInt())
                val line = words(measure, "0", names).size.height
                val floor = size.height - line - 6.dp.toPx()
                val (low, most) = lowest(chart) to highest(chart)
                val room = floor - line - 6.dp.toPx()
                fun x(at: Int) = slot * (at + 0.5f)
                fun y(at: Int) = floor - chartPart(marks[at].value, low, most) * room
                val zero = floor - chartPart(0.0, low, most) * room
                if (runs) {
                    val way = Path().apply { marks.indices.forEach { if (it == 0) moveTo(x(it), y(it)) else lineTo(x(it), y(it)) } }
                    if (chart.kind == "area") drawPath(Path().apply { addPath(way); lineTo(x(marks.lastIndex), zero); lineTo(x(0), zero); close() }, colors.raised)
                    val ink = colors.text.copy(alpha = 0.78f)
                    drawPath(way, ink, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                    // With many points the line says it all; only the chosen one keeps its dot.
                    marks.forEachIndexed { at, mark ->
                        if (mark.id == picked) drawCircle(colors.accent, 6.dp.toPx(), Offset(x(at), y(at))) else if (slot >= 16.dp.toPx()) drawCircle(ink, 3.5.dp.toPx(), Offset(x(at), y(at)))
                    }
                } else {
                    val wide = minOf(56.dp.toPx(), slot * 0.7f).coerceAtLeast(2f)
                    marks.forEachIndexed { at, mark ->
                        drawRoundRect(toneOf(colors, chart, mark), Offset(x(at) - wide / 2, minOf(y(at), zero)), Size(wide, abs(zero - y(at))), CornerRadius(minOf(4.dp.toPx(), wide / 2)), alpha = if (picked == null || picked == mark.id) 1f else 0.4f)
                    }
                    drawRect(colors.raised, Offset(0f, zero), Size(size.width, 1.dp.toPx()))
                }
                marks.forEachIndexed { at, mark ->
                    if (mark.id == picked || chart.values && slot >= need.toPx() * 0.9f) {
                        val text = words(measure, mark.text, values)
                        drawText(text, topLeft = Offset((x(at) - text.size.width / 2).coerceIn(0f, maxOf(0f, size.width - text.size.width)), (if (runs) y(at) else minOf(y(at), zero)) - text.size.height - (if (runs) 7.dp else 3.dp).toPx()))
                    }
                    if (at % every == 0) {
                        val text = words(measure, mark.label, names, maxOf(20.dp.toPx(), slot * every - 6.dp.toPx()))
                        drawText(text, topLeft = Offset((x(at) - text.size.width / 2).coerceIn(0f, maxOf(0f, size.width - text.size.width)), size.height - text.size.height))
                    }
                }
            }
        }
    }
}

/** Bars below each other, their names on the left. A widget shows the first five. */
@Composable
private fun Lying(title: String, chart: ChartModel, picked: String?, pick: ((String) -> Unit)?) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val colors = palette
    val measure = rememberTextMeasurer()
    val scale = LocalDensity.current.fontScale
    val marks = if (pick == null) chart.marks.take(FEW) else chart.marks
    Canvas(Modifier.fillMaxWidth().height(48.dp * marks.size * maxOf(1f, scale)).chartWords(title, chart, pick).picks(chart, pick) { at, size -> markAt(at.y / size.height, marks.size) }) {
        val slot = size.height / marks.size
        val from = minOf(104.dp.toPx() * scale, size.width * 0.45f)
        val high = 20.dp.toPx()
        val texts = marks.map { if (chart.values || it.id == picked) words(measure, it.text, Type.tiny.medium().digits().copy(color = colors.text)) else null }
        val room = maxOf(0f, size.width - from - 8.dp.toPx() - (texts.maxOf { it?.size?.width ?: 0 } + 6.dp.toPx()))
        val (low, most) = lowest(chart) to highest(chart)
        val zero = from + 8.dp.toPx() + chartPart(0.0, low, most) * room
        marks.forEachIndexed { at, mark ->
            val middle = slot * (at + 0.5f)
            val name = words(measure, mark.label, Type.foot.copy(color = colors.text), from, 2)
            drawText(name, topLeft = Offset(0f, middle - name.size.height / 2))
            val end = from + 8.dp.toPx() + chartPart(mark.value, low, most) * room
            val length = abs(end - zero)
            drawRoundRect(toneOf(colors, chart, mark), Offset(minOf(end, zero), middle - high / 2), Size(length, high), CornerRadius(minOf(4.dp.toPx(), length / 2)), alpha = if (picked == null || picked == mark.id) 1f else 0.4f)
            texts[at]?.let { drawText(it, topLeft = Offset(maxOf(end, zero) + 6.dp.toPx(), middle - it.size.height / 2)) }
        }
    }
    Others(chart, pick)
}

@Composable
private fun Round(title: String, chart: ChartModel, picked: String?, pick: ((String) -> Unit)?) {
    val colors = palette
    val marks = chart.marks
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        // As wide as high, also where there is less room.
        Box(Modifier.widthIn(max = minOf(260.dp, plotHeight(chart))).aspectRatio(1f).chartWords(title, chart, pick).picks(chart, pick) { at, size ->
            sliceAt((at.x - size.width / 2).toDouble(), (at.y - size.height / 2).toDouble(), size.width / 2.0, marks.map { it.value }, if (chart.kind == "donut") size.width / 2.0 * (1 - RING) else 0.0)
        }, Alignment.Center) {
            Canvas(Modifier.fillMaxSize()) {
                val sum = marks.sumOf { maxOf(0.0, it.value) }
                if (sum <= 0) return@Canvas
                val radius = size.minDimension / 2
                val ring = if (chart.kind == "donut") radius * RING else radius
                val inset = ring / 2
                var from = -90f
                marks.forEach { mark ->
                    val turn = (maxOf(0.0, mark.value) / sum * 360).toFloat()
                    val alpha = if (picked == null || picked == mark.id) 1f else 0.4f
                    if (chart.kind == "donut") drawArc(toneOf(colors, chart, mark), from, turn, false, Offset(inset, inset), Size(size.width - ring, size.height - ring), alpha, Stroke(ring))
                    else drawArc(toneOf(colors, chart, mark), from, turn, true, alpha = alpha)
                    from += turn
                }
                // A fine gap between the slices.
                if (marks.count { it.value > 0 } > 1) marks.forEach { mark ->
                    val angle = from / 180 * PI.toFloat()
                    val way = Offset(cos(angle), sin(angle))
                    drawLine(colors.card, center + way * (radius - ring), center + way * radius, 2.dp.toPx())
                    from += (maxOf(0.0, mark.value) / sum * 360).toFloat()
                }
            }
            chart.total?.let { Words(it, Modifier.padding(horizontal = 60.dp), Type.head.semi().digits(), lines = 1) }
        }
        if (chart.legend) Column(Modifier.fillMaxWidth()) {
            (if (pick == null) marks.take(FEW) else marks).forEach { mark ->
                val on = mark.id == picked
                Row(Modifier.fillMaxWidth().then(if (pick == null) Modifier else Modifier.press { pick(mark.id) }.semantics { selected = on }).heightIn(min = if (pick == null) 30.dp else 48.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(12.dp).background(toneOf(colors, chart, mark), RoundedCornerShape(3.dp)))
                    Words(mark.label, Modifier.weight(1f), if (on) Type.sub.semi() else Type.sub)
                    if (chart.values) Words(mark.text, style = Type.sub.digits(), color = palette.quiet)
                }
            }
            Others(chart, pick)
        }
    }
}
