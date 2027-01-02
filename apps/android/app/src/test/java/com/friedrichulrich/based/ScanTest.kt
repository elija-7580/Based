// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.ui.Scan
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The pages of a scan and the PDF they become, with made-up bytes instead of pictures. */
class ScanTest {
    @get:Rule val folder = TemporaryFolder()

    private fun page(name: String, width: Int = 1500, height: Int = 2000, size: Int = 400): ScanPage {
        // Every byte there is, so nothing on the way may take them for text.
        val bytes = ByteArray(size) { (it * 7 + name.length).toByte() }
        return ScanPage(folder.newFile(name).apply { writeBytes(bytes) }, width, height)
    }

    /** The whole picture a page was cut out of. */
    private fun whole(name: String) = ScanWhole(folder.newFile(name).apply { writeBytes(ByteArray(9)) }, 3000, 4000)
    private fun page(name: String, whole: ScanWhole) = page(name).let { ScanPage(it.file, it.width, it.height, whole) }

    private fun pdf(vararg pages: ScanPage) = ByteArrayOutputStream().also { ScanPdf.write(pages.toList(), it) }.toByteArray()
    /** One letter for each byte. */
    private fun ByteArray.plain() = toString(Charsets.ISO_8859_1)

    /** A scan that has these pages. */
    private fun scan(vararg pages: ScanPage) = Scan().apply { pages.forEach { assertTrue(add(begin(Scan.Work.Page)!!, it)) } }

    // The PDF

    @Test fun twoPagesAreInThePdfAsTheyAre() {
        val one = page("one.jpg"); val two = page("second.jpg", 2000, 1500, 650)
        val text = pdf(one, two).plain()
        assertTrue(text.startsWith("%PDF-1.4\n")); assertTrue(text.endsWith("%%EOF\n"))
        assertTrue("/Type /Pages /Count 2 /Kids [3 0 R 6 0 R]" in text)
        for (page in listOf(one, two)) {
            val picture = page.file.readBytes().plain()
            assertTrue("/Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.file.length()} >>\nstream\n$picture\nendstream" in text)
        }
        assertTrue(text.indexOf(one.file.readBytes().plain()) < text.indexOf(two.file.readBytes().plain()))
        // Upright and lying, both with the long side of A4.
        assertTrue("/MediaBox [0 0 631.50 842.00]" in text); assertTrue("/MediaBox [0 0 842.00 631.50]" in text)
    }

    @Test fun theTableOfThePdfLeadsToEveryObject() {
        val text = pdf(page("one.jpg"), page("second.jpg")).plain()
        val table = Regex("startxref\n(\\d+)\n%%EOF\n$").find(text)!!.groupValues[1].toInt()
        val count = 1 + 2 + 2 * 3
        val head = "xref\n0 $count\n"
        assertTrue(text.startsWith(head, table))
        val lines = text.substring(table + head.length).take(20 * count).chunked(20)
        assertEquals("0000000000 65535 f \n", lines[0])
        lines.drop(1).forEachIndexed { index, line ->
            assertTrue(line, Regex("\\d{10} 00000 n \n").matches(line))
            assertTrue("Object ${index + 1}", text.startsWith("${index + 1} 0 obj\n", line.take(10).toInt()))
        }
        assertTrue(text.startsWith("trailer\n<< /Size $count /Root 1 0 R >>", table + head.length + 20 * count))
    }

    @Test fun thePdfSaysNothingAboutThePhone() {
        val text = pdf(page("one.jpg")).plain()
        listOf("/Info", "/Author", "/Producer", "/CreationDate", "one.jpg", folder.root.path).forEach { assertFalse(it, it in text) }
    }

    @Test fun aPdfIsWrittenTheSameInEveryLanguage() {
        val one = page("one.jpg", 1000, 1414); val before = Locale.getDefault()
        try {
            Locale.setDefault(Locale.US); val here = pdf(one)
            Locale.setDefault(Locale.forLanguageTag("ar-EG-u-nu-arab")); val there = pdf(one)
            assertTrue(here.contentEquals(there))
        } finally { Locale.setDefault(before) }
    }

    @Test fun halfAPdfIsNone() {
        assertThrows(IllegalArgumentException::class.java) { pdf() }
        val gone = page("gone.jpg").also { it.file.delete() }
        assertThrows(IOException::class.java) { pdf(page("one.jpg"), gone) }
    }

    @Test fun aPageIsNeverLargerThanItNeedsToBe() {
        assertEquals(1200 to 1600, ScanPdf.fit(1200, 1600))
        val (width, height) = ScanPdf.fit(6000, 8000)
        assertTrue(width.toLong() * height <= 3_000_000); assertEquals(0.75, width.toDouble() / height, 0.001)
        // A long receipt keeps a width, and the product of its sides doesn't overflow.
        val (narrow, long) = ScanPdf.fit(60, 100_000)
        assertTrue(narrow >= 1 && long > narrow)
        assertEquals(1, ScanPdf.fit(1, 90_000_000).first)
    }

    @Test fun thePaperHasTheLongSideOfA4() {
        assertEquals(63_150 to 84_200, ScanPdf.paper(1500, 2000)); assertEquals(84_200 to 63_150, ScanPdf.paper(2000, 1500))
        assertEquals(1, ScanPdf.paper(1, 90_000_000).first)
    }

    @Test fun aScanIsNamedAfterItsDay() = assertEquals("2027-01-02 Scan.pdf", ScanPdf.name(LocalDate.of(2027, 1, 2)))

    // The pages until then

    @Test fun pagesComeInTheirOrder() {
        val one = page("one.jpg"); val two = page("two.jpg")
        val scan = scan(one, two)
        assertEquals(listOf(one, two), scan.pages); assertTrue(scan.open); assertNull(scan.work); assertEquals(3, scan.next)
    }

    @Test fun aPageTakenOnceMoreTakesThePlaceOfTheOldOne() {
        val one = page("one.jpg"); val two = page("two.jpg"); val better = page("better.jpg")
        val scan = scan(one, two)
        scan.aim(0)
        assertEquals(1, scan.next)
        assertTrue(scan.add(scan.begin(Scan.Work.Page)!!, better))
        assertEquals(listOf(better, two), scan.pages); assertFalse(one.file.exists())
        // The next one is a new one again.
        assertEquals(3, scan.next)
    }

    @Test fun aPageThatCannotBeReadLeavesTheOthers() {
        val one = page("one.jpg"); val scan = scan(one)
        assertTrue(scan.fail(scan.begin(Scan.Work.Page)!!, "Page 2 could not be read. Scan again."))
        assertEquals(listOf(one), scan.pages); assertTrue(one.file.exists()); assertNull(scan.work)
        assertEquals("Page 2 could not be read. Scan again.", scan.fault)
        // The next try takes the message away.
        assertNotNull(scan.begin(Scan.Work.Page)); assertNull(scan.fault)
    }

    @Test fun onlyOneThingAtATime() {
        val one = page("one.jpg"); val scan = scan(one)
        val mine = scan.begin(Scan.Work.Pdf)
        assertNotNull(mine); assertNull(scan.begin(Scan.Work.Page)); assertNull(scan.begin(Scan.Work.Pdf))
        // What goes into the PDF right now doesn't change under it.
        scan.remove(0)
        assertEquals(listOf(one), scan.pages); assertTrue(one.file.exists())
    }

    @Test fun whoDiscardsAScanGetsNothingLater() {
        val one = page("one.jpg"); val late = page("late.jpg")
        val scan = scan(one)
        val mine = scan.begin(Scan.Work.Page)!!
        scan.drop()
        assertFalse(scan.open); assertFalse(one.file.exists())
        // The page still being read when it was discarded.
        assertFalse(scan.add(mine, late)); assertFalse(late.file.exists())
        assertFalse(scan.fail(mine, "Page 2 could not be read. Scan again."))
        assertTrue(scan.pages.isEmpty()); assertNull(scan.fault); assertFalse(scan.open)
    }

    @Test fun aLatePdfDoesNotEndTheNextScan() {
        val scan = scan(page("one.jpg"))
        val mine = scan.begin(Scan.Work.Pdf)!!
        scan.drop()
        val two = page("two.jpg")
        assertTrue(scan.add(scan.begin(Scan.Work.Page)!!, two))
        scan.done(mine)
        assertEquals(listOf(two), scan.pages); assertTrue(scan.open); assertTrue(two.file.exists())
    }

    @Test fun whenThePdfIsInItsPlaceNothingStaysOnThePhone() {
        val one = page("one.jpg"); val two = page("two.jpg"); val scan = scan(one, two)
        scan.done(scan.begin(Scan.Work.Pdf)!!)
        assertFalse(scan.open); assertNull(scan.work)
        assertEquals(emptyList<File>(), listOf(one, two).map { it.file }.filter { it.exists() })
    }

    // Its corners

    @Test fun aPageCutAgainKeepsItsWholePicture() {
        val picture = whole("whole.jpg"); val one = page("one.jpg", picture); val two = page("two.jpg")
        val scan = scan(one, two)
        scan.aim(0)
        val better = page("better.jpg", picture)
        assertTrue(scan.add(scan.begin(Scan.Work.Page)!!, better))
        assertEquals(listOf(better, two), scan.pages); assertFalse(one.file.exists()); assertTrue(picture.file.exists())
        scan.remove(0)
        assertFalse(better.file.exists()); assertFalse(picture.file.exists()); assertTrue(two.file.exists())
    }

    @Test fun aPageTakenOnceMoreTakesItsOldPictureAway() {
        val before = whole("before.jpg"); val after = whole("after.jpg")
        val scan = scan(page("one.jpg", before))
        scan.aim(0)
        assertTrue(scan.add(scan.begin(Scan.Work.Page)!!, page("two.jpg", after)))
        assertFalse(before.file.exists()); assertTrue(after.file.exists())
        scan.done(scan.begin(Scan.Work.Pdf)!!)
        assertFalse(after.file.exists())
    }

    @Test fun aLateCutComesToNoOtherScan() {
        val picture = whole("whole.jpg"); val scan = scan(page("one.jpg", picture))
        scan.aim(0)
        val mine = scan.begin(Scan.Work.Page)!!
        scan.drop()
        assertFalse(picture.file.exists())
        val late = page("late.jpg", picture)
        assertFalse(scan.add(mine, late)); assertFalse(late.file.exists()); assertTrue(scan.pages.isEmpty())
    }

    @Test fun withoutAPageThereIsNoScan() {
        val one = page("one.jpg"); val two = page("two.jpg"); val scan = scan(one, two)
        scan.remove(7); scan.remove(0)
        assertEquals(listOf(two), scan.pages); assertFalse(one.file.exists()); assertTrue(scan.open)
        scan.remove(0)
        assertFalse(scan.open); assertFalse(two.file.exists())
    }
}
