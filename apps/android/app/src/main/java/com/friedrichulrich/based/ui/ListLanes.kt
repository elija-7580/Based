// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.SnapLayoutInfoProvider
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.LaneModel
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.sign

/** Stays at the left edge while everything around it is pushed sideways. */
internal fun Modifier.pinned(state: ScrollState): Modifier = offset { IntOffset(state.value, 0) }

/** What a list in a frame of its own leaves free at its end: the bars, or the keyboard when that is higher. */
@Composable
internal fun endRoom(more: Dp): PaddingValues = PaddingValues(bottom = maxOf(LocalRoom.current.bottom, WindowInsets.ime.asPaddingValues().calculateBottomPadding()) + more)

/** Where a push over columns of one width comes to rest: with a column at the left edge, or at the end. `speed` is that of the hand. */
internal fun columnStep(at: Float, step: Float, end: Float, speed: Float): Float {
    if (step <= 0f) return 0f
    val low = floor(at / step) * step
    val high = minOf(low + step, end)
    return (if (speed > 0f) high else if (speed < 0f) low else if (at - low < high - at) low else high) - at
}

/** Lanes below each other, the same columns in each. All of them move sideways together under the one row of names, so a column
 *  stays where it is from lane to lane. */
@Composable
internal fun LaneBoard(shell: Shell, name: String, list: ListModel, lanes: List<LaneModel>, entry: String?, write: (String) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    LaunchedEffect(shell.screen) { if (shell.screen == name) shell.scrolled = false }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val seen = maxWidth
        val wide = minOf(340.dp, seen * 0.82f)
        val width = maxOf(seen, (wide + Gap) * list.sections.size - Gap + 32.dp)
        val state = rememberScrollState()
        val step = with(LocalDensity.current) { (wide + Gap).toPx() }
        val snap = remember(state, step) {
            object : SnapLayoutInfoProvider {
                override fun calculateApproachOffset(velocity: Float, decayOffset: Float): Float = maxOf(0f, abs(decayOffset) - step) * decayOffset.sign
                override fun calculateSnapOffset(velocity: Float): Float = columnStep(state.value.toFloat(), step, state.maxValue.toFloat(), velocity)
            }
        }
        Refreshed(shell, Part.list, 0.dp) {
            Column(Modifier.fillMaxSize().horizontalScroll(state, flingBehavior = rememberSnapFlingBehavior(snap)).width(width)) {
                Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(Gap)) { list.sections.forEach { key(it.id) { LaneColumn(it, wide) } } }
                Box(Modifier.fillMaxWidth().height(0.7.dp).background(palette.line))
                LazyColumn(Modifier.fillMaxWidth().weight(1f).semantics { testTag = "list-lanes" }, contentPadding = endRoom(56.dp)) {
                    lanes.distinctBy { it.id }.forEach { lane ->
                        item("lane/" + lane.id, "lane") { GroupHead(shell, lane.title, Section(lane.id, lane.title, state = lane.state, count = lane.count, open = lane.open, rows = emptyList()), list.seat, Modifier.pinned(state).width(seen).padding(horizontal = Margin + 4.dp)) }
                        if (lane.open) item("cells/" + lane.id, "cells") {
                            // Every cell is as high as the fullest one.
                            Row(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp).height(IntrinsicSize.Min), Arrangement.spacedBy(Gap)) {
                                lane.sections.forEach { cell -> key(cell.id) { LaneCell(store, list, lanes, lane, cell, entry, write, field, Modifier.width(wide)) } }
                            }
                        }
                    }
                    if (list.more == true) item(moreKey(lanes.size, lanes.sumOf { lane -> lane.sections.sumOf { it.rows.size } })) { Box(Modifier.pinned(state).width(seen)) { More(store, Part.list, list.seat) } }
                }
            }
        }
    }
}
private val Gap = 12.dp

@Composable
private fun LaneColumn(section: Section, width: Dp) =
    Row(Modifier.width(width).heightIn(min = 44.dp).padding(horizontal = 12.dp).semantics(mergeDescendants = true) { heading() }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        section.state?.let { StateDisc(it, 15.dp) }
        Words(section.title ?: "", Modifier.weight(1f, false), Type.sub.semi(), lines = 1)
        Words((section.count ?: 0).toString(), style = Type.sub.digits(), color = palette.quiet)
    }

@Composable
private fun LaneCell(store: Store, list: ListModel, lanes: List<LaneModel>, lane: LaneModel, cell: Section, entry: String?, write: (String) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit, modifier: Modifier) {
    val rest = (cell.count ?: 0) - cell.rows.size
    val name = cell.title.orEmpty() + ", " + lane.title
    Column(modifier.fillMaxHeight().heightIn(min = 60.dp).background(palette.well, RoundedCornerShape(20.dp)).padding(8.dp), Arrangement.spacedBy(8.dp)) {
        store.rows(cell.rows, "list:" + list.page).distinctBy { it.id }.forEach { row ->
            key(row.id) { BoardCard(store, row, list.seat, Modifier.fillMaxWidth()) { if (list.create == null) emptyList() else laneMoves(store, list.seat, lanes, lane, cell, row) } }
        }
        if (rest > 0) LaneButton("$rest more", "chevron.down", "$rest more in $name", "lane-more") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.list, "more", cell.id, seat = list.seat) }
        list.create?.let {
            if (entry == cell.id) field(it, cell.id, Modifier.background(palette.card, Tile))
            else LaneButton(it.label, "plus", it.label + " in " + name, "lane-add") { write(cell.id) }
        }
    }
}

@Composable
private fun LaneButton(label: String, symbol: String, words: String, tag: String, act: () -> Unit) =
    Row(Modifier.fillMaxWidth().press(act = act).semantics { contentDescription = words; testTag = tag }.heightIn(min = 48.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SignView(symbol, size = 17.dp, color = palette.quiet)
        Words(label, style = Type.sub, color = palette.quiet)
    }

/** Where a card can go: to the other columns of its lane, and to the other lanes in a second step. A card with two options stands
 *  in two columns, so the workspace also hears which cell it leaves. A folded lane says nothing about its cells. */
private fun laneMoves(store: Store, seat: String?, lanes: List<LaneModel>, lane: LaneModel, cell: Section, row: RowModel): List<Entry> {
    fun entry(to: Section, label: String) = Entry(label, "arrow.right") {
        store.haptics.play(Haptics.Kind.Medium)
        store.act(Part.list, "move", row.id, to.rows.lastOrNull { it.id != row.id }?.id ?: "", "after", to.id, cell.id, seat = seat)
    }
    return lane.sections.filter { it.id != cell.id }.map { entry(it, "Move to " + it.title.orEmpty()) } +
        lanes.filter { it.id != lane.id && it.sections.isNotEmpty() }.map { other -> Entry("Move to " + other.title, "arrow.right", choices = other.sections.map { entry(it, it.title.orEmpty()) }) }
}

/** A card of a board. Its box ticks it off, the rest opens it, held it says where it can go. */
@Composable
internal fun BoardCard(store: Store, row: RowModel, seat: String?, modifier: Modifier = Modifier, extra: () -> List<Entry>) {
    Row(modifier.clip(Tile).background(palette.card), verticalAlignment = Alignment.CenterVertically) {
        val checks = row.lead?.check == true
        if (checks) Box(Modifier.padding(start = 12.dp)) { CheckButton(store, row.title, row.lead?.on == true) { store.act(Part.list, "check", row.id, it, seat = seat) } }
        HoldBox(store, Part.list, row, Modifier.weight(1f), extra, seat) { RowLine(row, Modifier.fillMaxWidth().padding(start = if (checks) 0.dp else 14.dp, end = 14.dp, top = 12.dp, bottom = 12.dp), 2, !checks) }
    }
}
