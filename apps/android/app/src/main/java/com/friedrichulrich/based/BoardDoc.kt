// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.boardColor
import com.friedrichulrich.based.ui.BoardDrawing
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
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
@Serializable
class BoardStroke(
    val id: String, val tool: String, val color: String, val ink: String,
    /** The place in the list of widths, and how wide that is on the board. */
    val width: Int, val size: Double, val zoom: Double,
    /** Drawn with a stylus, which knows how hard it presses. */
    val pen: Boolean,
) {
    /** On the board: x, y and pressure, one after the other. */
    val points: ArrayList<Double> = ArrayList()
    var held: Boolean = false
    /** When it was drawn. Strokes that waited for the next start come in this order. */
    val time: Long = System.currentTimeMillis()

    /** False when it is the same place once more. A dot is as thick as its firmest moment. */
    fun add(x: Double, y: Double, press: Double): Boolean {
        val count = points.size
        if (count >= 3 && points[count - 3] == x && points[count - 2] == y) {
            if (press > points[count - 1]) points[count - 1] = press
            return false
        }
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
 * Strokes the workspace has not taken over yet, a file for each, so that they outlive the app. It knows a stroke by its id: one
 * that is handed over twice lies there once. `work` runs one thing after the other beside the main thread, after so many
 * milliseconds, and `back` leads there again.
 */
class BoardOutbox(private val root: File, private val work: (Long, () -> Unit) -> Unit, private val back: (() -> Unit) -> Unit) {
    /** The id of a page becomes a path, so only letters, digits and dashes may stand in it. */
    private fun placeOf(page: String): File? = if (plain(page)) File(root, page) else null

    fun keep(stroke: BoardStroke, page: String) {
        val folder = placeOf(page)?.takeIf { plain(stroke.id) } ?: return
        work(0) {
            folder.mkdirs()
            // Whole or not at all: the name comes last.
            val made = File(folder, stroke.id + ".new")
            made.writeText(Written.encodeToString(stroke))
            made.renameTo(File(folder, stroke.id + ".json"))
        }
    }

    fun drop(id: String, page: String, after: Long) {
        val folder = placeOf(page)?.takeIf { plain(id) } ?: return
        work(after) {
            File(folder, "$id.json").delete()
            // Goes only when it is empty.
            folder.delete()
        }
    }

    /** There may be hundreds of them: nobody waits for the files. */
    fun strokes(page: String, done: (List<BoardStroke>) -> Unit) {
        val folder = placeOf(page) ?: return
        work(0) {
            val read = folder.listFiles { file -> file.extension == "json" }.orEmpty()
                .mapNotNull { file -> runCatching { Written.decodeFromString<BoardStroke>(file.readText()) }.getOrNull()?.takeIf { it.id == file.nameWithoutExtension } }.sortedBy { it.time }
            if (read.isNotEmpty()) back { done(read) }
        }
    }

    companion object {
        private val Written = Json { ignoreUnknownKeys = true; encodeDefaults = true }
        private val queue by lazy { Executors.newSingleThreadScheduledExecutor { act -> Thread(act, "based.board.outbox").apply { isDaemon = true } } }
        private fun plain(name: String) = name.isNotEmpty() && name.all { it == '-' || it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' }

        fun of(context: Context): BoardOutbox {
            val main = Handler(Looper.getMainLooper())
            // No room on the disk: the stroke still waits in memory.
            return BoardOutbox(File(context.filesDir, "board-strokes"), { after, act -> queue.schedule({ runCatching(act) }, after, TimeUnit.MILLISECONDS) }) { main.post(it) }
        }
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
    /** From the lowest to the topmost (`Below`). The painter reads it beside the main thread, so another one takes its place. */
    var list: List<BoardItem> = emptyList(); private set
    var over = Over(); private set
    var strokes: List<BoardStroke> = emptyList(); private set
    var changed: ((Change?) -> Unit)? = null
    /** A new beginning: the workspace knows nothing of this screen yet. */
    var began: (() -> Unit)? = null

    private val items = HashMap<String, BoardItem>()
    private var feed = ""
    private var rev = 0
    private var coming: Coming? = null
    private val asked = HashMap<String, Int>()
    private var outbox: BoardOutbox? = null
    /** Strokes that lay on the board already, while their files still wait for the workspace to save them. */
    private val echoed = HashSet<String>()

    /** Pieces wait here for the last one: a board with half of its objects must not look like all of it. */
    private class Coming(val first: Boolean) {
        val set = ArrayList<BoardItem>()
        val gone = ArrayList<String>()
        var inks: Map<String, Int>? = null
        var dark = false
        var background: String? = null
        var over: Over? = null
    }

    /** From now on strokes outlive the app here. Those an earlier start left behind come back. */
    fun waitsIn(box: BoardOutbox) {
        if (outbox != null) return
        outbox = box
        for (one in strokes) box.keep(one, id)
        box.strokes(id, ::addWaited)
    }

    /** By now the board may lie here with some of them, and new ones may have been drawn. */
    private fun addWaited(waited: List<BoardStroke>) {
        val here = strokes.mapTo(HashSet()) { it.id }
        val older = waited.filter { one ->
            if (one.id in echoed || one.id in here) false else if (one.id in items) { drop(one.id); false } else true
        }
        if (older.isEmpty()) return
        strokes = older + strokes
        changed?.invoke(null)
        // Before the first pieces are here, their end asks for the strokes.
        if (whole) began?.invoke()
    }

    /** The workspace has begun anew, and what lies here is still the board before: it can be looked at, no more. */
    val renews: Boolean get() = coming?.first == true

    /** One piece of the board. False when one before it is missing: the workspace then begins anew. */
    fun take(patch: JsonObject): Boolean {
        val from = patch["feed"].text ?: return false
        val count = patch["rev"].int ?: return false
        val set = patch["set"] as? JsonArray ?: return false
        val gone = patch["gone"] as? JsonArray ?: return false
        val first = patch["first"].yes
        if (!first && (from != feed || count != rev + 1)) return false
        // Read before anything changes: a piece counts as a whole or not at all.
        val fresh = first || renews
        val read = set.map { value ->
            val item = value as? JsonObject ?: return false
            BoardItem.read(item, if (fresh) null else item["id"].text?.let(items::get)) ?: return false
        }
        feed = from
        rev = count
        val next = coming?.takeIf { !first } ?: Coming(first)
        coming = null
        next.set += read
        gone.mapNotNullTo(next.gone) { it.text }
        if (first) {
            next.inks = (patch["inks"] as? JsonObject)?.let { named -> buildMap { for ((name, ink) in named) ink.text?.let(::boardColor)?.let { put(name, it) } } }
            next.dark = patch["dark"].yes
        }
        patch["background"].text?.let { next.background = it }
        (patch["over"] as? JsonObject)?.let { next.over = overOf(it) }
        if (patch["more"].yes) coming = next else lay(next)
        return true
    }

    /** All pieces are there: objects, colours and what lies over them change in one step. */
    private fun lay(next: Coming) {
        var spoilt: Change? = null
        // Where an object paints is known once all of its steps are read. That is only asked for while it counts.
        fun spoil(item: BoardItem) {
            spoilt = when (val old = spoilt) { null -> Change.Part(item.reach); is Change.Part -> Change.Part(old.rect.with(item.reach)); Change.All -> old }
        }
        if (next.first) {
            spoilt = Change.All
            next.inks?.let { inks = it }
            dark = next.dark
            items.clear()
            for (item in next.set) items[item.id] = item
            list = items.values.sortedWith(Below)
        } else {
            // Many new ones are read by the painter, not here where the finger waits.
            if (next.set.count { items[it.id]?.drawing !== it.drawing } > MANY) spoilt = Change.All
            // A few find their place by themselves, for many it is quicker to sort once.
            val sorts = next.gone.size + next.set.count { items[it.id]?.z != it.z } > MANY
            val all = ArrayList(list)
            fun place(item: BoardItem) = all.binarySearch(item, Below).let { if (it < 0) -it - 1 else it }
            for (name in next.gone) {
                // Taken back: after the next start its file must not bring it again.
                if (echoed.remove(name)) outbox?.drop(name, id, 0)
                val old = items.remove(name) ?: continue
                spoil(old)
                if (!sorts) all.removeAt(place(old))
            }
            for (item in next.set) {
                val old = items.put(item.id, item)
                spoil(item)
                old?.let(::spoil)
                if (sorts) continue
                if (old != null && old.z == item.z) all[place(old)] = item else {
                    if (old != null) all.removeAt(place(old))
                    all.add(place(item), item)
                }
            }
            list = if (sorts) items.values.sortedWith(Below) else all
        }
        next.background?.let { if (it != background) { background = it; spoilt = Change.All } }
        next.over?.let { over = it }
        if (strokes.isNotEmpty()) {
            val came = next.set.mapTo(HashSet()) { it.id }
            for (stroke in strokes) if (stroke.id in came) drop(stroke.id)
        }
        whole = true
        changed?.invoke(spoilt)
        if (next.first) began?.invoke()
    }

    // Strokes

    /** Stays here until the object with its id has come, or the workspace has refused it. */
    fun keep(stroke: BoardStroke) {
        strokes = strokes + stroke
        outbox?.keep(stroke, id)
    }

    /** `refused`: it won't lie on the board. Otherwise its file stays a moment longer, until the workspace has saved it. */
    fun drop(stroke: String, refused: Boolean = false) {
        strokes = strokes.filter { it.id != stroke }
        asked.remove(stroke)
        if (!refused) echoed += stroke
        outbox?.drop(stroke, id, if (refused) 0 else 2000)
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

    private companion object {
        const val MANY = 64
        /** Compared letter by letter, as the workspace does it. */
        val Below: Comparator<BoardItem> = compareBy({ it.z }, { it.id })
    }
}
