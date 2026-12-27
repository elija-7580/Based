// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.LinkAnnotation
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PeerModel
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.BlockLook
import com.friedrichulrich.based.ui.isReturn
import com.friedrichulrich.based.ui.linkAt
import com.friedrichulrich.based.ui.marked
import com.friedrichulrich.based.ui.PeerSpot
import com.friedrichulrich.based.ui.peerLeft
import com.friedrichulrich.based.ui.peerRange
import com.friedrichulrich.based.ui.peerSteps
import com.friedrichulrich.based.ui.stillAt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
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

    @Test fun othersStandInTheirBlock() {
        fun peer(from: Int, to: Int) = PeerModel("1", "Grace Hopper", "mint", "b", from, to)
        // The block goes from 4 to 9.
        assertEquals(6..8, peerRange(peer(2, 4), 4, 9))
        assertEquals(6..6, peerRange(peer(2, 2), 4, 9))
        // The text here is shorter than theirs, or what came is wrong: never into the next block.
        assertEquals(9..9, peerRange(peer(20, 30), 4, 9))
        assertEquals(4..4, peerRange(peer(-3, -1), 4, 9))
        assertEquals(8..8, peerRange(peer(4, 1), 4, 9))
        // The name stays on the screen.
        assertEquals(100f, peerLeft(100f, 50, 400, 8f))
        assertEquals(342f, peerLeft(390f, 50, 400, 8f))
        assertEquals(8f, peerLeft(2f, 50, 400, 8f))
    }

    @Test fun namesInOnePlaceStandAboveOneAnother() {
        fun spot(x: Float, top: Float = 0f) = PeerSpot(PeerModel("1", "Ada", "mint", "b", 0, 0), x, top, top + 20f, emptyList())
        assertEquals(listOf(0, 1, 2), peerSteps(listOf(spot(10f), spot(10f), spot(30f)), 100f))
        assertEquals(listOf(0, 0, 0, 1), peerSteps(listOf(spot(10f), spot(200f), spot(10f, 20f), spot(180f)), 100f))
    }

    @Test fun anAddressKeepsItsBrackets() {
        fun links(text: String) = marked(text, Color.Red) {}.let { made -> made.text to made.getLinkAnnotations(0, made.length).map { (it.item as LinkAnnotation.Clickable).tag } }
        assertEquals("Film" to listOf("https://example.org/a_(Film)"), links("[Film](https://example.org/a_(Film))"))
        assertEquals("(a, b)" to listOf("https://a.at", "https://b.at"), links("([a](https://a.at), [b](https://b.at))"))
        assertEquals("a" to listOf("https://a.at/(x"), links("[a](https://a.at/(x)"))
        assertEquals("a" to listOf("https://a.at"), links("[a](<https://a.at> \"Title\")"))
        links("[a](" + "x".repeat(100_000))
    }

    @Test fun othersLeaveWithTheConnection() {
        val store = Store(CoroutineScope(Job()), Haptics(null)) { _, _, _ -> }
        fun say(page: String) = store.take("peers", Reader.parseToJsonElement("""{"page":"$page","seat":"$page","peers":[{"id":"1","name":"Mac","tone":"mint","block":"b","from":0,"to":2}]}"""))
        assertNull(store.doc("a").peers)
        assertTrue(say("a"))
        assertEquals(listOf("Mac"), store.doc("a").peers?.map { it.name })
        // Another page is open now: nobody says any more where they are on the first one.
        assertTrue(say("b"))
        assertNull(store.doc("a").peers)
        assertTrue(store.take("peers", null))
        assertNull(store.doc("b").peers)
        assertFalse(store.take("peers", Reader.parseToJsonElement("""{"peers":1}""")))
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
        assertTrue(isReturn("a Rom", "a Room\n", 7, TextRange(2, 5)))
        // Without a word being written it was pasted (B2-032).
        assertFalse(isReturn("", "ABC\n", 4))
        assertFalse(isReturn("a ", "a ABC\n", 6))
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
