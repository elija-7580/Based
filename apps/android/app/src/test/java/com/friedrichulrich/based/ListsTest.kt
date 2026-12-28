// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.geometry.Offset
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.Undo
import com.friedrichulrich.based.ui.Echo
import com.friedrichulrich.based.ui.Entry
import com.friedrichulrich.based.ui.Fault
import com.friedrichulrich.based.ui.below
import com.friedrichulrich.based.ui.copied
import com.friedrichulrich.based.ui.eventBox
import com.friedrichulrich.based.ui.sampleOf
import com.friedrichulrich.based.ui.sliceAt
import com.friedrichulrich.based.ui.swipeEnd
import com.friedrichulrich.based.ui.taken
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ListsTest {
    @Test fun aTapNamesThePlaceItWasMeantFor() {
        val told = ArrayList<Pair<String, List<Any?>>>()
        val store = Store(CoroutineScope(Job()), Haptics(null)) { target, values, _ -> told += target to values }
        fun list(page: String, seat: String) = assertTrue(store.take("list", Reader.parseToJsonElement("""{"page":"$page","title":"","views":[],"tools":[],"sections":[],"seat":"$seat"}""")))
        list("a", "a\nboard")
        store.act(Part.list, "tool", "sort")
        assertEquals("seated" to listOf<Any?>("list", "a\nboard", "tool", "sort"), told.last())
        // Told later than it was meant, it names the place itself.
        val meant = store.lists["a"]?.seat
        list("b", "b\n")
        store.act(Part.list, "tool", "sort", seat = meant)
        assertEquals("a\nboard", told.last().second[1])
        store.act(Part.home, "tap", "x")
        assertEquals("screens" to listOf<Any?>("home", "tap", "x"), told.last())
        // What can't be read takes nothing away.
        assertFalse(store.take("list", Reader.parseToJsonElement("""{"page":1}""")))
        assertEquals("b", store.listAt)
    }

    /** B5-019: ticked off in one view, it is still there in the next. */
    @Test fun aRowLeavesOnlyItsOwnView() {
        val told = ArrayList<List<Any?>>()
        val store = Store(CoroutineScope(Job()), Haptics(null)) { _, values, _ -> told += values }
        fun list(page: String, view: String) = assertTrue(store.take("list", Reader.parseToJsonElement("""{"page":"$page","title":"","views":[],"tools":[],"sections":[{"id":"","rows":[{"id":"r","title":"R"}]}],"seat":"$page\n$view"}""")))
        val done = RowAction("done", "Complete", leaves = true)
        fun rows(page: String) = store.lists[page]!!.sections[0].rows.let { store.rows(it, "list:$page").size }
        list("a", "open"); val row = store.lists["a"]!!.sections[0].rows[0]
        store.run(done, row, Part.list); assertEquals(0, rows("a")); store.run(done, row, Part.list); assertEquals(1, told.size)
        // The same view with an older state does not bring it back, another list has it.
        list("a", "open"); assertEquals(0, rows("a"))
        list("b", "all"); assertEquals(1, rows("b")); store.run(done, row, Part.list); assertEquals(2, told.size)
        list("a", "all"); assertEquals(1, rows("a"))
    }

    /** B5-004: the tap says which change it means. */
    @Test fun undoNamesItsChange() {
        val told = ArrayList<List<Any?>>()
        val store = Store(CoroutineScope(Job()), Haptics(null)) { _, values, _ -> told += values }
        store.undo(Undo("Completed", "Undo", 7), "p\nv"); assertEquals(listOf<Any?>("list", "p\nv", "note", 7), told.last())
        // An older workspace sends no number.
        store.undo(Undo("Completed", "Undo"), "p\nv"); assertEquals(listOf<Any?>("list", "p\nv", "note"), told.last())
    }

    @Test fun aPictureNobodyWantsAnyMoreEnds() {
        var reads = 0
        val slow = object : java.io.InputStream() { override fun read() = 1; override fun read(b: ByteArray, off: Int, len: Int): Int { reads++; return 1 } }
        assertNull(taken(slow) { reads < 3 }); assertEquals(3, reads)
        assertEquals(10, taken(ByteArrayInputStream(ByteArray(10))) { true }!!.size)
    }

    @Test fun aSearchFieldKeepsItsWordsUntilThereAreNews() {
        val echo = Echo()
        assertTrue(echo.tells("a", "")); assertTrue(echo.tells("ab", "")); assertFalse(echo.tells("ab", ""))
        // The answer to the first letter must not take the second one away.
        assertEquals("ab", echo.hears("a", "ab")); assertEquals("ab", echo.hears("ab", "ab"))
        // Cleared elsewhere.
        assertEquals("", echo.hears("", "ab"))
    }

    @Test fun twoMenusOfOneNameStayApart() {
        val entries = listOf(Entry("Status", choices = listOf(Entry("Open"))), Entry("Status", choices = listOf(Entry("Paid"))))
        assertEquals("Paid", entries.below(listOf(1 to "Status"))?.choices?.first()?.label)
        assertNull(entries.below(emptyList())); assertNull(entries.below(listOf(1 to "Owner"))); assertNull(entries.below(listOf(5 to "Status")))
    }

    @Test fun closingARowDoesNotRunItsAction() {
        // One or two actions: a little more than half of the row, as ever.
        assertEquals(198f, swipeEnd(360f, 80f, 1), 0.01f)
        // Three stand open at 240 of 320.
        assertTrue(swipeEnd(320f, 80f, 3) > 240f); assertTrue(swipeEnd(320f, 80f, 3) < 320f)
    }

    @Test fun theFingerFindsAnEventWhereItIsDrawn() {
        // Five minutes at half the size: 22 dp high all the same, so more than 24 minutes.
        val short = eventBox(listOf(600, 605, 0, 1), 30f, 300f)
        assertEquals(300f, short.top, 0.01f); assertTrue(short.contains(Offset(100f, 320f))); assertFalse(short.contains(Offset(100f, 323f)))
        // At three times the size those 22 dp are only seven minutes.
        assertFalse(eventBox(listOf(600, 605, 0, 1), 180f, 300f).contains(Offset(100f, 1830f)))
        val second = eventBox(listOf(600, 660, 1, 2), 60f, 300f)
        assertFalse(second.contains(Offset(149f, 620f))); assertTrue(second.contains(Offset(152f, 620f))); assertFalse(second.contains(Offset(305f, 620f)))
    }

    @Test fun aRingHasAHoleAndNothingIsNotThere() {
        val parts = listOf(0.0, 2.0, 3.0)
        assertEquals(1, sliceAt(0.0, -9.0, 10.0, parts, 5.8)); assertNull(sliceAt(0.0, -1.0, 10.0, parts, 5.8))
    }

    @Test fun largeFilesAndPicturesHaveAnEnd() {
        assertEquals(1, sampleOf(8064, 6048)); assertEquals(2, sampleOf(12000, 9000)); assertEquals(4, sampleOf(24000, 18000))
        val out = ByteArrayOutputStream()
        copied(ByteArrayInputStream(ByteArray(10)), out, "a", 10); assertEquals(10, out.size())
        assertThrows(Fault::class.java) { copied(ByteArrayInputStream(ByteArray(11)), ByteArrayOutputStream(), "a", 10) }
    }
}
