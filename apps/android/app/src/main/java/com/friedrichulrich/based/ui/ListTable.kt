// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.CellModel
import com.friedrichulrich.based.model.ColumnModel
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.PropertyModel
import com.friedrichulrich.based.model.RowModel

/** Names stay at the left edge, the other columns pass beside them. The names of the columns stand still at the top. */
@Composable
internal fun TableView(shell: Shell, name: String, list: ListModel, entry: String?, write: (String) -> Unit, top: String, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    LaunchedEffect(shell.screen) { if (shell.screen == name) shell.scrolled = false }
    BoxWithConstraints(Modifier.fillMaxSize().padding(horizontal = 8.dp).padding(bottom = 8.dp).clip(RoundedCornerShape(20.dp)).background(palette.card)) {
        val seen = maxWidth
        val scale = LocalDensity.current.fontScale.coerceIn(1f, 1.8f)
        val places = columnPlaces(list.columns.orEmpty())
        val columns = places.map { it.value }
        // Larger text needs wider columns, but at least one of them has to stay in sight.
        val widths = columns.map { (it.width.toFloat() * scale).dp }
        val first = minOf(seen * 0.56f, maxOf(168.dp, widths.firstOrNull() ?: 0.dp))
        val rest = columns.drop(1).zip(widths.drop(1))
        var total = first
        rest.forEach { total += it.second }
        val state = rememberScrollState()
        val high = 54.dp * scale
        Refreshed(shell, Part.list, 0.dp) {
            Column(Modifier.fillMaxSize().horizontalScroll(state).width(maxOf(seen, total))) {
                Row(Modifier.height(maxOf(36.dp, high * 0.7f))) {
                    Still(state, first) { ColumnName(columns.firstOrNull()?.label ?: "", Modifier.padding(start = 16.dp, end = 8.dp)) }
                    rest.forEach { (column, width) -> Box(Modifier.width(width).fillMaxHeight().padding(horizontal = 12.dp), side(column)) { ColumnName(column.label) } }
                }
                Line()
                LazyColumn(Modifier.fillMaxWidth().weight(1f).overKeys().semantics { testTag = "list-table" }, contentPadding = endRoom(56.dp)) {
                    list.sections.distinctBy { it.id }.forEach { section ->
                        section.title?.let { title -> item(section.id + "-head", "head") { GroupHead(shell, title, section, list.seat, Modifier.pinned(state).width(seen).padding(horizontal = Margin + 4.dp)) } }
                        val rows = store.rows(section.rows, "list:" + list.page).distinctBy { it.id }
                        items(rows.size, { section.id + "/" + rows[it].id }, { "row" }) { at ->
                            val row = rows[at]
                            Column(Modifier.animateItem()) {
                                Row(Modifier.height(high)) {
                                    Still(state, first) { TableName(store, row, list.seat) { orders(store, list, rows, at, section.id) + others(store, list, section, row) } }
                                    rest.forEachIndexed { index, (column, width) -> row.cells?.getOrNull(places[index + 1].index - 1)?.let { cell -> key(column.id) { TableCell(store, row, column, cell, list.seat, Modifier.width(width).fillMaxHeight()) } } }
                                }
                                Line()
                            }
                        }
                        // The next row, at the end of its group.
                        list.create?.takeIf { section.open != false && entry != top }?.let { create ->
                            item(section.id + "-new") { Box(Modifier.pinned(state).width(seen)) { if (entry == section.id) field(create, section.id, Modifier) else NewLine(create.label) { write(section.id) } } }
                        }
                    }
                    if (list.more == true) item(moreKey(list.sections.sumOf { it.rows.size })) { Box(Modifier.pinned(state).width(seen)) { More(store, Part.list, list.seat) } }
                    else if (columns.any { it.foot != null }) item("foot") {
                        Row(Modifier.height(high)) {
                            Still(state, first) { TableSum(columns.first(), Modifier.padding(start = 16.dp, end = 8.dp)) }
                            rest.forEach { (column, width) -> Box(Modifier.width(width).fillMaxHeight().padding(horizontal = 12.dp), side(column)) { TableSum(column) } }
                        }
                    }
                }
            }
        }
    }
}

/** Each column once, with its place among all: the cells of a row are counted by that. */
internal fun columnPlaces(columns: List<ColumnModel>) = columns.withIndex().distinctBy { it.value.id }

private fun side(column: ColumnModel) = if (column.end == true) Alignment.CenterEnd else Alignment.CenterStart

@Composable
private fun Line() = Box(Modifier.fillMaxWidth().height(0.7.dp).background(palette.line))

/** The first column with its edge, over which nothing else may lie. */
@Composable
private fun Still(state: ScrollState, width: Dp, content: @Composable BoxScope.() -> Unit) =
    Box(Modifier.zIndex(1f).pinned(state).width(width).fillMaxHeight().background(palette.card), Alignment.CenterStart) {
        content()
        Box(Modifier.align(Alignment.CenterEnd).width(1.dp).fillMaxHeight().background(palette.raised))
    }

@Composable
private fun ColumnName(text: String, modifier: Modifier = Modifier) = Words(text, modifier.semantics { heading() }, Type.foot.semi(), palette.quiet, 1)

@Composable
private fun TableName(store: Store, row: RowModel, seat: String?, extra: () -> List<Entry>) {
    val checks = row.lead?.check == true
    val done = row.lead?.on == true
    Row(Modifier.fillMaxSize().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        if (checks) CheckButton(store, row.title, done) { store.act(Part.list, "check", row.id, it, seat = seat) }
        HoldBox(store, Part.list, row, Modifier.weight(1f).fillMaxHeight().semantics { testTag = "row" }, extra, seat) {
            Row(Modifier.fillMaxSize().padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                row.lead?.emoji?.let { Words(it) }
                // Locked: how it stands, nothing to tap.
                row.lead?.state?.let { StateMark(it) }
                Text(row.title, Modifier.weight(1f), color = if (done) palette.quiet else palette.text, style = Type.body, textDecoration = if (done) TextDecoration.LineThrough else null, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun TableCell(store: Store, row: RowModel, column: ColumnModel, cell: CellModel, seat: String?, modifier: Modifier) {
    if (cell.check == true) {
        Answer(cell.on == true, { store.act(Part.list, "cell", row.id, column.id, it, seat = seat) }) { on, say ->
            Box(modifier.press(role = Role.Checkbox) { store.haptics.play(Haptics.Kind.Selection); say(!on) }
                .semantics { contentDescription = column.label + ", " + row.title; stateDescription = if (on) "On" else "Off"; toggleableState = ToggleableState(on) }.padding(horizontal = 12.dp), side(column)) { TickBox(on) }
        }
        return
    }
    val said = cellWords(cell)
    Box(modifier.press { store.tap(Part.list, row, seat) }.semantics { contentDescription = column.label + ", " + row.title; stateDescription = said }.padding(horizontal = 12.dp), side(column)) {
        val pills = cell.pills.orEmpty()
        when {
            cell.on != null -> SignView(if (cell.on) "checkmark" else "minus", size = 17.dp, color = palette.quiet)
            pills.isNotEmpty() -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PillWords(pills[0], Modifier.weight(1f, false))
                if (pills.size > 1) Words("+" + (pills.size - 1), style = Type.foot.digits(), color = palette.quiet)
            }
            cell.state != null -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { StateDisc(cell.state, 15.dp); Words(cell.text ?: "", style = Type.sub, lines = 1) }
            else -> Words(cell.text ?: "", style = Type.sub.digits(), lines = 2)
        }
    }
}

/** What a cell says, for TalkBack. */
internal fun cellWords(cell: CellModel): String = cell.on?.let { if (it) "On" else "Off" } ?: cell.text?.takeIf { it.isNotEmpty() } ?: cell.pills?.joinToString { it.label }?.takeIf { it.isNotEmpty() }
    ?: when (cell.state) { null -> "Empty"; "needs" -> "Needs you"; else -> cell.state.replaceFirstChar(Char::uppercase) }

/** The box and the pill of a property, as on its page (PageRow.kt). */
@Composable
private fun TickBox(on: Boolean) =
    Box(Modifier.size(24.dp).background(if (on) palette.action else Color.Transparent, RoundedCornerShape(8.dp)).then(if (on) Modifier else Modifier.border(1.5.dp, palette.quiet, RoundedCornerShape(8.dp))), Alignment.Center) { if (on) SignView("checkmark", size = 16.dp, color = Color.White) }

@Composable
private fun PillWords(pill: PropertyModel.Pill, modifier: Modifier) =
    Words(pill.label, modifier.background(palette.grounds[pill.color] ?: palette.well, RoundedCornerShape(7.dp)).padding(horizontal = 9.dp, vertical = 3.dp), Type.sub, lines = 1)

/** What a column adds up to. In a narrow one the value stands below its name. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TableSum(column: ColumnModel, modifier: Modifier = Modifier) {
    val foot = column.foot ?: return
    FlowRow(modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(6.dp, if (column.end == true) Alignment.End else Alignment.Start)) {
        Words(foot.label, style = Type.foot, color = palette.quiet, lines = 1)
        Words(foot.text, style = Type.foot.medium().digits(), lines = 1)
    }
}
