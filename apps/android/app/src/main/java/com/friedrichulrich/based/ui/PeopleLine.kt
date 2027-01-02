// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.delete
import androidx.compose.foundation.text.input.insert
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.leftOf
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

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
    /** What the field and the sheet had in common last. Whoever says something else has changed it. */
    private var agreed = typed()

    /** What was finished and still waits for its answer. An address that leaves the field before it leaves these words as well. */
    class Due internal constructor(words: String) { var words = words; internal set }
    private val waiting = ArrayList<Due>()
    private fun wait(words: String) = Due(words).also { waiting += it }
    /** All that stands here now is meant. */
    fun due(): Due { sync(); return wait(text) }

    /** The hand has written. `gone`: the delete key in the empty field. `ends`: the words that a comma behind them finished. */
    fun wrote(buffer: TextFieldBuffer, gone: () -> Unit, ends: (Due) -> Unit) = with(buffer) {
        val old = originalText.filter { it != MARK }.toString()
        val cut = originalText.isNotEmpty() && (length == 0 || charAt(0) != MARK)
        for (at in length - 1 downTo 1) if (charAt(at) == MARK) delete(at, at + 1)
        if (length == 0 || charAt(0) != MARK) insert(0, MARK.toString())
        // The sheet has just taken something from the front, and this field was not drawn again yet.
        val more = taken(old)
        if (more > 0 && asCharSequence().startsWith(MARK + old.take(more))) delete(1, 1 + more)
        val known = old.drop(more)
        selection = TextRange(selection.start.coerceAtLeast(1), selection.end.coerceAtLeast(1))
        val now = asCharSequence().drop(1).toString()
        if (cut && old.isEmpty() && now.isEmpty()) return@with gone()
        if (now != typed()) change(now)
        agreed = now
        if (now == known) return@with
        // A comma ends an address, a space only a complete one: names have spaces too.
        val end = now.lastOrNull()
        if (now.length > known.length && (end == ',' || end == ';' || end == ' ' && open(now).let { '@' in it && '<' !in it })) ends(wait(now))
    }

    /** What is behind the addresses that still wait for their answer. */
    private fun open(now: String) = waiting.map { leftOf(now, it.words) }.minByOrNull { it.length } ?: now

    /** How many letters the sheet has taken from the front of `here` since both agreed. */
    private fun taken(here: String): Int {
        val next = typed()
        val more = agreed.length - next.length
        return if (more > 0 && agreed.endsWith(next) && here.startsWith(agreed.take(more))) more else 0
    }

    /** Field and sheet say the same again. Undo and redo write past `wrote`, and the sheet changes its text by itself. What the
     *  sheet took from the front goes here as well; otherwise counts what stands in the field, for that is what one sees. */
    fun sync() {
        if (state.text.firstOrNull() != MARK) state.edit { insert(0, MARK.toString()) }
        val next = typed()
        if (next != text) {
            val more = taken(text)
            if (more > 0) state.edit { delete(1, 1 + more) } else if (text == agreed) state.edit { replace(1, length, next) }
        }
        tell()
    }

    private fun tell() {
        agreed = text
        if (typed() != agreed) change(agreed)
    }

    /** Asks the workspace for `person`, or for the words themselves, and takes them out of the field once they are an address. Null when
     *  nothing is left to ask. `writes`: the hand is still in this field.
     *  Only behind the gate, where field and sheet say the same. */
    suspend fun ask(due: Due, person: String? = null, writes: () -> Boolean, undo: suspend () -> Unit, set: suspend (String) -> Boolean): Boolean? {
        try {
            val words = due.words.let { if (person == null) it.trim(*Apart) else it }
            // Whoever has gone on writing the same word means all of it.
            val own = if (words.isEmpty() || leftOf(text, words) != text) words else if (person == null) text.trim(*Apart) else words
            if (person == null && own.isEmpty()) { if (text.isNotEmpty() && text.trim(*Apart).isEmpty()) cut(text.length); return null }
            // The check itself adds the mark. Finish the exchange even if the sheet leaves during the reply.
            val fits = withContext(NonCancellable) { set(person ?: own) }
            sync()
            if (!fits) {
                if (text != own && text.trim(*Apart) == own) strip(own)
                return false
            }
            // Undo can bypass wrote, also during the pause. A new word in place of ours stays intact.
            fun withdrawn() = own.isNotEmpty() && leftOf(text, own) == text
            // Taking it out starts the keyboard anew, and letters on their way get lost. Whoever still types has time.
            val withdrawnAfterCheck: Boolean
            try { while (!withdrawn() && writes() && leftOf(text, own).isNotEmpty()) { val now = text; delay(REST); if (text == now) break } }
            // Also when the sheet goes meanwhile: the workspace has the address already.
            finally {
                sync()
                withdrawnAfterCheck = withdrawn()
                if (withdrawnAfterCheck) withContext(NonCancellable) { undo() } else take(own)
            }
            return if (withdrawnAfterCheck) null else true
        } finally { waiting -= due }
    }

    private fun take(done: String) {
        for (due in waiting) due.words = leftOf(due.words, done)
        cut(text.length - leftOf(text, done).length)
    }

    /** Only what parts an address from the next goes. A space alone stays: it may be the one between two names. */
    private fun strip(own: String) {
        val from = 1 + text.indexOf(own)
        state.edit { if (asCharSequence().drop(from + own.length).any { it != ' ' }) delete(from + own.length, length); delete(1, from) }
        tell()
    }

    private fun cut(letters: Int) {
        if (letters > 0) state.edit { delete(1, 1 + letters) }
        tell()
    }
}

/** One address after the other, in one line of people. Whoever sends the sheet waits here as well, and then the sheet knows exactly
 *  what stands in the field. */
class PeopleGate {
    val mutex = Mutex()
    // Compose publishes the new recipient list before answering. Only the difference belongs to
    // this check: a paste may contain several addresses, some already there (also under another name).
    private var checking by mutableStateOf<Set<String>?>(null)
    private var unwanted by mutableStateOf(emptySet<String>())
    fun visible(id: String) = checking?.contains(id) != false && id !in unwanted

    suspend fun settled(remove: suspend (String) -> Boolean) = withLock { removeWithdrawn(remove) }
    private suspend fun removeWithdrawn(remove: suspend (String) -> Boolean): Boolean {
        for (id in unwanted) {
            if (!remove(id)) return false
            unwanted -= id
        }
        return true
    }

    suspend fun check(line: PeopleLine, due: PeopleLine.Due, person: String?, writes: () -> Boolean, marks: () -> Set<String>, set: suspend (String, Boolean) -> Boolean): Boolean? {
        try {
            var added = emptySet<String>()
            return line.ask(due, person, writes, undo = {
                unwanted = added
                removeWithdrawn { set(it, false) }
            }) { words ->
                if (!removeWithdrawn { set(it, false) }) return@ask false
                val before = marks()
                checking = before
                set(words, true).also { if (it) added = marks() - before }
            }
        } finally { checking = null }
    }

    /** The line on the screen, as long as it is there. */
    var line: PeopleLine? = null
    fun sync() { line?.sync() }
    suspend inline fun <T> withLock(act: () -> T) = mutex.withLock { sync(); act() }
}
