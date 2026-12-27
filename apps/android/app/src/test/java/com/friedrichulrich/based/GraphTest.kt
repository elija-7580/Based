// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphModel
import com.friedrichulrich.based.model.GraphNaming
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphView
import com.friedrichulrich.based.model.read
import kotlinx.serialization.json.Json
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GraphTest {
    /** The net of apps/web/src/mobile/graphNet.test.ts, with a line to a page that isn't there. */
    private val sent = """{"rev":7,"ids":["b","a","c"],"titles":["Plan","Untitled","Notes"],"kinds":[2,0,1],"sizes":[5,2.6,3],"more":[0,0,14],"at":[10.3,0,0,1,-3,4],"links":[0,1,0,9,0,2],"later":true}"""
    private fun net(text: String = sent) = GraphNet.read(Json.parseToJsonElement(text))

    @Test fun theNetIsReadByHand() {
        val net = net()!!
        assertEquals(7, net.rev)
        assertEquals(mapOf("b" to 0, "a" to 1, "c" to 2), net.places)
        assertArrayEquals(intArrayOf(0, 1, 0, 2), net.lines)
        assertEquals(setOf(1, 2), net.near[0].toSet())
        assertArrayEquals(intArrayOf(0), net.near[2])
        assertEquals(GraphBox(-3f, 0f, 10.3f, 4f), net.bounds)
        val moved = net.with(1, 20f, 30f)
        assertEquals(20f, moved.x[1], 0f)
        assertEquals("The net before stays as it was", 0f, net.x[1], 0f)
    }

    @Test fun aBrokenNetIsRefused() {
        assertNull(GraphNet.read(null))
        assertNull(net("[]"))
        assertNull("A title is missing", net(sent.replace(",\"Notes\"", "")))
        assertNull("A place is no number", net(sent.replace("10.3", "\"x\"")))
        val none = net("""{"rev":1,"ids":[],"titles":[],"kinds":[],"sizes":[],"more":[],"at":[],"links":[]}""")!!
        assertEquals(0f, none.bounds.width, 0f)
    }

    @Test fun theModelNeedsOnlyWhatIsAlwaysThere() {
        val model = read<GraphModel>(Json.parseToJsonElement("""{"visit":1,"title":"Graph","views":[],"tools":[],"fit":0,"newer":{}}"""))
        assertNotNull(model)
        assertNull(model!!.selected)
    }

    @Test fun allOfItFitsAboveTheCard() {
        val net = GraphBox(-500f, -300f, 700f, 900f)
        val view = GraphView.whole(net, 400f, 700f, 200f)
        assertTrue(view.placeX(net.left) >= 39.9f && view.placeX(net.right) <= 360.1f)
        assertTrue(view.placeY(net.top) >= 39.9f && view.placeY(net.bottom) <= 500f)
        assertEquals("A single page is not blown up", 2.2f, GraphView.whole(GraphBox(5f, 5f, 5f, 5f), 400f, 700f, 0f).k, 0f)
    }

    @Test fun theWayBeginsAndEndsWhereItShould() {
        val from = GraphView(0.5f, 10f, 20f)
        for (to in listOf(GraphView(2f, -300f, -100f), GraphView(0.5f, 90f, 20f))) {
            for ((part, view) in listOf(0f to from, 1f to to)) {
                val now = from.toward(to, part, 200f, 300f)
                assertEquals(view.k, now.k, 0.001f)
                assertEquals(view.x, now.x, 0.1f)
                assertEquals(view.y, now.y, 0.1f)
            }
        }
        // Closer around a point: it stays under the finger all the way.
        val to = GraphView.at(1.1f, from.sourceX(50f), from.sourceY(60f), 50f, 60f)
        val half = from.toward(to, 0.5f, 200f, 300f)
        assertEquals(50f, half.placeX(from.sourceX(50f)), 0.1f)
        assertEquals(60f, half.placeY(from.sourceY(60f)), 0.1f)
    }

    @Test fun namesKeepARoomOfTheirOwn() {
        val count = 60
        val ids = (0 until count).joinToString(",") { "\"p$it\"" }
        val net = net("""{"rev":1,"ids":[$ids],"titles":[$ids],"kinds":[${"1,".repeat(count).dropLast(1)}],"sizes":[${"4,".repeat(count).dropLast(1)}],"more":[${"0,".repeat(count).dropLast(1)}],
            "at":[${(0 until count).joinToString(",") { "${it % 8 * 40 + 20},${it / 8 * 40 + 20}" }}],"links":[]}""")!!
        val area = GraphBox(0f, 0f, 360f, 360f)
        fun naming(picked: Int?, lit: BooleanArray? = null) = GraphNaming(net, GraphView(1f, 0f, 0f), net.x, net.y, IntArray(count) { it }, area, area, picked, lit, 12f, 14f) { text, _ -> text.length * 7f }.tags()
        val tags = naming(null)
        assertTrue(tags.size >= 6)
        val boxes = tags.map { val x = net.x[it.node] + it.dx; val y = net.y[it.node] + it.dy; GraphBox(x - it.width / 2, y - it.height / 2, x + it.width / 2, y + it.height / 2) }
        for ((index, box) in boxes.withIndex()) {
            assertTrue(area.contains(box))
            for (other in boxes.drop(index + 1)) assertFalse("$box lies on $other", box.meets(other))
        }
        assertEquals("The chosen page is named first", 40, naming(40).first().node)
        assertEquals(listOf(3), naming(null, BooleanArray(count) { it == 3 }).map { it.node })
    }

    @Test fun aLongTitleIsNeverCutInsideASign() {
        assertEquals("Plan", GraphNaming.short("Plan"))
        assertEquals("🌍".repeat(33) + "…", GraphNaming.short("🌍".repeat(40)))
    }
}
