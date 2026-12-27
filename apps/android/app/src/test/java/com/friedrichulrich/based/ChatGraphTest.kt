// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.friedrichulrich.based.model.AskedPart
import com.friedrichulrich.based.model.FrameModel
import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphView
import com.friedrichulrich.based.model.graphHit
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.ui.Draft
import com.friedrichulrich.based.ui.Once
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatGraphTest {
    private val told = ArrayList<String>()
    private val typed = { text: String, _: Int -> told += text }
    private fun Draft.write(text: String) = type(TextFieldValue(text, TextRange(text.length)), typed)

    @Test fun twoTapsSendOnce() {
        val draft = Draft("Hello")
        assertTrue(draft.send(5000))
        assertFalse(draft.send(5300))
        assertTrue("It was refused, and is meant again", draft.send(6100))
        draft.follow("", 6200, typed)
        draft.write("Hello")
        assertTrue("The same words once more, after the field was empty", draft.send(6400))
    }

    @Test fun aDoubleTapOnSendDoesNotStop() {
        val draft = Draft("Hello")
        assertFalse(draft.justSent(5000))
        draft.send(5000)
        draft.follow("", 5100, typed)
        assertTrue("The field is empty, Stop stands there", draft.justSent(5250))
        assertFalse(draft.justSent(5700))
    }

    @Test fun whatFollowsASentTextStays() {
        val draft = Draft("Hello")
        draft.send(5000)
        draft.write("Hello and")
        draft.follow("", 5100, typed)
        assertEquals(" and", draft.text)
        assertEquals(listOf("Hello and", " and"), told)
        draft.follow("", 5200, typed)
        assertEquals("Emptied without sending, it is empty", "", draft.text)
        draft.send(9000)
        draft.write("Later")
        draft.follow("Edit this", 9100, typed)
        assertEquals("A text put in takes the place", "Edit this", draft.text)
    }

    @Test fun oneButtonOnceAnotherAtOnce() {
        val once = Once()
        assertTrue(once.may("save", 5000))
        assertFalse(once.may("save", 5400))
        assertTrue(once.may("copy", 5500))
        assertTrue(once.may("save", 5600))
    }

    @Test fun aNameCountsBeforeTheCircleBesideIt() {
        val net = GraphNet.read(Json.parseToJsonElement("""{"rev":1,"ids":["a","b"],"titles":["A","B"],"kinds":[1,1],"sizes":[4,4],"more":[0,0],"at":[100,100,100,130],"links":[]}"""))!!
        val view = GraphView(1f, 0f, 0f)
        // The name of the first ends just above the circle of the second.
        val names = listOf(0 to GraphBox(70f, 108f, 130f, 124f))
        assertEquals("On the name", 0, graphHit(net, view, names, 100f, 122f))
        assertEquals("On the circle", 1, graphHit(net, view, names, 100f, 128f))
        assertEquals("Beside both, but closer to the name", 0, graphHit(net, view, names, 72f, 127f))
        assertEquals("A finger is wide", 1, graphHit(net, view, emptyList(), 100f, 155f))
        assertEquals(-1, graphHit(net, view, names, 300f, 300f))
    }

    @Test fun theNewerWordsAreRead() {
        val turns = read<AskedPart>(Json.parseToJsonElement("""{"page":"p","chat":"c","turns":[{"id":"1","outcomes":[],"asks":[]},{"id":"2","outcomes":[],"asks":[],"waits":2}]}"""))!!.turns
        assertNull("The workspace of today doesn't say it", turns[0].waits)
        assertEquals(2, turns[1].waits)
        val frame = read<FrameModel>(Json.parseToJsonElement("""{"id":"x","shown":true,"x":12,"y":88.5,"width":388,"height":600}"""))!!
        assertEquals(88.5, frame.y, 0.0)
    }
}
