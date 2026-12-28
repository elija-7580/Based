// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** The graph as the workspace describes it (apps/web/src/mobile/NativeGraph.tsx). What changes with a tap stands here, the
 *  pages and their places come once as `GraphNet`. */
@Serializable data class GraphModel(
    /** Another number: the graph was opened anew. */
    val visit: Int, val seat: String? = null, val title: String, val detail: String? = null, val brief: String? = null,
    val tabs: List<Choice>? = null, val tab: String? = null, val views: List<Choice>, val tools: List<Choice>,
    val waits: String? = null, val hint: String? = null, val around: Around? = null, val selected: Node? = null, val search: Search? = null,
    /** A higher number asks to show everything again, or to bring one page to the middle. */
    val fit: Int, val focus: Focus? = null, val empty: Empty? = null,
) {
    /** `id` is the page in its middle. */
    @Serializable data class Around(val id: String? = null, val text: String, val button: String)
    /** Places in the net with that `rev`. */
    @Serializable data class Marks(val rev: Int, val at: List<Int>)
    @Serializable data class Search(val words: String, val text: String, val rows: List<RowModel>, val marks: Marks)
    @Serializable data class Focus(val id: String, val rev: Int)
    @Serializable data class Node(
        val id: String, val title: String, val lead: Lead, val detail: String, val facts: String, val links: List<RowModel>, val more: String? = null, val buttons: List<Press>,
    )
}

/** Pages, their places and the lines between them. The workspace has laid them out already. The most connected page comes
 *  first: names are given in this order. Nothing in it changes, so the painter may read it beside the main thread. */
class GraphNet private constructor(
    val rev: Int, val ids: List<String>, val titles: List<String>,
    /** 0 a row, 1 a page, 2 a page at the top. */
    val kinds: IntArray,
    /** Databases are drawn like pages and only spoken about by their name. */
    val databases: Set<Int>,
    val sizes: FloatArray,
    /** How many pages one stands for. */
    val more: IntArray,
    val x: FloatArray, val y: FloatArray,
    /** From and to, one after the other. */
    val lines: IntArray, val near: Array<IntArray>, val places: Map<String, Int>,
) {
    /** Around all points. */
    val bounds: GraphBox = if (ids.isEmpty()) GraphBox(0f, 0f, 0f, 0f) else GraphBox(x.min(), y.min(), x.max(), y.max())

    /** The same net with one page somewhere else. */
    fun with(node: Int, toX: Float, toY: Float) = GraphNet(rev, ids, titles, kinds, databases, sizes, more, x.copyOf().also { it[node] = toX }, y.copyOf().also { it[node] = toY }, lines, near, places)

    companion object {
        /** Read by hand: a decoder would take far longer for thousands of pages. */
        fun read(value: JsonElement?): GraphNet? {
            val model = value as? JsonObject ?: return null
            fun words(name: String): List<String>? = (model[name] as? JsonArray)?.map { (it as? JsonPrimitive)?.contentOrNull ?: return null }
            fun numbers(name: String): FloatArray? {
                val all = model[name] as? JsonArray ?: return null
                return FloatArray(all.size) { at -> (all[at] as? JsonPrimitive)?.contentOrNull?.toFloatOrNull()?.takeIf(Float::isFinite) ?: return null }
            }
            fun counts(name: String): IntArray? = numbers(name)?.let { all -> IntArray(all.size) { all[it].toInt() } }
            val rev = (model["rev"] as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()?.toInt() ?: return null
            val ids = words("ids") ?: return null
            val titles = words("titles") ?: return null
            val kinds = counts("kinds") ?: return null
            val sizes = numbers("sizes") ?: return null
            val more = counts("more") ?: return null
            val at = numbers("at") ?: return null
            val links = counts("links") ?: return null
            val count = ids.size
            if (titles.size != count || kinds.size != count || sizes.size != count || more.size != count || at.size != count * 2) return null
            val lines = IntArray(links.size / 2 * 2)
            val degree = IntArray(count)
            var end = 0
            for (index in 0 until links.size - 1 step 2) {
                val from = links[index]
                val to = links[index + 1]
                if (from !in 0 until count || to !in 0 until count) continue
                lines[end++] = from
                lines[end++] = to
                degree[from]++
                degree[to]++
            }
            val near = Array(count) { IntArray(degree[it]) }
            for (index in 0 until end step 2) {
                val from = lines[index]
                val to = lines[index + 1]
                near[from][--degree[from]] = to
                near[to][--degree[to]] = from
            }
            val places = HashMap<String, Int>(count * 2)
            ids.forEachIndexed { index, id -> if (id !in places) places[id] = index }
            return GraphNet(rev, ids, titles, kinds, counts("databases")?.toSet().orEmpty(), sizes, more, FloatArray(count) { at[it * 2] }, FloatArray(count) { at[it * 2 + 1] }, lines.copyOf(end), near, places)
        }
    }
}

data class GraphBox(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val width: Float get() = right - left
    val height: Float get() = bottom - top
    val midX: Float get() = (left + right) / 2
    val midY: Float get() = (top + bottom) / 2
    /** Smaller by this much at each side; larger when it is below zero. */
    fun inset(x: Float, y: Float = x) = GraphBox(left + x, top + y, right - x, bottom - y)
    fun contains(atX: Float, atY: Float) = atX >= left && atX < right && atY >= top && atY < bottom
    fun contains(other: GraphBox) = other.left >= left && other.top >= top && other.right <= right && other.bottom <= bottom
    fun meets(other: GraphBox) = left < other.right && other.left < right && top < other.bottom && other.top < bottom
}

/** Where the graph stands on the screen: a point of the net times `k`, moved by `x` and `y`. */
data class GraphView(val k: Float, val x: Float, val y: Float) {
    fun placeX(at: Float) = at * k + x
    fun placeY(at: Float) = at * k + y
    /** What lies at a point of the screen. */
    fun sourceX(at: Float) = (at - x) / k
    fun sourceY(at: Float) = (at - y) / k
    /** Circles grow less than the distances between them. */
    val dots: Float get() = min(1.6f, sqrt(k))

    /** `part` of the way to another view, seen from a point of the screen. With 1/k the point under the finger stays where it
     *  is while the graph comes closer. */
    fun toward(to: GraphView, part: Float, midX: Float, midY: Float): GraphView {
        val now = k * (to.k / k).pow(part)
        val way = if (abs(to.k / k - 1) < 0.001f) part else (1 / k - 1 / now) / (1 / k - 1 / to.k)
        val atX = sourceX(midX) + (to.sourceX(midX) - sourceX(midX)) * way
        val atY = sourceY(midY) + (to.sourceY(midY) - sourceY(midY)) * way
        return at(now, atX, atY, midX, midY)
    }

    companion object {
        /** The view with a point of the net at a spot on the screen. */
        fun at(k: Float, pointX: Float, pointY: Float, spotX: Float, spotY: Float) = GraphView(k, spotX - pointX * k, spotY - pointY * k)
        /** All pages in what the card leaves free. */
        fun whole(net: GraphBox, width: Float, height: Float, covered: Float): GraphView {
            val side = 40f
            val wide = max(1f, width - side * 2)
            val high = max(1f, height - covered - side * 2 - 24)
            val k = min(2.2f, min(wide / max(1f, net.width), high / max(1f, net.height)))
            return at(k, net.midX, net.midY, width / 2, side + high / 2)
        }
    }
}

/** A name and where it stands, seen from its circle. */
data class GraphTag(val node: Int, val text: String, val strong: Boolean, val dx: Float, val dy: Float, val width: Float, val height: Float)

/** The page at a point of the screen, or -1. The finger means what it lies on: a name counts before the circle beside it, then
 *  the nearest circle. A finger is wide, so around both there is a little more, and in the crowd the nearest one counts. */
fun graphHit(net: GraphNet, view: GraphView, names: List<Pair<Int, GraphBox>>, x: Float, y: Float): Int {
    names.firstOrNull { it.second.contains(x, y) }?.let { return it.first }
    var best = -1
    var nearest = Float.MAX_VALUE
    for (node in net.ids.indices) {
        val dx = view.placeX(net.x[node]) - x
        val dy = view.placeY(net.y[node]) - y
        if (abs(dx) >= 60 || abs(dy) >= 60) continue
        val away = sqrt(dx * dx + dy * dy) - net.sizes[node] * view.dots
        if (away < nearest) { nearest = away; best = node }
    }
    if (nearest < 10) return best
    names.firstOrNull { it.second.inset(-4f, -6f).contains(x, y) }?.let { return it.first }
    return if (nearest < 24) best else -1
}

/** What the names of one picture depend on. `x` and `y` are the pages on the screen, `seen` those in the picture. */
class GraphNaming(
    val net: GraphNet, val view: GraphView, val x: FloatArray, val y: FloatArray, val seen: IntArray, val area: GraphBox,
    /** What is on the screen while nothing moves: no name of a page in sight is cut off at its edge. */
    val still: GraphBox?,
    val picked: Int?, val lit: BooleanArray?, val font: Float, val line: Float, val width: (String, Boolean) -> Float,
) {
    fun reach(node: Int): Float = max(0.6f, net.sizes[node] * view.dots)

    /** Names where there is room: each keeps a box of its own, below its circle or else above or beside it. What finds no place
     *  waits until one comes closer. */
    fun tags(): List<GraphTag> {
        // The most connected circles stay free of letters.
        val blocks = seen.take(250).map { val r = reach(it) + 1; GraphBox(x[it] - r, y[it] - r, x[it] + r, y[it] + r) }
        val most = max(6, (area.width * area.height / 9000).toInt())
        val used = ArrayList<GraphBox>()
        val tags = ArrayList<GraphTag>()
        fun name(node: Int, forced: Boolean) {
            val strong = node == picked || net.more[node] > 0 || net.kinds[node] == 2
            // Never wider than the screen, or it finds no place at all.
            val limit = min(font * (if (strong) 18 else 14), max(40f, (still ?: area).width - 14))
            val end = if (net.more[node] > 0) "  +${net.more[node]}" else ""
            var title = short(net.titles[node])
            // The count keeps its room, only the title gives way.
            var kept = 34
            while (end.isNotEmpty() && kept > 2 && width(title + end, strong) > limit) title = short(net.titles[node], --kept)
            val text = title + end
            val wide = min(limit, ceil(width(text, strong))) + 10
            val high = ceil(line) + 4
            val gap = reach(node) + 4
            val atX = x[node]
            val atY = y[node]
            val room = still?.takeIf { it.contains(atX, atY) }?.inset(4f, 0f) ?: area
            fun box(left: Float, top: Float) = GraphBox(left, top, left + wide, top + high)
            val places = listOf(box(atX - wide / 2, atY + gap), box(atX - wide / 2, atY - gap - high), box(atX + gap, atY - high / 2), box(atX - gap - wide, atY - high / 2))
            for (clear in if (forced) listOf(true, false) else listOf(true)) for (box in places) {
                val roomy = box.inset(-2f, -1f)
                if (!room.contains(box) || used.any { it.meets(roomy) } || clear && blocks.any { it.meets(box) }) continue
                used += box
                tags += GraphTag(node, text, strong, box.midX - atX, box.midY - atY, wide, high)
                return
            }
        }
        if (picked != null) name(picked, true)
        var tries = 0
        for (node in seen) {
            if (tags.size >= most || tries >= 200) break
            if (node == picked) continue
            if (lit != null) { if (!lit[node]) continue }
            else if (view.k < 1.15f && net.ids.size > 60 && net.near[node].isEmpty() && net.more[node] == 0) break
            tries++
            name(node, false)
        }
        return tags
    }

    companion object {
        fun short(title: String, most: Int = 34): String =
            if (title.codePointCount(0, title.length) > most) title.substring(0, title.offsetByCodePoints(0, most - 1)) + "…" else title
    }
}
