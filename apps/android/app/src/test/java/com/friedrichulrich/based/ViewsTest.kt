// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.CellModel
import com.friedrichulrich.based.model.ChartModel
import com.friedrichulrich.based.model.ColumnModel
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.PlacesModel
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.model.shown
import com.friedrichulrich.based.ui.FormSending
import com.friedrichulrich.based.ui.MapView
import com.friedrichulrich.based.ui.Ring
import com.friedrichulrich.based.ui.cellWords
import com.friedrichulrich.based.ui.chartNames
import com.friedrichulrich.based.ui.chartPart
import com.friedrichulrich.based.ui.chartSummary
import com.friedrichulrich.based.ui.chartValues
import com.friedrichulrich.based.ui.columnPlaces
import com.friedrichulrich.based.ui.columnStep
import com.friedrichulrich.based.ui.mapLat
import com.friedrichulrich.based.ui.mapX
import com.friedrichulrich.based.ui.mapY
import com.friedrichulrich.based.ui.markAt
import com.friedrichulrich.based.ui.moreKey
import com.friedrichulrich.based.ui.nothingFound
import com.friedrichulrich.based.ui.readLand
import com.friedrichulrich.based.ui.shortCount
import com.friedrichulrich.based.ui.sliceAt
import java.io.File
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The views of a database: what arrives, and where things stand on a chart and on the map. */
class ViewsTest {
    private fun list(more: String, sections: String = "[]") = read<ListModel>(Json.parseToJsonElement("""{"page":"p","title":"T","views":[],"tools":[],"new":1,"sections":$sections,$more}"""))

    @Test fun everyViewIsRead() {
        val board = list(""""layout":"board","lanes":[{"id":"l","title":"Design","count":1,"open":true,"sections":[{"id":"c","rows":[{"id":"r","title":"Icons"}]}]},{"id":"m","title":"Shut","count":3,"open":false,"sections":[]}]""")
        assertEquals(listOf("r"), board?.shown?.map { it.id })
        val table = list(""""layout":"table","columns":[{"id":"t","label":"Name","type":"title","width":220},{"id":"n","label":"Budget","type":"number","width":120,"end":true,"foot":{"label":"Sum","text":"12"}}]""", """[{"id":"s","rows":[{"id":"r","title":"A","cells":[{"text":"12"}]}]}]""")
        assertEquals("12", table?.columns?.get(1)?.foot?.text)
        assertNotNull(list(""""layout":"chart","chart":{"kind":"bar","height":240,"values":true,"legend":false,"marks":[{"id":"a","label":"A","value":2,"text":"2","tone":"blue"}],"picked":{"id":"a","title":"A","rows":[]}}""")?.chart)
        assertNotNull(list(""""layout":"map","map":{"fit":{"lat":1,"lon":2,"latSpan":3,"lonSpan":4,"rev":1},"pins":[{"id":"p","lat":1,"lon":2,"title":"P"}],"none":{"count":0,"rows":[]}}""")?.map)
        assertNotNull(list(""""layout":"form","form":{"title":"F","responses":"0 responses","questions":[{"id":"q","title":"Q","options":{"choices":[{"id":"a","label":"A"}]},"items":[]}]}""")?.form)
        assertNotNull(list(""""layout":"dashboard","dashboard":{"widgets":[{"id":"w","title":"W","rows":[{"id":"r","title":"R"}]}]}""")?.dashboard)
    }

    @Test fun aTapFindsItsValue() {
        assertEquals(0, markAt(0.1f, 4)); assertEquals(3, markAt(1f, 4)); assertNull(markAt(0.5f, 0)); assertNull(markAt(Float.NaN, 3))
        // Clockwise from the top: a quarter, a half, a quarter.
        val parts = listOf(1.0, 2.0, 1.0)
        assertEquals(0, sliceAt(5.0, -5.0, 10.0, parts)); assertEquals(1, sliceAt(0.0, 5.0, 10.0, parts)); assertEquals(2, sliceAt(-5.0, -5.0, 10.0, parts))
        assertNull(sliceAt(20.0, 0.0, 10.0, parts)); assertNull(sliceAt(1.0, 1.0, 10.0, listOf(0.0)))
        val mark = ChartModel.Mark("a", "Museum", 4.0, "4", "blue")
        assertEquals("Museum, 4", chartSummary(listOf(mark)))
        assertEquals("2 values. Highest: Museum, 4.", chartSummary(listOf(mark, mark.copy(label = "Café", value = 1.0))))
    }

    /** B5-009, 010, 014, 015. */
    @Test fun aFormIsSentOneTryAfterTheOther() {
        val form = FormSending()
        val first = form.begin(0)
        form.late(first); assertTrue(form.busy && form.slow)
        // Sent: closed until the thanks are there.
        assertFalse(form.answer(first, "true")); assertTrue(form.busy)
        form.over(); assertFalse(form.busy || form.slow)
        val second = form.begin(0)
        assertFalse(form.answer(first, null)); form.late(first); form.free(first)
        assertTrue(form.busy); assertFalse(form.lost || form.slow)
        // Refused twice before the form could say so once: the errors of the second count.
        assertTrue(form.answer(second, "false")); assertEquals(1, form.wrong)
        assertTrue(form.answer(form.begin(0), "false")); assertEquals(2, form.wrong)
        // The workspace was loaded anew and counts from the beginning.
        form.saw(); assertTrue(form.answer(form.begin(0), "false")); assertEquals(1, form.wrong)
        assertTrue(form.answer(form.begin(1), null)); assertTrue(form.lost); assertFalse(form.busy)
    }

    /** B5-026, 027, 035, 047. */
    @Test fun aTableAndAnEmptyMap() {
        val places = columnPlaces(listOf("n", "a", "a", "b").map { ColumnModel(it, it, "checkbox", 1.0) })
        assertEquals(listOf("n" to 0, "a" to 1, "b" to 3), places.map { it.value.id to it.index })
        assertNotEquals("more/1", moreKey(1))
        assertEquals("Done", cellWords(CellModel(state = "done"))); assertEquals("Empty", cellWords(CellModel())); assertEquals("In review", cellWords(CellModel("In review", state = "open")))
        fun map(more: String, count: Int = 0) = list(""""layout":"map",$more"map":{"fit":{"lat":1,"lon":2,"latSpan":3,"lonSpan":4,"rev":1},"pins":[],"none":{"count":$count,"rows":[]}}""")!!
        assertTrue(nothingFound(map(""""searching":true,"""))); assertFalse(nothingFound(map(""))); assertFalse(nothingFound(map(""""searching":true,""", 2)))
    }

    /** B5-038, 039, 042. */
    @Test fun valuesBelowZeroAndManyNames() {
        assertEquals(listOf(0f, 0.5f, 1f), listOf(-5.0, 0.0, 5.0).map { chartPart(it, -5.0, 5.0) }); assertEquals(0.25f, chartPart(1.0, 0.0, 4.0), 1e-6f)
        val mark = ChartModel.Mark("a", "A", 2.0, "2", "blue")
        assertEquals("A, 2; B, 9.", chartValues(listOf(mark, mark.copy(label = "B", text = "9"))))
        val names = chartNames(List(1000) { mark } + mark.copy(label = "A (7)"))
        assertEquals(1001, names.toSet().size); assertEquals("A (8)", names[6])
    }

    /** B5-033: the workspace names the middle of the picture, not of the degrees, so nothing is cut off at the top. */
    @Test fun allPinsOfTheNorthAreInSight() {
        val (top, bottom) = mapY(80.0) to mapY(40.0)
        val half = (bottom - top) / 2 * 400 / (400 - 96)
        val fit = PlacesModel.Fit(mapLat((top + bottom) / 2), 10.0, mapLat((top + bottom) / 2 - half) - mapLat((top + bottom) / 2 + half), 10.0, 1)
        val view = MapView.of(fit, 300.0, 400.0)
        assertTrue(view.top(top, 400.0) >= 0); assertTrue(view.top(bottom, 400.0) <= 400)
    }

    @Test fun columnsComeToRestAtTheEdge() {
        assertEquals(-20f, columnStep(120f, 100f, 250f, 0f), 0.01f)
        assertEquals(80f, columnStep(120f, 100f, 250f, 5f), 0.01f)
        assertEquals(10f, columnStep(240f, 100f, 250f, 0f), 0.01f)
        assertEquals(0f, columnStep(250f, 100f, 250f, 0f), 0.01f)
    }

    @Test fun theMapGoesThereAndBack() {
        assertEquals(48.0, mapLat(mapY(48.0)), 1e-9)
        assertEquals(0.5, mapX(0.0), 1e-9)
        val view = MapView.of(PlacesModel.Fit(48.0, 11.0, 4.0, 6.0, 1), 360.0, 600.0)
        val (lat, lon, latSpan, lonSpan) = view.region(360.0, 600.0)
        assertEquals(48.0, lat, 1e-6); assertEquals(11.0, lon, 1e-6); assertEquals(6.0, lonSpan, 1e-6); assertTrue(latSpan >= 4)
        // The place under the finger stays there.
        val near = view.moved(0.0, 0.0, 1.0, 100.0, 200.0, 360.0, 600.0)
        val place = view.x + (100.0 - 180) / view.world
        assertEquals(100.0, near.left(place, 360.0), 1e-6)
        assertEquals(view.zoom + 1, near.zoom, 1e-9)
        // Numbers that no map could show stay inside the world.
        val far = MapView.of(PlacesModel.Fit(900.0, -900.0, 0.0, 9000.0, 1), 360.0, 600.0)
        assertTrue(far.zoom in 0.0..18.0 && far.x in 0.0..1.0 && far.y in 0.0..1.0)
        // Over the date line the shorter way is taken.
        assertEquals(180 + 0.2 * 256, MapView(0.9, 0.5, 0.0).left(0.1, 360.0), 1e-6)
    }

    @Test fun landIsReadAndCut() {
        val land = readLand(File("src/main/assets/land.txt").readText())
        assertTrue(land.size > 100)
        // Russia goes on beyond the date line, nothing runs across the whole world.
        land.forEach { ring -> for (at in 2 until ring.points.size step 2) assertTrue(kotlin.math.abs(ring.points[at] - ring.points[at - 2]) < 0.51) }
        val square = Ring(doubleArrayOf(0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0))
        assertEquals(0, square.cut(2.0, 3.0, 0.0, 1.0).size)
        val part = square.cut(0.25, 0.5, -1.0, 0.5)
        for (at in part.indices step 2) assertTrue(part[at] in 0.25..0.5 && part[at + 1] in 0.0..0.5)
        assertEquals(8, part.size)
        assertEquals("999", shortCount(999)); assertEquals("1.2K", shortCount(1200))
    }
}
