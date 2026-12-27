// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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
    var words by mutableStateOf("")
    /** Calls the keyboard back to the field that is open already. */
    var calls by mutableIntStateOf(0); private set
    /** What stands in the field came back, because the workspace did not take it. It waits without calling the keyboard, and in
     *  the store until it is on its way again. */
    var returned by mutableStateOf<UnsentRow?>(null); private set
    /** The view of the list the field was opened in. By the time it closes, another one may stand here. */
    private var opened: String? = null
    private var gone = false

    private val list get() = store.lists[page]
    private val seat get() = list?.seat

    /** The open field has its place on the screen. */
    val stands: Boolean get() = at?.let { list?.create != null && (it == TOP || shows(it)) } ?: true

    fun write(group: String) {
        if (at == group) { calls++; return }
        // What stands in the other group still belongs there.
        val note = take()
        opened = seat
        at = group
        note?.let(::hand)
    }

    /** Return keeps the field open for the next one; empty, it closes it. */
    fun add() { hand(take(sent = true) ?: return close()) }

    /** Whoever taps elsewhere has not thrown away what was written. */
    fun close() {
        if (at == null) return
        val note = take()
        at = null
        note?.let(::hand)
        offer()
    }

    /** The screen goes. */
    fun leave() { gone = true; close() }

    /** Another view of the list stands here now. What was written for the one before must not land in this one by itself. */
    fun moved() {
        val group = at ?: return
        if (opened == seat) return
        val note = take()
        if (note == null && (group == TOP || shows(group))) { opened = seat; return }
        at = null
        if (note != null) park(note) else offer()
    }

    /** The first one that waits goes back into the field: in its group, or above the list if that is gone. */
    fun offer() {
        if (gone || at != null || list?.create == null) return
        val note = store.unsent[page]?.firstOrNull() ?: return
        words = note.title
        returned = note
        opened = seat
        at = if (note.seat == seat && shows(note.place)) note.place else TOP
    }

    /** Empties the field. */
    private fun take(sent: Boolean = false): UnsentRow? {
        val title = words.trim()
        val held = returned
        words = ""
        returned = null
        held?.let { store.dropRow(page, it) }
        val place = at
        if (place == null || title.isEmpty()) return null
        // Untouched it still belongs where it was written, even if the field had to stand somewhere else.
        if (!sent && held?.title == title) return held
        return UnsentRow(title, place, opened, held?.at ?: System.currentTimeMillis())
    }

    /** On its way to the group it was written in, never to another one. What does not arrive waits for a second try. */
    private fun hand(note: UnsentRow) {
        val top = note.place == TOP
        if (store.listAt != page || note.seat != seat || list?.takes(note.place.takeIf { !top }) != true) return park(note)
        store.addRow(note, if (top) list?.sections?.firstOrNull { it.title != null }?.id ?: "" else note.place, top) { if (!it) park(note) }
    }

    /** Each one waits for itself: two titles never become one. */
    private fun park(note: UnsentRow) { store.keepRow(page, note); offer() }

    /** Its group is there and unfolded. The columns of a board don't fold. */
    private fun shows(group: String): Boolean {
        val now = list ?: return false
        return now.sections.any { it.id == group && (it.open != false || now.layout == ListModel.Layout.Board) } || now.lanes.orEmpty().any { lane -> lane.open && lane.sections.any { it.id == group } }
    }
}
