// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.TextRange
import com.friedrichulrich.based.model.AskedPart
import com.friedrichulrich.based.model.FrameModel
import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphView
import com.friedrichulrich.based.model.graphHit
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.ui.ChatLine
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
    private fun ChatLine.write(text: String) { state.edit { replace(0, length, text); selection = TextRange(length) }; tell(typed) }

    @Test fun twoTapsSendOnce() {
        val line = ChatLine("Hello")
        assertTrue(line.send(5000))
        assertFalse(line.send(5300))
        assertTrue("It was refused, and is meant again", line.send(6100))
        line.follow("", null, typed)
        line.write("Hello")
        assertTrue("The same words once more, after the field was empty", line.send(6400))
    }

    @Test fun aDoubleTapOnSendDoesNotStop() {
        val line = ChatLine("Hello")
        assertFalse(line.justSent(5000))
        line.send(5000)
        line.follow("", null, typed)
        assertTrue("The field is empty, Stop stands there", line.justSent(5250))
        assertFalse(line.justSent(5700))
    }

    @Test fun whatFollowsASentTextStays() {
        val line = ChatLine("Hello")
        line.send(5000)
        line.write("Hello and")
        line.follow("", null, typed)
        assertEquals(" and", line.text)
        assertEquals(listOf("Hello and", " and"), told)
        line.follow("", null, typed)
        assertEquals("Emptied without sending, it is empty", "", line.text)
        line.send(9000)
        line.write("Later")
        line.follow("Edit this", null, typed)
        assertEquals("A text put in takes the place", "Edit this", line.text)
    }

    @Test fun whatIsWrittenStaysWithoutTheHandAndTheWorkspaceHearsIt() {
        val line = ChatLine("A")
        line.send(5000)
        line.write("AB")
        // Late, and the hand is somewhere else by now.
        line.follow("", listOf("A"), typed)
        assertEquals("B", line.text)
        line.write("AB")
        told.clear()
        line.follow("/x", listOf("A"), typed)
        assertEquals("AB", line.text)
        assertEquals("What the workspace put in was not taken, so it hears what stands here", listOf("AB"), told)
    }

    @Test fun theHandStaysAtItsLetterAndIsTold() {
        val places = ArrayList<String>()
        val both = { text: String, at: Int -> places += "$text|$at" }
        val line = ChatLine("A")
        line.send(5000)
        line.tell(both)
        assertEquals("Told already", emptyList<String>(), places)
        line.state.edit { replace(0, length, "A東京x"); selection = TextRange(3) }
        line.follow("", listOf("A"), both)
        assertEquals("東京x", line.text)
        assertEquals(listOf("東京x|2"), places)
        line.state.edit { selection = TextRange(1) }
        line.tell(both)
        assertEquals("A hand that only moved", "東京x|1", places.last())
        line.insert("@", both)
        assertEquals("東 @京x|3", places.last())
        line.send(9000)
        line.state.edit { selection = TextRange(length) }
        line.tell(both)
        assertEquals("On its way: moving the hand must not bring it back as a draft", 3, places.size)
    }

    @Test fun anOldKeyboardCannotCorrectTheNextChatsDraft() {
        val line = ChatLine("teh")
        val keyboard = line.state
        line.other("Tea", "a", "b", typed)
        // The last correction from the old input connection arrives after the switch.
        keyboard.edit { replace(0, length, "the") }
        assertEquals("Tea", line.text)
        line.other("teh", "b", "a", typed)
        assertEquals("the", line.text)
    }

    @Test fun theLastWordReachesItsOwnChatWhenTheWorkspaceHasAlreadySwitched() {
        val line = ChatLine("tea")
        // The last edit hasn't reached the previous seat when the other chat arrives.
        line.state.edit { append(" tomorrow") }
        line.other("coffee", "a", "b") { _, _ -> /* The old chat already left. */ }
        assertEquals("coffee", line.text)
        line.other("tea", "b", "a", typed)
        assertEquals("tea tomorrow", line.text)
        line.tell(typed)
        assertEquals(listOf("tea tomorrow"), told)
        // Never replace a different draft.
        line.state.edit { append(" at noon") }
        line.other("coffee", "a", "b") { _, _ -> /* The old chat already left. */ }
        line.other("a new plan", "b", "a", typed)
        assertEquals("a new plan", line.text)
    }

    @Test fun aClearWithoutOverKeepsAnAutocorrectionInsteadOfTheSentText() {
        val line = ChatLine("teh")
        line.send(5000)
        line.write("the next")
        line.follow("", null, typed)
        assertEquals("the next", line.text)
    }

    @Test fun aLateClearLeavesTheComposingWordToTheKeyboard() {
        val line = ChatLine("A")
        line.send(5000)
        // The IME sets a composition in a user edit. Compose keeps this entry point internal.
        val way = TextFieldState::class.java.methods.single { it.name.startsWith("editAsUser") && it.parameterCount == 4 }
        val merges = way.parameterTypes[2].enumConstants!!.first { "$it" == "MergeIfPossible" }
        val compose: TextFieldBuffer.() -> Unit = {
            append("とう")
            selection = TextRange(length)
            javaClass.methods.single { it.name.startsWith("setComposition") && it.parameterCount == 3 }.invoke(this, 1, length, emptyList<Any>())
        }
        way.invoke(line.state, null, true, merges, compose)
        assertEquals(TextRange(1, 3), line.state.composition)
        line.follow("", listOf("A"), typed)
        assertEquals(TextRange(1, 3), line.state.composition)
        assertEquals("Aとう", line.state.text.toString())
        assertEquals("とう", line.text)
        assertEquals(2, line.hand)
        assertEquals(listOf("とう"), told)
        val commit: TextFieldBuffer.() -> Unit = {
            replace(1, length, "東京")
            selection = TextRange(length)
            javaClass.methods.single { it.name.startsWith("commitComposition") }.invoke(this)
        }
        way.invoke(line.state, null, true, merges, commit)
        line.tell(typed)
        assertEquals("東京", line.state.text.toString())
        assertEquals(2, line.hand)
        assertEquals(listOf("とう", "東京"), told)
    }

    @Test fun stopWorksAtOnceInAnotherChat() {
        val line = ChatLine("Hello")
        line.send(5000)
        line.other("", "a", "b", typed)
        assertFalse(line.justSent(5200))
        line.write("Hello")
        assertTrue("The same words in another chat are another message", line.send(5300))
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
