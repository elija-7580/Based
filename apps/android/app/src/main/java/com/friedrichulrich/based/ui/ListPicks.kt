// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section

@Composable
fun PickSign(on: Boolean) = Box(Modifier.size(28.dp), Alignment.Center) { SignView(if (on) "checkmark.circle.fill" else "circle", size = 25.dp, color = if (on) palette.action else palette.quiet) }

/** The rows while several are being chosen: a tap chooses one, nothing else happens to it. */
fun LazyListScope.picking(store: Store, section: Section, picks: ListModel.Picks, letter: Boolean, list: String, seat: String?) {
    val rows = store.rows(section.rows, list).distinctBy { it.id }
    if (rows.isEmpty()) return
    title(section.id, section.title)
    items(rows, { section.id + "/" + it.id }, { "pick" }) { row ->
        GroupPiece(row === rows.first(), row === rows.last(), 56.dp) { PickRow(store, row, row.id in picks.ids, letter, seat) }
    }
    gap(section.id, 18.dp)
}

@Composable
private fun PickRow(store: Store, row: RowModel, on: Boolean, letter: Boolean, seat: String?) =
    Row(Modifier.fillMaxWidth().press(role = Role.Checkbox) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.list, "pick", row.id, seat = seat) }.semantics { selected = on; testTag = "pick-row" }
        .heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        PickSign(on)
        if (letter) LetterLine(row, Modifier.weight(1f).padding(start = 8.dp)) else RowLine(row, Modifier.weight(1f))
    }

/** How many are chosen, and what can be done with them. It stands where the row at the bottom was. */
@Composable
fun PickBar(store: Store, picks: ListModel.Picks, seat: String?, modifier: Modifier = Modifier) {
    val room = LocalRoom.current
    val some = picks.ids.isNotEmpty()
    // The room ends 8 dp above the row that stood here. On the way to the search it is smaller for a moment.
    Column(modifier.padding(horizontal = 16.dp).padding(bottom = (room.bottom - 60.dp).coerceAtLeast(0.dp)).widthIn(max = 560.dp).fillMaxWidth().pointerInput(Unit) {}, Arrangement.spacedBy(8.dp)) {
        // Every button says in full what it takes along, with larger text in a line of its own.
        Beside(Modifier.fillMaxWidth().floats(RoundedCornerShape(26.dp)).heightIn(min = 52.dp).padding(start = 20.dp, end = 8.dp), true, first = {
            Words(picks.title, Modifier.padding(vertical = 8.dp).semantics { testTag = "pick-title" }, Type.sub.semi().digits(), lines = 1)
        }) { Row(verticalAlignment = Alignment.CenterVertically) {
            picks.all?.let { TextButton(it, style = Type.sub.medium()) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.list, "pickAll", seat = seat) } }
            TextButton(picks.done, Modifier.semantics { testTag = "pick-done" }, style = Type.sub.semi()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.list, "pickDone", seat = seat) }
        } }
        Row(Modifier.fillMaxWidth().floats().heightIn(min = 52.dp).padding(horizontal = 8.dp).alpha(if (some) 1f else 0.5f), Arrangement.SpaceAround, Alignment.CenterVertically) {
            picks.buttons.forEach { PickButton(store, it, picks.ids, seat) }
        }
    }
}

@Composable
private fun PickButton(store: Store, button: RowAction, ids: List<String>, seat: String?) {
    // The rows go along as they were counted here: if others are chosen by then, nothing happens to them.
    fun run(choice: String) { store.haptics.play(if (button.danger == true) Haptics.Kind.Medium else Haptics.Kind.Light); store.act(Part.list, "picked", button.id, choice, ids, seat = seat) }
    val sign = @Composable { act: () -> Unit -> SignButton(button.symbol ?: "circle", button.label, Modifier.semantics { testTag = "pick-" + button.id }, color = if (button.danger == true) palette.danger else palette.text, enabled = ids.isNotEmpty(), act = act) }
    val choices = button.choices
    if (choices != null) MenuBox({ choices.map { choice -> Entry(choice.label, choice.symbol, enabled = choice.disabled != true) { run(choice.id) } } }) { sign(it) } else sign { run("") }
}
