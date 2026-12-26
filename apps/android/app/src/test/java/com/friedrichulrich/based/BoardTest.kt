// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.BoardCorner
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.BoardSight
import com.friedrichulrich.based.model.boardColor
import com.friedrichulrich.based.model.boardHandles
import com.friedrichulrich.based.model.boardPoints
import com.friedrichulrich.based.model.boardShort
import com.friedrichulrich.based.model.read
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardTest {
    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject
    private fun item(id: String, z: String) = """{"id":"$id","z":"$z","at":[1,2],"size":[30,40],"label":"$id","ops":[]}"""
    private fun patch(rev: Int, set: String = "", more: String = "") = json("""{"page":"p","feed":"f","rev":$rev,"set":[$set],"gone":[]$more}""")

    @Test fun placesAreShortAsOnTheIPhone() {
        assertEquals(1.235, boardShort(1.2345678), 0.0)
        assertEquals(-1.235, boardShort(-1.2345678), 0.0)
        assertEquals("0.0", boardShort(-0.0001).toString())
        assertEquals(12.0, boardShort(12.0), 0.0)
    }

    @Test fun aStrokeKeepsWhatTheHandDrew() {
        val stroke = BoardStroke("s", "pen", "red", "red-ink", 1, 2.6, 1.5, true)
        assertTrue(stroke.add(1.0, 2.0, 0.4))
        assertFalse(stroke.add(1.0, 2.0, 0.9))
        assertTrue(stroke.add(4.0, 6.0, 0.6))
        assertTrue(stroke.add(1.0, 2.0, 0.5))
        assertEquals(5.0, stroke.length, 1e-9)
        stroke.held = true
        assertEquals(
            mapOf("id" to "s", "page" to "p", "tool" to "pen", "color" to "red", "width" to 1, "zoom" to 1.5, "points" to listOf(1.0, 2.0, 0.4, 4.0, 6.0, 0.6, 1.0, 2.0, 0.5), "pen" to true, "held" to true),
            stroke.word("p"),
        )
    }

    @Test fun coloursAndPointsOfTheWorkspace() {
        assertEquals(0x80112233.toInt(), boardColor("#11223380"))
        for (bad in listOf("", "#112233", "112233445", "#zz223344", "#-1223344")) assertNull(bad, boardColor(bad))
        // 1, -2, 300, 0 as Int16, little endian.
        assertArrayEquals(doubleArrayOf(0.5, -1.0, 150.0, 0.0), boardPoints("AQD+/ywBAAA=", 0.5), 0.0)
        assertEquals(0, boardPoints("%%%", 0.5).size)
        assertEquals(0, boardPoints("AQ==", 0.5).size)
    }

    @Test fun aPlaceComesBackFromTheScreen() {
        val sight = BoardSight(-20.0, 35.0, 1.7)
        val back = sight.source(sight.place(BoardPoint(12.0, -7.0)))
        assertEquals(12.0, back.x, 1e-9)
        assertEquals(-7.0, back.y, 1e-9)
        val near = BoardSight.at(3.0, BoardPoint(12.0, -7.0), BoardPoint(100.0, 50.0)).place(BoardPoint(12.0, -7.0))
        assertEquals(100.0, near.x, 1e-9)
        assertEquals(50.0, near.y, 1e-9)
        assertEquals(8, boardHandles(BoardRect(0.0, 0.0, 80.0, 80.0)).size)
        assertEquals(4, boardHandles(BoardRect(0.0, 0.0, 80.0, 20.0)).size)
        assertEquals("Drawn with a distance of 2, a frame of 34 has all of them", 8, boardHandles(BoardRect(0.0, 0.0, 34.0, 100.0).grown(2.0)).size)
        assertEquals(BoardPoint(34.0, 50.0), boardHandles(BoardRect(0.0, 0.0, 34.0, 100.0), true)[5])
        assertNull(BoardRect(0.0, 0.0, 10.0, 10.0).cut(BoardRect(10.0, 0.0, 5.0, 5.0)))
    }

    @Test fun aCornerIsRoundAsInTheBrowser() {
        val corner = BoardCorner.of(BoardPoint(0.0, 0.0), BoardPoint(10.0, 0.0), BoardPoint(10.0, 10.0), 4.0)!!
        assertEquals(6.0, corner.from.x, 1e-9)
        assertEquals(4.0, corner.to.y, 1e-9)
        assertEquals(6.0, corner.middle.x, 1e-9)
        assertEquals(4.0, corner.middle.y, 1e-9)
        assertEquals(-90.0, corner.start, 1e-9)
        assertEquals(90.0, corner.sweep, 1e-9)
        assertNull(BoardCorner.of(BoardPoint(0.0, 0.0), BoardPoint(5.0, 0.0), BoardPoint(10.0, 0.0), 4.0))
    }

    @Test fun aBoardComesInPieces() {
        val doc = BoardDoc("p")
        var changes = 0
        doc.changed = { changes++ }
        assertFalse("No beginning", doc.take(patch(1, item("a", "a1"))))
        assertTrue(doc.take(patch(1, item("b", "a2"), ""","first":true,"more":true,"inks":{"bg":"#ffffffff","odd":"red"},"background":"grid"""")))
        assertFalse("Half a board looked like all of it", doc.whole)
        assertEquals(0, changes)
        // From here on no further `first`, so a patch without objects: what a drawing covers needs Android.
        assertTrue(doc.take(patch(2)))
        assertTrue(doc.whole)
        assertEquals(1, changes)
        assertEquals(listOf("b"), doc.list.map { it.id })
        assertEquals(mapOf("bg" to -1), doc.inks)
        assertEquals("grid", doc.background)
        assertFalse("A piece was missing", doc.take(patch(4)))
        assertFalse("An object nobody can read", doc.take(patch(3, """{"id":"c"}""")))
        assertTrue("A refused piece changed something", doc.take(patch(3)))
    }

    @Test fun aBoardThatBeginsAnewInPiecesSaysSoOnce() {
        val doc = BoardDoc("p")
        var begun = 0
        doc.began = { begun++ }
        assertTrue(doc.take(patch(1, item("a", "a1"), ""","first":true""")))
        assertEquals(1, begun)
        assertTrue(doc.take(patch(1, item("b", "a1"), ""","first":true,"more":true""")))
        assertEquals("Half a board", listOf("a"), doc.list.map { it.id })
        assertEquals(1, begun)
        assertTrue(doc.take(patch(2)))
        assertEquals(listOf("b"), doc.list.map { it.id })
        assertEquals(2, begun)
        assertTrue(doc.take(patch(3)))
        assertEquals(2, begun)
    }

    @Test fun aBeginningPutsThemInOrderAndTakesStrokesOver() {
        val doc = BoardDoc("p")
        doc.keep(BoardStroke("b", "pen", "red", "red", 1, 2.6, 1.0, false))
        doc.keep(BoardStroke("c", "pen", "red", "red", 1, 2.6, 1.0, false))
        val old = doc.ask("c")
        assertTrue(doc.take(patch(7, item("b", "a2") + "," + item("a", "a1") + "," + item("Z", "a2"), ""","first":true""")))
        assertEquals(listOf("a", "Z", "b"), doc.list.map { it.id })
        assertEquals(listOf("c"), doc.strokes.map { it.id })
        doc.ask("c")
        assertFalse(doc.isAsked("c", old))
    }

    @Test fun anUnknownToolOnlyTaps() {
        val model = read<BoardModel>(json("""{"page":"p","title":"T","count":0,"tool":"laser","later":{"a":1},"tools":[{"id":"laser","label":"L","symbol":"x","kind":"beam"}]}"""))
        assertNotNull(model)
        assertEquals(BoardModel.Hand.Tap, model?.hand)
    }
}
