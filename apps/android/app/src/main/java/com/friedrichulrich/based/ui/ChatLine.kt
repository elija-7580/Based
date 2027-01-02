// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.os.SystemClock
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization

/** The text of a field that goes to Based, in a conversation and in Ask Based. The workspace knows it too: "@", "/" and the draft are its own.
 *  The keyboard writes into `state` itself. What is changed here stands there at once and not with the next picture, so no letter gets lost. */
@Stable
class ChatLine(start: String = "") {
    var state by mutableStateOf(TextFieldState(start))
        private set
    // A programmatic edit commits the IME's composition. Hide the sent prefix until the keyboard
    // finishes the next word. Neither the draft nor a second Send may include that prefix.
    private var hidden by mutableStateOf("")
    internal val skip: Int get() = if (state.text.startsWith(hidden)) hidden.length else 0
    val text: String get() = state.text.toString().drop(skip)
    /** Where the hand is, counted as JavaScript counts. */
    val hand: Int get() = (state.selection.end - skip).coerceAtLeast(0)
    val empty: Boolean get() = text.isBlank()

    private fun trimSent() {
        val n = skip
        hidden = ""
        if (n > 0) state.edit { replace(0, n, "") }
    }

    /** What the workspace has heard last, or put here itself. */
    private var known = start
    private var knownAt = start.length
    private var once = Once()
    private var sent: String? = null
    private var sentAt = 0L

    /** Tells the workspace the text and the hand, if it doesn't know them yet. A hand that only moved in a text that is on its way
     *  says nothing: that would bring the text back as a draft. */
    fun tell(typed: (String, Int) -> Unit) {
        if (hidden.isNotEmpty() && state.composition == null) trimSent()
        val now = text
        val at = hand
        if (now == known && (at == knownAt || now == sent)) return
        known = now
        knownAt = at
        typed(now, at)
    }

    /** True when this text may go. It stands here until the workspace has emptied the field, and a second tap would send it again. */
    fun send(now: Long = SystemClock.uptimeMillis()): Boolean {
        if (!once.may(text, now)) return false
        sent = text
        sentAt = now
        return true
    }

    /** A text went a moment ago. "Stop" then stands where "Send" was, and the second tap of a double one must not end the answer. */
    fun justSent(now: Long = SystemClock.uptimeMillis()) = now - sentAt < 600

    // A final IME edit can arrive after the web view has changed conversations. Keep the old
    // input connection apart and only apply its correction over the very draft it belonged to.
    private class Leaving(val id: String, val known: String, val field: TextFieldState, val prefix: String)
    private var previous: Leaving? = null

    /** Another conversation, with a text of its own. What was sent in the one before says nothing about this one. */
    fun other(next: String, leaving: String, entering: String, typed: (String, Int) -> Unit) {
        val back = previous?.takeIf { it.id == entering && it.known == next }
        previous = if (sent == null) Leaving(leaving, known, state, hidden) else null
        tell(typed)
        sent = null
        sentAt = 0
        once = Once()
        known = next
        knownAt = next.length
        hidden = ""
        state = TextFieldState(back?.field?.text?.toString()?.removePrefix(back.prefix) ?: next)
    }

    /** The workspace puts `next` here, or empties the field after sending. What the hand has written since stays, wherever the hand
     *  is by now, and the workspace hears of it. `over`: what the workspace knew to stand here. */
    fun follow(next: String, over: List<String>?, typed: (String, Int) -> Unit) {
        val old = sent
        val was = text
        val left = if (over != null) merged(was, next, over) else if (next.isEmpty() && old != null) was.removePrefix(old) else next
        sent = null
        once = Once()
        known = next
        knownAt = next.length
        if (left != was) {
            // Only the beginning goes: the hand stays at its letter.
            if (left.isNotEmpty() && was.endsWith(left)) {
                hidden = state.text.dropLast(left.length).toString()
            } else {
                hidden = ""
                state.setTextAndPlaceCursorAtEnd(left)
            }
        }
        tell(typed)
    }

    /** Puts `more` where the hand is, with a space before it if there is none. */
    fun insert(more: String, typed: (String, Int) -> Unit) {
        trimSent()
        state.edit {
            val from = selection.min
            val gap = if (from == 0 || asCharSequence()[from - 1].isWhitespace()) "" else " "
            replace(from, selection.max, gap + more)
            selection = TextRange(from + gap.length + more.length)
        }
        tell(typed)
    }

    /** Words that were spoken. They count as typed. */
    fun dictate(next: String, hand: Int, typed: (String, Int) -> Unit) {
        hidden = ""
        state.edit { replace(0, length, next); selection = TextRange(hand.coerceIn(0, next.length)) }
        tell(typed)
    }
}

/** What stands in a field after the workspace has put something into it. `over` is what it knew to stand there. If it is
 *  something else, that was written meanwhile and stays; only what was sent goes from its beginning. */
internal fun merged(text: String, put: String, over: List<String>): String =
    if (text in over) put else if (put.isNotEmpty()) text else text.removePrefix(over.filter { text.startsWith(it) }.maxByOrNull { it.length }.orEmpty())

/** The field of a `ChatLine`, without a frame of its own; it grows with its text. */
@Composable
fun ChatLineField(line: ChatLine, prompt: String, modifier: Modifier, enabled: Boolean, lines: Int, focus: FocusRequester, typed: (String, Int) -> Unit) {
    val tell by rememberUpdatedState(typed)
    LaunchedEffect(line.state) { snapshotFlow { Triple(line.text, line.hand, line.state.composition) }.collect { line.tell(tell) } }
    BasicTextField(line.state, modifier.fillMaxWidth().focusRequester(focus), enabled = enabled, textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
        outputTransformation = { val n = line.skip; if (n > 0) replace(0, n, "") },
        lineLimits = TextFieldLineLimits.MultiLine(1, lines), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        decorator = { inner -> Box { if (line.text.isEmpty()) Words(prompt, style = Type.body, color = palette.quiet, lines = 1); inner() } })
}
