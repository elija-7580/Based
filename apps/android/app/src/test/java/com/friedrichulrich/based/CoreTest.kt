// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PageTablePatch
import com.friedrichulrich.based.model.PageTableRow
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** What the shell keeps, names and finds again. */
class CoreTest {
    @get:Rule val folder = TemporaryFolder()

    private fun row(id: String?, words: String) = PageTableRow(id, listOf(listOf(PageLine.Run(words))))
    private fun patch(at: Int, gone: Int, vararg rows: PageTableRow, first: Boolean? = null) = PageTablePatch("t", first, 1, at = at, gone = gone, rows = rows.toList())
    private fun old() = TableSheet("t").apply { assertTrue(take(patch(0, 0, row(null, "a"), row(null, "b"), row(null, "c"), first = true))) }

    @Test fun aRowWithoutNameIsNotTakenForAnother() {
        // The first letter written into an old table gives all of its rows a name.
        val own = old()
        val written = own.spot(1, 0)
        assertEquals(1, own.find(written))
        own.take(patch(0, 3, row("1", "a"), row("2", "b!"), row("3", "c")))
        assertEquals(1, own.find(written))
        // Another device took the first row away and added one at the end: as many rows, but others.
        val other = old()
        val meant = other.spot(1, 0)
        other.take(patch(0, 3, row("1", "b"), row("2", "c"), row("3", "d")))
        assertNull(other.find(meant))
        // From then on their names count.
        val named = other.spot(1, 0)
        other.take(patch(0, 1))
        assertEquals(0, other.find(named))
    }

    @Test fun aLongNameKeepsItsEnding() {
        assertEquals("a".repeat(116) + ".pdf", Routes.fileName("a".repeat(500) + ".pdf"))
        for (letter in listOf("字", "😀", "é")) {
            val name = Routes.fileName(letter.repeat(200) + ".pdf")
            assertTrue(name.endsWith("$letter.pdf"))
            assertTrue(name.toByteArray().size <= 204)
        }
    }

    @Test fun aPortIsNoScheme() {
        assertEquals("https://example.org:8443", wholeLink("example.org:8443"))
        assertEquals("https://localhost:3000/a?b=1", wholeLink("localhost:3000/a?b=1"))
        assertEquals("tel:12345", wholeLink("tel:12345"))
        assertEquals("https://example.org:8443", wholeLink("https://example.org:8443"))
    }

    @Test fun aShareThatWasEndedLeavesNoFiles() {
        val home = File(folder.root, "captures")
        val queue = CaptureQueue(home)
        val lost = File(home, ".lost").apply { mkdirs(); File(this, "x.bin").writeText("x"); setLastModified(System.currentTimeMillis() - 7_200_000) }
        val busy = File(home, ".busy").apply { mkdirs() }
        queue.Batch().close()
        assertEquals(listOf(false, true), listOf(lost.exists(), busy.exists()))
    }
}
