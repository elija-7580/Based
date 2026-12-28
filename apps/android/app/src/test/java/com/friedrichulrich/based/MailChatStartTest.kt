// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.MailLine
import com.friedrichulrich.based.model.Told
import com.friedrichulrich.based.ui.MailPen
import com.friedrichulrich.based.ui.folds
import com.friedrichulrich.based.ui.holdsPicture
import com.friedrichulrich.based.ui.merged
import com.friedrichulrich.based.ui.returned
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailChatStartTest {
    @Test fun writtenOnSinceStays() {
        // The workspace knew what stands there.
        assertEquals("", merged("Hello", "", listOf("Hello")))
        // Sent, and written on: only what was sent goes, the longest that fits.
        assertEquals(" and more", merged("Hello and more", "", listOf("Hel", "Hello", "")))
        // Something is put in over words it doesn't know: they stay.
        assertEquals("Hello!", merged("Hello!", "/summary", listOf("Hello")))
        assertEquals("Else", merged("Else", "", listOf("Hello")))
    }

    @Test fun moreThanTwoLines() {
        assertFalse(folds("Not found", false))
        assertTrue(folds("One\ntwo", false))
        assertTrue(folds("a".repeat(61), false))
        assertTrue(folds("a".repeat(25), true))
        assertFalse(folds("a".repeat(25), false))
    }

    @Test fun returnInASubject() {
        assertTrue(returned("Hello", listOf("Hello", "")))
        // The keyboard corrects the last word with it.
        assertTrue(returned("Helo", listOf("Hello", "")))
        assertTrue(returned("Hello you", listOf("Hello", " you")))
        // Pasted lines.
        assertFalse(returned("", listOf("One", "two")))
        assertFalse(returned("One", listOf("One", "two", "")))
    }

    @Test fun nothingOnItsWayAnyMore() {
        val told = Told()
        told.add("a"); told.add("ab")
        told.rest()
        assertTrue(told.isNews("a", "ab"))
    }

    // A mail being written

    private fun line(text: String) = listOf(MailLine("text", null, if (text.isEmpty()) emptyList() else listOf(MailLine.Run(text))))
    private fun MailPen.says() = lines.joinToString("\n") { row -> row.runs.joinToString("") { it.t } }
    /** Each question stays open until the test answers it. */
    private class Desk {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val calls = ArrayList<CompletableDeferred<Int?>>()
        val pen = MailPen().apply { tells(scope) { CompletableDeferred<Int?>().also { calls.add(it) }.await() } }
    }

    @Test fun whatTheHandWroteCountsMore() {
        val desk = Desk()
        desk.pen.load(line("Hi"), 1)
        // Whoever opens a text goes on writing behind it.
        desk.pen.insert(" A")
        // Said before the workspace heard of the letters.
        desk.pen.renew(line("Hi there"), 2)
        assertEquals("Hi A", desk.pen.says())
        desk.calls[0].complete(2)
        assertEquals("Hi A", desk.pen.says())
        // Newer than the answer: that one counts.
        desk.pen.insert("B ")
        desk.pen.renew(line("Signed"), 3)
        desk.calls[1].complete(2)
        assertEquals("Signed", desk.pen.says())
        desk.scope.cancel()
    }

    @Test fun waitsForTheLastAnswer() {
        val desk = Desk()
        desk.pen.load(line(""), 1)
        desk.pen.insert("a")
        desk.pen.insert("b")
        val took = desk.scope.async { desk.pen.settled() }
        desk.calls[0].complete(null)
        assertFalse(took.isCompleted)
        desk.calls[1].complete(1)
        assertTrue(took.isCompleted)
        assertTrue(took.getCompleted())
        // Not taken: the next one who asks sends it once more.
        desk.pen.insert("c")
        desk.calls[2].complete(null)
        val again = desk.scope.async { desk.pen.settled() }
        assertEquals(4, desk.calls.size)
        desk.calls[3].complete(null)
        assertFalse(again.getCompleted())
        desk.scope.cancel()
    }

    @Test fun anAnswerThatNeverComesIsANo() {
        val desk = Desk()
        desk.pen.load(line(""), 1)
        desk.pen.insert("a")
        assertFalse(runBlocking { desk.pen.settled(20) })
        // It came after all.
        desk.calls[0].complete(1)
        assertTrue(runBlocking { desk.pen.settled(20) })
        desk.scope.cancel()
    }

    @Test fun chosenBackwardsIsChosenAllTheSame() {
        val desk = Desk()
        desk.pen.load(line("ABCDE"), 1)
        desk.pen.move(4, 2)
        desk.pen.toggle('b')
        assertEquals(listOf(MailLine("text", null, listOf(MailLine.Run("AB"), MailLine.Run("CD", "b"), MailLine.Run("E")))), desk.pen.lines)
        assertTrue(desk.pen.turned)
        desk.pen.insert("X")
        assertEquals("ABXE", desk.pen.says())
        desk.scope.cancel()
    }

    @Test fun onlyPicturesNearbyAreHeld() {
        assertTrue(holdsPicture(500f, 2000, false)); assertTrue(holdsPicture(500f, 2000, true))
        // Far below: not yet, whether seen before or not.
        assertFalse(holdsPicture(9000f, 2000, false)); assertFalse(holdsPicture(9000f, 2000, true))
        // Far above: once, for its height.
        assertTrue(holdsPicture(-9000f, 2000, false)); assertFalse(holdsPicture(-9000f, 2000, true))
    }

    @Test fun aLateSuggestionChangesNothing() {
        val desk = Desk()
        desk.pen.load(line(""), 1)
        desk.pen.insert("Ask @an")
        val (question, stand) = desk.pen.question to desk.pen.stand
        assertEquals("Ask @an", question)
        desk.pen.insert("n")
        desk.pen.insert("Anna", 3, question, stand)
        assertEquals("Ask @ann", desk.pen.says())
        desk.pen.insert("Anna", 4, desk.pen.question, desk.pen.stand)
        assertEquals("Ask Anna", desk.pen.says())
        desk.scope.cancel()
    }
}
