// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

/** What stands in a field while one speaks into it: the text around the hand, and between it what was heard so far.
 *  The same as DictatedText.swift on the iPhone. */
class DictatedText(text: String, at: Int = text.length) {
    private val before: String
    private val after: String
    /** Parts that are finished. The recogniser changes only the last one. */
    private val kept = ArrayList<String>()
    private var part = ""

    init {
        val place = at.coerceIn(0, text.length)
        // Never between the halves of one sign.
        val cut = if (place in 1 until text.length && text[place - 1].isHighSurrogate() && text[place].isLowSurrogate()) place + 1 else place
        before = text.substring(0, cut)
        after = text.substring(cut)
    }

    /** The words of the part that is spoken now, all of them each time. After a pause some recognisers begin anew without
     *  saying so: what was heard before then stays. */
    fun hear(words: String) {
        val now = words.trim()
        if (now.isEmpty()) return
        if (beganAnew(now, part)) keep()
        part = now
    }

    /** This part is finished for good. */
    fun keep() {
        if (part.isNotEmpty()) kept.add(part)
        part = ""
    }

    private val front: String get() {
        val words = (kept + part).filter { it.isNotEmpty() }.joinToString(" ")
        return if (words.isEmpty()) before else before + (if (before.isEmpty() || before.last().isWhitespace()) "" else " ") + words
    }
    val text: String get() = front.let { it + (if (it != before && after.firstOrNull()?.isLetterOrDigit() == true) " " else "") + after }
    /** Behind the last word that was said. */
    val hand: Int get() = front.length

    private companion object {
        fun plain(words: String) = words.lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
        /** Far fewer words than before, and they begin differently: that is no correction. */
        fun beganAnew(words: String, part: String): Boolean {
            val new = plain(words)
            val old = plain(part)
            return old.size >= 3 && new.size * 2 <= old.size && new.firstOrNull() != old.first()
        }
    }
}
