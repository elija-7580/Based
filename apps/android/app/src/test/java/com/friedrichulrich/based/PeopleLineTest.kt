// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import com.friedrichulrich.based.ui.PeopleGate
import com.friedrichulrich.based.ui.PeopleLine
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A line of people while the bridge takes its time: no letter typed meanwhile gets lost (#682). */
@OptIn(ExperimentalFoundationApi::class)
class PeopleLineTest {
    private var known = ""
    private val people = ArrayList<String>()
    private val removed = ArrayList<String>()
    /** The answers of the workspace, each when the test gives it. */
    private val answers = ArrayList<CompletableDeferred<Boolean>>()
    private val line = PeopleLine({ known }, { known = it })
    private val sheet = PeopleGate().also { it.line = line }
    private var on = true

    /** What nobody answered doesn't hold the test up. */
    private fun test(body: suspend CoroutineScope.() -> Unit) = runBlocking<Unit> { withTimeout(20_000) { body(); coroutineContext.cancelChildren() } }
    private fun CoroutineScope.ask(due: PeopleLine.Due, person: String? = null): Job =
        launch { sheet.withLock {
            sheet.check(line, due, person, { on }, { people.toSet() }) { words, add ->
                if (!add) remove(words) else CompletableDeferred<Boolean>().also(answers::add).await().also {
                    if (it) for (word in words.split(',')) if (word !in people) people += word
                }
            }
        } }
    private var acceptsRemoval = true
    private fun remove(words: String): Boolean {
        if (acceptsRemoval) people.remove(words)
        return acceptsRemoval
    }
    /** One letter after the other, as the keyboard sends them. */
    private fun CoroutineScope.type(words: String) = words.forEach { letter -> edit { append(letter.toString()) } }
    /** As the keyboard writes: through the field itself, so that undo knows of it. Compose keeps this way for itself. */
    private fun CoroutineScope.edit(change: TextFieldBuffer.() -> Unit) {
        val hears = InputTransformation { line.wrote(this, { people.removeLastOrNull()?.let(removed::add) }) { ask(it) } }
        val way = TextFieldState::class.java.methods.single { it.name.startsWith("editAsUser") && it.parameterCount == 4 }
        val merges = way.parameterTypes[2].enumConstants.first { "$it" == "MergeIfPossible" }
        way.invoke(line.state, hears, true, merges, change)
    }
    private suspend fun answer(at: Int, fits: Boolean = true) { repeat(5) { yield() }; answers[at].complete(fits); repeat(5) { yield() } }
    private fun same(text: String) { assertEquals(text, line.text); assertEquals("The sheet knows something else", text, known) }

    @Test fun whatIsTypedBeforeTheAnswerStays() = test {
        type("mira@a.example,"); repeat(5) { yield() }
        type("jo")
        answer(0)
        // Still typing: nothing starts the keyboard anew.
        repeat(6) { type("nas@b.example"[it].toString()); delay(60); assertTrue(line.text, line.text.startsWith("mira@a.example,jo")) }
        type("example"); delay(500)
        same("jonas@b.example")
        assertEquals(listOf("mira@a.example"), people)
        assertEquals("The hand stays behind its letter", line.state.text.length, line.state.selection.end)
    }

    @Test fun aKeyRightAfterTheAnswerStays() = test {
        type("mira@a.example,")
        answer(0)
        // The address has just gone, and no picture was drawn since.
        same(""); type("j"); same("j")
    }

    @Test fun twoAddressesInOneGoBothArrive() = test {
        type("mira@a.example,jonas@b.example,li")
        answer(0); delay(500)
        same("jonas@b.example,li")
        answer(1); delay(500)
        same("li"); assertEquals(listOf("mira@a.example", "jonas@b.example"), people)
    }

    @Test fun commaAndLeavingTheFieldMeanTheSameAddress() = test {
        type("mira@a.example,"); ask(line.due()); on = false
        answer(0); repeat(5) { yield() }
        same(""); assertEquals(1, answers.size)
    }

    @Test fun whatIsNoAddressStaysWithoutItsComma() = test {
        type("mira,"); answer(0, false); same("mira")
        // Whoever goes on writing the same word means all of it.
        val due = line.due(); type("@a.example"); ask(due); answer(1); same(""); assertEquals(listOf("mira@a.example"), people)
    }

    @Test fun aSuggestionTakesTheWordsItWasFoundFor() = test {
        type("mi"); ask(line.due(), "mira@a.example"); repeat(5) { yield() }
        answer(0); same(""); assertEquals(listOf("mira@a.example"), people)
    }

    @Test fun theSheetGoesAndTheAddressIsNotThereTwice() = test {
        type("mira@a.example")
        val asks = ask(line.due()); repeat(5) { yield() }
        type(",jo"); answer(0); same("mira@a.example,jo")
        asks.cancelAndJoin(); same("jo")
    }

    @Test fun deleteInTheEmptyFieldTakesTheLastAddress() = test {
        people += listOf("a@a.example", "b@b.example")
        edit { replace(0, length, "") }
        same(""); assertEquals(listOf("b@b.example"), removed)
        // Emptying a word is not that.
        type("x"); edit { replace(1, 2, "") }; same(""); edit { append("yz") }; edit { replace(0, length, "") }
        same(""); assertEquals(1, removed.size)
    }

    @Test fun whatTheSheetTakesOutDoesNotComeBack() = test {
        type("mira@a.example, jo")
        known = "jo"; type("n"); same("jon")
        known = ""; line.sync(); same("")
        known = "draft"; line.sync(); same("draft")
    }

    @Test fun undoAndRedoReachTheSheet() = test {
        type("anna@x.example"); same("anna@x.example")
        line.state.undoState.undo(); assertEquals("", line.text)
        line.sync(); same("")
        line.state.undoState.redo(); assertEquals("The field tells the sheet without losing what can be redone", "anna@x.example", line.text)
        line.sync(); same("anna@x.example")
    }

    /** No picture was drawn between undo and "Send". */
    @Test fun whatWasUndoneIsNotSent() = test {
        type("anna@x.example"); line.state.undoState.undo()
        var sent: String? = null
        sheet.withLock { sent = known }
        assertEquals("", sent); same("")
        line.state.undoState.redo(); sheet.sync(); same("anna@x.example")
    }

    @Test fun typingRightAfterUndoCountsFromWhatOneSees() = test {
        type("anna@x.example"); line.state.undoState.undo()
        type("b"); same("b")
    }

    @Test fun undoDoesNotBringBackAnAddressThatHasArrived() = test {
        type("mira@a.example,"); answer(0); same("")
        line.state.undoState.undo(); line.sync(); same("")
        assertEquals(listOf("mira@a.example"), people)
    }

    /** As in ComposeSheet, Send waits for the check and takes both marks and unfinished words. */
    private val sent = ArrayList<String>()
    private fun CoroutineScope.send() = launch {
        if (!sheet.settled(::remove)) return@launch
        sent += people
        if (known.isNotBlank()) sent += known
    }

    @Test fun undoWhileItIsBeingAskedFor() = test {
        type("mira@a.example,"); repeat(5) { yield() }
        line.state.undoState.undo()
        val sending = send(); yield()
        assertTrue(sending.isActive)
        answer(0); sending.join()
        same(""); assertEquals(emptyList<String>(), people); assertTrue(sent.isEmpty())
    }

    @Test fun dueSeesUndoBeforeTheNextPicture() = test {
        type("mira@a.example"); line.state.undoState.undo()
        assertEquals("", line.due().words); same("")
        line.state.undoState.redo()
        assertEquals("mira@a.example", line.due().words); same("mira@a.example")
    }

    @Test fun undoReachesTheSheetEvenWhenTheAnswerIsNo() = test {
        type("mira,"); repeat(5) { yield() }
        line.state.undoState.undo(); answer(0, false)
        same(""); assertTrue(people.isEmpty())
    }

    @Test fun redoneBeforeTheAnswerGoesOnce() = test {
        type("mira@a.example,"); repeat(5) { yield() }
        line.state.undoState.undo(); sheet.sync(); line.state.undoState.redo()
        val sending = send(); answer(0); sending.join()
        same(""); assertEquals(listOf("mira@a.example"), sent)
    }

    @Test fun replacingTheFirstAddressWhileTwoWaitKeepsOnlyTheSecond() = test {
        type("mira@a.example,jonas@b.example,"); repeat(5) { yield() }
        edit { replace(1, 1 + "mira@a.example,".length, "") }
        on = false
        val sending = send(); answer(0); answer(1); sending.join()
        same(""); assertEquals(listOf("jonas@b.example"), people); assertEquals(people, sent)
    }

    @Test fun redoAfterTheAnswerStillReachesSend() = test {
        type("mira@a.example,"); repeat(5) { yield() }
        line.state.undoState.undo(); answer(0)
        same(""); assertTrue(people.isEmpty())
        line.state.undoState.redo(); send().join()
        assertEquals(listOf("mira@a.example,"), sent)
    }

    @Test fun undoingADuplicateKeepsTheOriginal() = test {
        people += "mira@a.example"
        type("mira@a.example,"); repeat(5) { yield() }
        line.state.undoState.undo(); answer(0); send().join()
        same(""); assertEquals(listOf("mira@a.example"), sent)
    }

    @Test fun undoingAPasteKeepsEarlierRecipientsAndBlocksSendUntilRemovalSucceeds() = test {
        people += "mira@a.example"
        edit { append("mira@a.example,jonas@b.example,") }
        repeat(5) { yield() }
        acceptsRemoval = false
        line.state.undoState.undo(); answer(0); send().join()
        assertTrue(sent.isEmpty())
        assertEquals(listOf("mira@a.example"), people.filter(sheet::visible))
        acceptsRemoval = true
        send().join(); assertEquals(listOf("mira@a.example"), sent)
    }

    @Test fun undoDuringTheKeyboardPauseAlsoCounts() = test {
        type("mira@a.example,jo"); answer(0)
        assertTrue(people.filter(sheet::visible).isEmpty())
        line.state.undoState.undo(); send().join()
        same(""); assertTrue(people.isEmpty()); assertTrue(sent.isEmpty())
    }

    /** At the speed of a hand, while the address before is still being checked. */
    @Test fun aNameBehindAnAddressKeepsItsSpace() = test {
        val bridge = launch { var next = 0; while (true) { if (next < answers.size) { delay(150); answers[next++].complete(true) } else delay(5) } }
        for (letter in "mira@a.example,jonas ") { type("$letter"); delay(110) }
        delay(700); same("jonas ")
        for (letter in "weber") { type("$letter"); delay(110) }
        delay(300); bridge.cancel()
        same("jonas weber"); assertEquals(listOf("mira@a.example"), people); assertEquals(1, answers.size)
    }

    @Test fun whatIsNoAddressKeepsItsSpace() = test {
        type("jonas "); ask(line.due()); repeat(5) { yield() }; answer(0, false); same("jonas ")
        type("weber"); same("jonas weber")
    }

    /** The sheet has sent the words. Then the field loses the hand, before it was drawn anew. */
    @Test fun whatWasSentIsNotAskedForAgain() = test {
        type("anna@x.example"); known = ""
        ask(line.due()); repeat(5) { yield() }
        same(""); assertTrue(answers.isEmpty())
    }

    @Test fun onlyCommasAreNothingToAsk() = test {
        type(", "); repeat(5) { yield() }
        same(""); assertNull(answers.firstOrNull())
    }
}
