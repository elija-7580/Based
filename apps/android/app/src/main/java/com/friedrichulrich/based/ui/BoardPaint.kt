// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Typeface
import com.friedrichulrich.based.BoardItem
import com.friedrichulrich.based.model.BoardCorner
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.BoardSight
import com.friedrichulrich.based.model.boardPoints
import com.friedrichulrich.based.real
import com.friedrichulrich.based.reals
import com.friedrichulrich.based.text
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement

/**
 * How one object is drawn: the steps the workspace itself would take on its canvas (packages/editor/src/whiteboard/ops.ts),
 * in places relative to the object. They are read once, when the object is first needed.
 */
class BoardDrawing(raw: JsonArray) {
    sealed interface Step {
        class Fill(val ink: String, val path: Path, val part: Double) : Step
        /** A width of 0 is as thin as the screen allows. Borders never get thinner than that, lines within a text do. */
        class Line(val ink: String, val width: Double, val path: Path, val dash: DashPathEffect?) : Step
        /** `x` and `y` are where the baseline begins. */
        class Text(val ink: String, val words: String, val paint: Paint, val x: Float, val y: Float, val size: Double, val wide: Float) : Step
        class Pen(val ink: String, val width: Double, val path: Path) : Step
        class Mark(val ink: String, val width: Double, val path: Path) : Step
        class Image(val source: String, val frame: BoardRect, val instead: List<Step>) : Step
        class Clip(val path: Path) : Step
        data object Save : Step
        data object Restore : Step
    }

    /** The painter and the finger may ask at the same time, `lazy` lets only one of them read. */
    val steps: List<Step> by lazy { stepsOf(raw) }
    val bounds: BoardRect by lazy { boundsOf(steps) }

    private companion object {
        /** How many numbers follow each code of a way. */
        val LENGTHS = intArrayOf(2, 2, 4, 6, 5, 0, 4, 4)

        fun stepsOf(raw: JsonArray): List<Step> = raw.mapNotNull { (it as? JsonArray)?.let(::stepOf) }

        fun stepOf(raw: JsonArray): Step? {
            fun word(at: Int) = raw.getOrNull(at).text ?: ""
            fun number(at: Int) = raw.getOrNull(at).real ?: 0.0
            fun numbers(at: Int) = raw.getOrNull(at).reals ?: emptyList()
            return when (word(0)) {
                "fill" -> Step.Fill(word(1), pathOf(numbers(2)), if (raw.size > 3) number(3) else 1.0)
                "line" -> Step.Line(word(1), number(2), pathOf(numbers(3)), dashOf(numbers(4)))
                "text" -> textOf(word(1), word(2), number(3), number(4), number(5), number(6), word(7))
                "pen" -> Step.Pen(word(1), number(2), outline(boardPoints(word(4), number(3))))
                "mark" -> Step.Mark(word(1), number(2), smooth(boardPoints(word(4), number(3)), 2))
                "image" -> Step.Image(word(1), BoardRect(number(2), number(3), number(4), number(5)), stepsOf(raw.getOrNull(6) as? JsonArray ?: JsonArray(emptyList<JsonElement>())))
                "clip" -> Step.Clip(pathOf(numbers(1)))
                "save" -> Step.Save
                "restore" -> Step.Restore
                else -> null
            }
        }

        /** Android wants pairs. A canvas repeats an odd row once more. */
        fun dashOf(row: List<Double>): DashPathEffect? {
            if (row.isEmpty() || row.any { it < 0 } || row.sum() <= 0) return null
            val even = if (row.size % 2 == 0) row else row + row
            return DashPathEffect(FloatArray(even.size) { even[it].toFloat() }, 0f)
        }

        fun pathOf(way: List<Double>): Path {
            val made = Path()
            var begun = false
            var here = BoardPoint(0.0, 0.0)
            var first = here
            var index = 0
            while (index < way.size) {
                val code = way[index].let { if (it % 1 == 0.0) it.toInt() else -1 }
                val size = LENGTHS.getOrNull(code) ?: break
                index++
                if (index + size > way.size) break
                val from = index
                fun at(more: Int) = way[from + more]
                fun f(more: Int) = way[from + more].toFloat()
                index += size
                when (code) {
                    0 -> { made.moveTo(f(0), f(1)); here = BoardPoint(at(0), at(1)); first = here; begun = true }
                    1 -> {
                        if (begun) made.lineTo(f(0), f(1)) else { made.moveTo(f(0), f(1)); first = BoardPoint(at(0), at(1)); begun = true }
                        here = BoardPoint(at(0), at(1))
                    }
                    2 -> if (begun) { made.quadTo(f(0), f(1), f(2), f(3)); here = BoardPoint(at(2), at(3)) }
                    3 -> if (begun) { made.cubicTo(f(0), f(1), f(2), f(3), f(4), f(5)); here = BoardPoint(at(4), at(5)) }
                    4 -> if (begun) {
                        val corner = BoardPoint(at(0), at(1))
                        val round = BoardCorner.of(here, corner, BoardPoint(at(2), at(3)), at(4))
                        if (round == null) { made.lineTo(f(0), f(1)); here = corner } else {
                            val r = at(4)
                            val middle = round.middle
                            made.arcTo((middle.x - r).toFloat(), (middle.y - r).toFloat(), (middle.x + r).toFloat(), (middle.y + r).toFloat(), round.start.toFloat(), round.sweep.toFloat(), false)
                            here = round.to
                        }
                    }
                    5 -> if (begun) { made.close(); here = first }
                    6 -> { made.addOval((at(0) - at(2)).toFloat(), (at(1) - at(3)).toFloat(), (at(0) + at(2)).toFloat(), (at(1) + at(3)).toFloat(), Path.Direction.CW); here = BoardPoint(at(0) + at(2), at(1)); first = here; begun = true }
                    else -> { made.addRect(f(0), f(1), (at(0) + at(2)).toFloat(), (at(1) + at(3)).toFloat(), Path.Direction.CW); here = BoardPoint(at(0), at(1)); first = here; begun = true }
                }
            }
            return made
        }

        /** The workspace has measured with the same letters, so the line stands where it broke it. */
        fun textOf(ink: String, words: String, x: Double, y: Double, size: Double, weight: Double, kind: String): Step {
            val heavy = if (weight >= 700) 700 else if (weight >= 600) 600 else if (weight >= 500) 500 else 400
            // Linear and between pixels: the letters keep their widths however close the board is.
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
            paint.typeface = Typeface.create(if ('m' in kind) Typeface.MONOSPACE else Typeface.DEFAULT, heavy, 'i' in kind)
            paint.textSize = size.toFloat()
            val wide = paint.measureText(words)
            val left = if ('c' in kind) x - wide / 2 else if ('r' in kind) x - wide else x
            // `y` is the middle of the line; `ascent` is negative.
            return Step.Text(ink, words, paint, left.toFloat(), (y - (paint.ascent() + paint.descent()) / 2).toFloat(), size, wide)
        }

        /** The edge of a pen stroke, smooth through the middles of its points. */
        fun outline(points: DoubleArray): Path {
            val made = Path()
            val count = points.size / 2
            if (count < 3) return made
            fun x(at: Int) = points[at % count * 2]
            fun y(at: Int) = points[at % count * 2 + 1]
            made.moveTo(((x(0) + x(1)) / 2).toFloat(), ((y(0) + y(1)) / 2).toFloat())
            for (at in 1..count) made.quadTo(x(at).toFloat(), y(at).toFloat(), ((x(at) + x(at + 1)) / 2).toFloat(), ((y(at) + y(at + 1)) / 2).toFloat())
            made.close()
            return made
        }

        fun boundsOf(steps: List<Step>): BoardRect {
            var all: BoardRect? = null
            fun add(rect: BoardRect) { all = all?.with(rect) ?: rect }
            val box = RectF()
            fun add(path: Path, more: Double) {
                if (path.isEmpty) return
                path.computeBounds(box, true)
                add(BoardRect(box.left.toDouble(), box.top.toDouble(), box.width().toDouble(), box.height().toDouble()).grown(more))
            }
            for (step in steps) when (step) {
                is Step.Fill -> add(step.path, 0.0)
                is Step.Line -> add(step.path, step.width)
                is Step.Mark -> add(step.path, step.width)
                is Step.Pen -> add(step.path, step.width)
                is Step.Text -> add(BoardRect(step.x.toDouble(), step.y - step.size, step.wide.toDouble(), step.size * 1.4))
                is Step.Image -> add(step.frame)
                is Step.Clip, Step.Save, Step.Restore -> {}
            }
            return all ?: BoardRect(0.0, 0.0, 0.0, 0.0)
        }
    }
}

/** Through the middles between the points, as the workspace draws a line. `each`: so many numbers belong to one point, x and y first. */
internal fun smooth(points: DoubleArray, each: Int): Path {
    val made = Path()
    val count = points.size / each
    if (count == 0) return made
    fun x(at: Int) = points[at * each].toFloat()
    fun y(at: Int) = points[at * each + 1].toFloat()
    made.moveTo(x(0), y(0))
    // A dot: a line of no length has round ends.
    if (count == 1) { made.lineTo(x(0), y(0)); return made }
    for (at in 1 until count - 1) made.quadTo(x(at), y(at), (x(at) + x(at + 1)) / 2, (y(at) + y(at + 1)) / 2)
    made.lineTo(x(count - 1), y(count - 1))
    return made
}

/** Everything one picture needs, by value. */
class BoardShot(
    val items: List<BoardItem>, val sight: BoardSight,
    /** In points of the field and larger than it: what the finger pulls in is there already. */
    val area: BoardRect,
    /** Pixels for one point. */
    val scale: Double,
    /** Counts what has changed on the board. */
    val look: Int,
    val inks: Map<String, Int>, val dark: Boolean, val background: String, val ground: Int, val pictures: Map<String, Bitmap>,
)

/** `sources`: pictures that lie on this part of the board, whether they were there or not. */
class BoardPicture(val shot: BoardShot, val image: Bitmap, val sources: Set<String>)

/**
 * Paints the board away from the main thread. The finger moves the picture, which costs next to nothing however much lies
 * on the board, and the next one follows as soon as it is ready.
 */
class BoardPainter(private val shot: BoardShot) {
    private val sources = HashSet<String>()
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeMiter = 10f }
    private val round = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        xfermode = PorterDuffXfermode(if (shot.dark) PorterDuff.Mode.SCREEN else PorterDuff.Mode.MULTIPLY)
    }
    private val smoothly = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val zoom = shot.sight.k
    private val hair = 1 / zoom

    /** `last` is the same part of the board a moment ago, and only `spoilt` (in points of the field) is different there now. */
    fun paint(last: Bitmap?, spoilt: BoardRect?): BoardPicture {
        val area = shot.area
        val image = Bitmap.createBitmap(max(1, (area.w * shot.scale).roundToInt()), max(1, (area.h * shot.scale).roundToInt()), Bitmap.Config.ARGB_8888)
        image.setHasAlpha(false)
        val pen = Canvas(image)
        var part = area
        if (last != null && spoilt != null) {
            pen.drawBitmap(last, 0f, 0f, null)
            part = spoilt.cut(area) ?: return BoardPicture(shot, image, sources)
        }
        val scale = shot.scale.toFloat()
        pen.scale(scale, scale)
        pen.translate((-area.x).toFloat(), (-area.y).toFloat())
        pen.clipRect(part.x.toFloat(), part.y.toFloat(), part.right.toFloat(), part.bottom.toFloat())
        pen.drawColor(shot.ground)
        ground(part, pen)
        val seen = shot.sight.source(part)
        pen.scale(zoom.toFloat(), zoom.toFloat())
        for (item in shot.items) {
            val before = pen.save()
            // One that can't be drawn must not take the others along.
            runCatching { if (item.reach.meets(seen)) draw(item, pen) }
            pen.restoreToCount(before)
        }
        return BoardPicture(shot, image, sources)
    }

    /** Dots, lines or squares, thinned out from far away: drawGrid in packages/editor/src/whiteboard/render.ts. */
    private fun ground(part: BoardRect, pen: Canvas) {
        val ink = shot.inks["dot"]
        if (shot.background == "plain" || ink == null) return
        val sight = shot.sight
        val ruled = shot.background == "lines"
        val lined = ruled || shot.background == "grid"
        var step = if (ruled) 32.0 else 24.0
        while (step * zoom < 12) step *= 2
        val shift = if (lined) 0.0 else 12.0
        val wide = step * zoom
        /** The first place in the part, one step before its edge. */
        fun first(edge: Double, from: Double) = (floor((edge / zoom + from - shift) / step) * step + shift - from) * zoom
        if (lined) {
            fill.color = ink
            var y = first(part.y, sight.y)
            while (y <= part.bottom) { val at = Math.round(y).toFloat(); pen.drawRect(part.x.toFloat(), at, part.right.toFloat(), at + 1, fill); y += wide }
            if (ruled) return
            var x = first(part.x, sight.x)
            while (x <= part.right) { val at = Math.round(x).toFloat(); pen.drawRect(at, part.y.toFloat(), at + 1, part.bottom.toFloat(), fill); x += wide }
            return
        }
        // A point with a round pen is a dot, and one row of them is a single call.
        val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink; strokeCap = Paint.Cap.ROUND; strokeWidth = ((1.1 * sqrt(zoom)).coerceIn(0.8, 1.4) * 2).toFloat() }
        val left = first(part.x, sight.x)
        val row = FloatArray((((part.right + wide - left) / wide).toInt() + 1) * 2)
        var y = first(part.y, sight.y)
        while (y <= part.bottom + wide) {
            for (at in 0 until row.size / 2) { row[at * 2] = (left + wide * at).toFloat(); row[at * 2 + 1] = y.toFloat() }
            pen.drawPoints(row, dot)
            y += wide
        }
    }

    private fun draw(item: BoardItem, pen: Canvas) {
        val wide = item.frame.w
        val high = item.frame.h
        // The difference first: both numbers may be large, and a canvas counts with few digits.
        pen.translate((item.frame.x - shot.sight.x).toFloat(), (item.frame.y - shot.sight.y).toFloat())
        if (item.turn != 0.0) pen.rotate(item.turn.toFloat(), (wide / 2).toFloat(), (high / 2).toFloat())
        val far = item.far
        if (far != null && (max(wide, high) * zoom < far.least || far.flat && zoom < 0.2)) {
            fill.color = shot.inks[far.ink] ?: GRAY
            pen.drawRect(0f, 0f, max(wide, hair).toFloat(), max(high, hair).toFloat(), fill)
            return
        }
        draw(item.drawing.steps, pen)
    }

    private fun ink(name: String): Int = shot.inks[name] ?: shot.inks["ink"] ?: GRAY

    private fun draw(steps: List<BoardDrawing.Step>, pen: Canvas) {
        val base = pen.saveCount
        for (step in steps) when (step) {
            is BoardDrawing.Step.Fill -> {
                fill.color = faded(ink(step.ink), step.part)
                pen.drawPath(step.path, fill)
            }
            is BoardDrawing.Step.Line -> {
                line.color = ink(step.ink)
                line.strokeWidth = (if (step.width > 0 && step.width < 1.5) step.width else max(step.width, hair)).toFloat()
                line.pathEffect = step.dash
                pen.drawPath(step.path, line)
                line.pathEffect = null
            }
            // Smaller letters are no longer read.
            is BoardDrawing.Step.Text -> if (step.size * zoom >= 5) {
                // The field before this one may still be painting the same words in its own colours.
                synchronized(step.paint) {
                    step.paint.color = ink(step.ink)
                    pen.drawText(step.words, step.x, step.y, step.paint)
                }
            }
            is BoardDrawing.Step.Pen -> {
                fill.color = ink(step.ink)
                pen.drawPath(step.path, fill)
                // From far away a thin stroke would break into pieces.
                if (step.width * zoom < 1.3 && hair > step.width) {
                    line.color = ink(step.ink)
                    line.strokeWidth = (hair - step.width).toFloat()
                    pen.drawPath(step.path, line)
                }
            }
            is BoardDrawing.Step.Mark -> {
                round.color = if (shot.dark) ink(step.ink) else onWhite(ink(step.ink))
                round.strokeWidth = max(step.width, hair).toFloat()
                pen.drawPath(step.path, round)
            }
            is BoardDrawing.Step.Image -> {
                sources += step.source
                val picture = shot.pictures[step.source]
                val frame = step.frame
                if (picture != null) pen.drawBitmap(picture, null, RectF(frame.x.toFloat(), frame.y.toFloat(), frame.right.toFloat(), frame.bottom.toFloat()), smoothly) else {
                    val before = pen.save()
                    draw(step.instead, pen)
                    pen.restoreToCount(before)
                }
            }
            is BoardDrawing.Step.Clip -> pen.clipPath(step.path)
            BoardDrawing.Step.Save -> pen.save()
            BoardDrawing.Step.Restore -> if (pen.saveCount > base) pen.restore()
        }
    }

    companion object {
        private const val GRAY = 0xFF8E8E93.toInt()

        internal fun faded(color: Int, part: Double): Int = if (part >= 1) color else (color and 0xFFFFFF) or (((color ushr 24) * part.coerceAtLeast(0.0)).roundToInt() shl 24)

        /**
         * Android's MULTIPLY also multiplies how opaque things are. On ground without holes a see-through ink darkens just as
         * the same ink laid on white, so that one is used.
         */
        internal fun onWhite(color: Int): Int {
            val part = (color ushr 24) / 255.0
            fun one(shift: Int) = (255 - part * (255 - (color ushr shift and 0xFF))).roundToInt().coerceIn(0, 255) shl shift
            return 0xFF shl 24 or one(16) or one(8) or one(0)
        }
    }
}
