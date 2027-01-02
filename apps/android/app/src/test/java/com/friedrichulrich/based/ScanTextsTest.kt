// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.ui.Scan
import com.friedrichulrich.based.ui.ScanTexts
import java.io.File
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reading the pages of a scan, with an engine that says what the test wants. */
class ScanTextsTest {
    /** The phone around the reader: what lies at an address right now, and what the engine was asked. An answer of `null` is a page that
     *  can't be read, and no answer at all a page it hangs on. */
    private class Phone(patience: Long = 10_000, private val answers: Map<String, JsonElement?>) {
        val lent = HashMap<String, File>()
        val addresses = ArrayList<String>()
        val read = ArrayList<String>()
        var ended = 0
        val late = ArrayList<(JsonElement?) -> Unit>()
        val reader = ScanReader({ id, file -> lent.remove(id); if (file != null) lent[id] = file }, patience) { at, done ->
            if (at == null) { ended++; done(null); return@ScanReader }
            val name = lent.getValue(at.removePrefix(Host.PICKED)).name
            addresses += at
            read += name
            if (name in answers) { done(answers[name]); return@ScanReader }
            late.add(done)
        }
    }

    private fun page(name: String) = ScanPage(File(name), 900, 1200)
    private fun said(vararg lines: String) = json(mapOf("angle" to 0, "lines" to lines.mapIndexed { at, text -> mapOf("text" to text, "sure" to 90, "base" to listOf(90, 200 + 100 * at, 600, 200 + 100 * at), "height" to 40) }))
    private fun words(texts: ScanTexts, vararg pages: ScanPage) = texts.lines(pages.toList()).map { lines -> lines.map { it.text } }
    private suspend fun until(met: () -> Boolean) = withTimeout(5_000) { while (!met()) yield() }

    @Test fun everyPageIsReadOnceAndKeepsItsOwnText() = runBlocking<Unit> {
        val phone = Phone(answers = mapOf("one" to said("Invoice 7319"), "two" to said("Delivery 4817", "12,50 €")))
        val one = page("one"); val two = page("two"); val texts = ScanTexts()
        assertTrue(texts.read(phone.reader, listOf(one, two)))
        assertEquals(listOf(listOf("Invoice 7319"), listOf("Delivery 4817", "12,50 €")), words(texts, one, two))
        assertNull(texts.missing(listOf(one, two))); assertNull(texts.at)
        // Each at an address of its own. Nothing stays there, and the engine is gone with what it held.
        assertEquals(2, phone.addresses.toSet().size); assertTrue(phone.addresses.all { it.startsWith(Host.PICKED) })
        assertTrue(phone.lent.isEmpty()); assertEquals(1, phone.ended)
        // Once more, for example because the PDF did not get into the form.
        assertTrue(texts.read(phone.reader, listOf(one, two)))
        assertEquals(listOf("one", "two"), phone.read); assertEquals(1, phone.ended)
    }

    @Test fun aPageTakenOnceMoreIsReadOnceMoreAndOnlyThatOne() = runBlocking<Unit> {
        val phone = Phone(answers = mapOf("one" to said("Invoice 7319"), "two" to said("Blurred"), "better" to said("Delivery 4817")))
        val one = page("one"); val two = page("two"); val better = page("better"); val texts = ScanTexts()
        texts.read(phone.reader, listOf(one, two))
        texts.read(phone.reader, listOf(one, better))
        assertEquals(listOf("one", "two", "better"), phone.read)
        assertEquals(listOf(listOf("Invoice 7319"), listOf("Delivery 4817")), words(texts, one, better))
        // Nothing of the old one is left that could come into the PDF.
        assertEquals(listOf(emptyList<String>()), words(texts, two))
    }

    @Test fun pagesWithoutTextAreNamedOnce() = runBlocking<Unit> {
        val phone = Phone(answers = mapOf("one" to said("Invoice 7319"), "empty" to said(), "broken" to null, "blank" to said("~ |")))
        val one = page("one"); val empty = page("empty"); val broken = page("broken"); val blank = page("blank"); val texts = ScanTexts()
        texts.read(phone.reader, listOf(one, empty))
        assertEquals("No text found on page 2 of 2. You can scan again, or add the PDF as it is.", texts.missing(listOf(one, empty)))
        assertNull(texts.missing(listOf(one, empty)))
        // One more page without text: now all of them are named.
        texts.read(phone.reader, listOf(one, empty, broken, blank))
        assertEquals("No text found on pages 2 and 4 of 4. The text on page 3 of 4 couldn’t be read. You can scan again, or add the PDF as it is.", texts.missing(listOf(one, empty, broken, blank)))
        // It goes into the PDF as it is, without trying the same pages again.
        texts.read(phone.reader, listOf(one, empty, broken, blank))
        assertNull(texts.missing(listOf(one, empty, broken, blank)))
        assertEquals(listOf("one", "empty", "broken", "blank"), phone.read)
        assertEquals(listOf(listOf("Invoice 7319"), emptyList<String>(), emptyList<String>(), emptyList<String>()), words(texts, one, empty, broken, blank))
    }

    @Test fun whoSkipsTheTextDoesNotWait() = runBlocking<Unit> {
        val phone = Phone(answers = mapOf("one" to said("Invoice 7319")))
        val pages = listOf(page("one"), page("hangs")); val texts = ScanTexts()
        val reading = async { texts.read(phone.reader, pages) }
        until { phone.late.isNotEmpty() }
        assertEquals(1, texts.at)
        texts.skip()
        assertFalse(reading.await())
        assertNull(texts.at); assertTrue(phone.lent.isEmpty()); assertEquals(1, phone.ended)
        // What the engine still says then counts for nothing.
        phone.late.forEach { it(said("Too late")) }
        assertEquals(listOf(listOf("Invoice 7319"), emptyList<String>()), words(texts, pages[0], pages[1]))
    }

    @Test fun whoDiscardsTheScanLeavesNothingBehind() = runBlocking<Unit> {
        val phone = Phone(answers = emptyMap())
        val page = page("hangs"); val texts = ScanTexts()
        val sending = async { texts.read(phone.reader, listOf(page)) }
        until { phone.late.isNotEmpty() }
        texts.drop()
        sending.cancelAndJoin()
        assertNull(texts.at); assertNull(texts.gap); assertTrue(phone.lent.isEmpty()); assertEquals(1, phone.ended)
        assertEquals(listOf(emptyList<String>()), words(texts, page))
    }

    @Test fun aPageTheEngineHangsOnHoldsUpNoOther() = runBlocking<Unit> {
        val phone = Phone(patience = 50, answers = mapOf("two" to said("Delivery 4817")))
        val pages = listOf(page("hangs"), page("two")); val texts = ScanTexts()
        assertTrue(texts.read(phone.reader, pages))
        assertEquals(listOf(emptyList<String>(), listOf("Delivery 4817")), words(texts, pages[0], pages[1]))
        assertEquals("The text on page 1 of 2 couldn’t be read. You can scan again, or add the PDF as it is.", texts.missing(pages))
        // The one that hung was ended before the next page, and the last one after it.
        assertEquals(2, phone.ended); assertTrue(phone.lent.isEmpty())
    }

    @Test fun theNoteGoesWithTheNextStep() {
        val scan = Scan()
        assertTrue(scan.add(scan.begin(Scan.Work.Page)!!, page("one")))
        scan.texts.tell("No text found on page 1 of 1.")
        assertNotNull(scan.begin(Scan.Work.Pdf))
        assertNull(scan.texts.gap)
    }
}
