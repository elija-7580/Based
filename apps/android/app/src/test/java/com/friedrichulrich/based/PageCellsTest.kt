// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.friedrichulrich.based.model.PageCell
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.PageTablePatch
import com.friedrichulrich.based.model.PageTableRow
import com.friedrichulrich.based.ui.PageTables
import com.friedrichulrich.based.ui.Palette
import com.friedrichulrich.based.ui.TableText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Writing in the cells of a table while the workspace answers late, changes something itself or is loaded again. */
class PageCellsTest {
    private val doc = PageDoc("p")
    private val sent = ArrayList<Map<String, Any?>>()
    private val text = object : TableText {
        override val readOnly = false
        override var writing = false
        override var caughtUp: () -> Unit = {}
        override fun follow(link: String) = Unit
        override fun edit(vararg edit: Pair<String, Any?>) { doc.next(); sent += edit.toMap() }
        override fun front(id: String): Int? = null
        override fun behind(id: String): Int? = null
        override fun enter(place: Int?) = Unit
    }
    private val cells = PageTables(Haptics(null), CoroutineScope(Job()), doc, text) {}
    private var feed = 0
    private var rev = 0

    private fun row(line: String): PageTableRow { val parts = line.split(":"); return PageTableRow(parts[0].ifEmpty { null }, parts[1].split("|").map { if (it.isEmpty()) emptyList() else listOf(PageLine.Run(it)) }) }
    /** The page begins (anew). A row is "name:cell|cell"; an old one has no name. */
    private fun first(vararg rows: String) {
        val table = PageTablePatch("t", true, row(rows[0]).cells.size, at = 0, gone = 0, rows = rows.map(::row))
        rev = 1
        assertTrue(doc.take(PagePatch("p", "f" + ++feed, 1, 0, true, 0, 0, listOf(PageLine("t", "thing", 0, thing = PageLine.Thing("Table", table = true))), tables = listOf(table))))
        doc.shown(); text.caughtUp()
    }
    /** The table says all of this now, after our edit number `ack`. */
    private fun says(vararg rows: String, ack: Int = doc.last, next: PageCell? = null) {
        val table = PageTablePatch("t", null, row(rows[0]).cells.size, at = 0, gone = doc.tables["t"]!!.rows.size, rows = rows.map(::row))
        assertTrue(doc.take(PagePatch("p", "f$feed", ++rev, ack, null, 0, 0, emptyList(), tables = listOf(table), cell = next)))
        doc.shown(); text.caughtUp()
    }
    /** Nothing changed in the table. */
    private fun hears(ack: Int, next: PageCell? = null) { assertTrue(doc.take(PagePatch("p", "f$feed", ++rev, ack, null, 0, 0, emptyList(), cell = next))); doc.shown(); text.caughtUp() }
    private fun type(words: String) { cells.shown(cells.value.text); cells.type(TextFieldValue(words, TextRange(words.length))) }
    private fun told() = sent.map { listOfNotNull(it["do"] ?: it["op"], it["row"], it["col"], it["text"]) }

    @Test fun aCellOnlyLookedIntoIsNeverWritten() {
        first("a:A|1", "b:B|2")
        cells.begin("t", 0, 0); type("AX")
        // Through the second one, without a letter.
        cells.begin("t", 1, 0); cells.begin("t", 1, 1)
        sent.clear()
        // Another device changed the cell while this page was loaded again.
        first("a:A|1", "b:Theirs|2")
        assertEquals(listOf(listOf("cell", 0, 0, "AX")), told())
    }

    @Test fun whatSomebodyElseWroteStaysBesideOurs() {
        first("a:A|1", "b:one two|2")
        cells.begin("t", 1, 0); type("one two three")
        cells.begin("t", 0, 0)
        sent.clear()
        first("a:A|1", "b:zero one two|2")
        assertEquals(listOf(listOf("cell", 1, 0, "zero one two three")), told())
        // The same for the one still being written.
        cells.begin("t", 0, 0); type("XY"); sent.clear()
        first("a:theirs|1", "b:B|2")
        assertEquals("theirs\nXY", cells.value.text)
        assertTrue(listOf("cell", 0, 0, "theirs\nXY") in told())
    }

    /** Astra N002: the row was new, and "Undo" takes it away with the cell being written. */
    @Test fun undoKeepsTheHandInTheTable() {
        first("a:A|1", "b:B|2", "c:|")
        cells.begin("t", 2, 1); cells.use("undo")
        says("a:A|1", "b:B|2")
        assertEquals(1 to 1, cells.at?.let { it.row to it.col }); assertEquals("2", cells.value.text)
        type("20"); assertEquals(listOf("cell", 1, 1, "20"), told().last())
        // Taken away by somebody else, nobody writes in another row.
        first("a:A|1", "b:B|2"); cells.begin("t", 1, 0); says("a:A|1"); assertNull(cells.at)
    }

    @Test fun afterDeleteRowWritingGoesOnInTheNext() {
        first("a:A|1", "b:B|2", "c:C|3")
        cells.begin("t", 1, 0)
        cells.use("close"); cells.begin("t", 1, 0)
        delete(1)
        // Typed before the answer: the cell it was typed in is on its way out.
        type("BX")
        assertEquals(1, sent.size)
        says("a:A|1", "c:C|3", next = PageCell("t", 1, 0))
        cells.wanted("t")
        assertEquals("c", cells.at?.rid)
        assertEquals(listOf("cell", 1, 0, "CX"), told().last())
    }
    private fun delete(row: Int) { val sheet = doc.tables["t"]!!; cells.options(Palette(false), sheet, row, 0).first { it.label == "Delete row" }.pick() }

    @Test fun afterAddColumnTheLettersStayInTheirCell() {
        for (names in listOf(listOf("a", "b"), listOf("", ""))) {
            first(names[0] + ":A|1", names[1] + ":B|2")
            cells.begin("t", 1, 0); sent.clear()
            cells.use("column")
            val asked = doc.last
            type("BX")
            // Said with the number of columns there will be, or the workspace takes it for another one.
            assertEquals(listOf<Any?>(3, 0, "BX"), listOf(sent.last()["cols"], sent.last()["col"], sent.last()["text"]))
            says(names[0] + ":A||1", names[1] + ":B||2", ack = asked, next = PageCell("t", 1, 1))
            cells.wanted("t")
            says(names[0] + ":A||1", names[1] + ":BX||2")
            assertEquals(1, sent.count { it["op"] == "cell" })
            assertEquals("BX", doc.tables["t"]!!.plain(1, 0))
            assertEquals("", doc.tables["t"]!!.plain(1, 1))
            assertEquals(1, cells.at?.col)
            assertEquals("", cells.value.text)
            cells.use("close")
        }
    }

    @Test fun rowsWithoutANameKeepWhatIsTyped() {
        first(":A|1", ":B|2", ":C|3")
        cells.begin("t", 0, 0); type("AX")
        delete(1)
        type("AXY")
        assertEquals(listOf("cell", 0, 0, "AXY"), told().last())
        assertEquals(2, sent.last()["rows"])
        says(":AXY|1", ":C|3")
        assertEquals("AXY", cells.value.text)
        // Of a row further down, the one that moved up.
        cells.begin("t", 1, 0); type("CX")
        delete(0)
        type("CXY")
        assertEquals(listOf("cell", 0, 0, "CXY"), told().last())
        assertEquals(1, sent.last()["rows"])
        assertEquals(listOf("CX", "3"), sent.last()["was"])
    }

    @Test fun aRowWithoutANameIsFoundByItsWordsAfterANewBeginning() {
        first(":A|1", ":B|2")
        cells.begin("t", 1, 0); type("BX"); cells.begin("t", 1, 1); type("22"); cells.begin("t", 0, 0)
        sent.clear()
        // Another device put a row in front.
        first(":N|0", ":A|1", ":B|2")
        assertEquals(setOf(listOf("cell", 2, 0, "BX"), listOf("cell", 2, 1, "22")), told().toSet())
        cells.use("close"); hears(doc.last)
        // Two that look the same: nobody knows which, and none is overwritten.
        cells.begin("t", 0, 0); type("NX"); cells.use("close"); sent.clear()
        first(":X|9", ":N|0", ":N|0")
        assertEquals(emptyList<Any>(), told())
    }

    @Test fun aLateAnswerDoesNotCallBackIntoTheTable() {
        first("a:A|1", "b:B|2")
        cells.begin("t", 0, 0)
        cells.use("column")
        val asked = doc.last
        type("AX")
        // The hand went into the text of the page.
        cells.left("t"); text.writing = true
        hears(asked, PageCell("t", 0, 1))
        assertNull(cells.want)
        hears(doc.last, PageCell("t", 0, 1))
        assertNull(cells.want)
        // A table made after that takes over.
        text.edit("op" to "text")
        hears(doc.last, PageCell("t", 0, 0))
        assertNotNull(cells.want)
    }

    @Test fun bothChangesCount() {
        assertEquals("zero one two", merged("one", "one two", "zero one"))
        assertEquals("zero one two", merged("one", "zero one", "one two"))
        assertEquals("theirs\nmine", merged("one", "mine", "theirs"))
        assertEquals("theirs", merged("one", "one", "theirs"))
        assertEquals("mine", merged("one", "mine", "one"))
        // Emptied here, rewritten there: nothing of ours is left to keep.
        assertEquals("theirs", merged("one", "", "theirs"))
    }

    @Test fun aCellStandsElsewhereAfterACommand() {
        val spot = TableSpot("t", 2, 1, null, 2, 4, listOf("C", "3"))
        fun after(what: String, row: Int, col: Int) = spot.after(TableMove("t", what, row, col, 1))
        assertEquals(spot.copy(row = 3, count = 5), after("row", 1, 0))
        assertEquals(spot.copy(count = 5), after("row", 2, 0))
        assertEquals(spot.copy(row = 1, count = 3), after("deleteRow", 0, 0))
        assertNull(after("deleteRow", 2, 0))
        assertEquals(spot.copy(col = 2, cols = 3, was = listOf("C", "", "3")), after("column", 0, 0))
        assertEquals(spot.copy(col = 0, cols = 1, was = listOf("3")), after("deleteColumn", 0, 0))
        assertNull(after("deleteColumn", 0, 1))
    }
}
