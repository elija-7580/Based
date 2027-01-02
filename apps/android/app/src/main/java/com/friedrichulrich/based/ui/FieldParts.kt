// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Choice

/** "+" at a field one writes in, in a conversation as in Ask Based: what may go along with the next message. */
@Composable
fun FieldMenu(store: Store, part: Part, items: List<Choice>) = MenuBox({
    items.map { it.tool { id, choice -> store.haptics.play(if (choice == null) Haptics.Kind.Soft else Haptics.Kind.Selection); if (choice == null) store.act(part, "menu", id) else store.act(part, "menu", id, choice) } }
}) { SignButton("plus", "Add and options", Modifier.semantics { testTag = part.name + "-menu" }, act = it) }

/** What goes along with the next message, above its text. A tap takes it away. */
@Composable
fun FieldChips(store: Store, part: Part, chips: List<Choice>) = Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(6.dp)) {
    chips.forEach { chip ->
        Box(Modifier.press(label = "Remove") { store.haptics.play(Haptics.Kind.Light); store.act(part, "chip", chip.id) }.heightIn(min = Finger), Alignment.Center) {
            Row(Modifier.background(palette.raised, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Words(chip.label, style = Type.sub, lines = 1); SignView("xmark", size = 13.dp, color = palette.quiet) }
        }
    }
}
