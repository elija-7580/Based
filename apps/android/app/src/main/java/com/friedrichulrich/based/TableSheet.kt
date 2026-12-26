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
        cols = maxOf(1, patch.cols)
        headerRow = patch.headerRow == true
        headerColumn = patch.headerColumn == true
        fixed = patch.widths
        tints = patch.colors.orEmpty()
        version++
        return true
    }

    fun isHeader(row: Int, col: Int) = headerRow && row == 0 || headerColumn && col == 0
    fun color(row: Int, col: Int): String? = rows.getOrNull(row)?.colors?.getOrNull(col) ?: tints.getOrNull(col)
    fun runs(row: Int, col: Int): List<PageLine.Run> = rows.getOrNull(row)?.cells?.getOrNull(col).orEmpty()
    fun plain(row: Int, col: Int): String = runs(row, col).joinToString("") { it.t }
    fun has(row: Int, col: Int) = row in rows.indices && col in 0 until cols

    /** Where a cell is now, or null when it is gone. Rows of old tables have no name: they only count as long as none came or went, also not one for the other. */
    fun find(spot: TableSpot): Int? {
        if (spot.cols != cols) return null
        val row = if (spot.rid != null) rows.indexOfFirst { it.id == spot.rid } else if (spot.count == rows.size && steady) spot.row else -1
        return row.takeIf { it in rows.indices }
    }
    fun spot(row: Int, col: Int) = TableSpot(id, row, col, rows.getOrNull(row)?.id, cols, rows.size)

    companion object {
        fun fits(patch: PageTablePatch, count: Int) = patch.at >= 0 && patch.gone >= 0 && patch.at + patch.gone <= if (patch.first == true) 0 else count
    }
}

/** A cell, in a table that had so many columns and rows. */
data class TableSpot(val id: String, val row: Int, val col: Int, val rid: String?, val cols: Int, val count: Int)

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
