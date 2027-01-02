// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The text of a scan in its PDF, with made-up lines instead of a recognition. */
class ScanTextTest {
    @get:Rule val folder = TemporaryFolder()

    private fun page(name: String, width: Int = 1000, height: Int = 2000) =
        ScanPage(folder.newFile(name).apply { writeBytes(ByteArray(300) { (it * 7).toByte() }) }, width, height)
    private fun pdf(pages: List<ScanPage>, text: List<List<ScanLine>>) = ByteArrayOutputStream().also { ScanPdf.write(pages, it, text) }.toByteArray()
    private fun ByteArray.plain() = toString(Charsets.ISO_8859_1)

    private fun said(text: Any?, x: Number = 100, y: Number = 200, to: Number = 700, height: Any? = 50, sure: Any? = 90) =
        mapOf("text" to text, "sure" to sure, "base" to listOf(x, y, to, y), "height" to height)
    private fun answer(vararg lines: Any?, angle: Any? = 0): JsonElement = json(mapOf("angle" to angle, "lines" to lines.toList()))
    private fun read(page: ScanPage, vararg lines: Any?, angle: Double = 0.0) = ScanText.lines(answer(*lines, angle = angle), page)!!

    // What the recognition answers

    @Test fun aLineStaysWhereItIsSeen() {
        val line = read(page("one.jpg"), said(" Invoice 7319\n")).single()
        assertEquals("Invoice 7319", line.text)
        assertEquals(listOf(100.0, 200.0, 700.0, 200.0, 50.0), listOf(line.fromX, line.fromY, line.toX, line.toY, line.height))
    }

    @Test fun aLineOfATurnedPictureIsTurnedBack() {
        for (angle in listOf(0.05, -0.05)) {
            val line = read(page("$angle.jpg"), said("Invoice 7319", 500, 1000, 900), angle = angle).single()
            // The middle stays, and from there it goes up or down to the right.
            assertEquals(500.0, line.fromX, 0.001); assertEquals(1000.0, line.fromY, 0.001)
            assertEquals(500 + 400 * cos(angle), line.toX, 0.001); assertEquals(1000 - 400 * sin(angle), line.toY, 0.001)
        }
    }

    @Test fun nothingStandsBesideThePage() {
        val line = read(page("one.jpg"), said("Invoice 7319", -40, 1990, 1200), angle = -0.05).single()
        for (x in listOf(line.fromX, line.toX)) assertTrue("$x", x in 0.0..1000.0)
        for (y in listOf(line.fromY, line.toY)) assertTrue("$y", y in 0.0..2000.0)
    }

    @Test fun foldsAndShadowsAreNoText() {
        val page = page("one.jpg")
        assertEquals(emptyList<ScanLine>(), read(page))
        assertEquals(listOf("7"), read(page, said("Invoice", sure = 39), said("— | ."), said(""), said(null), said("7"), said("No width", to = 100), said("Flat", height = 0), said("Huge", height = 2001)).map { it.text })
    }

    @Test fun anAnswerThatIsNoneIsNoEmptyPage() {
        val page = page("one.jpg")
        for (wrong in listOf(null, json(null), json("text"), json(mapOf("lines" to emptyList<Any>())), json(mapOf("angle" to 0)), answer(angle = "NaN"), answer("Invoice"), answer(*Array(1001) { said("7") })))
            assertNull("$wrong".take(80), ScanText.lines(wrong, page))
    }

    // The PDF

    @Test fun theTextLiesUnseenOnItsLine() {
        val text = pdf(listOf(page("one.jpg")), listOf(listOf(ScanLine("Invoice 7319", 100.0, 200.0, 700.0, 200.0, 50.0)))).plain()
        assertTrue("/Im0 Do Q\nBT 3 Tr /F0 1 Tf\n35.0833 0.0000 0.0000 21.0500 42.1000 757.8000 Tm <496E766F6963652037333139> Tj\nET\nendstream" in text)
        assertTrue("/Resources << /XObject << /Im0 5 0 R >> /Font << /F0 6 0 R >> >>" in text)
        assertTrue("6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n" in text)
    }

    @Test fun lettersGoIntoThePdfAsWesternEuropeWritesThem() {
        fun letters(text: String) = Regex("<([0-9A-F]*)> Tj").find(pdf(listOf(page("p${text.hashCode()}.jpg")), listOf(listOf(ScanLine(text, 0.0, 9.0, 9.0, 9.0, 9.0)))).plain())?.groupValues?.get(1)
        assertEquals("C4D6DCE4F6FCDF80", letters("ÄÖÜäöüß€"))
        assertEquals("The dots come as a sign of their own", "FC", letters("u\u0308"))
        assertEquals("8431329393", letters("„12““"))
        assertEquals("What means something to a PDF", "285C293C3E3E", letters("(\\)<>>"))
        assertEquals("A ligature", "6669", letters("\uFB01")); assertEquals("Ω 🙂", "3F203F", letters("Ω 🙂"))
        assertEquals("One line stays one", "61206220632064", letters("a\nb\u00A0c\td\u200B\u0000"))
        assertNull("Nothing is left", letters("\u200B\u0007"))
    }

    @Test fun aPageWithoutTextIsItsPicture() {
        val pages = listOf(page("one.jpg"), page("two.jpg")); val line = ScanLine("4817", 100.0, 200.0, 700.0, 200.0, 50.0)
        val text = pdf(pages, listOf(emptyList(), listOf(line))).plain()
        assertTrue("/Resources << /XObject << /Im0 5 0 R >> >>" in text); assertTrue("/Resources << /XObject << /Im0 8 0 R >> /Font << /F0 9 0 R >> >>" in text)
        assertEquals(1, Regex("BT 3 Tr").findAll(text).count())
        assertTrue(pdf(pages, emptyList()).contentEquals(pdf(pages, listOf(emptyList(), emptyList()))))
        assertFalse("/Font" in pdf(pages, emptyList()).plain())
        assertThrows(IllegalArgumentException::class.java) { pdf(pages, listOf(listOf(line))) }
    }

    @Test fun theTableLeadsToEveryObjectWithText() {
        val text = pdf(listOf(page("one.jpg"), page("two.jpg")), listOf(listOf(ScanLine("Köln 7319", 100.0, 200.0, 700.0, 230.0, 50.0)), emptyList())).plain()
        val table = Regex("startxref\n(\\d+)\n%%EOF\n$").find(text)!!.groupValues[1].toInt()
        val count = 1 + 2 + 2 * 3 + 1
        assertTrue(text.startsWith("xref\n0 $count\n", table))
        text.substring(table + "xref\n0 $count\n".length).take(20 * count).chunked(20).drop(1).forEachIndexed { index, line ->
            assertTrue("Object ${index + 1}", text.startsWith("${index + 1} 0 obj\n", line.take(10).toInt()))
        }
        // Every stream is as long as it says.
        Regex("/Length (\\d+) >>\nstream\n").findAll(text).forEach { assertTrue(text.startsWith("\nendstream", it.range.last + 1 + it.groupValues[1].toInt())) }
    }

    @Test fun textIsWrittenTheSameInEveryLanguage() {
        val pages = listOf(page("one.jpg")); val lines = listOf(listOf(ScanLine("Köln 7319", 100.5, 200.25, 700.0, 230.0, 50.0))); val before = Locale.getDefault()
        try {
            Locale.setDefault(Locale.US); val here = pdf(pages, lines)
            Locale.setDefault(Locale.forLanguageTag("ar-EG-u-nu-arab")); assertTrue(here.contentEquals(pdf(pages, lines)))
        } finally { Locale.setDefault(before) }
    }

    /** Leaves a PDF behind that test/scan-text.test.mjs reads with PDF.js: two receipts at an angle and an empty page. */
    @Test fun aScanForPdfJs() {
        val pages = listOf(page("one.jpg", 1500), page("two.jpg", 1500), page("three.jpg", 1500))
        val text = listOf(
            read(pages[0], said("Papierwerk Köln GmbH", 300, 400, 1100), said("Invoice 7319", 300, 600, 900), said("Gesamt für Äpfel 12,50 €", 300, 800, 1200), said("(a\\) <b> >> ET Tj", 300, 1000, 1000), angle = 0.05),
            read(pages[1], said("Delivery 4817", 300, 600, 900), angle = -0.05),
            read(pages[2]),
        )
        val made = pdf(pages, text)
        assertTrue(made.isNotEmpty())
        System.getenv("BASED_SCAN_OUT")?.let { File(it).apply { mkdirs() }.resolve("made-up.pdf").writeBytes(made) }
    }
}
