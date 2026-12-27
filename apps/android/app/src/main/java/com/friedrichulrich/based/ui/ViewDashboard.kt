// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.DashboardModel

private class Piece(val key: String, val content: @Composable () -> Unit)

/** The widgets of a dashboard one below the other, each a card. The whole view of one is a screen of its own, which the workspace opens. */
internal fun LazyListScope.widgets(store: Store, dashboard: DashboardModel, seat: String?) = dashboard.widgets.distinctBy { it.id }.forEach { widget ->
    val enter = { store.haptics.play(Haptics.Kind.Soft); store.act(Part.list, "widget", widget.id, seat = seat) }
    val pieces = buildList {
        add(Piece("head") { Column { WidgetHead(widget, enter); widget.chart?.let { chart ->
            Column((if (widget.open == true) Modifier.press(act = enter) else Modifier).fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp), Arrangement.spacedBy(8.dp)) {
                ChartPlot(widget.title, chart)
                listOfNotNull(chart.caption, chart.note).forEach { Words(it, style = Type.foot, color = palette.quiet) }
            }
        } } })
        widget.note?.let { note -> add(Piece("note") { Words(note, Modifier.padding(horizontal = 16.dp, vertical = 14.dp), Type.sub, palette.quiet) }) }
        store.rows(widget.rows.orEmpty()).distinctBy { it.id }.forEach { row -> add(Piece("row/" + row.id) { ListRow(store, Part.list, row, seat = seat) }) }
        widget.more?.let { more -> add(Piece("more") { Row(Modifier.fillMaxWidth().press(act = enter).heightIn(min = 52.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) { Words(more, style = Type.sub.medium(), color = palette.accent) } }) }
    }
    pieces.forEachIndexed { at, piece -> item("widget/" + widget.id + "/" + piece.key) {
        GroupPiece(at == 0, at == pieces.lastIndex) { piece.content() }
    } }
    gap("widget/" + widget.id, 18.dp)
}

@Composable
private fun WidgetHead(widget: DashboardModel.Widget, enter: () -> Unit) {
    val opens = widget.open == true
    Row((if (opens) Modifier.press(label = "open the whole view", act = enter).semantics { testTag = "widget-" + widget.title } else Modifier).fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        widget.symbol?.let { SignView(it, size = 20.dp, color = palette.quiet) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Words(widget.title, style = Type.body.semi())
            widget.detail?.let { Words(it, style = Type.foot, color = palette.quiet) }
        }
        if (opens) SignView("chevron.right", size = 16.dp, color = palette.quiet)
    }
}
