// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.PageTablePatch
import com.friedrichulrich.based.model.PageTableRow
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.model.ThingErrand
import com.friedrichulrich.based.ui.carried
import com.friedrichulrich.based.ui.moved
import com.friedrichulrich.based.ui.way
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Nothing typed is lost while the workspace changes the same page. */
class PageSyncTest {
    private fun line(id: String, text: String) = PageLine(id, "text", 0, listOf(PageLine.Run(text)))
    private fun patch(rev: Int, at: Int, gone: Int, vararg lines: PageLine, ack: Int = 0, first: Boolean? = null, feed: String = "a", tables: List<PageTablePatch>? = null, caret: PagePatch.Caret? = null) =
        PagePatch("p", feed, rev, ack, first, at, gone, lines.toList(), caret, tables = tables)
    private fun row(id: String?, vararg words: String) = PageTableRow(id, words.map { listOf(PageLine.Run(it)) })
    private fun table(at: Int, gone: Int, vararg rows: PageTableRow, first: Boolean? = null, cols: Int = 2) = PageTablePatch("t", first, cols, at = at, gone = gone, rows = rows.toList())

    @Test fun whatTheWorkspaceNeverHeardIsFound() {
        // Typed at the end, the workspace came back without it, and with a line from elsewhere in front.
        assertEquals(Again(3, 3, " more"), missing("One\n", "One more\n", "One\n"))
        // It has kept the first letters.
        assertEquals(Again(3, 5, " more"), missing("One\n", "One more\n", "One m\n"))
        // Taken away.
        assertEquals(Again(3, 8, ""), missing("One more\n", "One\n", "One more\n"))
        // Nothing is missing, nothing was typed, or something else stands there by now.
        assertNull(missing("One\n", "One more\n", "One more\n"))
        assertNull(missing("One\n", "One\n", "One\nTwo\n"))
        assertNull(missing("One\n", "One more\n", "One less\n"))
        assertNull(missing("One\nTwo\n", "One\nTwo!\n", "\n"))
        // An emoji stays whole.
        assertEquals(Again(0, 2, "\uD83D\uDE01"), missing("\uD83D\uDE00\n", "\uD83D\uDE01\n", "\uD83D\uDE00\n"))
    }

    @Test fun theKeyboardGoesOnUnlessItsWordChanges() {
        // The word lies at 10 to 14. A change in front of or behind it leaves the keyboard alone, also one right beside it.
        assertFalse(reaches(0, 3, 10, 14))
        assertFalse(reaches(8, 10, 10, 14))
        assertFalse(reaches(14, 14, 10, 14))
        assertFalse(reaches(14, 20, 10, 14))
        assertTrue(reaches(9, 11, 10, 14))
        assertTrue(reaches(12, 12, 10, 14))
        assertTrue(reaches(0, 40, 10, 14))
        // No word is being written.
        assertFalse(reaches(0, 40, -1, -1))
    }

    @Test fun aNewBeginningKnowsWhatWasUnheard() {
        val doc = PageDoc("p")
        assertTrue(doc.take(patch(7, 0, 0, line("1", "One"), first = true)))
        doc.shown()
        assertFalse(doc.unheard)
        // Everything was answered: a new beginning is nothing special.
        assertTrue(doc.take(patch(1, 0, 0, line("1", "One"), first = true, feed = "b")))
        assertFalse(doc.unheard)
        doc.next()
        assertTrue(doc.take(patch(1, 0, 0, line("1", "One"), first = true, feed = "c")))
        assertTrue(doc.unheard)
        assertTrue(doc.settled)
        doc.shown()
        assertFalse(doc.unheard)
    }

    @Test fun aStateThatIsMissingIsNoticed() {
        val doc = PageDoc("p")
        assertTrue(doc.take(patch(1, 0, 0, line("1", "One"), line("2", "Two"), first = true, caret = PagePatch.Caret(1, 1))))
        assertFalse(doc.take(patch(3, 0, 1)))
        assertFalse(doc.take(patch(2, 1, Int.MAX_VALUE)))
        // What can't be begun with leaves everything as it was.
        assertFalse(doc.take(patch(1, 1, 0, first = true, feed = "b")))
        assertEquals("a", doc.feed)
        assertEquals(2, doc.lines.size)
        // The caret is said once.
        assertEquals(1, doc.caret?.from)
        doc.shown()
        assertNull(doc.caret)
        assertTrue(doc.take(patch(2, 0, 1)))
        assertEquals(1, doc.lines.size)
    }

    @Test fun aCellThatWasLeftSaysWhatWasTyped() {
        val doc = PageDoc("p")
        val thing = PageLine("t", "thing", 0, thing = PageLine.Thing("Table", table = true))
        assertTrue(doc.take(patch(1, 0, 0, thing, first = true, tables = listOf(table(0, 0, row("a", "Room", "Size"), row("b", "Hall", "8"), first = true)))))
        val told = ArrayList<List<String>>()
        doc.tablesChanged = { ids, _ -> told += ids }
        val sheet = doc.tables.getValue("t")
        sheet.keep("Halls", 1, 0, doc.next())
        assertEquals("Halls", sheet.plain(1, 0))
        assertTrue(sheet.typed(1))
        assertFalse(sheet.typed(0))
        // A row above it: the words move along.
        assertTrue(doc.take(patch(2, 0, 0, tables = listOf(table(1, 0, row("c", "Bath", "5"))))))
        assertEquals("Bath", sheet.plain(1, 0))
        assertEquals("Halls", sheet.plain(2, 0))
        // With the answer counts what the workspace says, also if it says nothing new.
        assertTrue(doc.take(patch(3, 0, 0, ack = 1)))
        assertEquals("Hall", sheet.plain(2, 0))
        assertEquals(listOf(listOf("t"), listOf("t")), told)
    }

    @Test fun aRowWithoutANameIsMeantByItsWords() {
        val old = TableSheet("t").apply { assertTrue(take(table(0, 0, row(null, "a", "b"), row(null, "c"), first = true))) }
        val spot = old.spot(1, 1)
        assertEquals(listOf("c", ""), spot.was)
        assertArrayEquals(arrayOf<Pair<String, Any?>>("id" to "t", "row" to 1, "col" to 1, "cols" to 2, "was" to listOf("c", "x"), "rows" to 2, "op" to "cell"), spot.says("x").about("op" to "cell"))
        // A name is enough.
        val new = TableSheet("t").apply { take(table(0, 0, row("r", "a", "b"), first = true)) }
        assertArrayEquals(arrayOf<Pair<String, Any?>>("id" to "t", "row" to 0, "col" to 0, "cols" to 2, "rid" to "r"), new.spot(0, 0).says("x").about())
    }

    @Test fun aKeyForTheOldWordsReachesTheNewOnes() {
        // The cell became "Big hall" elsewhere while the field still showed "hall".
        assertEquals(TextFieldValue("Big halls", TextRange(9)), carried("hall", TextFieldValue("halls", TextRange(5)), "Big hall"))
        // Both changed the same place.
        assertNull(carried("hall", TextFieldValue("hill", TextRange(4)), "hole"))
        // Tab, and the next letter comes before the next cell stands there.
        assertEquals(TextFieldValue("8x", TextRange(2)), moved("Hall", TextFieldValue("Hallx", TextRange(5)), TextFieldValue("8", TextRange(1))))
    }

    @Test fun arrowsLeadOutAtTheEdge() {
        val words = TextFieldValue("ab", TextRange(0))
        assertEquals("left", way(Key.DirectionLeft, words, null))
        assertNull(way(Key.DirectionRight, words, null))
        assertEquals("right", way(Key.DirectionRight, words.copy(selection = TextRange(2)), null))
        assertNull(way(Key.DirectionLeft, words.copy(selection = TextRange(0, 1)), null))
        assertNull(way(Key.DirectionDown, words, null))
    }

    @Test fun anErrandNamesItsFile() = assertEquals("asset1", Reader.decodeFromString<ThingErrand>("""{"show":"audio","source":"asset1"}""").source)
}
