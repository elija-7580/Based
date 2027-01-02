// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.time.LocalDate
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** One page of a scan: a JPEG in three colours, upright, and its size in points of the picture. `whole` is what the camera saw, and
 *  `corners` is where in it this page was cut out. Only the page itself goes into the PDF. */
class ScanPage(val file: File, val width: Int, val height: Int, val whole: ScanWhole? = null, val corners: ScanCorners = ScanCorners.Full)

/** The picture a page is cut out of: upright, without what the camera wrote about the place, and never changed. */
class ScanWhole(val file: File, val width: Int, val height: Int) {
    companion object {
        /** So much is left to read when only a part of the picture is the page. */
        private const val EDGE = 3200

        /** How large the picture is kept. It never grows. */
        fun fit(width: Int, height: Int): Pair<Int, Int> {
            val by = EDGE.toDouble() / maxOf(width, height)
            return if (by >= 1) width to height else maxOf(1, (width * by).roundToInt()) to maxOf(1, (height * by).roundToInt())
        }
    }
}

/** Pages as one PDF, written by hand: the PdfDocument of Android keeps every picture without loss, which makes a receipt ten times
 *  as large. Each page is its JPEG as it is, with what was read on it as text above it that nobody sees. Nothing about the phone or the
 *  place is in it. */
object ScanPdf {
    /** More points than this show nothing more of a page of text, as on the iPhone. */
    private const val POINTS = 3_000_000
    /** The long side of A4 in hundredths of a point of the paper. */
    private const val EDGE = 84_200

    fun name(day: LocalDate) = "$day Scan.pdf"

    /** How large a picture goes into the PDF. It never grows. */
    fun fit(width: Int, height: Int): Pair<Int, Int> {
        val points = width.toLong() * height
        if (points <= POINTS) return width to height
        val by = sqrt(POINTS.toDouble() / points)
        return maxOf(1, (width * by).toInt()) to maxOf(1, (height * by).toInt())
    }

    /** The paper of a picture, in hundredths of a point. */
    fun paper(width: Int, height: Int): Pair<Int, Int> {
        val by = EDGE.toDouble() / maxOf(width, height)
        return maxOf(1, (width * by).roundToInt()) to maxOf(1, (height * by).roundToInt())
    }

    /** All of it or an error: half a PDF is none. `text` has the lines of every page, or is empty for pictures alone. */
    fun write(pages: List<ScanPage>, to: OutputStream, text: List<List<ScanLine>> = emptyList()) {
        require(pages.isNotEmpty()) { "A PDF needs a page." }
        require(text.isEmpty() || text.size == pages.size) { "Every page needs its own text." }
        val layers = pages.mapIndexed { at, page ->
            val (width, height) = paper(page.width, page.height)
            ScanText.layer(text.getOrNull(at).orEmpty(), page, width / 100.0, height / 100.0)
        }
        /** One font for all pages, behind them. It is only there when there is text. */
        val font = 3 + 3 * pages.size
        val out = Counted(to)
        /** Where each object begins. The first one has the number 1. */
        val places = ArrayList<Long>()
        fun begin() { places += out.count; out.say("${places.size} 0 obj\n") }
        fun thing(body: String) { begin(); out.say("$body\nendobj\n") }
        fun stream(about: String, length: Long, data: () -> Unit) {
            begin()
            out.say("<< $about/Length $length >>\nstream\n")
            val from = out.count
            data()
            if (out.count - from != length) throw IOException("A page changed while it was written.")
            out.say("\nendstream\nendobj\n")
        }

        // The second line tells programs that this is no plain text.
        out.say("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n")
        thing("<< /Type /Catalog /Pages 2 0 R >>")
        thing("<< /Type /Pages /Count ${pages.size} /Kids [${pages.indices.joinToString(" ") { "${3 + 3 * it} 0 R" }}] >>")
        pages.forEachIndexed { at, page ->
            val first = 3 + 3 * at
            val (width, height) = paper(page.width, page.height).let { number(it.first) to number(it.second) }
            val layer = layers[at]
            val drawn = "q $width 0 0 $height 0 0 cm /Im0 Do Q" + if (layer.isEmpty()) "" else "\n$layer"
            val fonts = if (layer.isEmpty()) "" else " /Font << /F0 $font 0 R >>"
            thing("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 $width $height] /Resources << /XObject << /Im0 ${first + 2} 0 R >>$fonts >> /Contents ${first + 1} 0 R >>")
            stream("", drawn.length.toLong()) { out.say(drawn) }
            stream("/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ", page.file.length()) {
                page.file.inputStream().use { it.copyTo(out) }
            }
        }
        if (layers.any(String::isNotEmpty)) thing("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
        val table = out.count
        out.say("xref\n0 ${places.size + 1}\n0000000000 65535 f \n")
        // Every line of this table has exactly 20 bytes.
        places.forEach { out.say(it.toString().padStart(10, '0') + " 00000 n \n") }
        out.say("trailer\n<< /Size ${places.size + 1} /Root 1 0 R >>\nstartxref\n$table\n%%EOF\n")
        out.flush()
    }

    /** With a point in every language. */
    private fun number(hundredths: Int) = "${hundredths / 100}.${(hundredths % 100).toString().padStart(2, '0')}"

    /** Knows how much has gone through. */
    private class Counted(private val to: OutputStream) : OutputStream() {
        var count = 0L
            private set
        fun say(text: String) = write(text.toByteArray(Charsets.ISO_8859_1))
        override fun write(byte: Int) { to.write(byte); count++ }
        override fun write(bytes: ByteArray, from: Int, length: Int) { to.write(bytes, from, length); count += length }
        override fun flush() = to.flush()
    }
}
