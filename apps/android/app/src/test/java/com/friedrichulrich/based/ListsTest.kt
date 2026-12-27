// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.geometry.Offset
import com.friedrichulrich.based.ui.Entry
import com.friedrichulrich.based.ui.Fault
import com.friedrichulrich.based.ui.below
import com.friedrichulrich.based.ui.copied
import com.friedrichulrich.based.ui.eventBox
import com.friedrichulrich.based.ui.sampleOf
import com.friedrichulrich.based.ui.sliceAt
import com.friedrichulrich.based.ui.swipeEnd
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ListsTest {
    @Test fun aTickIsSeenFirstAndToldBeforeWhatComesNext() = runBlocking {
        val told = ArrayList<String>()
        val ticks = Ticks(this, 60)
        // As the store does it: whatever goes to the workspace lets the ticks go first.
        fun act(name: String) { ticks.flush(); told += name }
        ticks.add { act("one") }
        delay(10)
        assertEquals(emptyList<String>(), told)
        ticks.add { act("two") }
        act("back")
        assertEquals(listOf("one", "two", "back"), told)
        delay(120)
        assertEquals(listOf("one", "two", "back"), told)
    }

    @Test fun aTickDoesNotHurryTheNextOne() = runBlocking {
        val told = ArrayList<String>()
        val ticks = Ticks(this, 200)
        ticks.add { ticks.flush(); told += "one" }
        delay(150)
        ticks.add { ticks.flush(); told += "two" }
        delay(100)
        assertEquals(listOf("one"), told)
        delay(200)
        assertEquals(listOf("one", "two"), told)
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
