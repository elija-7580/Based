// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.snapping.SnapLayoutInfoProvider
import androidx.compose.foundation.gestures.snapping.SnapPosition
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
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
import kotlinx.coroutines.flow.collectLatest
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
    var words by rememberSaveable { mutableStateOf("") }
    val close = { searches = false; words = "" }
    SearchEnds(model.searching == true, words, close)
    val today = @Composable { modifier: Modifier -> Pill("Today", modifier.semantics { testTag = "calendar-today" }, menu = false) { shell.haptics.play(Haptics.Kind.Selection); store.act(Part.calendar, "day", model.today) } }
    val away = model.day != model.today && model.searching != true
    // Beside large text there is no room for both.
    val large = LocalDensity.current.fontScale >= 1.3f
    val controls = @Composable {
        ScreenControls(shell, Part.calendar, model.views, model.tools, name = if (model.searching == true) "Results" else model.title, find = "Search events", searches = searches, search = { if (searches) { close(); store.act(Part.calendar, "search", "") } else searches = true }) {
            if (away && !large) today(Modifier)
        }
        if (away && large) today(Modifier.padding(start = Margin, bottom = 10.dp))
    }
    val room = LocalRoom.current
    // Results are a list, whatever stood there before. The field must live through that change: a second one in the list would begin
    // without the finger that still types into the first.
    Column(Modifier.fillMaxSize()) {
        if (searches) Column(Modifier.padding(top = room.top + 6.dp)) {
            controls()
            ScreenSearch(shell, Part.calendar, "Title, guest or location", Modifier.padding(horizontal = Margin).padding(bottom = 12.dp), starts = words.isEmpty(), value = words, typed = { words = it })
        }
        CompositionLocalProvider(LocalRoom provides if (searches) Room(0.dp, room.bottom) else room) {
            Box(Modifier.weight(1f)) { Dates(shell, model, if (searches) "magnifyingglass" else "calendar") { Column { if (!searches) controls(); model.note?.let { CalendarNote(store, it) } } } }
        }
    }
}

/** What stands below the controls: the hours, or a list. */
@Composable
private fun Dates(shell: Shell, model: CalendarModel, symbol: String, head: @Composable () -> Unit) {
    val store = shell.store
    if (model.layout == CalendarModel.Layout.Day || model.layout == CalendarModel.Layout.Days) {
        LaunchedEffect(shell.screen) { if (shell.screen == "calendar") shell.scrolled = false }
        Column(Modifier.fillMaxSize().padding(top = LocalRoom.current.top + 6.dp)) {
            head()
            // The columns are as wide as the screen allows: beyond this size a number would only be cut. One day has more room than
            // several beside each other, the list has room for every size.
            if (model.empty != null) EmptyScreen(shell, model.empty, symbol) { store.act(Part.calendar, "clear") } else CompositionLocalProvider(LocalDensity provides LocalDensity.current.let { Density(it.density, minOf(it.fontScale, if (model.layout == CalendarModel.Layout.Day) 1.6f else 1.35f)) }) {
                val one = model.layout == CalendarModel.Layout.Day
                val scope = rememberCoroutineScope()
                /** The week above and the hours below go by the same wishes: the last one counts, whoever it came from. */
                val wishes = remember { Wishes() }
                LaunchedEffect(model.day) { wishes.hears(model.day) }
                val go = { day: Int ->
                    store.haptics.play(Haptics.Kind.Selection)
                    val wish = wishes.add(day)
                    store.act(Part.calendar, "day", day)
                    // Two wishes answered as one leave no answer to the last. Then what the workspace shows counts.
                    scope.launch { delay(3000); wishes.drop(wish) }
                    Unit
                }
                if (one) WeekStrip(model, wishes.day(model.day), go)
                HourGrid(shell, model, wishes, go, if (one) 1 else maxOf(2, model.columns))
            }
        }
        return
    }
    ScreenList(shell, "calendar", Part.calendar) {
        item("head") { head() }
        if (model.empty != null) { item("empty") { EmptyScreen(shell, model.empty, symbol) { store.act(Part.calendar, "clear") } }; return@ScreenList }
        if (model.layout == CalendarModel.Layout.Month) {
            item("month") { MonthView(shell, Month(model.day, model.today, model.weekStart, model.marks), Modifier.padding(horizontal = Margin).padding(bottom = 18.dp).background(palette.card, CardShape), { store.act(Part.calendar, "month", it) }, knows = model::knows) { store.act(Part.calendar, "day", it) } }
            val day = model.on(model.day)
            item("day") { DayTitle(day?.label ?: Day.long(model.day, model.today), model.day == model.today) }
            val rows = store.rows(day?.let { it.whole + it.rows }.orEmpty())
            if (rows.isEmpty()) item("none") { GroupPiece(true, true) { Words(if (model.knows(model.day)) "No events" else "Loading…", Modifier.padding(16.dp), color = palette.quiet) } } else rows(store, Part.calendar, "day" + model.day, rows, 2)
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

/** Days told to the workspace that it has not repeated yet, in their order. Its answer to the first must not pull the second back:
 *  from A to B and back again must end at A. Each wish is one of its own, also for the same day. */
internal class Wishes {
    class Wish(val day: Int)
    private val open = mutableStateListOf<Wish>()
    val none: Boolean get() = open.isEmpty()
    /** The last day wished for, or the one the workspace shows. */
    fun day(now: Int): Int = open.lastOrNull()?.day ?: now
    fun add(day: Int) = Wish(day).also { open.add(it) }
    /** The workspace shows this day. One nobody wished for here was chosen elsewhere, and that is newer than what is still on its way. */
    fun hears(day: Int) { val at = open.indexOfFirst { it.day == day }; if (at >= 0) open.removeRange(0, at + 1) else open.clear() }
    fun drop(wish: Wish) { open.remove(wish) }
}

/** The week of the chosen day. Pushed sideways, it shows the week before or after. */
@Composable
private fun WeekStrip(model: CalendarModel, at: Int, go: (Int) -> Unit) {
    val first = model.week(at)
    val turn by rememberUpdatedState { by: Int -> go(at + by) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).padding(bottom = 6.dp).pointerInput(Unit) {
        var way = 0f
        detectHorizontalDragGestures({ way = 0f }, { if (abs(way) > 40.dp.toPx()) turn(if (way < 0) 7 else -7) }) { change, by -> change.consume(); way += by }
    }) {
        for (day in first until first + 7) {
            val chosen = day == at
            val count = model.marks[day.toString()] ?: 0
            Column(Modifier.weight(1f).press { if (!chosen) go(day) }.semantics(true) { contentDescription = Day.spoken(day) + if (count > 0 || model.knows(day)) spokenCount(count) else ", not loaded yet"; selected = chosen },
                Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
                Words(Day.name(day).take(1), style = Type.tiny.semi(), color = palette.quiet)
                DayNumber(Day.number(day), chosen, day == model.today, CalendarModel.weekday(day) % 6 == 0)
                Box(Modifier.size(5.dp).background(if (count > 0) palette.quiet else Color.Transparent, CircleShape))
            }
        }
    }
}

/** However fast the finger goes, it leads to the day beside this one and no further. */
private fun oneStep(steps: SnapLayoutInfoProvider) = object : SnapLayoutInfoProvider by steps { override fun calculateApproachOffset(velocity: Float, decayOffset: Float) = 0f }

/** What the finger holds: an event on its way, or the place of a new one. `grip`: minutes between its start and the finger.
 *  `mark`: one hold and no other, however alike two of them are. */
private data class Held(val row: RowModel?, val from: Int, val day: Int, val minute: Int, val length: Int, val grip: Int, val landed: Boolean = false, val mark: Any = Any())

private val Gutter = 50.dp

/** The hours of one day or several beside each other. Sideways it goes on to the next days: the columns of a year are there
 *  already, the workspace brings what is in them as one gets near. */
@Composable
private fun HourGrid(shell: Shell, model: CalendarModel, wishes: Wishes, go: (Int) -> Unit, count: Int) {
    val store = shell.store
    val now by rememberUpdatedState(model)
    val wished = wishes.day(model.day)
    val hour = 60.dp * model.zoom.coerceIn(0.5, 3.0).toFloat()
    /** The day the columns were laid out around. Half a year to each side, and they stay as they are while the finger goes through
     *  them: moved along with the chosen day, they would push a swipe into the next week on and on. */
    var middle by remember { mutableIntStateOf(wished) }
    val days = remember(middle, model.weekStart) { model.week(middle).let { it - 26 * 7 until it + 27 * 7 } }
    val side = remember(count, middle, model.weekStart) { LazyListState(wishes.day(now.day).coerceIn(days) - days.first) }
    val scope = rememberCoroutineScope()
    val shown by remember(side) { derivedStateOf { (side.layoutInfo.visibleItemsInfo.firstOrNull { it.offset + it.size / 2 > 0 }?.key as? Int) } }
    LaunchedEffect(side) {
        snapshotFlow { if (side.isScrollInProgress) null else shown }.collectLatest { new ->
            // The last wish counts, not what the workspace says meanwhile.
            if (new == null || new == wishes.day(now.day)) return@collectLatest
            // Only once it has come to rest: a new wish from above takes over while the columns are still on their way to the last one.
            delay(40)
            if (new != wishes.day(now.day)) go(new)
        }
    }
    LaunchedEffect(wished) {
        if (wished == shown || shown == null) return@LaunchedEffect
        // Further away than the columns reach: they are laid out again around it.
        if (wished in days) side.animateScrollToItem(wished - days.first) else middle = wished
    }
    // Near the end of the columns they are laid out again, once the finger rests and the workspace has said the day itself.
    LaunchedEffect(side) {
        snapshotFlow { !side.isScrollInProgress && wishes.none && shown == now.day && (now.day - days.first < 6 * 7 || days.last - now.day < 6 * 7) }.collect { if (it) middle = now.day }
    }
    var held by remember { mutableStateOf<Held?>(null) }
    LaunchedEffect(model.days) { if (held?.landed == true) held = null }
    val first = shown ?: model.day
    val visible = (first until first + count).toList()
    Column(Modifier.fillMaxSize().padding(top = 6.dp).background(palette.card, RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)).clip(RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp))) {
        if (count > 1) BoxWithConstraints(Modifier.padding(start = Gutter)) {
          // The names of all days grow shorter together, so that no number is cut: "Mon", "M", or none.
          val measure = rememberTextMeasurer()
          val scale = LocalDensity.current
          fun wide(text: String, style: TextStyle) = with(scale) { measure.measure(text, style, maxLines = 1).size.width.toDp() }
          val rest = maxWidth / count - visible.maxOf { wide(Day.number(it), Type.sub.semi().digits()) } - 14.dp - 5.dp
          val letters = listOf(3, 1).firstOrNull { length -> visible.all { wide(Day.name(it).take(length), Type.sub) <= rest } } ?: 0
          Row(Modifier.heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            visible.forEach { day ->
                val today = day == model.today
                Row(Modifier.weight(1f).semantics(true) { contentDescription = Day.spoken(day); heading() }, Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                    if (letters > 0) Words(Day.name(day).take(letters), style = Type.sub, color = if (today) palette.accent else palette.quiet, lines = 1)
                    Box(if (today) Modifier.background(palette.action, CircleShape).padding(horizontal = 7.dp, vertical = 2.dp) else Modifier) { Words(Day.number(day), style = Type.sub.semi().digits(), color = if (today) Color.White else palette.text, lines = 1) }
                }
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
                Box(Modifier.width(Gutter).height(hour * 24)) { for (at in 1..23) Words(Day.clock(at * 60), Modifier.offset(y = hour * at - with(density) { Type.tiny.lineHeight.toDp() } / 2).fillMaxWidth(), Type.tiny.digits(), palette.quiet, 1, TextAlign.Center) }
                BoxWithConstraints(Modifier.height(hour * 24).weight(1f)) {
                    val width = maxWidth / count
                    val high = with(density) { hour.toPx() }
                    /** Day, minute, and how far from the left edge of the day. */
                    fun place(at: Offset): Triple<Int, Int, Float>? {
                        val item = side.layoutInfo.visibleItemsInfo.firstOrNull { at.x >= it.offset && at.x < it.offset + it.size } ?: return null
                        return Triple(item.key as Int, (at.y / high * 60).toInt(), at.x - item.offset)
                    }
                    LazyRow(Modifier.fillMaxSize().pointerInput(side, hour, width) {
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
                                else if (now.create == true && now.knows(day)) (minute / 30 * 30).coerceIn(0, 23 * 60 + 30).let { Held(null, day, day, it, 60, minute - it) } else null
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
                                    scope.launch { delay(2000); if (held?.landed == true && held?.mark === last.mark) held = null }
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
                    }, side, flingBehavior = rememberSnapFlingBehavior(remember(side, count) { SnapLayoutInfoProvider(side, SnapPosition.Start).let { if (count == 1) oneStep(it) else it } }), userScrollEnabled = held == null) {
                        items(days.count(), { days.first + it }) { DayColumn(shell, model, days.first + it, hour, width, count > 1, held) }
                    }
                }
            }
            // Nothing there yet doesn't mean free.
            if (visible.any { !model.knows(it) }) Box(Modifier.fillMaxSize().semantics { contentDescription = "Loading" }, Alignment.Center) { Ring() }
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
        // The hours keep their room, however much stands above them. Half a line in sight says that it goes on.
        Row(Modifier.weight(1f).then(if (all && most > 4) Modifier.heightIn(max = (if (narrow) 32.dp else 44.dp) * 4.5f * LocalDensity.current.fontScale.coerceAtLeast(1f)).verticalScroll(rememberScrollState()) else Modifier)) { lists.forEach { rows ->
            Column(Modifier.weight(1f).padding(end = if (narrow) 2.dp else 12.dp)) {
                (if (all) rows else rows.take(2)).forEach { row ->
                    Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (row.lead?.check == true && !narrow && row.actions?.any { it.leaves == true } == true) CheckButton(store, row.title, false) { store.act(Part.calendar, "check", row.id, it) }
                        HoldBox(store, Part.calendar, row, Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).background(palette.grounds[row.tint] ?: palette.well).semantics { if (row.free == true) stateDescription = "Free" }) {
                            Row(Modifier.heightIn(min = if (narrow) 28.dp else 38.dp).padding(horizontal = if (narrow) 5.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (row.lead != null && narrow) Box(Modifier.padding(end = 4.dp)) { StateDisc("open", 11.dp) }
                                Words(row.title, Modifier.weight(1f), (if (narrow) Type.tiny else Type.foot).medium(), lines = 1)
                                if (!narrow && row.lead != null) row.end?.let { Words(it, style = Type.foot.digits(), color = if (row.tone == "danger") palette.danger else palette.quiet, lines = 1) }
                            }
                        }
                    }
                }
                if (!all && rows.size > 2) Words("${rows.size - 2} more", Modifier.padding(start = 6.dp), Type.tiny, palette.quiet)
            }
        } }
    }
}

/** Where the finger lets go, in quarters of an hour. An event moves by quarters from where it was: at 10:07 it stays 10:07 on
 *  another day, and at the edges of the day it stops at the last quarter that still fits. */
internal fun landing(minute: Int, was: Int?): Int { val base = was ?: 0; return base + ((minute - base) / 15f).roundToInt().coerceIn(-(base / 15), (24 * 60 - 1 - base) / 15) * 15 }

/** When an event on its way ends. Past midnight it says so, as the form does that opens next. */
internal fun endWords(minute: Int): String = if (minute > 1440) Day.clock(minute - 1440) + " next day" else Day.clock(minute)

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
    val (line, off) = palette.raised to palette.ground.copy(alpha = 0.7f)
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
        val today = day == model.today
        val minute = if (today) minuteNow() else 0
        // The line runs behind the events: across a title it reads as crossed out. It ends where they end. The dot stays in front.
        if (today) Box(Modifier.offset(y = y(minute) - 0.75.dp).padding(start = 8.dp).width(room - 9.dp).height(1.5.dp).background(palette.danger))
        store.rows(model.on(day)?.rows.orEmpty()).forEach { row ->
            val spot = row.spot?.takeIf { it.size == 4 } ?: return@forEach
            val box = eventBox(spot, hour.value, room.value)
            val place = Modifier.offset(box.left.dp, box.top.dp).size(box.width.dp, box.height.dp)
            val block = @Composable { modifier: Modifier -> EventBlock(row, box.height.dp, narrow || spot[3] > 1, box.width < 44, modifier.fillMaxSize()) }
            // What can't be dragged says on holding what else can be done with it. One that moves is taken by the hold itself.
            if (row.moves == true) Box(place.alpha(if (held?.row?.id == row.id) 0.35f else 1f)) { block(Modifier.press { if (held == null) store.tap(Part.calendar, row) }) }
            else HoldBox(store, Part.calendar, row, place.clip(RoundedCornerShape(8.dp))) { block(Modifier) }
        }
        if (held?.day == day) Column(Modifier.offset(1.dp, y(held.minute)).size(room, high(held.minute, held.minute + held.length)).shadow(6.dp, RoundedCornerShape(8.dp)).background(palette.inks[held.row?.tint ?: "blue"] ?: palette.quiet, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 3.dp)) {
            Words(held.row?.title ?: "New event", style = Type.foot.semi(), color = Color.White, lines = 1)
            Words(Day.clock(held.minute) + " – " + endWords(held.minute + held.length), style = Type.tiny.digits(), color = Color.White, lines = 1)
        }
        if (today) Box(Modifier.offset(y = y(minute) - 4.dp).size(8.dp).background(palette.danger, CircleShape))
    }
}

@Composable
private fun minuteNow(): Int = produceState(LocalTime.now().toSecondOfDay() / 60) { while (true) { delay(60_000L - System.currentTimeMillis() % 60_000); value = LocalTime.now().toSecondOfDay() / 60 } }.value

/** An event in the hours: the colour of its calendar, its name, and with room its time and place. `slim`: room for a word and no
 *  more, the hours at the side say when. */
@Composable
private fun EventBlock(row: RowModel, height: Dp, narrow: Boolean, slim: Boolean, modifier: Modifier) {
    val ink = palette.inks[row.tint] ?: palette.quiet
    val shape = RoundedCornerShape(8.dp)
    val times = listOfNotNull(row.end, row.until)
    /** Room for a second line: larger letters need more of it. */
    val tall = height / LocalDensity.current.fontScale.coerceAtLeast(1f)
    Row(modifier.clip(shape).background(if (row.free == true) palette.card else palette.grounds[row.tint] ?: palette.well).then(if (row.free == true) Modifier.border(1.dp, ink.copy(alpha = 0.5f), shape) else Modifier)
        .semantics(true) { contentDescription = listOfNotNull(row.title, times.joinToString(" to ").ifEmpty { null }, row.detail).joinToString(", "); if (row.free == true) stateDescription = "Free" }) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(if (row.clash == true) palette.danger else ink))
        Column(Modifier.padding(horizontal = if (slim) 2.dp else if (narrow) 4.dp else 8.dp, vertical = if (tall < 28.dp) 1.dp else 4.dp)) {
            // Too narrow for a word, it ends at the edge instead of breaking into single letters.
            if (slim) Text(row.title, style = Type.tiny.semi(), maxLines = 1, softWrap = false, overflow = TextOverflow.Clip)
            else Words(row.title, style = (if (narrow || tall < 20.dp) Type.tiny else Type.foot).semi(), lines = if (narrow && tall > 54.dp) 3 else 1)
            if (tall > 38.dp && !slim) Words(listOfNotNull(if (narrow) row.end else times.joinToString(" – ").ifEmpty { null }, row.detail.takeIf { !narrow }).joinToString(" · "), style = Type.tiny.digits(), color = palette.quiet, lines = if (tall > 70.dp) 2 else 1)
        }
    }
}
