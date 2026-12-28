// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.PageDrafts
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.UnsentRow
import com.friedrichulrich.based.model.ListModel

/** The place above all groups, for a row that is wanted from the bar. */
internal const val TOP = "\u0000"

/** The field for a new row in a list: where it stands and what is in it. Nothing written there is ever lost, and nothing lands
 *  in a group or a view it wasn't written for. */
@Stable
internal class RowEntry(private val store: Store, private val page: String) {
    /** The group the field stands in, or `TOP` above all of them. Null while there is none. */
    var at by mutableStateOf<String?>(null); private set
    /** What the keyboard writes into. It is changed here at once and not with the next picture: after Return the field is empty before
     *  the next letter arrives, however fast that is. */
    val line = TextFieldState()
    /** The field as long as another group has the words: it stays empty until it goes. */
    val blank = TextFieldState()
    var words: String
        get() = line.text.toString()
        set(next) { line.setTextAndPlaceCursorAtEnd(next); keep() }
    /** Calls the keyboard back to the field that is open already. */
    var calls by mutableIntStateOf(0); private set
    /** What stands in the field came back, because the workspace did not take it. It waits without calling the keyboard, and in
     *  the store until it is on its way again. */
    var returned by mutableStateOf<UnsentRow?>(null); private set
    /** The view of the list the field was opened in, its project and day, and its first group. By the time it closes, others may stand here. */
    private var opened: String? = null
    private var there: String? = null
    private var first: String? = null
    /** Written for another view and put aside here. They are not offered again until something else stands here. */
    private val aside = ArrayList<UnsentRow>()
    private var gone = false

    init { store.recallRows(page) }

    /** The hand has written: it outlasts the app from here on. */
    fun keep() = store.writeRow(page, made(false)?.takeIf { it !== returned }, returned)

    private val list get() = store.lists[page]
    private val seat get() = list?.seat
    /** Which project and which day a new row would belong to. */
    val spot: String? get() = list?.let { listOf(it.scope, it.month?.day).joinToString("\n") }
    private val top get() = list?.sections?.firstOrNull { it.title != null }?.id

    /** The open field has its place on the screen. */
    val stands: Boolean get() = at?.let { list?.create != null && (it == TOP || shows(it)) } ?: true

    /** What has to be known about the words in the field, and which other ones wait. */
    val said: List<String> get() {
        val held = returned
        val rest = store.unsent[page].orEmpty().filter { it !== held }
        return listOfNotNull(
            held?.let { if (it.unsure) PageDrafts.UNSURE else if (home(it)) "Not added yet. Next tries again." else "Written for another view, day or project. Next adds it here." },
            rest.firstOrNull()?.let { "Not added yet: “" + it.title + "”" + if (rest.size > 1) " and ${rest.size - 1} more" else "" },
        )
    }

    private fun here() { opened = seat; there = spot; first = top }
    private fun home(note: UnsentRow) = note.seat == seat && note.spot == spot

    fun write(group: String) {
        if (at == group) { calls++; return }
        // What stands in the other group still belongs there.
        val held = returned
        val note = take()
        here()
        at = group
        note?.let { settle(it, held) }
    }

    /** Return keeps the field open for the next one; empty, it closes it. */
    fun add() { hand(take(sent = true) ?: return close()) }

    /** Whoever taps elsewhere has not thrown away what was written. */
    fun close() {
        if (at == null) return
        val held = returned
        val note = take()
        at = null
        if (note != null) { if (!home(note)) aside += note; settle(note, held) }
        offer()
    }

    /** The screen goes. */
    fun leave() { gone = true; close() }

    /** Another view of the list stands here now, or another day or project. What was written for the one before must not land in this one by itself. */
    fun moved() {
        val group = at
        if (group != null && opened == seat && there == spot) return
        aside.clear()
        if (group == null) return offer()
        val note = take()
        if (note == null && (group == TOP || shows(group))) { here(); return }
        at = null
        if (note != null) park(note) else offer()
    }

    /** One that waits goes back into the field: first those of this view, in their group, or above the list if that is gone. */
    fun offer() {
        if (gone || at != null || list?.create == null) return
        val all = store.unsent[page].orEmpty().filter { it !in aside }
        val note = all.firstOrNull(::home) ?: all.firstOrNull() ?: return
        line.setTextAndPlaceCursorAtEnd(note.title)
        returned = note
        here()
        at = if (home(note) && shows(note.place)) note.place else TOP
    }

    /** What stands in the field. Only Return sends something that came back to where the field stands now: until then it belongs
     *  where it was written, even if the field had to stand somewhere else. */
    private fun made(sent: Boolean): UnsentRow? {
        val title = words.trim()
        val place = at
        val held = returned
        if (place == null || title.isEmpty()) return null
        if (held == null || sent) return UnsentRow(title, place, opened, held?.at ?: System.currentTimeMillis(), there, first)
        return if (held.title == title) held else UnsentRow(title, held.place, held.seat, held.at, held.spot, held.first)
    }

    /** Empties the field. */
    private fun take(sent: Boolean = false): UnsentRow? {
        val note = made(sent)
        val held = returned
        line.clearText()
        returned = null
        store.writeRow(page, null, null)
        held?.let { store.dropRow(page, it) }
        return note
    }

    /** Untouched, what came back goes on waiting: it may have arrived after all, so only a hand sends it once more. */
    private fun settle(note: UnsentRow, held: UnsentRow?) = if (note === held) park(note) else hand(note)

    /** On its way to the group it was written in, never to another one. What does not arrive waits for a second try. */
    private fun hand(note: UnsentRow) {
        val above = note.place == TOP
        val group = if (above) note.first ?: top ?: "" else note.place
        if (store.listAt != page || !home(note) || list?.takes(group.takeIf { !above || it.isNotEmpty() }) != true) return park(note)
        store.addRow(page, note, group, above) { if (!it) park(note) }
    }

    /** Each one waits for itself: two titles never become one. */
    private fun park(note: UnsentRow) { store.keepRow(page, note); offer() }

    /** Its group is there and unfolded. The columns of a board don't fold. */
    private fun shows(group: String): Boolean {
        val now = list ?: return false
        return now.sections.any { it.id == group && (it.open != false || now.layout == ListModel.Layout.Board) } || now.lanes.orEmpty().any { lane -> lane.open && lane.sections.any { it.id == group } }
    }
}
