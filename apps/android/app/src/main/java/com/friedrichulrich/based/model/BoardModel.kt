// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.tan
import kotlinx.serialization.Serializable

/** The bars of a whiteboard as the workspace describes them (apps/web/src/mobile/NativeBoard.tsx). What lies on the board
 *  comes beside it in pieces (BoardDoc.kt). */
@Serializable data class BoardModel(
    val page: String, val title: String, val readOnly: Boolean? = null, val count: Int, val empty: Empty? = null,
    val tool: String, val tools: List<Tool>? = null, val adds: List<Add>? = null,
    val pen: Pen? = null, val chosen: Chosen? = null,
    val undo: Boolean? = null, val redo: Boolean? = null, val slides: Int? = null, val present: Slide? = null,
    val edit: Edit? = null, val look: Look? = null, val busy: Int? = null,
) {
    /** What one finger does with a tool: tap, draw a line of its own, drag for the workspace, or only push the board. */
    enum class Hand { Tap, Draw, Drag, Move }
    @Serializable data class Tool(val id: String, val label: String, val symbol: String, val kind: String, val group: Boolean? = null)
    @Serializable data class Add(val id: String, val label: String, val symbol: String)
    /** `ink` is the name of a colour in BoardDoc.inks. */
    @Serializable data class Ink(val id: String, val label: String, val ink: String, val on: Boolean? = null)
    @Serializable data class Width(val id: Int, val label: String, val size: Double)
    @Serializable data class Saved(val id: String, val label: String, val ink: String, val width: Int, val marker: Boolean? = null, val on: Boolean? = null)
    @Serializable data class Pen(
        val color: String, val ink: String, val width: Int, val colors: List<Ink>, val widths: List<Width>, val saved: List<Saved>,
        val saves: Boolean? = null, val snap: Boolean? = null,
    )
    @Serializable data class Row(val id: String, val label: String, val colors: List<Ink>)
    /** Another `key`: something else is chosen. */
    @Serializable data class Chosen(val key: Int = 0, val title: String, val rows: List<Row>, val actions: List<RowAction>)
    /** `box`: where the frame lies on the board, x, y, width and height. */
    @Serializable data class Slide(val at: Int, val of: Int, val title: String, val box: List<Double>? = null) {
        val frame: BoardRect? get() = box?.let(BoardRect::of)?.takeIf { it.w > 0 && it.h > 0 }
    }
    /** The text being written. `at` is x, y, width and height on the board, all sizes are those at zoom 1. */
    @Serializable data class Edit(
        val key: Int, val kind: String, val at: List<Double>, val text: String, val size: Double, val weight: Int, val leading: Double, val pad: Double, val ink: String,
        val center: Boolean? = null, val single: Boolean? = null, val next: Boolean? = null,
    ) {
        val frame: BoardRect get() = BoardRect.of(at) ?: BoardRect(0.0, 0.0, 0.0, 0.0)
    }
    /** Another `rev`: the board moves there. */
    @Serializable data class Look(val x: Double, val y: Double, val zoom: Double, val rev: Int)

    /** Without tools the board is only there to be looked at. */
    val hand: Hand get() = when (tools?.firstOrNull { it.id == tool }?.kind) { "draw" -> Hand.Draw; "drag" -> Hand.Drag; "move" -> Hand.Move; else -> Hand.Tap }
}

// Places. They are counted in points of the screen (dp, for the web the same as its pixels) or in those of the board.

data class BoardPoint(val x: Double, val y: Double) {
    fun far(other: BoardPoint): Double = hypot(x - other.x, y - other.y)
}

data class BoardRect(val x: Double, val y: Double, val w: Double, val h: Double) {
    val right: Double get() = x + w
    val bottom: Double get() = y + h
    val middle: BoardPoint get() = BoardPoint(x + w / 2, y + h / 2)
    fun grown(by: Double) = BoardRect(x - by, y - by, w + by * 2, h + by * 2)
    fun moved(dx: Double, dy: Double) = BoardRect(x + dx, y + dy, w, h)
    fun with(other: BoardRect): BoardRect {
        val left = min(x, other.x)
        val top = min(y, other.y)
        return BoardRect(left, top, max(right, other.right) - left, max(bottom, other.bottom) - top)
    }
    fun meets(other: BoardRect) = x < other.right && other.x < right && y < other.bottom && other.y < bottom
    /** What both cover, null when that is nothing. */
    fun cut(other: BoardRect): BoardRect? {
        val left = max(x, other.x)
        val top = max(y, other.y)
        val wide = min(right, other.right) - left
        val high = min(bottom, other.bottom) - top
        return if (wide > 0 && high > 0) BoardRect(left, top, wide, high) else null
    }
    fun holds(point: BoardPoint) = point.x >= x && point.x < right && point.y >= y && point.y < bottom
    fun holds(other: BoardRect) = other.x >= x && other.y >= y && other.right <= right && other.bottom <= bottom

    companion object {
        fun of(at: List<Double>?): BoardRect? = if (at?.size == 4) BoardRect(at[0], at[1], at[2], at[3]) else null
    }
}

/** Which part of the board the screen shows: the point at its upper left corner, and how close. */
data class BoardSight(val x: Double, val y: Double, val k: Double) {
    fun place(point: BoardPoint) = BoardPoint((point.x - x) * k, (point.y - y) * k)
    fun place(rect: BoardRect) = BoardRect((rect.x - x) * k, (rect.y - y) * k, rect.w * k, rect.h * k)
    fun source(point: BoardPoint) = BoardPoint(point.x / k + x, point.y / k + y)
    fun source(rect: BoardRect) = BoardRect(rect.x / k + x, rect.y / k + y, rect.w / k, rect.h / k)

    companion object {
        const val CLOSEST = 8.0
        const val FARTHEST = 0.1
        /** This zoom with `point` of the board at `spot` on the screen. */
        fun at(k: Double, point: BoardPoint, spot: BoardPoint) = BoardSight(point.x - spot.x / k, point.y - spot.y / k, k)
    }
}

/** Corners first. A small selection has only those, or they would lie on each other: `sides` says whether it has the others. */
fun boardHandles(frame: BoardRect, sides: Boolean = min(frame.w, frame.h) >= 36): List<BoardPoint> {
    val middle = frame.middle
    val corners = listOf(BoardPoint(frame.x, frame.y), BoardPoint(frame.right, frame.y), BoardPoint(frame.right, frame.bottom), BoardPoint(frame.x, frame.bottom))
    if (!sides) return corners
    return corners + listOf(BoardPoint(middle.x, frame.y), BoardPoint(frame.right, middle.y), BoardPoint(middle.x, frame.bottom), BoardPoint(frame.x, middle.y))
}

/** Where a finger meets an object without moving the board: its middle, or the middle of what `seen` shows of it. Null when that is nothing. */
fun reach(box: BoardRect, seen: BoardRect): BoardPoint? = if (seen.holds(box.middle)) box.middle else box.cut(seen)?.middle

/** What a screen reader finds. Whatever is on the screen (`here`) can be reached, the others only as far as they fill the list up to
 *  `most`. Without a screen reader nobody asks for so many. */
fun <T> heard(here: List<T>, there: List<T>, most: Int, listens: Boolean): List<T> {
    val all = if (listens) here else here.take(most)
    return if (all.size < most) all + there.take(most - all.size) else all
}

/** The zoom to write at: close enough to be read, and as far as the letters allow it no wider than the screen. `now` is the one
 *  before, `size` that of the letters, `frame` how wide the text is on the board and `screen` how much room there is. */
fun boardNear(now: Double, size: Double, frame: Double, screen: Double): Double {
    val letters = 16 / max(1.0, size)
    val wide = (screen - 32) / max(1.0, frame)
    return min(BoardSight.CLOSEST, max(min(max(now, min(letters, wide)), wide), min(now, letters)))
}

/** How far the screen has to go down for the place to write to stand between the upper edge and `low`. Of a very large letter
 *  the upper end is to be seen. */
fun boardSeek(top: Double, bottom: Double, low: Double): Double =
    if (low <= 24) 0.0 else if (top < 8) top - 8 else if (bottom > low) min(bottom - low, top - 8) else 0.0

/** Pasted into a name in one piece, its lines become one. */
fun boardFlat(text: CharSequence): String = text.split('\n', '\r', '\u2028', '\u2029').filter { it.isNotEmpty() }.joinToString(" ")

/** Three places after the point, a half away from zero: the same number the iPhone sends for the same place. */
fun boardShort(value: Double): Double {
    val whole = floor(abs(value) * 1000 + 0.5) / 1000
    return if (value < 0 && whole != 0.0) -whole else whole
}

/** The round corner a canvas draws with `arcTo`: from `from` around `middle`, angles in degrees. */
class BoardCorner(val from: BoardPoint, val to: BoardPoint, val middle: BoardPoint, val start: Double, val sweep: Double) {
    companion object {
        /** Null where there is nothing to round: then it is a line to `corner`. */
        fun of(before: BoardPoint, corner: BoardPoint, after: BoardPoint, radius: Double): BoardCorner? {
            val a = before.far(corner)
            val b = after.far(corner)
            if (radius <= 0 || a == 0.0 || b == 0.0) return null
            val ux = (before.x - corner.x) / a
            val uy = (before.y - corner.y) / a
            val vx = (after.x - corner.x) / b
            val vy = (after.y - corner.y) / b
            if (abs(ux * vy - uy * vx) < 1e-6) return null
            val half = acos((ux * vx + uy * vy).coerceIn(-1.0, 1.0)) / 2
            val along = radius / tan(half)
            val from = BoardPoint(corner.x + ux * along, corner.y + uy * along)
            val to = BoardPoint(corner.x + vx * along, corner.y + vy * along)
            val sum = hypot(ux + vx, uy + vy)
            val deep = hypot(along, radius)
            val middle = BoardPoint(corner.x + (ux + vx) / sum * deep, corner.y + (uy + vy) / sum * deep)
            val start = Math.toDegrees(atan2(from.y - middle.y, from.x - middle.x))
            var sweep = Math.toDegrees(atan2(to.y - middle.y, to.x - middle.x)) - start
            while (sweep > 180) sweep -= 360
            while (sweep <= -180) sweep += 360
            return BoardCorner(from, to, middle, start, sweep)
        }
    }
}

/** "#rrggbbaa" as Android counts colours, null when it is something else. */
fun boardColor(text: String): Int? {
    if (text.length != 9 || text[0] != '#') return null
    val value = text.substring(1).toLongOrNull(16)?.takeIf { it >= 0 } ?: return null
    return ((value and 0xFF shl 24) or (value shr 8)).toInt()
}

/** Pairs of Int16, little endian, in base64: x and y one after the other. */
fun boardPoints(packed: String, unit: Double): DoubleArray {
    val bytes = runCatching { java.util.Base64.getDecoder().decode(packed) }.getOrNull() ?: return DoubleArray(0)
    return DoubleArray(bytes.size / 4 * 2) { at -> ((bytes[at * 2].toInt() and 0xFF) or (bytes[at * 2 + 1].toInt() shl 8)).toShort() * unit }
}
