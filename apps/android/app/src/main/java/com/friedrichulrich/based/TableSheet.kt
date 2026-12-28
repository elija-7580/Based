// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PageTablePatch
import com.friedrichulrich.based.model.PageTableRow
import kotlin.math.ceil

/** A table of a page as the workspace last described it. In the text it is one character; ui/PageTable.kt draws it over the room of that. */
@Stable
class TableSheet(val id: String) {
    var cols = 1; private set
    var rows: List<PageTableRow> = emptyList(); private set
    var headerRow = false; private set
    var headerColumn = false; private set
    /** Widths somebody has set. Without them each column follows its words. */
    var fixed: List<Double>? = null; private set
    private var tints: List<String?> = emptyList()
    /** Rows without a name still stand where they stood. */
    private var steady = true
    /** A cell that was left before the workspace had answered edit `seq`. Until then it says what was typed there. `was`: what the
     *  workspace said in its row then, `own`: all that was sent from here for this cell, letter by letter. */
    private class Late(val rid: String?, val row: Int, val col: Int, val text: String, val seq: Int, val cols: Int, val count: Int, val was: List<String>, val own: Set<String>)
    private var late = emptyList<Late>()
    /** Those the table lost with a new beginning. */
    private var left = emptyList<Late>()
    /** What was typed in cells that were left, and is not what they say after a new beginning. Each once. Where somebody else has
     *  written meanwhile, both stay. */
    fun owed(): List<Pair<TableSpot, String>> {
        val cells = left.filter { it.cols == cols }.groupBy { (it.rid ?: it.row) to it.col }
        left = emptyList()
        fun own(all: List<Late>) = all.flatMapTo(HashSet()) { it.own + it.text + it.was[it.col] }
        return cells.values.mapNotNull { all ->
            val one = all.last()
            val row = if (one.rid != null) rows.indexOfFirst { it.id == one.rid } else like(one, List(cols) { col -> own(cells[one.row to col].orEmpty()) + one.was[col] })
            if (!has(row, one.col)) return@mapNotNull null
            val now = said(row, one.col)
            val words = if (now in own(all)) one.text else merged(all.first().was[one.col], one.text, now)
            if (words == now) null else spot(row, one.col) to words
        }
    }
    /** A row without a name is known by its words. `own`: what each of its cells may say. */
    private fun like(one: Late, own: List<Set<String>>): Int {
        val beside = rows.indices.filter { row -> own.indices.all { it == one.col || said(row, it) in own[it] } }
        val same = one.row.takeIf { it in beside && one.count == rows.size }
        val whole = beside.filter { said(it, one.col) in own[one.col] }
        return same?.takeIf { it in whole } ?: whole.singleOrNull() ?: same ?: -1
    }
    /** What the workspace says in a cell, without what is still on its way to it. */
    fun said(row: Int, col: Int): String = runs(row, col).joinToString("") { it.t }
    /** What was sent from here for this cell and has no answer. */
    fun sent(row: Int, col: Int): Set<String> { val rid = rows.getOrNull(row)?.id; return late.filter { it.of(rid, row, col) }.flatMapTo(HashSet()) { it.own + it.text } }
    private fun Late.of(rid: String?, row: Int, col: Int) = this.col == col && if (this.rid == null || rid == null) this.row == row else this.rid == rid
    /** Changes with everything that can be seen. */
    var version by mutableIntStateOf(0); private set

    /** False when it doesn't fit to what is here. Then nothing has changed. */
    fun take(patch: PageTablePatch): Boolean {
        if (!fits(patch, rows.size)) return false
        val old = if (patch.first == true) emptyList() else rows
        val before = rows
        rows = old.subList(0, patch.at) + patch.rows + old.subList(patch.at + patch.gone, old.size)
        // What is written in a cell changes one row. When more say something else, one went and another came in one step.
        steady = before.isEmpty() || before.size == rows.size && before.indices.count { before[it].cells != rows[it].cells } < 2
        val same = maxOf(1, patch.cols) == cols
        if (patch.first == true || !same) { if (patch.first == true) left = left + late; late = emptyList() }
        cols = maxOf(1, patch.cols)
        headerRow = patch.headerRow == true
        headerColumn = patch.headerColumn == true
        fixed = patch.widths
        tints = patch.colors.orEmpty()
        version++
        return true
    }

    /** What was typed in a cell that is left now, while edit `seq` is still on its way. */
    fun keep(text: String, row: Int, col: Int, seq: Int, own: Set<String> = emptySet()) { if (has(row, col)) { late = late + Late(rows[row].id, row, col, text, seq, cols, rows.size, List(cols) { said(row, it) }, own.toSet()); version++ } }
    /** The workspace has answered up to `seq`: from here on counts what it says. True when that concerns a cell of this table. */
    fun heard(seq: Int): Boolean {
        if (late.none { it.seq <= seq }) return false
        late = late.filter { it.seq > seq }
        version++
        return true
    }
    /** What was typed in this cell, as long as the workspace hasn't answered. */
    fun typed(row: Int, col: Int): String? {
        if (late.isEmpty()) return null
        val rid = rows.getOrNull(row)?.id
        return late.lastOrNull { it.of(rid, row, col) }?.text
    }
    fun typed(row: Int) = late.isNotEmpty() && (0 until cols).any { typed(row, it) != null }

    fun isHeader(row: Int, col: Int) = headerRow && row == 0 || headerColumn && col == 0
    fun color(row: Int, col: Int): String? = rows.getOrNull(row)?.colors?.getOrNull(col) ?: tints.getOrNull(col)
    fun runs(row: Int, col: Int): List<PageLine.Run> = rows.getOrNull(row)?.cells?.getOrNull(col).orEmpty()
    fun plain(row: Int, col: Int): String = typed(row, col) ?: said(row, col)
    fun has(row: Int, col: Int) = row in rows.indices && col in 0 until cols

    /** Where a cell is now, or null when it is gone. Rows of old tables have no name: they only count as long as none came or went, also not one for the other. */
    fun find(spot: TableSpot): Int? {
        if (spot.cols != cols) return null
        val row = if (spot.rid != null) rows.indexOfFirst { it.id == spot.rid } else if (spot.count == rows.size && steady) spot.row else -1
        return row.takeIf { it in rows.indices }
    }
    /** The same after a command of ours. Without a name its row must also say what it said: `own` is what this cell may say by now. */
    fun meet(spot: TableSpot, own: Set<String>): Int? = find(spot) ?: spot.row.takeIf { row ->
        spot.rid == null && spot.cols == cols && row in rows.indices && spot.was != null && spot.was.size == cols && spot.was.indices.all { plain(row, it) == spot.was[it] || it == spot.col && said(row, it) in own }
    }
    fun spot(row: Int, col: Int): TableSpot {
        val at = rows.getOrNull(row)
        return TableSpot(id, row, col, at?.id, cols, rows.size, if (at == null || at.id != null) null else List(cols) { plain(row, it) })
    }

    companion object {
        fun fits(patch: PageTablePatch, held: Int): Boolean {
            val count = if (patch.first == true) 0 else held
            return patch.at >= 0 && patch.gone >= 0 && patch.at <= count && patch.gone <= count - patch.at
        }
    }
}

/** A cell, in a table that had so many columns and rows. Of a row without a name, `was` holds the words of its cells as the workspace has
 *  them from us: by them it is found again. */
data class TableSpot(val id: String, val row: Int, val col: Int, val rid: String?, val cols: Int, val count: Int, val was: List<String>? = null) {
    /** Its cell says this now, and the workspace knows it before it hears the next. */
    fun says(text: String) = if (was == null || col !in was.indices) this else copy(was = was.mapIndexed { at, it -> if (at == col) text else it })
    /** Says which cell was meant when the hand was there, not which one stands in its place by now. */
    fun about(vararg more: Pair<String, Any?>): Array<Pair<String, Any?>> {
        val made = arrayListOf<Pair<String, Any?>>("id" to id, "row" to row, "col" to col, "cols" to cols)
        if (rid != null) made += "rid" to rid else if (was != null) { made += "was" to was; made += "rows" to count }
        made += more
        return made.toTypedArray()
    }
}

/** What was asked of a table in this cell, with edit `seq`. */
class TableMove(val id: String, val what: String, val row: Int, val col: Int, val seq: Int) {
    companion object { val ALL = setOf("row", "column", "deleteRow", "deleteColumn") }
}
/** Where a cell stands once the workspace has done that. Null when it is gone then. */
fun TableSpot.after(move: TableMove): TableSpot? = when (move.what) {
    "row" -> copy(row = if (row > move.row) row + 1 else row, count = count + 1)
    "deleteRow" -> if (row == move.row) null else copy(row = if (row > move.row) row - 1 else row, count = count - 1)
    "column" -> copy(col = if (col > move.col) col + 1 else col, cols = cols + 1, was = was?.let { it.take(move.col + 1) + "" + it.drop(move.col + 1) })
    "deleteColumn" -> if (col == move.col) null else copy(col = if (col > move.col) col - 1 else col, cols = cols - 1, was = was?.filterIndexed { at, _ -> at != move.col })
    else -> this
}

/** `was` became `mine` here and `now` elsewhere: one text with both changes. If they are in the same place, both texts stand in it, one below the other. */
fun merged(was: String, mine: String, now: String): String {
    if (mine == was || mine == now) return now
    if (now == was) return mine
    val (head, tail) = apart(was, mine)
    val (first, rest) = apart(was, now)
    val words = mine.substring(head, mine.length - tail)
    return if (was.length - tail <= first) now.replaceRange(head, was.length - tail, words)
    else if (was.length - rest <= head) now.replaceRange(head + now.length - was.length, now.length - tail, words)
    else if (mine.isEmpty()) now else now + "\n" + mine
}

/** Where the cells of a table lie, in pixels. `lefts` and `tops` hold where each column and row begins, and at their end the size of all. */
class TablePlan(val lefts: IntArray, val tops: IntArray) {
    val width get() = lefts.last()
    val height get() = tops.last()

    /** Columns between two widths, and rows between two heights. */
    fun cols(from: Int, to: Int) = span(lefts, from, to)
    fun rows(from: Int, to: Int) = span(tops, from, to)

    companion object {
        fun span(edges: IntArray, from: Int, to: Int): IntRange {
            val count = edges.size - 1
            if (count <= 0 || to <= from) return IntRange.EMPTY
            var low = 0
            var high = count
            while (low < high) {
                val middle = (low + high) / 2
                if (edges[middle + 1] > from) high = middle else low = middle + 1
            }
            var end = low
            while (end < count && edges[end] < to) end++
            return low until end
        }

        fun edges(sizes: IntArray): IntArray = IntArray(sizes.size + 1).also { for (at in sizes.indices) it[at + 1] = it[at] + sizes[at] }

        /**
         * Columns as wide as their words, within reason for a phone; if there is room left, they share it. `natural` holds the
         * widest cell of each with its air, `dp` is one of them in pixels, `scale` how much larger the letters are. With `old`,
         * the widths until now, somebody writes: a column may grow then, but not shrink below their finger.
         */
        fun widths(natural: IntArray, fixed: List<Double>?, room: Int, dp: Float, scale: Float, old: IntArray? = null): IntArray {
            if (fixed != null && fixed.size == natural.size) return IntArray(natural.size) { (fixed[it].coerceIn(64.0, 480.0) * dp).toInt() }
            val least = 88 * scale * dp
            val most = maxOf(least, minOf(240 * scale * dp, room * 0.8f))
            val made = IntArray(natural.size) { ceil(natural[it].toFloat().coerceIn(least, most)).toInt() }
            if (old != null && old.size == made.size) for (at in made.indices) made[at] = maxOf(made[at], old[at])
            val left = room - made.sum()
            if (left > 0) for (at in made.indices) made[at] += left / made.size + if (at < left % made.size) 1 else 0
            return made
        }
    }
}
