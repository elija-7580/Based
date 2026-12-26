// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.CalendarModel
import com.friedrichulrich.based.model.Month
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Undo
import java.time.LocalTime
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** A day or several beside each other, a month, a list. A tap opens an event as a sheet, a held one can be dragged, and holding
 *  a free place begins a new one there. */
@Composable
fun CalendarScreen(shell: Shell) {
    val store = shell.store
    val model = store.calendar
    if (model == null) { Box(Modifier.fillMaxSize(), Alignment.Center) { Ring() }; return }
    var searches by rememberSaveable { mutableStateOf(false) }
    // Coming back, the workspace shows everything again: the field must not claim otherwise.
    var was by remember { mutableStateOf(model.layout) }
    LaunchedEffect(model.layout) { if (was == CalendarModel.Layout.List && model.layout != was) searches = false; was = model.layout }
    val head = @Composable {
        ScreenControls(shell, Part.calendar, model.views, model.tools, name = model.title, find = "Search events", searches = searches, search = { searches = !searches; if (!searches) store.act(Part.calendar, "search", "") }) {
            if (model.day != model.today && model.searching != true) Pill("Today", Modifier.semantics { testTag = "calendar-today" }, menu = false) { shell.haptics.play(Haptics.Kind.Selection); store.act(Part.calendar, "day", model.today) }
        }
        if (searches) ScreenSearch(shell, Part.calendar, "Title, guest or location", Modifier.padding(horizontal = Margin).padding(bottom = 12.dp))
        model.note?.let { CalendarNote(store, it) }
    }
    if (model.layout == CalendarModel.Layout.Day || model.layout == CalendarModel.Layout.Days) {
        LaunchedEffect(shell.screen) { if (shell.screen == "calendar") shell.scrolled = false }
        Column(Modifier.fillMaxSize().padding(top = LocalRoom.current.top + 6.dp)) {
            head()
            if (model.empty != null) EmptyScreen(shell, model.empty, "calendar") { store.act(Part.calendar, "clear") } else {
                val one = model.layout == CalendarModel.Layout.Day
                if (one) WeekStrip(shell, model)
                HourGrid(shell, model, if (one) 1 else maxOf(2, model.columns))
            }
        }
        return
    }
    ScreenList(shell, "calendar", Part.calendar) {
        item("head") { Column { head() } }
        if (model.empty != null) { item("empty") { EmptyScreen(shell, model.empty, "calendar") { store.act(Part.calendar, "clear") } }; return@ScreenList }
        if (model.layout == CalendarModel.Layout.Month) {
            item("month") { MonthView(shell, Month(model.day, model.today, model.weekStart, model.marks), Modifier.padding(horizontal = Margin).padding(bottom = 18.dp).background(palette.card, CardShape), { store.act(Part.calendar, "month", it) }) { store.act(Part.calendar, "day", it) } }
            val day = model.on(model.day)
            item("day") { DayTitle(day?.label ?: Day.long(model.day, model.today), model.day == model.today) }
            val rows = store.rows(day?.let { it.whole + it.rows }.orEmpty())
            if (rows.isEmpty()) item("none") { GroupPiece(true, true) { Words("No events", Modifier.padding(16.dp), color = palette.quiet) } } else rows(store, Part.calendar, "day" + model.day, rows, 2)
        } else model.days.forEach { day ->
            item("title" + day.day) { DayTitle(day.label, day.day == model.today) }
            rows(store, Part.calendar, "day" + day.day, store.rows(day.whole + day.rows), 2)
            gap("day" + day.day)
        }
        if (model.more == true) item("more/" + model.days.size + "/" + model.days.lastOrNull()?.day) { More(store, Part.calendar) }
    }
}

@Composable
private fun DayTitle(label: String, today: Boolean) = Words(label, Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 8.dp).semantics { heading() }, Type.sub.semi(), if (today) palette.accent else palette.text)

@Composable
private fun CalendarNote(store: Store, note: Undo) = Row(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    SignView("exclamationmark.triangle", size = 18.dp, color = palette.quiet)
    Words(note.text, Modifier.weight(1f), Type.sub)
    TextButton(note.button, style = Type.sub.semi()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.calendar, "note") }
}

/** The week of the chosen day. Pushed sideways, it shows the week before or after. */
@Composable
private fun WeekStrip(shell: Shell, model: CalendarModel) {
    val first = model.week(model.day)
    val turn by rememberUpdatedState { by: Int -> shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.calendar, "day", model.day + by) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).padding(bottom = 6.dp).pointerInput(Unit) {
        var way = 0f
        detectHorizontalDragGestures({ way = 0f }, { if (abs(way) > 40.dp.toPx()) turn(if (way < 0) 7 else -7) }) { change, by -> change.consume(); way += by }
    }) {
        for (day in first until first + 7) {
            val chosen = day == model.day
            val count = model.marks[day.toString()] ?: 0
            Column(Modifier.weight(1f).press { if (!chosen) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.calendar, "day", day) } }.semantics(true) { contentDescription = Day.spoken(day) + spokenCount(count); selected = chosen },
                Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
                Words(Day.name(day).take(1), style = Type.tiny.semi(), color = palette.quiet)
                DayNumber(Day.number(day), chosen, day == model.today, CalendarModel.weekday(day) % 6 == 0)
                Box(Modifier.size(5.dp).background(if (count > 0) palette.quiet else Color.Transparent, CircleShape))
            }
        }
    }
}

/** What the finger holds: an event on its way, or the place of a new one. `grip`: minutes between its start and the finger. */
private data class Held(val row: RowModel?, val from: Int, val day: Int, val minute: Int, val length: Int, val grip: Int, val landed: Boolean = false)

private val Gutter = 50.dp

/** The hours of one day or several beside each other. Sideways it goes on to the next days: three weeks are there already, the
 *  workspace brings the others as one gets near. */
@Composable
private fun HourGrid(shell: Shell, model: CalendarModel, count: Int) {
    val store = shell.store
    val now by rememberUpdatedState(model)
    val hour = 60.dp * model.zoom.coerceIn(0.5, 3.0).toFloat()
    val week = model.week(model.day)
    val days = remember(week) { (week - 7 until week + 14).toList() }
    val side = remember(count) { LazyListState(days.indexOf(model.day).coerceAtLeast(0)) }
    val scope = rememberCoroutineScope()
    val shown by remember(side) { derivedStateOf { (side.layoutInfo.visibleItemsInfo.firstOrNull { it.offset + it.size / 2 > 0 }?.key as? Int) } }
    /** Days told to the workspace that it has not repeated yet. Its answer to the first must not pull the second back. */
    val told = remember { mutableStateListOf<Int>() }
    LaunchedEffect(side) {
        snapshotFlow { if (side.isScrollInProgress) null else shown }.collect { new ->
            // The last wish counts, not what the workspace says meanwhile: from A to B and back again must end at A.
            if (new == null || new == (told.lastOrNull() ?: now.day)) return@collect
            store.haptics.play(Haptics.Kind.Selection)
            told.add(new)
            store.act(Part.calendar, "day", new)
            scope.launch { delay(3000); told.remove(new) }
        }
    }
    LaunchedEffect(model.day) {
        val at = told.indexOf(model.day)
        if (at >= 0) told.removeRange(0, at + 1) else if (told.isEmpty() && model.day != shown) days.indexOf(model.day).takeIf { it >= 0 }?.let { side.animateScrollToItem(it) }
    }
    var held by remember { mutableStateOf<Held?>(null) }
    LaunchedEffect(model.days) { if (held?.landed == true) held = null }
    val first = shown ?: model.day
    val visible = (first until first + count).toList()
    Column(Modifier.fillMaxSize().background(palette.card)) {
        if (count > 1) Row(Modifier.height(40.dp).padding(start = Gutter), verticalAlignment = Alignment.CenterVertically) {
            visible.forEach { day ->
                val today = day == model.today
                Row(Modifier.weight(1f).semantics(true) { contentDescription = Day.spoken(day); heading() }, Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                    Words(Day.name(day), style = Type.sub, color = if (today) palette.accent else palette.quiet, lines = 1)
                    Box(if (today) Modifier.background(palette.action, CircleShape).padding(horizontal = 7.dp, vertical = 2.dp) else Modifier) { Words(Day.number(day), style = Type.sub.semi().digits(), color = if (today) Color.White else palette.text) }
                }
            }
        }
        WholeDay(shell, model, visible, count > 1)
        Box(Modifier.fillMaxWidth().height(0.7.dp).background(palette.raised))
        val down = rememberScrollState()
        val density = LocalDensity.current
        // The hour stands across its line, so a little room stays above.
        LaunchedEffect(Unit) { snapshotFlow { down.maxValue }.first { it in 1 until Int.MAX_VALUE }; down.scrollTo(with(density) { (hour * (model.open / 60) - 12.dp).roundToPx() }.coerceAtLeast(0)) }
        Refreshed(shell, Part.calendar, 4.dp) {
            Row(Modifier.fillMaxSize().verticalScroll(down, held == null).padding(top = 10.dp, bottom = LocalRoom.current.bottom + 12.dp)) {
                Box(Modifier.width(Gutter).height(hour * 24)) { for (at in 1..23) Words(Day.clock(at * 60), Modifier.offset(y = hour * at - 8.dp).fillMaxWidth(), Type.tiny.digits(), palette.quiet, align = TextAlign.Center) }
                BoxWithConstraints(Modifier.height(hour * 24).weight(1f)) {
                    val width = maxWidth / count
                    val high = with(density) { hour.toPx() }
                    /** Day, minute, and how far from the left edge of the day. */
                    fun place(at: Offset): Triple<Int, Int, Float>? {
                        val item = side.layoutInfo.visibleItemsInfo.firstOrNull { at.x >= it.offset && at.x < it.offset + it.size } ?: return null
                        return Triple(item.key as Int, (at.y / high * 60).toInt(), at.x - item.offset)
                    }
                    LazyRow(Modifier.fillMaxSize().pointerInput(count, hour, width) {
                        var at = Offset.Zero
                        var began = Offset.Zero
                        var moved = false
                        detectDragGesturesAfterLongPress({ start ->
                            at = start; began = start; moved = false
                            val (day, minute, aside) = place(start) ?: return@detectDragGesturesAfterLongPress
                            val hit = store.rows(now.on(day)?.rows.orEmpty()).lastOrNull { row ->
                                row.spot?.takeIf { it.size == 4 }?.let { eventBox(it, hour.value, roomOf(width, count > 1).value) }?.contains(Offset(aside / density.density, start.y / density.density)) == true
                            }
                            held = if (hit != null) hit.spot!!.takeIf { hit.moves == true }?.let { Held(hit, day, day, it[0], it[1] - it[0], minute - it[0]) }
                                else if (now.create == true) Held(null, day, day, (minute / 30 * 30).coerceIn(0, 23 * 60), 60, 30) else null
                            if (held != null) store.haptics.play(Haptics.Kind.Medium)
                        }, onDragEnd = {
                            val last = held?.takeIf { !it.landed }
                            if (last != null) {
                                // It may have changed or gone while the finger held it. What another hand did is not written over.
                                val row = last.row?.let { row -> now.on(last.from)?.rows?.firstOrNull { it.id == row.id && it.moves == true && it.spot?.take(2) == row.spot?.take(2) } }
                                if (last.row != null && (row == null || row.spot?.first() == last.minute && last.from == last.day)) held = null else {
                                    if (row != null) store.act(Part.calendar, "move", row.id, last.day, last.minute) else store.act(Part.calendar, "create", last.day, last.minute)
                                    store.haptics.play(Haptics.Kind.Light)
                                    // It stays where it was let go until the workspace has moved it, but never for long.
                                    held = last.copy(landed = true)
                                    scope.launch { delay(2000); if (held?.landed == true) held = null }
                                }
                            }
                        }, onDragCancel = { if (held?.landed != true) held = null }) { change, by ->
                            change.consume()
                            at += by
                            val last = held?.takeIf { !it.landed } ?: return@detectDragGesturesAfterLongPress
                            // Less than this is a finger that lies still, and nothing may change its time.
                            moved = moved || (at - began).getDistance() > 8.dp.toPx()
                            val (day, minute) = place(change.position)?.let { it.first to it.second } ?: return@detectDragGesturesAfterLongPress
                            val next = last.copy(day = day, minute = landing(minute - last.grip, last.row?.spot?.first()))
                            if (moved && next != last) { store.haptics.play(Haptics.Kind.Selection); held = next }
                        }
                    }, side, flingBehavior = rememberSnapFlingBehavior(side), userScrollEnabled = held == null) {
                        items(days, { it }) { day -> DayColumn(shell, model, day, hour, width, count > 1, held) }
                    }
                }
            }
        }
    }
}

/** All day and due. Two lines are always there, the rest unfolds. */
@Composable
private fun WholeDay(shell: Shell, model: CalendarModel, visible: List<Int>, narrow: Boolean) {
    val store = shell.store
    val lists = visible.map { store.rows(model.on(it)?.whole.orEmpty()) }
    val most = lists.maxOfOrNull { it.size } ?: 0
    if (most == 0) return
    var all by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.padding(vertical = 4.dp)) {
        Box(Modifier.width(Gutter), Alignment.Center) { if (most > 2) SignButton(if (all) "chevron.up" else "chevron.down", if (all) "Show less" else "Show all $most", size = 17.dp, color = palette.quiet) { store.haptics.play(Haptics.Kind.Selection); all = !all } }
        lists.forEach { rows ->
            Column(Modifier.weight(1f).padding(end = if (narrow) 2.dp else 12.dp)) {
                (if (all) rows else rows.take(2)).forEach { row ->
                    Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        val done = row.actions?.firstOrNull { it.leaves == true }
                        if (row.lead?.check == true && !narrow && done != null) CheckButton(store, row.title, false) { store.run(done, row, Part.calendar) }
                        HoldBox(store, Part.calendar, row, Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).background(palette.grounds[row.tint] ?: palette.well)) {
                            Row(Modifier.heightIn(min = if (narrow) 28.dp else 38.dp).padding(horizontal = if (narrow) 5.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Words(row.title, Modifier.weight(1f), (if (narrow) Type.tiny else Type.foot).medium(), lines = 1)
                                if (!narrow && row.lead?.check == true) row.end?.let { Words(it, style = Type.foot.digits(), color = if (row.tone == "danger") palette.danger else palette.quiet, lines = 1) }
                            }
                        }
                    }
                }
                if (!all && rows.size > 2) Words("${rows.size - 2} more", Modifier.padding(start = 6.dp), Type.tiny, palette.quiet)
            }
        }
    }
}

/** Where the finger lets go, in quarters of an hour. An event moves by quarters from where it was: at 10:07 it stays 10:07 on
 *  another day. */
internal fun landing(minute: Int, was: Int?): Int { val base = was ?: 0; return (base + ((minute - base) / 15f).roundToInt() * 15).coerceIn(0, 24 * 60 - 15) }

/** What a day leaves for its events beside the line of the next one. */
private fun roomOf(width: Dp, narrow: Boolean) = width - if (narrow) 2.dp else 10.dp

/** Where an event stands in its day, in dp. It is drawn there, and there the finger finds it. `spot`: from, to, column, columns.
 *  A short event still holds a line of text. */
internal fun eventBox(spot: List<Int>, hour: Float, room: Float): Rect {
    val part = room / maxOf(spot[3], 1)
    val (left, top) = part * spot[2] + 1 to hour * spot[0] / 60
    return Rect(left, top, left + maxOf(8f, part - 2), top + maxOf(22f, hour * (spot[1] - spot[0]) / 60 - 1))
}

/** One day: its hours, what is in them, and the line of now. */
@Composable
private fun DayColumn(shell: Shell, model: CalendarModel, day: Int, hour: Dp, width: Dp, narrow: Boolean, held: Held?) {
    val store = shell.store
    fun y(minute: Int) = hour * (minute / 60f)
    // A short event still holds a line of text.
    fun high(from: Int, to: Int) = maxOf(22.dp, y(to) - y(from) - 1.dp)
    val room = roomOf(width, narrow)
    val (line, off) = palette.raised to palette.well.copy(alpha = 0.5f)
    Box(Modifier.width(width).fillMaxHeight()) {
        Canvas(Modifier.fillMaxSize()) {
            val step = hour.toPx()
            model.work?.takeIf { it.size == 2 }?.let { work ->
                val rest = if (CalendarModel.weekday(day) % 6 == 0) listOf(0 to 24) else listOf(0 to work[0], work[1] to 24)
                rest.forEach { (from, to) -> drawRect(off, Offset(0f, from * step), Size(size.width, (to - from) * step)) }
            }
            for (at in 0..24) drawRect(line, Offset(0f, at * step), Size(size.width, 1f))
            if (narrow) drawRect(line, Offset.Zero, Size(1f, size.height))
        }
        store.rows(model.on(day)?.rows.orEmpty()).forEach { row ->
            val spot = row.spot?.takeIf { it.size == 4 } ?: return@forEach
            val box = eventBox(spot, hour.value, room.value)
            EventBlock(row, box.height.dp, narrow || spot[3] > 1, Modifier.offset(box.left.dp, box.top.dp).size(box.width.dp, box.height.dp).alpha(if (held?.row?.id == row.id) 0.35f else 1f)
                .press { if (held == null) store.tap(Part.calendar, row) })
        }
        if (held?.day == day) Column(Modifier.offset(1.dp, y(held.minute)).size(room, high(held.minute, held.minute + held.length)).shadow(6.dp, RoundedCornerShape(8.dp)).background(palette.inks[held.row?.tint ?: "blue"] ?: palette.quiet, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 3.dp)) {
            Words(held.row?.title ?: "New event", style = Type.foot.semi(), color = Color.White, lines = 1)
            Words(Day.clock(held.minute) + " – " + Day.clock(minOf(held.minute + held.length, 1440)), style = Type.tiny.digits(), color = Color.White, lines = 1)
        }
        if (day == model.today) {
            val minute by produceState(LocalTime.now().toSecondOfDay() / 60) { while (true) { delay(60_000L - System.currentTimeMillis() % 60_000); value = LocalTime.now().toSecondOfDay() / 60 } }
            Row(Modifier.offset(y = y(minute) - 4.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(8.dp).background(palette.danger, CircleShape)); Box(Modifier.fillMaxWidth().height(1.5.dp).background(palette.danger)) }
        }
    }
}

/** An event in the hours: the colour of its calendar, its name, and with room its time and place. */
@Composable
private fun EventBlock(row: RowModel, height: Dp, narrow: Boolean, modifier: Modifier) {
    val ink = palette.inks[row.tint] ?: palette.quiet
    val shape = RoundedCornerShape(8.dp)
    val times = listOfNotNull(row.end, row.until)
    Row(modifier.clip(shape).background(if (row.free == true) palette.card else palette.grounds[row.tint] ?: palette.well).then(if (row.free == true) Modifier.border(1.dp, ink.copy(alpha = 0.5f), shape) else Modifier)
        .semantics(true) { contentDescription = listOfNotNull(row.title, times.joinToString(" to ").ifEmpty { null }, row.detail).joinToString(", ") }) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(if (row.clash == true) palette.danger else ink))
        Column(Modifier.padding(horizontal = if (narrow) 4.dp else 8.dp, vertical = if (height < 28.dp) 1.dp else 4.dp)) {
            Words(row.title, style = (if (narrow) Type.tiny else Type.foot).semi(), lines = if (narrow && height > 54.dp) 3 else 1)
            if (height > 38.dp) Words(listOfNotNull(if (narrow) row.end else times.joinToString(" – ").ifEmpty { null }, row.detail.takeIf { !narrow }).joinToString(" · "), style = Type.tiny.digits(), color = palette.quiet, lines = if (height > 70.dp) 2 else 1)
        }
    }
}
