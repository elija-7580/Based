// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.ui.BlockLook
import com.friedrichulrich.based.ui.isReturn
import com.friedrichulrich.based.ui.linkAt
import com.friedrichulrich.based.ui.stillAt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the text of a page reckons with, without a screen. */
class PageFieldTest {
    @Test fun aCopiedStretchIsFoundAgain() {
        val old = "One\nTwo\nThree"
        assertEquals(4 to 7, stillAt(old, old, 4, 7))
        // Something new in front of it, and behind it.
        assertEquals(9 to 12, stillAt(old, "Zero\n$old", 4, 7))
        assertEquals(4 to 7, stillAt(old, "$old\nFour", 4, 7))
        assertEquals(1 to 4, stillAt(old, "\nTwo\nThree", 4, 7))
        // Written into, or gone: nothing else may be cut in its place.
        assertNull(stillAt(old, "One\nTwice\nThree", 4, 7))
        assertNull(stillAt(old, "One\nThree", 4, 8))
        assertNull(stillAt(old, "", 4, 7))
    }

    @Test fun aGroundBeginsAtItsFirstLine() {
        fun line(id: String, box: String?) = PageLine(id, "text", 0, box = box)
        val lines = listOf(line("a", null), line("b", "x"), line("c", "x"), line("d", "x"), line("e", "y"))
        assertEquals(listOf(0, 1, 1, 1, 4), lines.indices.map { BlockLook.top(lines, it) })
        var top = -1
        assertEquals(listOf(0, 1, 1, 1, 4), lines.indices.map { top = BlockLook.top(lines, it, top); top })
        assertEquals(lines.indices.map { BlockLook.of(lines, it) }, lines.indices.map { BlockLook.of(lines, it, BlockLook.top(lines, it)) })
    }

    @Test fun returnIsNotAPaste() {
        assertTrue(isReturn("Room", "Room\n", 5))
        assertTrue(isReturn("Room", "Ro\nom", 3))
        // The keyboard corrects the last word on the way.
        assertTrue(isReturn("a Rom", "a Room\n", 7))
        assertFalse(isReturn("", "two words\n", 10))
        assertFalse(isReturn("Room", "Rooms", 5))
    }

    @Test fun aTapFollowsTheLinkUnderIt() {
        val one = listOf(PageLine.Run("See "), PageLine.Run("this", link = "a"))
        assertEquals("a", linkAt(one, 0))
        val two = one + PageLine.Run(" or ") + PageLine.Run("that", link = "b")
        assertEquals("a", linkAt(two, 5))
        assertNull(linkAt(two, 9))
        assertEquals("b", linkAt(two, 16))
        assertEquals("a", linkAt(two, null))
        assertNull(linkAt(listOf(PageLine.Run("x")), 0))
    }
}
