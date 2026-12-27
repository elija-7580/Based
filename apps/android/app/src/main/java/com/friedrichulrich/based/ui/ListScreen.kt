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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Axis
import com.friedrichulrich.based.model.Cover
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.Month
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.Section
import com.friedrichulrich.based.model.Undo
import com.friedrichulrich.based.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The place above all groups, for a row that is wanted from the bar. */
private const val TOP = "\u0000"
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
    /** The group the field for a new row stands in. */
    var entry by remember { mutableStateOf<String?>(null) }
    // The first state is no wish: only a number that moves on opens the field.
    var rev by rememberSaveable { mutableIntStateOf(-1) }
    LaunchedEffect(list?.create?.rev) { val next = list?.create?.rev ?: return@LaunchedEffect; if (rev in 0 until next) entry = TOP; rev = next }
    // Coming back, the workspace shows everything again: the field must not claim otherwise.
    var searched by remember { mutableStateOf(false) }
    LaunchedEffect(list?.searching) { if (list?.searching == true) searched = true else if (searched) { searched = false; searches = false } }

    val write = { group: String -> store.haptics.play(Haptics.Kind.Soft); entry = group }
    val field = @Composable { create: ListModel.Create, group: String, modifier: Modifier -> EntryField(create.label, modifier, { if (group == TOP) store.nextRow(page) else "" }, { store.addRow(page, it, group, group == TOP) }) { if (entry == group) entry = null } }
    // What could not be added stands in the field again as soon as this list takes something.
    val waits = store.unsent[page] != null && store.listAt == page && list?.create != null
    LaunchedEffect(waits, entry) { if (waits && entry == null) entry = TOP }
    // A group that is gone has no field any more. Without this the list would go on believing in it.
    LaunchedEffect(list, entry) { entry?.let { group -> if (list != null && !list.takes(group.takeIf { it != TOP })) entry = null } }
    val top = @Composable { now: ListModel ->
        Column {
            if (!root) ScreenTitle(now.title, now.detail, now.icon)
            val nameless = now.views.isEmpty() && (now.tabs?.size ?: 0) < 2
            if (root || !nameless || !now.scopes.isNullOrEmpty()) ScreenControls(shell, Part.list, now.views, now.tools, note = if (nameless) now.detail?.takeIf { root } ?: "" else null, tabs = now.tabs.orEmpty(), tab = now.tab,
                find = if (now.views.isEmpty() || now.form != null || now.dashboard != null) null else "Search this list", searches = searches, search = { searches = !searches; if (!searches) store.act(Part.list, "search", "") }) { Scope(shell, now) }
            if (searches) ScreenSearch(shell, Part.list, "Search this list", Modifier.padding(horizontal = Margin).padding(bottom = 12.dp))
        }
    }
    val clear = { searches = false; store.act(Part.list, "clear") }
    Box(Modifier.fillMaxSize()) {
        when {
            list == null -> Box(Modifier.fillMaxSize(), Alignment.Center) { Ring() }
            list.layout == ListModel.Layout.Board && list.lanes == null -> Board(shell, name, list, entry, rev, write, top, field)
            list.layout == ListModel.Layout.Form && list.form != null -> QuestionScreen(shell, name, page, list.form) { top(list) }
            // Views with a frame of their own: the controls stay above it.
            list.layout == ListModel.Layout.Timeline || list.layout == ListModel.Layout.Board || list.layout == ListModel.Layout.Table && list.columns != null || list.layout == ListModel.Layout.Map && list.map != null -> Column(Modifier.padding(top = LocalRoom.current.top + 6.dp)) {
                top(list)
                list.create?.takeIf { entry == TOP }?.let { field(it, TOP, Modifier.padding(horizontal = Margin).padding(bottom = 10.dp).background(palette.card, Tile)) }
                val plain = when (list.layout) { ListModel.Layout.Board -> "rectangle.split.3x1"; ListModel.Layout.Table -> "tablecells"; else -> "chart.bar.xaxis" }
                when {
                    list.layout == ListModel.Layout.Map -> list.map?.let { PlaceMap(shell, it, Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp).padding(bottom = 8.dp).clip(RoundedCornerShape(20.dp))) }
                    list.empty != null && (entry == null || list.layout == ListModel.Layout.Timeline) -> EmptyScreen(shell, list.empty, if (searches) "magnifyingglass" else plain) { clear() }
                    list.layout == ListModel.Layout.Board -> LaneBoard(shell, name, list, list.lanes.orEmpty(), entry, write, field)
                    list.layout == ListModel.Layout.Table -> TableView(shell, name, list, entry, write, TOP, field)
                    else -> list.axis?.let { SpanChart(shell, list, it) }
                }
            }
            else -> CompositionLocalProvider(LocalRoom provides if (list.picks == null) LocalRoom.current else LocalRoom.current.let { Room(it.top, it.bottom + 60.dp) }) {
                val state = rememberLazyListState()
                // Wanted from the bar far down in the list, the field stands out of sight: nothing would open and nothing could be written.
                LaunchedEffect(entry, rev) { withFrameNanos {}; if (entry == TOP && state.layoutInfo.visibleItemsInfo.none { it.key == "entry" }) state.scrollToItem(1 + list.notes.orEmpty().size + if (list.month != null) 1 else 0) }
                ScreenList(shell, name, Part.list, state) {
                item("top") { top(list) }
                list.notes?.forEach { note ->
                    item("note/" + note.id) { NoteCard(store, note, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).background(palette.card, CardShape).padding(16.dp)) { store.act(Part.list, "button", note.id, it.id) } }
                }
                list.month?.let { month -> item("month") { MonthView(shell, month, Modifier.padding(horizontal = Margin).padding(bottom = 16.dp).background(palette.card, CardShape), { store.act(Part.list, "month", it) }) { store.act(Part.list, "day", it) } } }
                list.create?.takeIf { entry == TOP }?.let { item("entry") { field(it, TOP, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).background(palette.card, CardShape)) } }
                if (list.empty != null && entry == null) item("empty") { EmptyScreen(shell, list.empty, if (searches) "magnifyingglass" else "checkmark.circle", figure(page)) { clear() } }
                list.chart?.let { chart(store, list.title, it) }
                list.dashboard?.let { widgets(store, it) }
                list.sections.forEachIndexed { index, section ->
                    val picks = list.picks
                    if (picks != null) picking(store, section, picks, page == "mail")
                    else if (list.layout == ListModel.Layout.Gallery) cards(shell, list, section) else group(shell, list, section, page == "mail", list.month.takeIf { index == 0 }, entry, write, field)
                }
                if (list.more == true) item("more/" + list.sections.sumOf { it.rows.size }) { More(store, Part.list) }
            } }
        }
        list?.picks?.let { PickBar(store, it, Modifier.align(Alignment.BottomCenter)) }
        UndoNote(list?.note) { store.undo() }
    }
}

/** At the end of what is there it asks for more. */
@Composable
fun More(store: Store, part: Part) {
    LaunchedEffect(Unit) { store.act(part, "more") }
    Box(Modifier.fillMaxWidth().height(56.dp), Alignment.Center) { Ring() }
}

@Composable
private fun Scope(shell: Shell, list: ListModel) {
    val scopes = list.scopes?.takeIf { it.isNotEmpty() } ?: return
    val chosen = list.scope ?: scopes[0].id
    MenuBox({ scopes.map { choice -> Entry(choice.label, on = choice.id == chosen) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "scope", choice.id) } } }) {
        SignButton(list.scopeSymbol ?: "folder", list.scopeLabel ?: "Project", on = chosen != scopes[0].id, act = it)
    }
}

private fun LazyListScope.group(shell: Shell, list: ListModel, section: Section, letter: Boolean, month: Month?, entry: String?, write: (String) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    val rows = store.rows(section.rows)
    if (section.faces == true) { faces(section.id, section.title, rows) { store.tap(Part.list, it) }; return }
    if (section.title == null && rows.isEmpty()) return
    val title = section.title
    if (title != null) {
        // Dates of a mailbox only divide it: nothing to count, nothing to fold.
        if (month != null) item(section.id + "-head") { DayHead(shell, title, section, month) }
        else if (section.open == null && section.count == null) title(section.id, title)
        else item(section.id + "-head") { GroupHead(shell, title, section, Modifier.padding(horizontal = Margin + 4.dp)) }
    }
    val create = list.create.takeIf { section.open != false && entry != TOP }
    rows(store, Part.list, section.id, rows, letter = letter, last = create == null) { all, at -> orders(store, list, all, at, section.id) }
    if (create != null) item(section.id + "-new") {
        GroupPiece(rows.isEmpty(), true, if (rows.isEmpty()) 0.dp else 56.dp) {
            if (entry == section.id) field(create, section.id, Modifier) else NewLine(create.label) { write(section.id) }
        }
    }
    gap(section.id, 18.dp)
}

/** Its place in an order one can change. */
internal fun orders(store: Store, list: ListModel, all: List<RowModel>, at: Int, group: String): List<Entry> = if (list.sortable != true) emptyList() else listOfNotNull(
    all.getOrNull(at - 1)?.let { Entry("Move up", "arrow.up") { move(store, all[at], it.id, "before", group, group) } },
    all.getOrNull(at + 1)?.let { Entry("Move down", "arrow.down") { move(store, all[at], it.id, "after", group, group) } },
)

/** `from`: with several options a row stands in several groups, so the workspace also hears which one it leaves. */
private fun move(store: Store, row: RowModel, next: String, side: String, group: String, from: String) {
    store.haptics.play(Haptics.Kind.Medium)
    store.act(Part.list, "move", row.id, next, side, group, from)
}

@Composable
internal fun NewLine(label: String, act: () -> Unit) =
    Row(Modifier.fillMaxWidth().press(act = act).heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(28.dp), Alignment.Center) { SignView("plus", color = palette.quiet) }; Words(label, color = palette.quiet)
    }

/** Return keeps the field open for the next one; empty, it closes it. Whoever taps elsewhere has not thrown away what was written. */
@Composable
private fun EntryField(label: String, modifier: Modifier, next: () -> String, add: (String) -> Unit, close: () -> Unit) {
    var text by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    var seen by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (text.isEmpty()) text = next(); focus.requestFocus() }
    fun keep() { val title = text.trim(); text = ""; if (title.isNotEmpty()) add(title) }
    // Another group, another view, another screen: a field can also go without losing the keyboard first.
    DisposableEffect(Unit) { onDispose { keep() } }
    Row(modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(28.dp), Alignment.Center) { StateDisc("open", 21.dp) }
        BasicTextField(text, { text = it }, Modifier.weight(1f).semantics { testTag = "list-entry" }.focusRequester(focus).onFocusChanged { if (it.isFocused) seen = true else if (seen) { keep(); close() } }, singleLine = true,
            textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions { if (text.isBlank()) { seen = false; close() } else { keep(); text = next() } }, decorationBox = { field -> Box { if (text.isEmpty()) Words(label, color = palette.quiet, lines = 1); field() } })
    }
}

/** The chosen day of a calendar. It doesn't fold, it leads back to today. */
@Composable
private fun DayHead(shell: Shell, title: String, section: Section, month: Month) =
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = Margin + 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        Words(title, style = Type.sub.semi()); Words((section.count ?: section.rows.size).toString(), style = Type.sub.digits(), color = palette.quiet)
        Fill()
        if (month.day != month.today) TextButton("Today", color = palette.accent, style = Type.sub.medium()) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "day", month.today) }
    }

@Composable
internal fun GroupHead(shell: Shell, title: String, section: Section, modifier: Modifier) {
    val turn by animateFloatAsState(if (section.open == false) -90f else 0f, label = "fold")
    Row(modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(Part.list, "toggle", section.id) }.heightIn(min = 44.dp).semantics { stateDescription = if (section.open == false) "Collapsed" else "Expanded" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        section.state?.let { StateDisc(it, 15.dp) }
        Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Words(title, Modifier.weight(1f, false), Type.sub.semi(), lines = 1)
            Words((section.count ?: section.rows.size).toString(), style = Type.sub.digits(), color = palette.quiet)
        }
        SignView("chevron.down", Modifier.rotate(turn), 16.dp, palette.quiet)
    }
}

/** The last change with its way back. It floats over the list, above the row at the bottom. */
@Composable
fun BoxScope.UndoNote(note: Undo?, undo: () -> Unit) {
    var last by remember { mutableStateOf(note) }
    if (note != null) last = note
    AnimatedVisibility(note != null, Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp).padding(bottom = LocalRoom.current.bottom + 6.dp), slideInVertically { it / 2 } + fadeIn(), slideOutVertically { it / 2 } + fadeOut()) {
        last?.let { Row(Modifier.floats().padding(start = 20.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) { Words(it.text, Modifier.weight(1f, false), Type.sub.medium(), lines = 2); TextButton(it.button, style = Type.sub.semi(), act = undo) } }
    }
}

// Board

/** Columns side by side, the next one looks in from the edge. Held, a card goes to another column. */
@Composable
private fun Board(shell: Shell, name: String, list: ListModel, entry: String?, rev: Int, write: (String) -> Unit, top: @Composable (ListModel) -> Unit, field: @Composable (ListModel.Create, String, Modifier) -> Unit) {
    val store = shell.store
    val room = LocalRoom.current
    LaunchedEffect(shell.screen) { if (shell.screen == name) shell.scrolled = false }
    Column(Modifier.fillMaxSize().padding(top = room.top + 6.dp)) {
        top(list)
        val state = rememberLazyListState()
        // From the bar the field opens in the first column.
        LaunchedEffect(entry, rev) { if (entry == TOP) state.scrollToItem(0) }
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
                        val opens = entry == section.id || entry == TOP && section.id == list.sections.first().id
                        val cards = rememberLazyListState()
                        LaunchedEffect(opens, rev) { if (opens) cards.scrollToItem(0) }
                        LazyColumn(Modifier.fillMaxSize(), cards, PaddingValues(start = 8.dp, end = 8.dp, bottom = room.bottom + 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            list.create?.takeIf { opens }?.let { item("entry") { field(it, if (entry == TOP) TOP else section.id, Modifier.background(palette.card, Tile)) } }
                            items(store.rows(section.rows).distinctBy { it.id }, { it.id }) { row ->
                                BoardCard(store, row, Modifier.animateItem()) {
                                    if (list.create == null) emptyList() else list.sections.filter { it.id != section.id }.map { other -> Entry("Move to " + other.title.orEmpty(), "arrow.right") { move(store, row, other.rows.lastOrNull { it.id != row.id }?.id ?: "", "after", other.id, section.id) } }
                                }
                            }
                            if ((section.count ?: 0) > section.rows.size) item("more/" + section.rows.size) { More(store, Part.list) }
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
    section.title?.let { title -> item(section.id + "-head") { GroupHead(shell, title, section, Modifier.padding(horizontal = Margin + 4.dp)) } }
    val across = if (list.cards == "large") 1 else 2
    items(store.rows(section.rows).chunked(across), { section.id + "/" + it[0].id }) { line ->
        Row(Modifier.padding(horizontal = Margin).padding(bottom = 12.dp), Arrangement.spacedBy(12.dp)) {
            line.forEach { GalleryCard(store, it, list.cards ?: "medium", Modifier.weight(1f)) }
            repeat(across - line.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

/** A card with its picture, the start of its text or its sign, and the name below. */
@Composable
private fun GalleryCard(store: Store, row: RowModel, size: String, modifier: Modifier) {
    HoldBox(store, Part.list, row, modifier.clip(Tile).background(palette.card)) {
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
    val image = if (source.startsWith("https:") || source.startsWith("http:")) withContext(Dispatchers.IO) { runCatching { fetched(source) }.getOrNull()?.let { small(it, 1600) } }
    else if (source.startsWith("data:")) withContext(Dispatchers.Default) { small(source, 1600) }
    else store.ask(part, "image", source).text?.let { withContext(Dispatchers.Default) { small(it, 1600) } }
    return image?.also { pictures.put(source, it) }
}

/** Any address can stand in a cover: one that never answers or never ends must not hold a thread or fill the memory. */
internal fun fetched(source: String): ByteArray? = java.net.URL(source).openConnection().run {
    connectTimeout = 10_000; readTimeout = 20_000
    getInputStream().use { from ->
        val (all, piece) = java.io.ByteArrayOutputStream() to ByteArray(1 shl 16)
        while (true) { val count = from.read(piece); if (count < 0) return@use all.toByteArray(); if (all.size() + count > 32 shl 20) return@use null; all.write(piece, 0, count) }
        null
    }
}

// Timeline

/** Rows along the days. Names stay at the left edge while the days pass under them, so each bar keeps its name. */
@Composable
private fun SpanChart(shell: Shell, list: ListModel, axis: Axis) {
    val store = shell.store
    val colors = palette
    val measure = rememberTextMeasurer()
    val density = LocalDensity.current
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
        drawRect(colors.action, Offset(x(axis.today) + day / 2, 52.dp.toPx()), Size(2.dp.toPx(), size.height))
    }) {
        Column {
            Box(Modifier.fillMaxWidth().height(54.dp).drawBehind {
                axis.major.forEachIndexed { index, tick ->
                    val end = x(axis.major.getOrNull(index + 1)?.day ?: (axis.to + 1))
                    val words = measure.measure(tick.label, Type.sub.semi().copy(color = colors.text))
                    val from = maxOf(x(tick.day), 0f) + 14.dp.toPx()
                    if (end > 0 && x(tick.day) < size.width) drawText(words, topLeft = Offset(minOf(from, end - words.size.width - 4.dp.toPx()), 5.dp.toPx()))
                }
                axis.minor.forEachIndexed { index, tick ->
                    val from = x(tick.day)
                    val width = x(axis.minor.getOrNull(index + 1)?.day ?: (axis.to + 1)) - from
                    if (from > size.width || from + width < 0) return@forEachIndexed
                    val single = width <= day + 1
                    val today = tick.day == axis.today && single
                    val words = measure.measure(tick.label, (if (today) Type.tiny.semi() else Type.tiny).copy(color = if (today) colors.accent else colors.quiet))
                    clipRect { drawText(words, topLeft = Offset(from + if (single) (width - words.size.width) / 2 else 4.dp.toPx(), 32.dp.toPx())) }
                }
                drawRect(colors.raised, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
            })
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = LocalRoom.current.bottom + 56.dp)) {
                list.sections.forEach { section ->
                    section.title?.let { item(section.id + "-head") { GroupHead(shell, it, section, Modifier.padding(horizontal = 14.dp)) } }
                    items(store.rows(section.rows).distinctBy { it.id }, { section.id + "/" + it.id }) { row ->
                        val done = row.lead?.on == true
                        HoldBox(store, Part.list, row, Modifier.fillMaxWidth().height(60.dp).drawBehind {
                            val span = row.span?.takeIf { it.size == 2 && it[1] >= axis.from && it[0] <= axis.to } ?: return@drawBehind
                            val from = x(span[0]) + 1.dp.toPx()
                            val length = maxOf(12.dp.toPx(), x(span[1] + 1) - x(span[0]) - 2.dp.toPx())
                            val high = 14.dp.toPx()
                            drawRoundRect(if (done) colors.quiet.copy(alpha = 0.5f) else colors.action, Offset(from, 36.dp.toPx()), Size(length, high), CornerRadius(high / 2))
                            // A mark at the edge behind which the bar lies, so a row without its bar doesn't look empty.
                            if (from + length < 0) drawCircle(colors.quiet, 3.dp.toPx(), Offset(10.dp.toPx(), 43.dp.toPx())) else if (from > size.width) drawCircle(colors.quiet, 3.dp.toPx(), Offset(size.width - 10.dp.toPx(), 43.dp.toPx()))
                        }) {
                            Row(Modifier.padding(start = 10.dp, end = 10.dp, top = 8.dp).background(colors.card).padding(horizontal = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                                row.lead?.emoji?.let { Words(it) }
                                Words(row.title, Modifier.weight(1f, false), color = if (done) colors.quiet else colors.text, lines = 1)
                                Words(row.end ?: "No date", style = Type.sub.digits(), color = colors.quiet, lines = 1)
                            }
                        }
                    }
                }
                if (list.more == true) item("more/" + list.sections.sumOf { it.rows.size }) { More(store, Part.list) }
            }
        }
        Pill("Today", Modifier.align(Alignment.BottomEnd).padding(end = 14.dp, bottom = LocalRoom.current.bottom), menu = false) { shell.haptics.play(Haptics.Kind.Selection); at = now() }
    }
}
