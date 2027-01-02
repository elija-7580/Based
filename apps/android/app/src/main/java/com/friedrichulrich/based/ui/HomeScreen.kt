// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section

/** Home: what waits for a decision first, then what you were at, the agents and their answers, today and the places.
 *  Its name stands in the capsule above, so it begins with the day. */
@Composable
fun HomeScreen(shell: Shell) {
    val store = shell.store
    val home = store.home ?: return
    val large = largeText()
    ScreenList(shell, "home", Part.home) {
        item("date") { Words(home.date, Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 14.dp).semantics { heading(); testTag = "home-date" }, Type.sub, palette.quiet) }
        home.note?.let { item("note") { Trouble(it, Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 16.dp)) } }
        store.approval?.let { item("approval") { Box(Modifier.padding(horizontal = Margin).padding(bottom = 22.dp).background(palette.card, CardShape).padding(16.dp)) { ApprovalCard(store, Part.approval, it) } } }
        store.waiting?.let { if (it.rows.isNotEmpty()) { rows(store, Part.waiting, "waiting", it.rows); gap("waiting") } }
        home.sections.forEach { section ->
            when {
                section.faces == true -> faces(section.id, section.title, section.rows) { store.tap(Part.home, it) }
                section.cards == true -> shelf(shell, section)
                section.tiles == true -> tiles(section, large) { store.tap(Part.home, it) }
                else -> section(store, Part.home, section)
            }
        }
    }
}

/** Places in two columns: a whole list of them would push everything else away. With very large text a name needs the whole width. */
private fun LazyListScope.tiles(section: Section, large: Boolean, open: (RowModel) -> Unit) {
    title(section.id, section.title)
    items(section.rows.chunked(if (large) 1 else 2), { section.id + "/" + it[0].id }) { pair ->
        Row(Modifier.padding(horizontal = Margin).padding(bottom = 10.dp), Arrangement.spacedBy(10.dp)) {
            pair.forEach { row ->
                Row(Modifier.weight(1f).press { open(row) }.background(palette.card, RoundedCornerShape(18.dp)).heightIn(min = 56.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    LeadView(row.lead)
                    Words(row.title, Modifier.weight(1f), lines = if (large) 2 else 1)
                    row.end?.let { Words(it, style = Type.sub.digits(), color = palette.quiet, lines = 1) }
                }
            }
            if (pair.size == 1 && !large) Spacer(Modifier.weight(1f))
        }
    }
    gap(section.id, 12.dp)
}

/** Cards to push sideways, edge to edge: what you were at. Its colour above, its sign half on it, the name below. */
private fun LazyListScope.shelf(shell: Shell, section: Section) {
    if (section.rows.isEmpty()) return
    title(section.id, section.title)
    item(section.id) {
        // All as high as the highest.
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = Margin, end = Margin, bottom = 22.dp).height(IntrinsicSize.Max), Arrangement.spacedBy(10.dp)) {
            section.rows.forEach { row -> key(row.id) {
                Box(Modifier.width(150.dp).fillMaxHeight().press { shell.store.tap(Part.home, row) }.shadow(2.dp, CardShape, ambientColor = Color.Black.copy(alpha = 0.15f), spotColor = Color.Black.copy(alpha = 0.15f)).clip(CardShape).background(palette.card)) {
                    Box(Modifier.fillMaxWidth().height(58.dp).background(palette.desk(row.cover?.color)))
                    Box(Modifier.offset(11.dp, 36.dp).size(40.dp).background(palette.card, RoundedCornerShape(13.dp)), Alignment.Center) { LeadView(row.lead) }
                    Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 82.dp, bottom = 13.dp)) {
                        Words(row.title, style = Type.body.medium(), lines = 2)
                        Words(row.end ?: " ", style = Type.foot, color = palette.quiet, lines = 1)
                    }
                }
            } }
        }
    }
}

/** The agents as round faces, to push sideways. A ring says that one is at work. */
fun LazyListScope.faces(id: String, title: String?, rows: List<RowModel>, open: (RowModel) -> Unit) {
    if (rows.isEmpty()) return
    title(id, title)
    item(id) {
        LazyRow(contentPadding = PaddingValues(horizontal = Margin - 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(bottom = 22.dp)) {
            items(rows, { it.id }) { row ->
                val works = row.lead?.state == "running"
                Column(Modifier.width(if (largeText()) 112.dp else 74.dp).press { open(row) }.semantics { if (works) stateDescription = "Working" }, Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally) {
                    Box(Modifier.size(64.dp).then(if (works) Modifier.border(2.5.dp, palette.action, CircleShape) else Modifier), Alignment.Center) {
                        if (row.lead?.letter != null) LetterMark(row.lead.letter, 56.dp, row.cover?.color)
                        else Box(Modifier.size(56.dp).background(palette.desk(row.cover?.color), CircleShape), Alignment.Center) { row.lead?.symbol?.let { SignView(it) } }
                    }
                    Words(row.title, style = Type.foot, lines = if (largeText()) 3 else 1, align = TextAlign.Center)
                }
            }
        }
    }
}

/** The inbox: swipe to finish or open, hold for both, a request opens as a sheet. */
@Composable
fun InboxScreen(shell: Shell) {
    val store = shell.store
    val inbox = store.inbox ?: return
    ScreenList(shell, "inbox", Part.inbox) {
        item("controls") {
            ControlRow {
                ShowMenu(shell, Part.inbox, views = inbox.views.map { it.copy(on = it.id == inbox.view) })
                Fill()
                val filters = inbox.filters.orEmpty()
                if (filters.isNotEmpty()) {
                    val chosen = inbox.filter ?: filters[0].id
                    MenuBox({ filters.map { choice -> Entry(choice.label, on = choice.id == chosen) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.inbox, "filter", choice.id) } } }) { SignButton("line.3.horizontal.decrease", "Filter", on = chosen != filters[0].id, act = it) }
                }
            }
        }
        inbox.empty?.let { item("empty") { EmptyScreen(shell, it, "tray", "crew" to "sun") } }
        inbox.sections.forEach { section(store, Part.inbox, it, 2) }
    }
}

/** Results under the search field in the bar. The workspace searches, this list shows. */
@Composable
fun SearchScreen(shell: Shell) {
    val store = shell.store
    val search = store.search ?: return
    ScreenList(shell, "search", null) {
        if (search.chips.isNotEmpty()) item("chips") {
            LazyRow(contentPadding = PaddingValues(horizontal = Margin), horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 14.dp).semantics { testTag = "search-chips" }) {
                items(search.chips, { it.id }) { chip -> Chip(chip.label, chip.on == true) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.search, "chip", chip.id) } }
            }
        }
        search.sections.forEach { section(store, Part.search, it) }
        search.status?.let { status ->
            item("status") {
                Row(Modifier.padding(horizontal = Margin + 4.dp).heightIn(min = Finger), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    if (search.retry != true) Ring(18.dp)
                    Words(status, Modifier.weight(1f), Type.sub, palette.quiet)
                    if (search.retry == true) TextButton("Retry") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.search, "retry") }
                }
            }
        }
        search.empty?.let { item("empty") { EmptyScreen(shell, it, "magnifyingglass") } }
    }
}

/** A choice that is on or off. */
@Composable
fun Chip(label: String, on: Boolean, act: () -> Unit) {
    Box(Modifier.heightIn(min = Finger).press(act = act).semantics { contentDescription = label; stateDescription = if (on) "On" else "Off" }, Alignment.Center) {
        Box(Modifier.heightIn(min = 36.dp).background(if (on) palette.text else palette.card, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp), Alignment.Center) { Words(label, style = Type.sub.medium(), color = if (on) palette.ground else palette.text, lines = 1) }
    }
}
