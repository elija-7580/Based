// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalLayoutApi::class)
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.GithubModel
import com.friedrichulrich.based.model.Note

/** Why a page can only be read, and the way out: Trash, lock, import, shared. The workspace says what applies and checks
 *  every tap again (apps/web/src/mobile/pageNotes.ts). */
@Composable
fun PageNotes(shell: Shell, page: String, notes: List<Note>, modifier: Modifier = Modifier) = Column(modifier.fillMaxWidth().semantics { testTag = "page-notes" }, Arrangement.spacedBy(8.dp)) {
    notes.distinctBy { it.id }.forEach { note ->
        key(note.id) { NoteCard(shell.store, note, Modifier.fillMaxWidth().background(palette.well, RoundedCornerShape(20.dp)).padding(horizontal = 16.dp, vertical = 12.dp)) { button -> shell.store.act(Part.page, "note", note.id, button.id, seat = page) } }
    }
}

/** Between the sub-tasks and what is connected: the issue on GitHub. A row opens it there, the menu holds what can be done
 *  from here. */
@Composable
fun GithubPart(shell: Shell, model: GithubModel, follow: (String) -> Unit) = Column {
    val soft = { shell.haptics.play(Haptics.Kind.Soft) }
    Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Words("GitHub", Modifier.weight(1f).semantics { heading() }, Type.strong)
        if (model.tools.isNotEmpty()) MenuBox({ model.tools.map { tool -> Entry(tool.label, tool.symbol ?: "circle") { soft(); shell.store.act(Part.github, "tool", tool.id, seat = model.page) } } }) { open -> SignButton("ellipsis", "GitHub actions", Modifier.semantics { testTag = "row-github" }, color = palette.quiet, act = open) }
    }
    model.rows.distinctBy { it.id }.forEach { row ->
        key(row.id) {
            Row(Modifier.fillMaxWidth().press(row.link != null, "Open GitHub") { row.link?.let { soft(); follow(it) } }.heightIn(min = 48.dp).padding(vertical = 6.dp).semantics { testTag = "github-" + row.id }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                RowLine(row, Modifier.weight(1f)); SignView("arrow.up.forward", size = 17.dp, color = palette.quiet)
            }
        }
    }
    val labels = model.labels.orEmpty()
    if (labels.isNotEmpty()) FlowRow(Modifier.padding(vertical = 6.dp).clearAndSetSemantics { contentDescription = "Labels: " + labels.joinToString() }, Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
        labels.forEach { Words(it, Modifier.background(palette.grounds["gray"] ?: palette.well, RoundedCornerShape(7.dp)).padding(horizontal = 9.dp, vertical = 3.dp), Type.sub, lines = 1) }
    }
    (model.hints.orEmpty() + listOfNotNull(model.note)).forEach { Words(it, Modifier.padding(vertical = 6.dp), Type.sub, palette.quiet) }
}
