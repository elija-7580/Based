// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.delete
import androidx.compose.foundation.text.input.insert
import androidx.compose.runtime.Stable
import androidx.compose.ui.text.TextRange
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.leftOf
import kotlinx.coroutines.delay

/** Android doesn't tell about the delete key in an empty field. So there is always a sign without width in it, and when that
 *  goes, the last address goes. */
internal const val MARK = '\u200B'

/** So long nobody types before an address leaves the field. */
private const val REST = 200L

/** The text of a line of people while it becomes addresses. The keyboard writes into `state` itself, and an address leaves it only
 *  from the front: what is typed meanwhile keeps every letter. `typed` is the same text as the sheet knows it, `change` tells the
 *  sheet with each letter. */
@Stable
class PeopleLine(private val typed: () -> String, private val change: (String) -> Unit) {
    val state = typed().let { TextFieldState(MARK + it, TextRange(it.length + 1)) }
    val text: String get() = state.text.filter { it != MARK }.toString()

    /** What was finished and still waits for its answer. An address that leaves the field before it leaves these words as well. */
    class Due internal constructor(words: String) { var words = words; internal set }
    private val waiting = ArrayList<Due>()
    fun due(words: String = text) = Due(words).also { waiting += it }

    /** The hand has written. `gone`: the delete key in the empty field. `ends`: the words that a comma behind them finished. */
    fun wrote(buffer: TextFieldBuffer, gone: () -> Unit, ends: (Due) -> Unit) = with(buffer) {
        val old = originalText.filter { it != MARK }.toString()
        val cut = originalText.isNotEmpty() && (length == 0 || charAt(0) != MARK)
        for (at in length - 1 downTo 1) if (charAt(at) == MARK) delete(at, at + 1)
        if (length == 0 || charAt(0) != MARK) insert(0, MARK.toString())
        // The sheet has just taken something from the front, and this field was not drawn again yet.
        val known = typed()
        if (known != old && old.endsWith(known)) { val more = old.length - known.length; if (asCharSequence().startsWith(MARK + old.take(more))) delete(1, 1 + more) }
        selection = TextRange(selection.start.coerceAtLeast(1), selection.end.coerceAtLeast(1))
        val now = asCharSequence().drop(1).toString()
        if (cut && old.isEmpty() && now.isEmpty()) return@with gone()
        if (now == known) return@with
        change(now)
        // A comma ends an address, a space only a complete one: names have spaces too.
        val end = now.lastOrNull()
        if (now.length > known.length && (end == ',' || end == ';' || end == ' ' && '@' in now && '<' !in now)) ends(due(now))
    }

    /** The sheet itself has changed the text. */
    fun follow() {
        val next = typed()
        if (next == text) return
        if (text.endsWith(next)) cut(text.length - next.length) else state.edit { replace(1, length, next) }
    }

    /** Asks the workspace for `person`, or for the words themselves, and takes them out of the field once they are an address. Null when
     *  nothing is left to ask. `writes`: the hand is still in this field. */
    suspend fun ask(due: Due, person: String? = null, writes: () -> Boolean, set: suspend (String) -> Boolean): Boolean? {
        try {
            val words = due.words.let { if (person == null) it.trim(*Apart) else it }
            // Whoever has gone on writing the same word means all of it.
            val own = if (words.isEmpty() || leftOf(text, words) != text) words else if (person == null) text.trim(*Apart) else words
            if (person == null && own.isEmpty()) { if (text.isNotEmpty() && text.trim(*Apart).isEmpty()) cut(text.length, tells = true); return null }
            if (!set(person ?: own)) {
                if (text != own && text.trim(*Apart) == own) strip(own)
                return false
            }
            // Taking it out starts the keyboard anew, and letters on their way get lost. Whoever still types has time.
            try { while (writes() && leftOf(text, own).isNotEmpty()) { val now = text; delay(REST); if (text == now) break } }
            // Also when the sheet goes meanwhile: the workspace has the address already.
            finally { take(own) }
            return true
        } finally { waiting -= due }
    }

    private fun take(done: String) {
        for (due in waiting) due.words = leftOf(due.words, done)
        cut(text.length - leftOf(text, done).length, tells = true)
    }

    /** Only what parts an address from the next goes. */
    private fun strip(own: String) {
        val from = 1 + text.indexOf(own)
        state.edit { delete(from + own.length, length); delete(1, from) }
        change(text)
    }

    private fun cut(letters: Int, tells: Boolean = false) {
        if (letters <= 0) return
        state.edit { delete(1, 1 + letters) }
        if (tells) change(text)
    }
}
