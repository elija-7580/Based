// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.ComposeModel
import com.friedrichulrich.based.model.MailLine
import com.friedrichulrich.based.model.MailLook
import com.friedrichulrich.based.model.MailText
import com.friedrichulrich.based.model.leftOf
import com.friedrichulrich.based.model.read
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The rules of a formatted mail. They are those of MailField.swift, and what comes out is read by apps/web/src/mobile/mailText.ts. */
class MailTextTest {
    private fun line(kind: String, vararg runs: MailLine.Run, start: Boolean? = null) = MailLine(kind, start, runs.toList())
    private fun run(t: String, m: String? = null, link: String? = null) = MailLine.Run(t, m, link)
    private fun made(vararg lines: MailLine) = MailText().apply { load(lines.toList()) }
    /** Types at a caret, as the keyboard does. */
    private fun MailText.key(at: Int, words: String, look: MailLook = near(at, at)) = type(at, at, words, look, at)
    private fun MailText.delete(at: Int) = type(at - 1, at, "", MailLook.Plain, at)

    @Test fun whatWasNotTouchedGoesBackAsItCame() {
        val lines = listOf(
            line("text", run("Hi "), run("Lena", "b"), MailLine.Run("!", "iu", null, "4", "red")), line("text"),
            line("bullet", run("Tents")), line("bullet", run("Lamps", link = "https://a.example")), line("number", run("One")), line("number", run("Again"), start = true), line("quote", run("So 😀 it is")),
        )
        assertEquals(lines, MailText().apply { load(lines) }.read())
    }

    @Test fun onlyWhatALineHasIsSaid() {
        assertEquals("""{"kind":"text","runs":[]}""", json(line("text").plain).toString())
        assertEquals("""{"kind":"number","start":true,"runs":[{"t":"a","m":"bi","link":"https://a.example","size":"4","color":"red"},{"t":"b"}]}""",
            json(line("number", MailLine.Run("a", "bi", "https://a.example", "4", "red"), run("b"), start = true).plain).toString())
        assertEquals("""{"kind":"text","runs":[{"t":"a"}]}""", json(line("text", run("a"), start = false).plain).toString())
    }

    @Test fun whatIsLeftBehindAnAddress() {
        // Chosen after "Anna ", and written on before the answer.
        assertEquals("Bob", leftOf("Anna Bob", "Anna "))
        assertEquals("", leftOf("Anna ", "Anna "))
        assertEquals("Anna", leftOf("Anna", "Ann"))
        assertEquals("bob", leftOf("a@b.example, bob", "a@b.example"))
        assertEquals("Bob", leftOf("Bob", ""))
    }

    @Test fun sizeAndColourAreAFormatToo() {
        assertFalse(line("text", run("a")).styled)
        assertTrue(line("quote").styled); assertTrue(line("text", run("a", "b")).styled); assertTrue(line("text", run("a", link = "https://a.example")).styled)
        assertTrue(line("text", MailLine.Run("a", size = "4")).styled); assertTrue(line("text", MailLine.Run("a", color = "red")).styled)
    }

    @Test fun nothingIsOneEmptyLine() {
        val text = made()
        assertTrue(text.blank)
        assertEquals(listOf(line("text")), text.read())
        assertEquals(2, text.key(0, "Hi"))
        assertFalse(text.blank)
        assertEquals(listOf(line("text", run("Hi"))), text.read())
    }

    @Test fun returnGoesOnWithTheListAndEndsIt() {
        val text = made(line("bullet", run("Tents")))
        assertEquals(6, text.key(5, "\n"))
        assertEquals(listOf(line("bullet", run("Tents")), line("bullet")), text.read())
        // Return in the empty point: the letters stay as they are.
        assertEquals(6, text.key(6, "\n"))
        assertEquals("Tents\n\n", text.text.toString())
        assertEquals(listOf(line("bullet", run("Tents")), line("text")), text.read())
    }

    @Test fun deleteTakesThePointAwayFirst() {
        val text = made(line("text", run("a")), line("bullet", run("b")))
        assertEquals(2, text.delete(2))
        assertEquals(listOf(line("text", run("a")), line("text", run("b"))), text.read())
        assertEquals(1, text.delete(2))
        assertEquals(listOf(line("text", run("ab"))), text.read())
        // Deleted forwards, the lines join at once.
        val forwards = made(line("text", run("a")), line("bullet", run("b")))
        forwards.type(1, 2, "", MailLook.Plain, 1)
        assertEquals(listOf(line("text", run("ab"))), forwards.read())
    }

    @Test fun allDeletedLeavesALineOfText() {
        for (end in listOf(3, 4)) {
            val text = made(line("bullet", run("a")), line("bullet", run("b")))
            text.type(0, end, "", MailLook.Plain, -1)
            assertEquals(if (end == 4) listOf(line("text")) else listOf(line("bullet")), text.read())
        }
        val text = made(line("bullet", run("a")))
        assertEquals(1, text.type(0, 2, "x", MailLook.Plain, -1))
        assertEquals("x\n", text.text.toString())
    }

    @Test fun numbersCountOnAndBeginAnew() {
        val text = made(line("number", run("a")), line("number", run("b")), line("number", run("c"), start = true), line("text"), line("number", run("d"), start = true))
        assertEquals(listOf(1, 2, 1, 1, 1), text.rows.map { it.number })
        // Below another kind a list begins anyway: that need not be said.
        assertNull(text.read().last().start)
        // A break in the first point of the second list leaves its beginning where it is.
        text.key(5, "\n")
        assertEquals(listOf(null, null, true, null, null, null), text.read().map { it.start })
    }

    @Test fun aLineTurnsAndTurnsBack() {
        val text = made(line("text", run("a")), line("text", run("b")), line("text", run("c")))
        // The selection ends behind the second break, the third line is not touched.
        text.turn(0, 4, "quote")
        assertEquals(listOf("quote", "quote", "text"), text.read().map { it.kind })
        assertEquals("quote", text.kinds(0, 4))
        assertEquals("", text.kinds(0, 5))
        text.turn(2, 2, "text")
        assertEquals(listOf("quote", "text", "text"), text.read().map { it.kind })
    }

    @Test fun marksHoldForAllLetters() {
        val text = made(line("text", run("one", "b"), run(" two")), line("text", run("three", "bi")))
        assertEquals("b", text.marks(0, 3))
        assertEquals("", text.marks(0, 5))
        // The break between them has no look and is not asked.
        text.paint(3, 7) { it.with('b', true) }
        assertEquals("b", text.marks(0, 13))
        assertEquals(listOf(line("text", run("one two", "b")), line("text", run("three", "bi"))), text.read())
        text.paint(0, 13) { it.with('b', false) }
        assertEquals(listOf(line("text", run("one two")), line("text", run("three", "i"))), text.read())
        assertEquals("bius", "suib".fold(MailLook.Plain) { look, mark -> look.with(mark, true) }.marks)
    }

    @Test fun whatIsTypedBehindALinkIsNotPartOfIt() {
        val text = made(line("text", run("the "), run("shop", "b", "https://a.example"), run(" there")))
        assertEquals(MailLook("b"), text.near(8, 8))
        assertEquals("https://a.example", text.near(6, 6).link)
        assertEquals(MailLook.Plain, text.near(4, 4))
        assertEquals(Triple(4, 8, "https://a.example"), text.link(8, 8))
        assertEquals(Triple(4, 8, "https://a.example"), text.link(4, 4))
        assertEquals(Triple(2, 2, ""), text.link(2, 2))
        assertEquals(Triple(0, 3, ""), text.link(0, 3))
    }

    @Test fun signsNobodySeesStayOut() {
        assertEquals("a\nb\nc\nd\te", MailText.clean("a\r\nb\rc\u2028\uFFFCd\t\u0000e"))
        val text = made(line("text", run("ad")))
        assertEquals(5, text.key(1, "b\r\n c"))
        assertEquals(listOf(line("text", run("ab")), line("text", run(" cd"))), text.read())
    }

    @Test fun aStepBackBringsLookAndKindAgain() {
        val text = made(line("bullet", run("ab", "b")))
        text.key(2, "c"); text.key(3, "d")
        text.turn(0, 0, "text")
        assertEquals(0 to 0, text.undo(0, 0))
        assertEquals(listOf(line("bullet", run("abcd", "b"))), text.read())
        // Letters typed one after the other go together.
        assertEquals(2 to 2, text.undo(4, 4))
        assertEquals(listOf(line("bullet", run("ab", "b"))), text.read())
        assertNull(text.undo(2, 2))
        assertNotNull(text.undo(2, 2, true))
        assertEquals("abcd\n", text.text.toString())
    }

    /** Whatever the hand does, there is one look for every letter and one row for every break. */
    @Test fun itHoldsTogether() {
        val chance = java.util.Random(7)
        val text = made(line("number", run("one", "b")), line("text"), line("bullet", run("two", link = "https://a.example")))
        repeat(4000) {
            val from = chance.nextInt(text.length + 1)
            val to = (from + chance.nextInt(4)).coerceAtMost(text.length)
            when (chance.nextInt(8)) {
                0 -> text.turn(from.coerceAtMost(text.length - 1), to, listOf("text", "bullet", "number", "quote")[chance.nextInt(4)])
                1 -> text.paint(from, to) { look -> look.with("bius"[chance.nextInt(4)], chance.nextBoolean()) }
                2 -> text.undo(from, to, chance.nextBoolean())
                else -> { val at = text.type(from, to, listOf("", "a", "\n", "b\nc", "\n\n", "\r\nx\n")[chance.nextInt(6)], text.near(from, to), if (chance.nextBoolean()) to else -1); assertTrue(at in 0 until text.length) }
            }
            val lines = text.read()
            assertEquals(lines.size, text.rows.size)
            assertEquals(text.text.toString(), lines.joinToString("") { row -> row.runs.joinToString("") { it.t } + "\n" })
            assertEquals(lines, MailText().apply { load(lines) }.read())
        }
    }

    @Test fun aDraftIsReadWithItsLines() {
        val draft = read<ComposeModel>(Json.parseToJsonElement("""{"id":"d","title":"New message","to":[],"cc":[],"bcc":[],"copies":false,"subject":"","text":"","focus":"to","files":[],"problems":{},"send":"Send","body":{"rev":2,"lines":[{"kind":"bullet","start":true,"runs":[{"t":"a","m":"b","new":1}]}]},"suggest":{"rows":[{"id":"page:1","title":"Plan","lead":{"symbol":"doc"}}],"note":"Only you"}}"""))!!
        assertEquals(2, draft.body?.rev)
        assertEquals(listOf(line("bullet", run("a", "b"), start = true)), draft.body?.lines)
        assertEquals("Plan", draft.suggest?.rows?.single()?.title)
    }
}
