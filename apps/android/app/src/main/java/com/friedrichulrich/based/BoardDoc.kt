// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.boardColor
import com.friedrichulrich.based.ui.BoardDrawing
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

internal val JsonElement?.real: Double? get() = (this as? JsonPrimitive)?.doubleOrNull
/** Null when one of them is no number. */
internal val JsonElement?.reals: List<Double>? get() {
    val all = this as? JsonArray ?: return null
    return all.map { it.real ?: return null }
}
private val JsonElement?.yes: Boolean get() = (this as? JsonPrimitive)?.booleanOrNull == true

/** One object on the board. It never changes: a changed one takes its place. */
class BoardItem private constructor(
    val id: String, val z: String, val frame: BoardRect,
    /** Degrees around the middle. */
    val turn: Double, val label: String, val line: Boolean, val far: Far?, val drawing: BoardDrawing,
) {
    /** From far away an object is a rectangle: below `least` points, or `flat` once the whole board is small. */
    class Far(val ink: String, val least: Double, val flat: Boolean)

    /** All of the board it paints on: names stand above their frame, lines bend beyond their ends. */
    val reach: BoardRect by lazy {
        val drawn = drawing.bounds.moved(frame.x, frame.y)
        val own = if (line) drawn else frame.with(drawn)
        if (turn == 0.0) own.grown(4.0) else {
            val middle = frame.middle
            val way = Math.toRadians(turn)
            val at = own.middle
            val dx = at.x - middle.x
            val dy = at.y - middle.y
            val wide = abs(own.w * cos(way)) + abs(own.h * sin(way))
            val high = abs(own.w * sin(way)) + abs(own.h * cos(way))
            BoardRect(middle.x + dx * cos(way) - dy * sin(way) - wide / 2, middle.y + dx * sin(way) + dy * cos(way) - high / 2, wide, high).grown(4.0)
        }
    }

    companion object {
        /** Null when it can't be read. `old` has the drawing of an object that only moved. */
        fun read(value: JsonObject, old: BoardItem?): BoardItem? {
            val id = value["id"].text ?: return null
            val z = value["z"].text ?: return null
            val at = value["at"].reals?.takeIf { it.size == 2 } ?: return null
            val size = value["size"].reals?.takeIf { it.size == 2 } ?: return null
            val drawing = (value["ops"] as? JsonArray)?.let { BoardDrawing(it) } ?: old?.drawing ?: return null
            val far = (value["far"] as? JsonObject)?.let { far ->
                val ink = far["ink"].text
                val least = far["least"].real
                if (ink != null && least != null) Far(ink, least, far["flat"].yes) else null
            }
            return BoardItem(id, z, BoardRect(at[0], at[1], size[0], size[1]), value["rot"].real ?: 0.0, value["label"].text ?: "Object", value["line"].yes, far, drawing)
        }
    }
}

/** A stroke of this phone, until the workspace has laid it on the board under the same id. */
class BoardStroke(
    val id: String, val tool: String, val color: String, val ink: String,
    /** The place in the list of widths, and how wide that is on the board. */
    val width: Int, val size: Double, val zoom: Double,
    /** Drawn with a stylus, which knows how hard it presses. */
    val pen: Boolean,
) {
    /** On the board: x, y and pressure, one after the other. */
    val points = ArrayList<Double>()
    var held = false

    /** False when it is the same place once more. */
    fun add(x: Double, y: Double, press: Double): Boolean {
        val count = points.size
        if (count >= 3 && points[count - 3] == x && points[count - 2] == y) return false
        points.add(x); points.add(y); points.add(press)
        return true
    }

    /** What the workspace gets (BoardStroke in apps/web/src/mobile/boardFeed.ts). It is kept for good, so it is the same as from the iPhone. */
    fun word(page: String): Map<String, Any?> =
        mapOf("id" to id, "page" to page, "tool" to tool, "color" to color, "width" to width, "zoom" to zoom, "points" to points.toList(), "pen" to pen, "held" to held)

    /** From one corner of what it covers to the other. */
    val length: Double get() {
        if (points.size < 3) return 0.0
        var left = points[0]; var right = left; var top = points[1]; var bottom = top
        for (at in points.indices step 3) {
            left = minOf(left, points[at]); right = maxOf(right, points[at])
            top = minOf(top, points[at + 1]); bottom = maxOf(bottom, points[at + 1])
        }
        return BoardPoint(left, top).far(BoardPoint(right, bottom))
    }
}

/**
 * A board as the workspace last described it, and what was drawn here and isn't in it yet. The surface asks it itself:
 * Compose has no part in what moves under the finger. The same rules as BoardModel.swift.
 */
@Stable
class BoardDoc(val id: String) {
    /** What another picture has to show: a part of the board, or all of it. */
    sealed interface Change { data class Part(val rect: BoardRect) : Change; data object All : Change }

    /** What lies over the objects, in places of the board. */
    class Over(val selection: BoardRect? = null, val handles: Boolean = false, val marquee: BoardRect? = null, val link: Link? = null) {
        class Link(val from: BoardRect, val to: BoardPoint, val target: BoardRect?)
    }

    var model by mutableStateOf<BoardModel?>(null)
    /** False while the first pieces are still coming. */
    var whole by mutableStateOf(false); private set
    /** Colours by the name the objects use. */
    var inks by mutableStateOf<Map<String, Int>>(emptyMap()); private set
    var dark = false; private set
    var background = "dots"; private set
    /** From the lowest to the topmost. `sorted` runs ahead of it while pieces are still coming. */
    var list: List<BoardItem> = emptyList(); private set
    var over = Over(); private set
    var strokes: List<BoardStroke> = emptyList(); private set
    var changed: ((Change?) -> Unit)? = null
    /** A new beginning: the workspace knows nothing of this screen yet. */
    var began: (() -> Unit)? = null

    private var sorted: List<BoardItem> = emptyList()
    private val items = HashMap<String, BoardItem>()
    private var feed = ""
    private var rev = 0
    /** Waits for the last piece: a board with half of its objects must not look like all of it. */
    private var spoilt: Change? = null
    /** A new beginning is on its way, and is told once it is whole. */
    private var begins = false
    private val asked = HashMap<String, Int>()

    /** One piece of the board. False when one before it is missing: the workspace then begins anew. */
    fun take(patch: JsonObject): Boolean {
        val from = patch["feed"].text ?: return false
        val count = patch["rev"].int ?: return false
        val set = patch["set"] as? JsonArray ?: return false
        val gone = patch["gone"] as? JsonArray ?: return false
        val first = patch["first"].yes
        if (!first && (from != feed || count != rev + 1)) return false
        // Read before anything changes: a piece counts as a whole or not at all.
        val read = set.map { value ->
            val item = value as? JsonObject ?: return false
            BoardItem.read(item, if (first) null else item["id"].text?.let(items::get)) ?: return false
        }
        feed = from
        rev = count
        if (first) {
            items.clear()
            begins = true
            spoilt = Change.All
            (patch["inks"] as? JsonObject)?.let { named -> inks = buildMap { for ((name, ink) in named) ink.text?.let(::boardColor)?.let { put(name, it) } } }
            dark = patch["dark"].yes
        }
        patch["background"].text?.let { if (it != background) { background = it; spoilt = Change.All } }
        var sorts = false
        for (name in gone) {
            val old = name.text?.let(items::remove) ?: continue
            if (!first) spoil(old.reach)
            sorts = true
        }
        val placed = HashMap<String, BoardItem>()
        for (item in read) {
            val old = items.put(item.id, item)
            placed[item.id] = item
            if (!first) { spoil(item.reach); old?.let { spoil(it.reach) } }
            if (old == null || old.z != item.z) sorts = true
        }
        // Compared letter by letter, as the workspace does it.
        if (sorts || first) sorted = items.values.sortedWith(compareBy({ it.z }, { it.id }))
        else if (placed.isNotEmpty()) sorted = sorted.map { placed[it.id] ?: it }
        (patch["over"] as? JsonObject)?.let { over = overOf(it) }
        for (stroke in strokes) if (stroke.id in placed) drop(stroke.id)
        if (patch["more"].yes) return true
        list = sorted
        whole = true
        val change = spoilt
        spoilt = null
        changed?.invoke(change)
        if (begins) { begins = false; began?.invoke() }
        return true
    }

    private fun spoil(rect: BoardRect) {
        spoilt = when (val old = spoilt) { null -> Change.Part(rect); is Change.Part -> Change.Part(old.rect.with(rect)); Change.All -> old }
    }

    // Strokes

    /** Stays here until the object with its id has come, or the workspace has refused it. */
    fun keep(stroke: BoardStroke) { strokes = strokes + stroke }

    fun drop(id: String) {
        strokes = strokes.filter { it.id != id }
        asked.remove(id)
    }

    /** Counts how often a stroke was handed over, so that an old answer changes nothing. */
    fun ask(id: String): Int { val next = (asked[id] ?: 0) + 1; asked[id] = next; return next }
    fun isAsked(id: String, count: Int): Boolean = asked[id] == count

    private fun overOf(value: JsonObject): Over {
        val link = (value["link"] as? JsonObject)?.let { link ->
            val from = BoardRect.of(link["from"].reals)
            val to = link["to"].reals?.takeIf { it.size == 2 }
            if (from != null && to != null) Over.Link(from, BoardPoint(to[0], to[1]), BoardRect.of(link["target"].reals)) else null
        }
        return Over(BoardRect.of(value["selection"].reals), value["handles"].yes, BoardRect.of(value["marquee"].reals), link)
    }
}
