// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.StartModel
import com.friedrichulrich.based.model.read
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StartTest {
    private fun start(words: String) = read<StartModel>(Json.parseToJsonElement(words))

    @Test fun readsWhatTheWorkspaceSends() {
        val model = start("""{"at":"join","steps":[
            {"id":"question","tone":"sun","figure":"run","logo":true,"whole":true,"title":"A","lead":"B","buttons":[{"id":"begin","label":"Start","primary":true},{"id":"join","label":"Open"}]},
            {"id":"join","tone":"sun","figure":"plug","title":"C","lead":"D","back":"question","link":true,"foot":"E","later":{"a":1},
             "fields":[{"id":"url","label":"Address","value":"","keys":"url"},{"id":"token","label":"Code","value":"x","keys":"new kind","placeholder":"XXXX"}],
             "tools":[{"id":"account","label":"Sign in","disabled":true}],"buttons":[{"id":"send","label":"Connect","primary":true,"disabled":true}]}]}""")
        val join = model!!.open!!
        assertEquals("question", join.back)
        assertEquals(listOf("url", "token"), join.fields!!.map { it.id })
        assertTrue(join.isAllDesk && model.steps[0].isAllDesk && join.leads)
        assertEquals(true, join.tools!![0].disabled)
        assertNull(join.busy)
    }

    @Test fun readsTheTour() {
        val model = start("""{"at":"data","steps":[{"id":"data","tone":"mint","figure":"box","title":"A","lead":"B","place":[2,5],"next":"terms","fix":{"before":"You are the","wrong":"product","pen":"boss"},
            "points":[{"symbol":"lock","title":"a","text":"b"},{"clause":"§ 1","title":"c","text":"d"}],"desks":{"title":"T","choices":[{"id":"tasks","title":"Tasks","tone":"sky","figure":"sort"}]},
            "cards":[{"id":"x","title":"y","text":"z","button":{"id":"try","label":"Try"}}],"ways":[{"id":"w","title":"t","detail":"d"}],"buttons":[]}]}""")
        val step = model?.open
        assertNotNull(step)
        assertFalse(step!!.isAllDesk || step.leads)
        assertEquals("§ 1", step.points!![1].clause)
        assertEquals("tasks", step.desks!!.choices[0].id)
    }

    @Test fun knowsTheWay() {
        val steps = listOf("a", "b", "c")
        assertEquals(1, StartModel.way("a", "b", steps, emptyList()))
        assertEquals(-1, StartModel.way("c", "a", steps, emptyList()))
        // The step before is gone from the new list, and was there a moment ago.
        assertEquals(-1, StartModel.way("join", "question", listOf("question"), listOf("question", "join")))
        assertEquals(1, StartModel.way("question", "a", steps, listOf("question")))
        assertEquals(1, StartModel.way(null, "a", steps, emptyList()))
    }

    @Test fun aFingerGoesOnOrBack() {
        assertTrue(StartModel.goes(0.5f, 0f))
        assertFalse(StartModel.goes(0.5f, -200f))
        assertFalse(StartModel.goes(0.3f, 100f))
        assertTrue(StartModel.goes(0.1f, 600f))
    }
}
