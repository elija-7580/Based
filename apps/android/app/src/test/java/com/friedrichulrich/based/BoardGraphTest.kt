// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphModel
import com.friedrichulrich.based.model.GraphNaming
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphView
import com.friedrichulrich.based.model.boardFlat
import com.friedrichulrich.based.model.boardNear
import com.friedrichulrich.based.model.boardSeek
import com.friedrichulrich.based.model.heard
import com.friedrichulrich.based.model.reach
import com.friedrichulrich.based.model.read
import java.io.File
import java.nio.file.Files
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Strokes that outlive the app, boards in many pieces, and what became new in the parts of whiteboard and graph. */
class BoardGraphTest {
    /** A folder of its own around it: in that of the machine an "out" may lie already. */
    private val around = Files.createTempDirectory("strokes").toFile()
    private val root = File(around, "root").apply { mkdir() }
    private val later = ArrayList<() -> Unit>()
    private val box = BoardOutbox(root, { after, act -> if (after == 0L) act() else later += act }) { it() }
    private fun kept() = File(root, "p").list().orEmpty().sorted()
    @After fun clean() { around.deleteRecursively() }

    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject
    private fun item(id: String, z: String) = """{"id":"$id","z":"$z","at":[1,2],"size":[30,40],"label":"$id","ops":[]}"""
    private fun patch(rev: Int, set: String = "", more: String = "", gone: String = "") = json("""{"page":"p","feed":"f","rev":$rev,"set":[$set],"gone":[$gone]$more}""")
    private fun stroke(id: String) = BoardStroke(id, "pen", "red", "red", 1, 2.6, 1.0, false).also { it.add(1.0, 2.0, 0.5) }

    @Test fun aStrokeWaitsForTheNextStart() {
        val first = BoardDoc("p").apply { waitsIn(box) }
        first.keep(stroke("a").also { it.held = true })
        assertEquals(listOf("a.json"), kept())
        File(root, "p/broken.json").writeText("{")
        val next = BoardDoc("p")
        next.keep(stroke("b"))
        next.waitsIn(box)
        assertEquals("The older one lies below", listOf("a", "b"), next.strokes.map { it.id })
        assertEquals(first.strokes[0].word("p"), next.strokes[0].word("p"))
        assertEquals(first.strokes[0].time, next.strokes[0].time)
    }

    @Test fun itsFileGoesWithTheAnswer() {
        val doc = BoardDoc("p").apply { waitsIn(box) }
        for (id in listOf("a", "b", "c")) doc.keep(stroke(id))
        doc.drop("a", refused = true)
        assertEquals(listOf("b.json", "c.json"), kept())
        assertTrue(doc.take(patch(1, item("b", "a1") + "," + item("c", "a2"), ""","first":true""")))
        assertEquals("The workspace may not have saved them yet", listOf("b.json", "c.json"), kept())
        assertTrue(doc.strokes.isEmpty())
        BoardDoc("p").let { again ->
            assertTrue(again.take(patch(1, item("b", "a1"), ""","first":true""")))
            again.waitsIn(box)
            assertEquals("It lies there already", listOf("c"), again.strokes.map { it.id })
        }
        later.forEach { it() }
        assertFalse(File(root, "p").exists())
    }

    @Test fun aPageNeverBecomesAnotherFolder() {
        for (page in listOf("../out", "", "a/b", "ä")) box.keep(stroke("a"), page)
        box.keep(stroke("../a"), "p")
        assertTrue(root.list().orEmpty().isEmpty())
        assertFalse(File(around, "out").exists())
    }

    @Test fun aNewBeginningCountsOnceItIsWhole() {
        val doc = BoardDoc("p")
        assertTrue(doc.take(patch(1, item("a", "a1"), ""","first":true,"inks":{"bg":"#ffffffff"},"over":{"selection":[1,2,3,4]}""")))
        assertTrue(doc.take(patch(1, item("b", "a1"), ""","first":true,"more":true,"inks":{"bg":"#000000ff"},"background":"grid","over":{}""")))
        assertTrue(doc.renews)
        assertEquals("dots", doc.background)
        assertEquals(-1, doc.inks["bg"])
        assertEquals(3.0, doc.over.selection!!.w, 0.0)
        assertTrue(doc.take(patch(2)))
        assertFalse(doc.renews)
        assertEquals("grid", doc.background)
        assertNull(doc.over.selection)
        assertEquals(listOf("b"), doc.list.map { it.id })
    }

    @Test fun manyChangesKeepTheOrder() {
        val doc = BoardDoc("p")
        val all = (100..180).map { "o$it" }
        assertTrue(doc.take(patch(1, all.joinToString(",") { item(it, "z$it") }, ""","first":true""")))
        val before = doc.list
        // New drawings in their old places, so each finds its place by itself.
        assertTrue(doc.take(patch(2, all.drop(1).joinToString(",") { item(it, "z$it") } + "," + item("top", "zz") + "," + item("low", "a") + "," + item("o120", "zy"), gone = "\"o100\",\"never\"")))
        assertEquals(listOf("low") + (all - "o100" - "o120") + listOf("o120", "top"), doc.list.map { it.id })
        assertEquals("The painter still reads the list before", all, before.map { it.id })
        // Far more of them: sorted at once.
        assertTrue(doc.take(patch(3, (all - "o100").reversed().joinToString(",") { item(it, "y$it") }, gone = "\"low\"")))
        assertEquals((all - "o100") + "top", doc.list.map { it.id })
    }

    @Test fun theBarsNameWhatTheyMean() {
        val model = read<BoardModel>(json("""{"page":"p","title":"T","count":1,"tool":"pen","seat":"p","chosen":{"key":4,"title":"1 object","rows":[],"actions":[]},
            "pen":{"color":"red","ink":"i","width":1,"colors":[],"widths":[],"saved":[{"id":"pen.red.1","label":"Red pen","ink":"i","width":1,"on":true}]}}"""))!!
        assertEquals(4, model.chosen!!.key)
        assertEquals("pen.red.1", model.pen!!.saved[0].id)
    }

    /** #619: what lies beside the frame stays away, and only its own place can be told from a broken one. */
    @Test fun aSlideKnowsWhereItsFrameLies() {
        fun slide(more: String) = read<BoardModel>(json("""{"page":"p","title":"T","count":1,"tool":"select","seat":"p","present":{"at":1,"of":2,"title":"Room"$more}}"""))!!.present!!.frame
        assertEquals(BoardRect(10.0, 20.0, 300.0, 200.0), slide(""","box":[10,20,300,200]"""))
        for (broken in listOf("", ""","box":[]""", ""","box":[10,20,0,200]""")) assertNull(slide(broken))
    }

    @Test fun writingStaysInSight() {
        assertEquals("Letters large enough", 2.0, boardNear(0.5, 8.0, 100.0, 400.0), 1e-9)
        assertEquals("No wider than the screen", 1.0, boardNear(3.0, 16.0, 368.0, 400.0), 1e-9)
        assertEquals("But never too small to be read", 1.0, boardNear(3.0, 16.0, 3680.0, 400.0), 1e-9)
        assertEquals(0.0, boardSeek(100.0, 120.0, 300.0), 0.0)
        assertEquals(-28.0, boardSeek(-20.0, 0.0, 300.0), 0.0)
        assertEquals(50.0, boardSeek(330.0, 350.0, 300.0), 0.0)
        assertEquals("The upper end of a very large letter", 12.0, boardSeek(20.0, 900.0, 300.0), 0.0)
        assertEquals("one two", boardFlat("one\r\n\ntwo\n"))
    }

    /** While frames are presented the board stays where it is, also for TalkBack: an object is met where it can be seen. */
    @Test fun anObjectIsMetWhereItShows() {
        val seen = BoardRect(0.0, 100.0, 400.0, 200.0)
        assertEquals(BoardPoint(150.0, 150.0), reach(BoardRect(100.0, 100.0, 100.0, 100.0), seen))
        assertEquals("Its middle lies outside", BoardPoint(375.0, 200.0), reach(BoardRect(350.0, 150.0, 300.0, 100.0), seen))
        assertNull(reach(BoardRect(500.0, 0.0, 50.0, 50.0), seen))
    }

    @Test fun aScreenReaderFindsAllThatIsOnTheScreen() {
        val here = (1..100).toList()
        assertEquals("Nobody listens", 80, heard(here, listOf(0), 80, false).size)
        assertEquals(here, heard(here, listOf(0), 80, true))
        assertEquals("Others only as far as there is room", listOf(1, 2, 7), heard(listOf(1, 2), listOf(7, 8), 3, true))
        assertEquals("Beside a presented frame there is nothing", listOf(1, 2), heard(listOf(1, 2), emptyList(), 3, true))
    }

    @Test fun theGraphKnowsItsDatabasesAndItsMiddle() {
        val sent = """{"rev":7,"ids":["b","a"],"titles":["Plan","Notes"],"kinds":[2,1],"sizes":[5,3],"more":[0,0],"at":[0,0,1,1],"links":[0,1]"""
        assertEquals(setOf(1), GraphNet.read(json("$sent,\"databases\":[1]}"))!!.with(0, 4f, 4f).databases)
        assertEquals(emptySet<Int>(), GraphNet.read(json("$sent}"))!!.databases)
        val model = """{"visit":1,"seat":"1","title":"Graph","views":[],"tools":[],"fit":0,"around":{%s"text":"t","button":"b"}}"""
        assertEquals("a", read<GraphModel>(json(model.format("\"id\":\"a\",")))!!.around!!.id)
        assertNull(read<GraphModel>(json(model.format("")))!!.around!!.id)
    }

    @Test fun theCountKeepsItsRoom() {
        val net = GraphNet.read(json("""{"rev":1,"ids":["a"],"titles":["A page with a name of many words"],"kinds":[1],"sizes":[4],"more":[14],"at":[200,200],"links":[]}"""))!!
        val area = GraphBox(0f, 0f, 400f, 400f)
        val tag = GraphNaming(net, GraphView(1f, 0f, 0f), net.x, net.y, intArrayOf(0), area, area, null, null, 12f, 14f) { text, _ -> text.length * 10f }.tags().single()
        assertTrue(tag.text, tag.text.endsWith("…  +14"))
        assertTrue(tag.text.length * 10f <= 12 * 18)
    }
}
