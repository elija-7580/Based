// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.text.Normalizer
import java.util.Locale
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** A line of text on a page. It stands on the way from one point to the other, in points of the picture with y downwards, so a page
 *  that was photographed at an angle keeps its text where it is seen. */
class ScanLine(val text: String, val fromX: Double, val fromY: Double, val toX: Double, val toY: Double, val height: Double)

/** The text of a page: out of the answer of the recognition, and into the PDF as a layer nobody sees. */
object ScanText {
    /** More than this is no page, it is a mistake. */
    private const val LINES = 1_000
    private const val LENGTH = 1_000
    /** Out of 100. Below this the recognition reads words into folds and shadows. */
    private const val SURE = 40.0
    /** Every letter of Courier is this wide, in parts of its size. So a line becomes exactly as long as on the picture. */
    private const val LETTER = 0.6
    private val PAPER = charset("windows-1252")

    /**
     * What the recognition (ocr/worker.js) says about `page`, checked: `{angle, lines: [{text, sure, base: [x0, y0, x1, y1], height}]}`.
     * It turned the picture by `angle` around its middle before it read, so the lines are turned back here. Empty for a page without
     * text, `null` for an answer that is none.
     */
    fun lines(answer: JsonElement?, page: ScanPage): List<ScanLine>? {
        val said = answer as? JsonObject ?: return null
        val angle = said["angle"].number ?: return null
        val all = said["lines"] as? JsonArray ?: return null
        if (all.size > LINES) return null
        return all.mapNotNull { line(it as? JsonObject ?: return null, angle, page) }
    }

    private fun line(said: JsonObject, angle: Double, page: ScanPage): ScanLine? {
        val text = said["text"].text?.take(LENGTH)?.trim().orEmpty()
        val base = (said["base"] as? JsonArray)?.mapNotNull { it.number }.orEmpty()
        val height = said["height"].number ?: return null
        if ((said["sure"].number ?: 0.0) < SURE || text.none(Char::isLetterOrDigit) || base.size != 4) return null
        val (fromX, fromY) = back(base[0], base[1], angle, page)
        val (toX, toY) = back(base[2], base[3], angle, page)
        if (height < 1 || height > maxOf(page.width, page.height) || hypot(toX - fromX, toY - fromY) < 1) return null
        return ScanLine(text, fromX, fromY, toX, toY, height)
    }

    /** From the turned picture to the picture as it is, and never beside it. */
    private fun back(x: Double, y: Double, angle: Double, page: ScanPage): Pair<Double, Double> {
        val middleX = page.width / 2.0
        val middleY = page.height / 2.0
        val right = x - middleX
        val down = y - middleY
        return (middleX + right * cos(angle) + down * sin(angle)).coerceIn(0.0, page.width.toDouble()) to
            (middleY + down * cos(angle) - right * sin(angle)).coerceIn(0.0, page.height.toDouble())
    }

    private val JsonElement?.number: Double? get() = (this as? JsonPrimitive)?.doubleOrNull?.takeIf(Double::isFinite)

    /** The lines as they go into the PDF, on paper of this size: found, marked and copied, but not drawn (`3 Tr`). Empty without text. */
    internal fun layer(lines: List<ScanLine>, page: ScanPage, width: Double, height: Double): String {
        val drawn = lines.mapNotNull { shown(it, width / page.width, height / page.height, height) }
        return if (drawn.isEmpty()) "" else drawn.joinToString("\n", "BT 3 Tr /F0 1 Tf\n", "\nET")
    }

    private fun shown(line: ScanLine, byX: Double, byY: Double, top: Double): String? {
        val letters = letters(line.text)
        // The paper counts from below.
        val right = (line.toX - line.fromX) * byX
        val up = (line.fromY - line.toY) * byY
        val long = hypot(right, up)
        if (letters.isEmpty() || long <= 0) return null
        val size = line.height * byY
        val letter = LETTER * letters.size
        val matrix = listOf(right / letter, up / letter, -up / long * size, right / long * size, line.fromX * byX, top - line.fromY * byY)
        // Two digits for each letter, so no sign in the text can end it or mean something to the PDF.
        return matrix.joinToString(" ") { number(it) } + " Tm <" + letters.joinToString("") { "%02X".format(Locale.ROOT, it.toInt() and 0xFF) } + "> Tj"
    }

    /** As the PDF writes letters: what Western Europe writes with, and a question mark for the rest. */
    private fun letters(text: String): ByteArray {
        val encoder = PAPER.newEncoder()
        val whole = Normalizer.normalize(text, Normalizer.Form.NFC)
        val made = StringBuilder()
        var at = 0
        while (at < whole.length) {
            val sign = Character.codePointAt(whole, at)
            val one = String(Character.toChars(sign))
            val kind = Character.getType(sign)
            at += one.length
            when {
                Character.isWhitespace(sign) || Character.isSpaceChar(sign) -> made.append(' ')
                kind == Character.CONTROL.toInt() || kind == Character.FORMAT.toInt() -> Unit
                encoder.canEncode(one) -> made.append(one)
                // A ligature or a raised digit is written out.
                else -> made.append(Normalizer.normalize(one, Normalizer.Form.NFKC).takeIf { encoder.canEncode(it) } ?: "?")
            }
        }
        return made.toString().trim().toByteArray(PAPER)
    }

    /** With a point in every language, and never with an exponent. */
    private fun number(value: Double): String {
        val parts = (value * 10_000).roundToLong()
        return (if (parts < 0) "-" else "") + abs(parts / 10_000) + "." + abs(parts % 10_000).toString().padStart(4, '0')
    }
}
