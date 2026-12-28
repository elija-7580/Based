// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.Tick
import com.friedrichulrich.based.model.read
import java.io.ByteArrayInputStream
import java.io.File
import java.util.UUID
import kotlinx.serialization.json.Json
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class RulesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun anAnswerThatCannotBeSentStillSaysSo() {
        val sent = ArrayList<Map<String, Any?>>()
        answered("so much", null) { message -> ("value" !in message).also { if (it) sent += message } }
        assertEquals(listOf(mapOf("error" to "This is too large for this device.")), sent)
        sent.clear()
        answered(true, null) { sent += it; true }
        answered(null, "Gone") { sent += it; true }
        assertEquals(listOf(mapOf("value" to true), mapOf("error" to "Gone")), sent)
    }

    @Test fun aWorkspaceThatKeepsEndingIsNotLoadedForEver() {
        val crashes = Crashes()
        assertEquals(listOf(true, true, false), listOf(0L, 10_000L, 20_000L).map(crashes::again))
        // Tried again by hand it gets the same chances, and one now and then never adds up.
        assertEquals(listOf(true, true, true, true), listOf(30_000L, 80_000L, 95_000L, 150_000L).map(crashes::again))
    }

    @Test fun aRefusedShareSaysWhy() {
        val plenty = 1L shl 40
        assertEquals("There is not enough free storage on this device.", refusal(java.io.IOException("ENOSPC"), 1000))
        assertEquals("This could not be stored. Try again.", refusal(java.io.IOException("?"), plenty))
        assertEquals("No.", refusal(Refused("No."), 1000))
        assertEquals(CaptureQueue.TooLarge().message, refusal(CaptureQueue.TooLarge(), plenty))
        assertEquals("Select a photo, a web link or some text.", refusal(IllegalArgumentException(), plenty))
    }

    @Test fun onlyAWholePairingLinkIsTaken() {
        val good = "based://pair?token=bdp_abc&url=https%3A%2F%2Fserver.example%3A8447"
        assertEquals(good, Routes.pairingLink(good))
        for (bad in listOf(
            "https://pair?token=bdp_abc&url=https://a.example", "based://open?token=bdp_abc&url=https://a.example", "based://pair/x?token=bdp_abc&url=https://a.example",
            "based://pair?token=abc&url=https://a.example", "based://pair?token=bdp_&url=https://a.example", "based://pair?token=bdp_abc", "based://pair?token=bdp_abc&url=javascript:alert(1)",
            "based://pair?token=bdp_abc&url=https://user:word@a.example", "based://pair?token=bdp_abc&url=https://a.example&more=1", "based://pair?token=bdp_abc&token=bdp_def", "based://pair", "",
            "based://pair?token=bdp_" + "a".repeat(5000) + "&url=https://a.example",
        )) assertNull(bad.take(80), Routes.pairingLink(bad))
    }

    @Test fun aNameNeverBecomesAWay() {
        assertEquals("passwd", Routes.fileName("../../etc/passwd"))
        assertEquals("x.pdf", Routes.fileName("C:\\Files\\x.pdf"))
        assertEquals("hidden", Routes.fileName("..hidden"))
        assertEquals("File", Routes.fileName("/"))
        assertEquals("File", Routes.fileName(".."))
        assertEquals(120, Routes.fileName("a".repeat(500)).length)
    }

    @Test fun readingStopsAtTheLimit() {
        assertEquals(10, readAtMost(ByteArrayInputStream(ByteArray(10)), 10).size)
        assertThrows(Exception::class.java) { readAtMost(ByteArrayInputStream(ByteArray(11)), 10) }
    }

    private fun capture(at: Long) = Capture(UUID.randomUUID().toString(), at, "share", "text/plain", "Note.txt")

    @Test fun whatWasSharedWaitsUntilItIsDone() {
        val queue = CaptureQueue(File(folder.root, "captures"))
        val late = capture(2); val early = capture(1)
        queue.Batch().use { it.append(late, byteArrayOf(2)); it.append(early, byteArrayOf(1)); assertEquals(0, queue.pending().size); it.commit() }
        assertEquals(listOf(early, late), queue.pending())
        assertArrayEquals(byteArrayOf(2), queue.read(late.id))
        queue.done(early.id)
        assertEquals(listOf(late), CaptureQueue(File(folder.root, "captures")).pending())
        queue.done(late.id)
        assertEquals(0, File(folder.root, "captures").list()!!.size)
    }

    @Test fun aShareThatBeginsAgainIsStoredOnce() {
        val home = File(folder.root, "captures")
        val queue = CaptureQueue(home)
        val share = java.util.UUID.randomUUID().toString()
        // Ended in the middle: what is left of it is not in the way.
        queue.Batch(share).append(capture(1), byteArrayOf(1))
        assertFalse(queue.holds(share))
        queue.Batch(share).use { it.append(capture(2), byteArrayOf(2)); it.commit() }
        assertTrue(queue.holds(share)); assertEquals(listOf(2L), queue.pending().map { it.at })
    }

    @Test fun everythingSharedArrivesOnce() {
        fun of(streams: List<String> = emptyList(), texts: List<String> = emptyList(), clip: List<String> = emptyList(), said: List<String> = emptyList(), subject: String? = null, images: Boolean = true) =
            pieces(streams, texts, clip, said, subject, images).map { it.first ?: "“${it.second}”" }
        assertEquals(listOf("a", "“A”", "b", "“B”"), of(listOf("a", "b"), listOf("A", "B"), listOf("a", "b"), listOf("A", "B")))
        assertEquals(listOf("a", "b", "“Both”"), of(listOf("a", "b"), listOf("Both")))
        // Only in the clip.
        assertEquals(listOf("a", "“A”"), of(clip = listOf("a"), said = listOf("A")))
        assertEquals(listOf("a", "“A”"), of(listOf("a"), said = listOf("A"), clip = listOf("a")))
        // The picture beside a link is only its preview.
        assertEquals(listOf("“Title\nhttps://example.org”"), of(texts = listOf("https://example.org"), clip = listOf("preview"), subject = "Title", images = false))
        assertThrows(IllegalArgumentException::class.java) { of() }
    }

    @Test fun aBatchThatBreaksLeavesNothing() {
        val queue = CaptureQueue(File(folder.root, "captures"))
        assertThrows(CaptureQueue.TooLarge::class.java) { queue.Batch().use { it.append(capture(1), byteArrayOf(1)); it.append(capture(2), ByteArray(CaptureQueue.MAX + 1)); it.commit() } }
        assertEquals(0, File(folder.root, "captures").list()!!.size)
        assertThrows(IllegalArgumentException::class.java) { queue.read("../x") }
    }

    @Test fun theWorkspaceMaySendMoreThanTheAppKnows() {
        assertEquals(Tick(3, "Wed"), read<Tick>(Json.parseToJsonElement("""[3,"Wed"]""")))
        assertNotNull(read<BarsState>(Json.parseToJsonElement("""{"tabs":[{"id":"home","label":"Home","symbol":"house","later":true}],"tab":"home","title":"Home","showsTitle":true,"actions":[],"covered":false,"look":"system","new":{}}""")))
        assertNull(read<Tick>(Json.parseToJsonElement("""{"day":3}""")))
    }

    // A page with text

    private fun line(id: String, text: String) = PageLine(id, "text", 0, listOf(PageLine.Run(text)))
    private var rev = 0
    private fun patch(at: Int, gone: Int, vararg lines: PageLine, ack: Int = 0, first: Boolean? = null, feed: String = "a") = PagePatch("p", feed, ++rev, ack, first, at, gone, lines.toList())

    @Test fun onlyWhatReallyDiffersGoesOut() {
        // Keyboards replace the whole word: "hel" became "hell".
        assertEquals(Typed(3, 3, 4), Typed(0, 3, 4).trim("hel\n", "hell\n", 4))
        // A correction in the middle: "teh cat" to "the cat".
        assertEquals(Typed(1, 3, 3), Typed(0, 3, 3).trim("teh cat\n", "the cat\n", 3))
        // The break behind a typed letter was counted as changed too.
        assertEquals(Typed(1, 1, 2), Typed(1, 2, 3).trim("-\n", "- \n", 2))
        // Never through the middle of an emoji: 😀 became 😁.
        assertEquals(Typed(0, 2, 2), Typed(0, 2, 2).trim("\uD83D\uDE00\n", "\uD83D\uDE01\n", 2))
    }

    @Test fun severalChangesAreOneEdit() {
        // Typed "ab" at 5, then the "b" was taken away again.
        assertEquals(Typed(5, 5, 6), Typed(5, 5, 6).and(6, 0, 1).and(6, 1, 0))
        // Then more than what was typed goes: the letters before and behind belong to the old text.
        assertEquals(Typed(3, 7, 3), Typed(5, 5, 7).and(3, 6, 0))
    }

    @Test fun textsAreComparedFromBothEnds() {
        assertEquals(1 to 2, apart("abcd", "aXcd"))
        assertEquals(3 to 0, apart("aaa", "aaaa"))
        assertEquals(0 to 0, apart("\uD83D\uDE00", "\uD83D\uDE01"))
        val starts = intArrayOf(0, 4, 5, 9)
        assertEquals(listOf(0, 0, 1, 2, 2, 2), listOf(0, 3, 4, 5, 8, 9).map { lineAt(it, starts) })
    }

    @Test fun aPageTakesItsChanges() {
        val doc = PageDoc("p")
        assertTrue(doc.take(patch(0, 0, line("1", "One"), line("2", "Two"), first = true)))
        assertEquals(0..1, doc.changed)
        doc.shown()
        assertTrue(doc.take(patch(1, 1, line("2", "Two!"), line("3", "Three"))))
        assertEquals(listOf("One", "Two!", "Three"), doc.lines.map { it.text })
        assertEquals(1..2, doc.changed)
        // Two changes before the field has taken over the first.
        assertTrue(doc.take(patch(0, 1)))
        assertEquals(0..1, doc.changed)
        // Not everything we sent is in there yet.
        assertEquals(1, doc.next())
        assertFalse(doc.settled)
        assertTrue(doc.take(patch(0, 0, ack = 1)))
        assertTrue(doc.settled)
        // A part of another feed, or of lines that never came: the workspace has to start again.
        assertFalse(doc.take(patch(0, 0, feed = "b")))
        assertFalse(doc.take(patch(5, 1)))
    }

    @Test fun aNewBeginningTakesNoNumberTwice() {
        val doc = PageDoc("p")
        doc.take(patch(0, 0, line("1", "One"), first = true))
        repeat(2) { doc.next() }
        // The workspace begins anew while the second edit is on its way to it. Nothing is waited for.
        assertTrue(doc.take(patch(0, 0, line("1", "One"), first = true)))
        assertTrue(doc.settled)
        // It answers that one, and passes over every edit whose number isn't higher.
        assertTrue(doc.take(patch(0, 1, line("1", "One!"), ack = 2)))
        assertTrue(doc.settled)
        assertEquals(3, doc.next())
        assertFalse(doc.settled)
        assertTrue(doc.take(patch(0, 0, ack = 3)))
        assertTrue(doc.settled)
    }

    @Test fun anAddressBecomesWhole() {
        assertEquals("https://based.example", wholeLink(" based.example "))
        assertEquals("mailto:mia@based.example", wholeLink("mia@based.example"))
        assertEquals("based://page/1", wholeLink("based://page/1"))
        assertEquals("", wholeLink("  "))
    }
}
