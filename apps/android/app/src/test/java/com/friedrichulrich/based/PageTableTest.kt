// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.PageTablePatch
import com.friedrichulrich.based.model.PageTableRow
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.model.ThingErrand
import com.friedrichulrich.based.ui.FrameWords
import com.friedrichulrich.based.ui.atEnd
import com.friedrichulrich.based.ui.clockWords
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tables and cards between the lines of a page. */
class PageTableTest {
    private fun row(id: String?, vararg words: String) = PageTableRow(id, words.map { listOf(PageLine.Run(it)) })
    private fun patch(at: Int, gone: Int, vararg rows: PageTableRow, first: Boolean = false, cols: Int = 2) = PageTablePatch("t", if (first) true else null, cols, headerRow = true, colors = listOf(null, "blue"), at = at, gone = gone, rows = rows.toList())
    private fun sheet() = TableSheet("t").apply { assertTrue(take(patch(0, 0, row("a", "Room", "Size"), row("b", "Hall", "8"), row("c", "Bath", "5"), first = true))) }

    @Test fun rowsComeAndGo() {
        val sheet = sheet()
        assertTrue(sheet.take(patch(1, 1, row("d", "Kitchen", "12"), row("e", "Attic"))))
        assertEquals(listOf("a", "d", "e", "c"), sheet.rows.map { it.id })
        assertEquals("Kitchen", sheet.plain(1, 0))
        // Cells missing at the end of a row are empty.
        assertEquals("", sheet.plain(2, 1))
        assertEquals("blue", sheet.color(1, 1))
        assertNull(sheet.color(1, 0))
        assertTrue(sheet.isHeader(0, 1))
        assertFalse(sheet.isHeader(1, 0))
    }

    @Test fun whatDoesNotFitChangesNothing() {
        val sheet = sheet()
        assertFalse(sheet.take(patch(2, 2)))
        assertFalse(sheet.take(patch(-1, 0)))
        assertFalse(sheet.take(patch(1, 0, row("x", "X"), first = true)))
        assertEquals(3, sheet.rows.size)
        val doc = PageDoc("p")
        val line = PageLine("t", "thing", 0, thing = PageLine.Thing("Table", table = true))
        assertTrue(doc.take(PagePatch("p", "f", 1, 0, true, 0, 0, listOf(line), tables = listOf(patch(0, 0, row("a", "Room"), first = true)))))
        assertFalse(doc.take(PagePatch("p", "f", 2, 0, null, 0, 1, emptyList(), tables = listOf(patch(5, 0, row("b", "Hall"))))))
        assertEquals(1, doc.lines.size)
    }

    @Test fun theLastStateOfAnAppWaitsForRoom() {
        val sent = ArrayList<String>()
        val taken = ArrayDeque<() -> Unit>()
        val words = FrameWords(2) { text, done -> sent += text; taken += done }
        val state = { n: Int -> """{"ticket":"t","raw":"$n"}""" }
        words.take("{\"basedPreview\":1}"); words.take(state(1))
        // Full: reports are dropped, of the states only the last one counts.
        words.take(state(2)); words.take("{\"basedPreview\":2}"); words.take(state(3))
        assertEquals(2, sent.size)
        taken.removeFirst()()
        assertEquals(listOf("{\"basedPreview\":1}", state(1), state(3)), sent)
        taken.removeFirst()(); taken.removeFirst()()
        assertEquals(3, sent.size)
        words.take(state(4))
        assertEquals(state(4), sent.last())
    }

    @Test fun aShortFilmGoesOnWhereItStands() {
        assertFalse(atEnd(0.2, 0.4)); assertTrue(atEnd(0.4, 0.4)); assertTrue(atEnd(59.99, 60.0)); assertFalse(atEnd(59.0, 60.0))
        // One that doesn't say how long it is never seems to be over.
        assertFalse(atEnd(3.0, 0.0))
    }

    @Test fun aCellIsFoundAgain() {
        val sheet = sheet()
        val bath = sheet.spot(2, 1)
        sheet.take(patch(1, 0, row("d", "Kitchen", "12")))
        assertEquals(3, sheet.find(bath))
        sheet.take(patch(3, 1))
        assertNull(sheet.find(bath))
        // Without a name a row only counts by its number, and only while there are as many.
        val old = TableSheet("t").apply { take(patch(0, 0, row(null, "a"), row(null, "b"), first = true)) }
        val second = old.spot(1, 0)
        assertEquals(1, old.find(second))
        old.take(patch(0, 0, row(null, "c")))
        assertNull(old.find(second))
        // Another column may have come before it.
        val hall = sheet.spot(1, 0)
        sheet.take(patch(0, 0, cols = 3))
        assertNull(sheet.find(hall))
    }

    @Test fun columnsShareTheRoom() {
        // Narrow words: at least 88 each, what is left goes to all.
        assertArrayEquals(intArrayOf(150, 150), TablePlan.widths(intArrayOf(40, 60), null, 300, 1f, 1f))
        // Too much for the screen: long columns stop at 240 or four fifths of it, and the table rolls.
        assertArrayEquals(intArrayOf(240, 100, 240), TablePlan.widths(intArrayOf(900, 100, 400), null, 340, 1f, 1f))
        assertArrayEquals(intArrayOf(240, 100), TablePlan.widths(intArrayOf(900, 100), null, 300, 1f, 1f))
        // Set by hand.
        assertArrayEquals(intArrayOf(128, 960), TablePlan.widths(intArrayOf(10, 10), listOf(20.0, 700.0), 300, 2f, 1f))
        // Below a finger nothing shrinks.
        assertArrayEquals(intArrayOf(200, 100), TablePlan.widths(intArrayOf(90, 100), null, 200, 1f, 1f, intArrayOf(200, 90)))
        // Not a pixel is lost.
        assertEquals(301, TablePlan.widths(intArrayOf(1, 1, 1), null, 301, 1f, 1f).sum())
    }

    @Test fun onlyWhatIsSeen() {
        val plan = TablePlan(TablePlan.edges(intArrayOf(100, 100, 100)), TablePlan.edges(intArrayOf(50, 50, 50, 50)))
        assertEquals(300, plan.width)
        assertEquals(1..2, plan.rows(50, 101))
        assertEquals(0..3, plan.rows(-500, 5000))
        assertTrue(plan.rows(200, 400).isEmpty())
        assertEquals(0..0, plan.cols(-20, 100))
        assertTrue(TablePlan(intArrayOf(0), intArrayOf(0)).rows(0, 10).isEmpty())
    }

    @Test fun clocks() {
        assertEquals("0:00", clockWords(-3.0))
        assertEquals("1:15", clockWords(74.96))
        assertEquals("1:01:15", clockWords(3675.0))
    }

    @Test fun whatTheWorkspaceSaysIsRead() {
        val line = Reader.decodeFromString<PageLine>("""{"id":"m","kind":"thing","depth":0,"thing":{"title":"Weekly","card":{"look":"later","new":1,"size":[12.5,8],"meeting":{"clock":{"since":1700000000000},"tabs":[{"id":"notes","label":"Notes"}],"notes":[{"text":"","action":{"id":"write","label":"Write"}}]}}}}""")
        assertEquals("write", line.thing?.card?.meeting?.notes?.single()?.action?.id)
        assertEquals("audio", Reader.decodeFromString<ThingErrand>("""{"show":"audio","url":"https://example.com/a.mp3"}""").show)
        val table = Reader.decodeFromString<PageTablePatch>("""{"id":"t","first":true,"cols":2,"colors":[null,"redBackground"],"at":0,"gone":0,"rows":[{"cells":[[{"t":"a","m":"b"}],[]],"colors":[null,"blue"]}]}""")
        assertEquals("blue", TableSheet("t").apply { take(table) }.color(0, 1))
    }

    @Test fun aCellLeftBeforeANewBeginningIsSaidAgain() {
        val sheet = sheet()
        sheet.keep("9", 1, 1, 1); sheet.keep("10", 1, 1, 2); sheet.keep("5", 2, 1, 3)
        // The same rows come again, one more in front, and nobody heard of the ten.
        assertTrue(sheet.take(patch(0, 0, row("n", "New", ""), row("a", "Room", "Size"), row("b", "Hall", "8"), row("c", "Bath", "5"), first = true)))
        assertEquals(listOf(2 to "10"), sheet.owed().map { it.first.row to it.second })
        assertTrue(sheet.owed().isEmpty())
    }
}
