// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Axis
import com.friedrichulrich.based.model.Cover
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.Month
import com.friedrichulrich.based.model.Note
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section
import com.friedrichulrich.based.model.Undo
import com.friedrichulrich.based.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext

internal val Tile = RoundedCornerShape(16.dp)

/** What stands large above an area that has nothing yet. */
private fun figure(page: String): Pair<String, String>? = when (page) {
    "tasks" -> "build" to "peach"; "mail" -> "crew" to "sky"; "chats" -> "call" to "sky"; "library" -> "move" to "lilac"; "runs" -> "run" to "mint"; else -> null
}

/** The list of a database, tasks among them: tick off, swipe, hold, write the next one. Each list has its own screen, so it
 *  stays where it was when a page above it goes away. */
@Composable
fun ListScreen(shell: Shell, page: String) {
    val store = shell.store
    val list = store.lists[page]
    val name = "list:" + page
    val root = name in store.roots
    var searches by rememberSaveable { mutableStateOf(false) }
    /** What is searched for. It outlives its field, which is not there in a form or a dashboard. */
    var words by rememberSaveable { mutableStateOf("") }
    val close = { searches = false; words = "" }
    val entry = remember(store, page) { RowEntry(store, page) }
    DisposableEffect(entry) { onDispose { entry.leave() } }
    // The first state is no wish: only a number that moves on opens the field.
    var rev by rememberSaveable { mutableIntStateOf(-1) }
    LaunchedEffect(list?.create?.rev) { val next = list?.create?.rev ?: return@LaunchedEffect; if (rev in 0 until next) entry.write(TOP); rev = next }
    SearchEnds(list?.searching == true, words, close)
    val findable = list != null && list.views.isNotEmpty() && list.form == null && list.dashboard == null
    // A field nobody has written in yet doesn't wait behind a form for the next view.
    LaunchedEffect(findable) { if (list != null && !findable && words.isEmpty()) searches = false }
    LaunchedEffect(list?.seat, entry.spot) { entry.moved() }
    // Its group was folded or is gone, or the list was locked: the field goes, the words don't.
    val stands = entry.stands
    LaunchedEffect(stands) { if (!stands) entry.close() }
    // What could not be added stands in the field again as soon as this list takes something.
    LaunchedEffect(entry.at, store.unsent[page], list?.create != null) { entry.offer() }

    val write = { group: String -> store.haptics.play(Haptics.Kind.Soft); entry.write(group) }
    val field = @Composable { create: ListModel.Create, group: String, modifier: Modifier -> EntryField(store, entry, create.label, group, modifier) }
    val top = @Composable { now: ListModel ->
        Column {
            if (!root) ScreenTitle(now.title, now.detail, now.icon, if (now.renames == true) ({ store.haptics.play(Haptics.Kind.Soft); store.act(Part.list, "rename", seat = now.seat) }) else null)
            val nameless = now.views.isEmpty() && (now.tabs?.size ?: 0) < 2
            if (root || !nameless || !now.scopes.isNullOrEmpty()) ScreenControls(shell, Part.list, now.views, now.tools, note = if (nameless) now.detail?.takeIf { root } ?: "" else null, tabs = now.tabs.orEmpty(), tab = now.tab,
                find = if (findable) "Search this list" else null, searches = searches, search = { if (searches) { close(); store.act(Part.list, "search", "", seat = now.seat) } else searches = true }, seat = now.seat) { Scope(shell, now) }
            if (searches && findable) ScreenSearch(shell, Part.list, "Search this list", Modifier.padding(horizontal = Margin).padding(bottom = 12.dp), starts = words.isEmpty(), value = words, seat = now.seat, typed = { words = it })
        }
    }
    /** Why this can only be read, and the way out of it. */
    val reason = @Composable { note: Note -> NoteCard(store, note, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).background(palette.card, CardShape).padding(16.dp)) { store.act(Part.list, "button", note.id, it.id, seat = list?.seat) } }
    val head = @Composable { now: ListModel -> Column { top(now); now.notes?.forEach { reason(it) } } }
    val clear = { close(); store.act(Part.list, "clear", seat = list?.seat) }
    Box(Modifier.fillMaxSize()) {
        when {
            list == null -> Box(Modifier.fillMaxSize(), Alignment.Center) { Ring() }
            list.layout == ListModel.Layout.Board && list.lanes == null -> Board(shell, name, list, entry.at, searches, write, clear, head, field)
            list.layout == ListModel.Layout.Form && list.form != null -> key(list.seat) { QuestionScreen(shell, name, page, list.form, list.seat) { head(list) } }
            // Views with a frame of their own: the controls stay above it.
            list.layout == ListModel.Layout.Timeline || list.layout == ListModel.Layout.Board || list.layout == ListModel.Layout.Table && list.columns != null || list.layout == ListModel.Layout.Map && list.map != null -> Column(Modifier.padding(top = LocalRoom.current.top + 6.dp)) {
                head(list)
                list.create?.takeIf { entry.at == TOP }?.let { field(it, TOP, Modifier.padding(horizontal = Margin).padding(bottom = 10.dp).background(palette.card, Tile)) }
                val plain = when (list.layout) { ListModel.Layout.Board -> "rectangle.split.3x1"; ListModel.Layout.Table -> "tablecells"; else -> "chart.bar.xaxis" }
                when {
                    // A search that finds nothing at all leaves nothing to look at: the workspace sends the bare map.
                    list.layout == ListModel.Layout.Map && nothingFound(list) -> EmptyScreen(shell, Empty("No results", "Nothing here matches your search.", button = "Clear search"), "magnifyingglass") { close(); store.act(Part.list, "search", "", seat = list.seat) }
                    list.layout == ListModel.Layout.Map -> list.map?.let { key(list.seat) { PlaceMap(shell, it, list.seat, Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp).padding(bottom = 8.dp).clip(RoundedCornerShape(20.dp))) } }
                    list.empty != null && (entry.at == null || list.layout == ListModel.Layout.Timeline) -> EmptyScreen(shell, list.empty, if (searches) "magnifyingglass" else plain) { clear() }
                    list.layout == ListModel.Layout.Board -> LaneBoard(shell, name, list, list.lanes.orEmpty(), entry.at, write, field)
                    list.layout == ListModel.Layout.Table -> TableView(shell, name, list, entry.at, write, TOP, field)
                    else -> list.axis?.let { SpanChart(shell, list, it) }
                }
            }
            else -> CompositionLocalProvider(LocalRoom provides if (list.picks == null) LocalRoom.current else LocalRoom.current.let { Room(it.top, it.bottom + 60.dp) }) {
                val state = rememberLazyListState()
                // Wanted from the bar far down in the list, the field stands out of sight: nothing would open and nothing could be written.
                LaunchedEffect(entry.at, entry.calls) { withFrameNanos {}; if (entry.at == TOP && state.layoutInfo.visibleItemsInfo.none { it.key == "entry" }) state.scrollToItem(1 + list.notes.orEmpty().size + if (list.month != null) 1 else 0) }
                PickedInSight(store, list, state, 1 + list.notes.orEmpty().size + listOf(list.month != null, list.create != null && entry.at == TOP, list.empty != null && entry.at == null).count { it })
                ScreenList(shell, name, Part.list, state) {
                item("top") { top(list) }
                list.notes?.forEach { note ->
                    item("note/" + note.id) { reason(note) }
                }
                list.month?.let { month -> item("month") { MonthView(shell, month, Modifier.padding(horizontal = Margin).padding(bottom = 16.dp).background(palette.card, CardShape), { store.act(Part.list, "month", it, seat = list.seat) }) { store.act(Part.list, "day", it, seat = list.seat) } } }
                list.create?.takeIf { entry.at == TOP }?.let { item("entry") { field(it, TOP, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).background(palette.card, CardShape)) } }
                if (list.empty != null && entry.at == null) item("empty") { EmptyScreen(shell, list.empty, if (searches) "magnifyingglass" else "checkmark.circle", figure(page)) { clear() } }
                list.chart?.let { chart(store, list.title, it, list.seat) }
                list.dashboard?.let { widgets(store, it, list.seat) }
                list.sections.forEachIndexed { index, section ->
                    val picks = list.picks
                    if (picks != null) picking(store, section, picks, page == "mail", "list:$page", list.seat)
                    else if (list.layout == ListModel.Layout.Gallery) cards(shell, list, section) else group(shell, list, section, page == "mail", list.month.takeIf { index == 0 }, entry.at, write, field)
                }
                if (list.more == true) item(moreKey(list.sections.sumOf { it.rows.size })) { More(store, Part.list, list.seat) }
            } }
        }
        list?.picks?.let { PickBar(store, it, list.seat, Modifier.align(Alignment.BottomCenter)) }
        UndoNote(list?.note) { store.undo(it, list?.seat) }
    }
}

/** Coming back, the workspace shows everything again: the field must not claim otherwise. Emptied by hand it stays, and the answer
 *  to that may arrive while the next word is already begun. */
@Composable
internal fun SearchEnds(searching: Boolean, words: String, close: () -> Unit) {
    val end by rememberUpdatedState(close)
    var searched by remember { mutableStateOf(false) }
    // Every letter begins the two seconds anew.
    LaunchedEffect(searching, words) {
        if (words.isEmpty()) searched = false else if (searching) searched = true else if (searched) { delay(2000); searched = false; end() }
    }
}

/** The rows of a value stand below the chart, maybe far below. As little as brings the first of them into sight. `before`: what stands above the chart. */
@Composable
private fun PickedInSight(store: Store, list: ListModel, state: LazyListState, before: Int) {
    val picked = list.chart?.picked
    var last by remember { mutableStateOf(picked?.id) }
    val some = with(LocalDensity.current) { 88.dp.roundToPx() }
    LaunchedEffect(picked?.id) {
        if (picked?.id == last) return@LaunchedEffect
        last = picked?.id
        val first = store.rows(picked?.rows.orEmpty()).firstOrNull() ?: return@LaunchedEffect
        withFrameNanos {}
        val seen = state.layoutInfo
        val end = seen.viewportEndOffset - seen.afterContentPadding
        if (seen.visibleItemsInfo.any { it.key == "picked/" + first.id && it.offset + it.size <= end }) return@LaunchedEffect
        // The chart, its words, a gap and the name of the value.
        val chart = list.chart
        state.animateScrollToItem(before + 3 + if (chart?.caption != null || chart?.note != null) 1 else 0, some - end)
    }
}

/** A search on a map without any page, also none without a place. */
internal fun nothingFound(list: ListModel) = list.searching == true && list.map?.let { it.placed != true && it.pins.isEmpty() && it.picked == null && it.none.count == 0 } == true

/** The place at the end of a list. No group and no row has a name like that. */
internal fun moreKey(vararg count: Any?) = "\u0000more/" + count.joinToString("/")

/** At the end of what is there it asks for more, once in each view. `first`: nobody else has asked for the same yet. */
@Composable
fun More(store: Store, part: Part, seat: String? = store.seat(part), first: () -> Boolean = { true }) {
    LaunchedEffect(seat) { if (first()) store.act(part, "more", seat = seat) }
    Box(Modifier.fillMaxWidth().height(56.dp), Alignment.Center) { Ring() }
}

@Composable
private fun Scope(shell: Shell, list: ListModel) {
    val scopes = list.scopes?.takeIf { it.isNotEmpty() } ?: return
    val chosen = list.scope ?: scopes[0].id
    MenuBox({ scopes.map { choice -> Entry(choice.label, on = choice.id == chosen, enabled = choice.disabled != true) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "scope", choice.id, seat = list.seat) } } }) {
        SignButton(list.scopeSymbol ?: "folder", list.scopeLabel ?: "Project", on = chosen != scopes[0].id, act = it)
    }
}

private fun LazyListScope.group(shell: Shell, list: ListModel, section: Section, letter: Boolean, month: Month?, entry: String?, write: (String) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    val rows = store.rows(section.rows, "list:" + list.page)
    if (section.faces == true) { faces(section.id, section.title, rows) { store.tap(Part.list, it, list.seat) }; return }
    // Its last row may go while the next one is being written.
    if (section.title == null && rows.isEmpty() && (entry != section.id || list.create == null)) return
    val title = section.title
    if (title != null) {
        // Dates of a mailbox only divide it: nothing to count, nothing to fold.
        if (month != null) item(section.id + "-head") { DayHead(shell, title, section, month, list.seat) }
        else if (section.open == null && section.count == null) title(section.id, title)
        else item(section.id + "-head") { GroupHead(shell, title, section, list.seat, Modifier.padding(horizontal = Margin + 4.dp)) }
    }
    val create = list.create.takeIf { section.open != false && entry != TOP }
    rows(store, Part.list, section.id, rows, letter = letter, last = create == null, seat = list.seat) { all, at -> orders(store, list, all, at, section.id) }
    if (create != null) item(section.id + "-new") {
        GroupPiece(rows.isEmpty(), true, if (rows.isEmpty()) 0.dp else 56.dp) {
            if (entry == section.id) field(create, section.id, Modifier) else NewLine(create.label) { write(section.id) }
        }
    }
    gap(section.id, 18.dp)
}

/** Its place in an order one can change. */
internal fun orders(store: Store, list: ListModel, all: List<RowModel>, at: Int, group: String): List<Entry> = if (list.sortable != true) emptyList() else listOfNotNull(
    all.getOrNull(at - 1)?.let { Entry("Move up", "arrow.up") { move(store, list.seat, all[at], it.id, "before", group, group) } },
    all.getOrNull(at + 1)?.let { Entry("Move down", "arrow.down") { move(store, list.seat, all[at], it.id, "after", group, group) } },
)

/** The groups it can go to, at their end: an empty one takes it too. A locked list moves nothing. */
internal fun others(store: Store, list: ListModel, section: Section, row: RowModel): List<Entry> = if (list.create == null) emptyList() else list.sections.filter { it.id != section.id && it.title != null }.map { other ->
    Entry("Move to " + other.title.orEmpty(), "arrow.right") { move(store, list.seat, row, other.rows.lastOrNull { it.id != row.id }?.id ?: "", "after", other.id, section.id) }
}

/** `from`: with several options a row stands in several groups, so the workspace also hears which one it leaves. */
private fun move(store: Store, seat: String?, row: RowModel, next: String, side: String, group: String, from: String) {
    store.haptics.play(Haptics.Kind.Medium)
    store.act(Part.list, "move", row.id, next, side, group, from, seat = seat)
}

@Composable
internal fun NewLine(label: String, act: () -> Unit) =
    Row(Modifier.fillMaxWidth().press(act = act).heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(28.dp), Alignment.Center) { SignView("plus", color = palette.quiet) }; Words(label, color = palette.quiet)
    }

/** `place` is the group the field stands in, or `TOP` above all of them. Not where its row goes: that depends on the list. */
@Composable
private fun EntryField(store: Store, entry: RowEntry, label: String, place: String, modifier: Modifier) {
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val first = remember { entry.calls }
    var seen by remember { mutableStateOf(false) }
    LaunchedEffect(entry.calls) { if (entry.calls != first || entry.returned == null) { focus.requestFocus(); keyboard?.show() } }
    // Another group may have the field by the time this one has lost the keyboard.
    val mine = entry.at == place
    val field = if (mine) entry.line else entry.blank
    LaunchedEffect(mine) { if (mine) snapshotFlow { entry.words }.collect { if (entry.at == place) entry.keep() } }
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Box(Modifier.size(28.dp), Alignment.Center) { StateDisc("open", 21.dp) }
            BasicTextField(field, Modifier.weight(1f).semantics { testTag = "list-entry" }.focusRequester(focus).onFocusChanged { if (it.isFocused) seen = true else if (seen) { seen = false; if (entry.at == place) entry.close() } }, lineLimits = TextFieldLineLimits.SingleLine,
                textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                onKeyboardAction = { if (entry.at == place) { if (entry.words.isNotBlank()) store.haptics.play(Haptics.Kind.Light); entry.add() } }, decorator = { inner -> Box { if (field.text.isEmpty()) Words(label, color = palette.quiet, lines = 1); inner() } })
        }
        if (mine) entry.said.forEach { Words(it, Modifier.padding(start = 56.dp, end = 16.dp, bottom = 10.dp).semantics { testTag = "list-entry-said" }, Type.foot, palette.quiet) }
    }
}

/** The chosen day of a calendar. It doesn't fold, it leads back to today. */
@Composable
private fun DayHead(shell: Shell, title: String, section: Section, month: Month, seat: String?) =
    Row(Modifier.fillMaxWidth().heightIn(min = Finger).padding(horizontal = Margin + 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        Words(title, style = Type.sub.semi(), color = palette.quiet); Words((section.count ?: section.rows.size).toString(), style = Type.sub.digits(), color = palette.quiet)
        Fill()
        if (month.day != month.today) TextButton("Today", color = palette.accent, style = Type.sub.medium()) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "day", month.today, seat = seat) }
    }

@Composable
internal fun GroupHead(shell: Shell, title: String, section: Section, seat: String?, modifier: Modifier) {
    val turn by animateFloatAsState(if (section.open == false) -90f else 0f, label = "fold")
    Row(modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "toggle", section.id, seat = seat) }.heightIn(min = 48.dp).semantics { stateDescription = if (section.open == false) "Collapsed" else "Expanded" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        section.state?.let { StateDisc(it, 15.dp) }
        Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Words(title, Modifier.weight(1f, false), Type.sub.semi(), palette.quiet, 1)
            Words((section.count ?: section.rows.size).toString(), style = Type.sub.digits(), color = palette.quiet)
        }
        SignView("chevron.down", Modifier.rotate(turn), 16.dp, palette.quiet)
    }
}

/** The last change with its way back. It floats over the list, above the row at the bottom. */
@Composable
fun BoxScope.UndoNote(note: Undo?, undo: (Undo) -> Unit) {
    var last by remember { mutableStateOf(note) }
    if (note != null) last = note
    AnimatedVisibility(note != null, Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp).padding(bottom = LocalRoom.current.bottom + 6.dp), slideInVertically { it / 2 } + fadeIn(), slideOutVertically { it / 2 } + fadeOut()) {
        last?.let { Row(Modifier.floats().padding(start = 20.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) { Words(it.text, Modifier.weight(1f, false), Type.sub.medium(), lines = 2); TextButton(it.button, style = Type.sub.semi()) { note?.let(undo) } } }
    }
}

// Board

/** Columns side by side, the next one looks in from the edge. Held, a card goes to another column. */
@Composable
private fun Board(shell: Shell, name: String, list: ListModel, entry: String?, searches: Boolean, write: (String) -> Unit, clear: () -> Unit, head: @Composable (ListModel) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    val room = LocalRoom.current
    LaunchedEffect(shell.screen) { if (shell.screen == name) shell.scrolled = false }
    Column(Modifier.fillMaxSize().padding(top = room.top + 6.dp)) {
        head(list)
        // Above the columns: in one of them it could be out of sight, and then no keyboard comes.
        list.create?.takeIf { entry == TOP }?.let { field(it, TOP, Modifier.padding(horizontal = Margin).padding(bottom = 10.dp).background(palette.card, Tile)) }
        // Empty columns are places to write and to put down. Only a search that found nothing says so instead.
        if (list.empty != null && entry == null && (list.searching == true || list.sections.isEmpty())) { EmptyScreen(shell, list.empty, if (searches) "magnifyingglass" else "rectangle.split.3x1") { clear() }; return@Column }
        val state = rememberLazyListState()
        // More of one column is more of all: two that end in sight ask only once.
        val asked = remember { arrayOfNulls<Any>(1) }
        val all = list.seat to list.sections.sumOf { it.rows.size }
        BoxWithConstraints(Modifier.weight(1f)) {
            val width = minOf(340.dp, maxWidth * 0.82f)
            LazyRow(Modifier.fillMaxSize(), state, PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), flingBehavior = rememberSnapFlingBehavior(state)) {
                items(list.sections, { it.id }) { section ->
                    Column(Modifier.width(width).fillMaxHeight().padding(bottom = 8.dp).background(palette.well, RoundedCornerShape(20.dp))) {
                        Row(Modifier.heightIn(min = 46.dp).padding(start = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                            section.state?.let { StateDisc(it, 15.dp) }
                            Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                                Words(section.title ?: "", Modifier.weight(1f, false), Type.sub.semi(), lines = 1)
                                Words((section.count ?: section.rows.size).toString(), style = Type.sub.digits(), color = palette.quiet)
                            }
                            list.create?.let { SignButton("plus", it.label + " in " + section.title.orEmpty(), color = palette.quiet) { write(section.id) } }
                        }
                        // Not among the cards: the column may have been pushed up.
                        list.create?.takeIf { entry == section.id }?.let { field(it, section.id, Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp).background(palette.card, Tile)) }
                        LazyColumn(Modifier.fillMaxSize().overKeys(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = roomBelow() + 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(store.rows(section.rows, "list:" + list.page).distinctBy { it.id }, { it.id }) { row ->
                                BoardCard(store, row, list.seat, Modifier.animateItem()) { others(store, list, section, row) }
                            }
                            if ((section.count ?: 0) > section.rows.size) item(moreKey(section.rows.size)) { More(store, Part.list, list.seat) { (asked[0] != all).also { asked[0] = all } } }
                        }
                    }
                }
            }
        }
    }
}

// Gallery

private fun LazyListScope.cards(shell: Shell, list: ListModel, section: Section) {
    val store = shell.store
    section.title?.let { title -> item(section.id + "-head") { GroupHead(shell, title, section, list.seat, Modifier.padding(horizontal = Margin + 4.dp)) } }
    val across = if (list.cards == "large") 1 else 2
    val rows = store.rows(section.rows, "list:" + list.page)
    items(rows.chunked(across), { section.id + "/" + it[0].id }) { line ->
        Row(Modifier.padding(horizontal = Margin).padding(bottom = 12.dp), Arrangement.spacedBy(12.dp)) {
            line.forEach { row -> GalleryCard(store, row, list.cards ?: "medium", list.seat, Modifier.weight(1f)) { orders(store, list, rows, rows.indexOf(row), section.id) + others(store, list, section, row) } }
            repeat(across - line.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

/** A card with its picture, the start of its text or its sign, and the name below. */
@Composable
private fun GalleryCard(store: Store, row: RowModel, size: String, seat: String?, modifier: Modifier, extra: () -> List<Entry>) {
    HoldBox(store, Part.list, row, modifier.clip(Tile).background(palette.card), extra, seat) {
        Column(Modifier.fillMaxWidth().heightIn(min = 72.dp)) {
            row.cover?.let { CoverView(store, it, Modifier.fillMaxWidth().height(if (size == "small") 88.dp else if (size == "large") 200.dp else 120.dp)) }
            Column(Modifier.padding(12.dp), Arrangement.spacedBy(3.dp)) {
                val done = row.lead?.on == true
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    row.lead?.emoji?.let { Words(it) }
                    if (done) StateDisc("done", 18.dp)
                    Words(row.title, style = Type.body.medium(), color = if (done) palette.quiet else palette.text, lines = 2)
                }
                row.detail?.let { Words(it, style = Type.sub, color = palette.quiet, lines = 1) }
                row.end?.let { Words(it, style = Type.sub.digits(), color = toneOf(palette, row), lines = 1) }
            }
        }
    }
}

@Composable
private fun CoverView(store: Store, cover: Cover, modifier: Modifier) {
    val image by produceState<ImageBitmap?>(null, cover.image) { value = cover.image?.let(::heldPicture); value = cover.image?.let { picture(store, Part.list, it) } }
    Box(modifier.background(cover.color?.let { palette.grounds[it] } ?: palette.well).clipToBounds(), Alignment.Center) {
        val seen = image
        when {
            seen != null -> Image(seen, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            cover.emoji != null -> Words(cover.emoji, style = Type.huge)
            cover.text != null -> Words(cover.text, Modifier.fillMaxSize().padding(12.dp), Type.foot, palette.quiet)
        }
    }
}

private val pictures = object : android.util.LruCache<String, ImageBitmap>(48 * 1024 * 1024) { override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4 }

/** What was loaded before and is still there. */
fun heldPicture(source: String): ImageBitmap? = pictures.get(source)

/** A picture of the workspace, by the name the workspace gave it. It is read no larger than a phone can show. */
suspend fun picture(store: Store, part: Part, source: String): ImageBitmap? {
    pictures.get(source)?.let { return it }
    // Files of the workspace come through it, anything else from its address.
    val image = if (source.startsWith("https:") || source.startsWith("http:")) withContext(Dispatchers.IO) { runCatching { fetched(source) { isActive } }.getOrNull()?.let { small(it, 1600) } }
    else if (source.startsWith("data:")) withContext(Dispatchers.Default) { small(source, 1600) }
    else store.ask(part, "image", source).text?.let { withContext(Dispatchers.Default) { small(it, 1600) } }
    return image?.also { pictures.put(source, it) }
}

/** Any address can stand in a cover: one that never answers or never ends must not hold a thread or fill the memory. `live`: somebody still wants it. */
internal fun fetched(source: String, live: () -> Boolean = { true }): ByteArray? = java.net.URL(source).openConnection().run {
    connectTimeout = 10_000; readTimeout = 20_000
    val end = System.nanoTime() + 60_000_000_000
    try { getInputStream().use { from -> taken(from) { live() && System.nanoTime() < end } } } finally { (this as? java.net.HttpURLConnection)?.disconnect() }
}

/** All of it, or nothing once it is too much or `live` ends. A read that brings little also comes back here. */
internal fun taken(from: java.io.InputStream, live: () -> Boolean): ByteArray? {
    val (all, piece) = java.io.ByteArrayOutputStream() to ByteArray(1 shl 16)
    while (live()) { val count = from.read(piece); if (count < 0) return all.toByteArray(); if (all.size() + count > 32 shl 20) return null; all.write(piece, 0, count) }
    return null
}

// Timeline

/** Rows along the days. Names stay at the left edge while the days pass under them, so each bar keeps its name. */
@Composable
private fun SpanChart(shell: Shell, list: ListModel, axis: Axis) {
    val store = shell.store
    val colors = palette
    val measure = rememberTextMeasurer()
    val density = LocalDensity.current
    // The words stand above the bar, and it makes way for them when they grow. Very large, the days stand below the name.
    val large = largeText()
    val bar = 8.dp + (if (large) 50.dp else 28.dp) * maxOf(1f, density.fontScale)
    // The days stand on a scale that does not grow, so their names grow only as far as they have room.
    val calm = Density(density.density, minOf(density.fontScale, 1.35f))
    val day = with(density) { (when (axis.scale) { "day" -> 40.dp; "month" -> 5.dp; "quarter" -> 2.dp; else -> 20.dp }).toPx() }
    var wide by remember { mutableFloatStateOf(0f) }
    val whole = (axis.to - axis.from + 1) * day
    fun limit(at: Float) = at.coerceIn(0f, maxOf(0f, whole - wide))
    fun now() = limit((axis.today - axis.from) * day - wide * 0.3f)
    var at by remember(axis.scale, axis.from) { mutableFloatStateOf(-1f) }
    fun stands() = if (at < 0) now() else limit(at)
    val seen = stands()
    fun x(on: Int) = (on.coerceIn(axis.from, axis.to + 1) - axis.from) * day - seen
    val push = rememberScrollableState { by -> val last = stands(); at = limit(last - by); last - at }
    Box(Modifier.fillMaxSize().padding(horizontal = 8.dp).padding(bottom = 8.dp).clip(RoundedCornerShape(20.dp)).background(colors.card).scrollable(push, Orientation.Horizontal).drawBehind {
        wide = size.width
        axis.major.filter { it.day > axis.from }.forEach { drawRect(colors.raised, Offset(x(it.day), 0f), Size(1.dp.toPx(), size.height)) }
        if (axis.today in axis.from..axis.to) drawRect(colors.action, Offset(x(axis.today) + day / 2, 52.dp.toPx()), Size(2.dp.toPx(), size.height))
    }) {
        Column {
            Box(Modifier.fillMaxWidth().height(54.dp).drawBehind {
                axis.major.forEachIndexed { index, tick ->
                    val end = x(axis.major.getOrNull(index + 1)?.day ?: (axis.to + 1))
                    val words = measure.measure(tick.label, Type.sub.semi().copy(color = colors.text), density = calm)
                    val from = maxOf(x(tick.day), 0f) + 14.dp.toPx()
                    if (end > 0 && x(tick.day) < size.width) drawText(words, topLeft = Offset(minOf(from, end - words.size.width - 4.dp.toPx()), 5.dp.toPx()))
                }
                axis.minor.forEachIndexed { index, tick ->
                    val from = x(tick.day)
                    val width = x(axis.minor.getOrNull(index + 1)?.day ?: (axis.to + 1)) - from
                    if (from > size.width || from + width < 0) return@forEachIndexed
                    val single = width <= day + 1
                    val today = tick.day == axis.today && single
                    val words = measure.measure(tick.label, (if (today) Type.tiny.semi() else Type.tiny).copy(color = if (today) colors.accent else colors.quiet), density = calm)
                    clipRect { drawText(words, topLeft = Offset(from + if (single) (width - words.size.width) / 2 else 4.dp.toPx(), 32.dp.toPx())) }
                }
                drawRect(colors.raised, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
            })
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = LocalRoom.current.bottom + 56.dp)) {
                list.sections.forEach { section ->
                    section.title?.let { item(section.id + "-head") { GroupHead(shell, it, section, list.seat, Modifier.padding(horizontal = 14.dp)) } }
                    items(store.rows(section.rows, "list:" + list.page).distinctBy { it.id }, { section.id + "/" + it.id }) { row ->
                        val done = row.lead?.on == true
                        HoldBox(store, Part.list, row, Modifier.fillMaxWidth().height(bar + 24.dp).drawBehind {
                            val span = row.span?.takeIf { it.size == 2 && it[1] >= axis.from && it[0] <= axis.to } ?: return@drawBehind
                            val from = x(span[0]) + 1.dp.toPx()
                            val length = maxOf(12.dp.toPx(), x(span[1] + 1) - x(span[0]) - 2.dp.toPx())
                            val high = 14.dp.toPx()
                            drawRoundRect(if (done) colors.quiet.copy(alpha = 0.5f) else colors.action, Offset(from, bar.toPx()), Size(length, high), CornerRadius(high / 2))
                            // A mark at the edge behind which the bar lies, so a row without its bar doesn't look empty.
                            if (from + length < 0) drawCircle(colors.quiet, 3.dp.toPx(), Offset(10.dp.toPx(), (bar + 7.dp).toPx())) else if (from > size.width) drawCircle(colors.quiet, 3.dp.toPx(), Offset(size.width - 10.dp.toPx(), (bar + 7.dp).toPx()))
                        }, seat = list.seat) {
                            val ends = @Composable { Words(row.end ?: "No date", style = Type.sub.digits(), color = colors.quiet, lines = 1) }
                            Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 8.dp).background(colors.card).padding(horizontal = 4.dp)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    row.lead?.emoji?.let { Words(it) }
                                    Words(row.title, Modifier.weight(1f, false), color = if (done) colors.quiet else colors.text, lines = 1)
                                    if (!large) ends()
                                }
                                if (large) ends()
                            }
                        }
                    }
                }
                if (list.more == true) item(moreKey(list.sections.sumOf { it.rows.size })) { More(store, Part.list, list.seat) }
            }
        }
        Pill("Today", Modifier.align(Alignment.BottomEnd).padding(end = 14.dp, bottom = LocalRoom.current.bottom), menu = false) { shell.haptics.play(Haptics.Kind.Selection); at = now() }
    }
}
