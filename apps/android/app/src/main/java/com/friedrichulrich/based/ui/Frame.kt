// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.Density
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.MenuItem
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.stillHere
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

val BarHeight = 56.dp
private val RowHeight = 52.dp
/** How far the bottom row stands above the edge: a little over the gesture bar of Android. */
fun lift(safe: Dp): Dp = maxOf(safe + 4.dp, 14.dp)

/** Whether the row at the bottom is seen. A chat has its own field, a mail its own answers: there is one row, never two. */
fun hasRow(bars: BarsState?): Boolean = bars != null && !bars.hidden && bars.screen != "search" && (bars.picks != true || bars.recording != null) && (!bars.talks || bars.recording != null)
fun roomBelow(bars: BarsState?, safe: Dp): Dp = if (hasRow(bars)) lift(safe) + RowHeight + 8.dp else safe
/** Where the workspace leaves its phone layout, in dp. The same as PHONE_LAYOUT_QUERY in apps/web/src/phone/usePhoneLayout.ts. */
fun isWide(width: Float, height: Float): Boolean = width > 640 && (width > 960 || height > 512)
fun roomAbove(bars: BarsState?, safe: Dp): Dp = if (bars == null || bars.hidden) safe else safe + BarHeight

@Composable
fun Themed(shell: Shell, content: @Composable () -> Unit) = BasedTheme(shell.look ?: isSystemInDarkTheme()) { Box(Modifier.semantics { testTagsAsResourceId = true }) { content() } }

/** The screens of Compose. They lie behind the web view, which is transparent there: a page, a sheet or a hint of the workspace
 *  covers them, and a page pushed aside uncovers the screen it came from. */
@Composable
fun StageView(shell: Shell) = Themed(shell) {
    Box(Modifier.fillMaxSize().background(palette.ground).turns(shell)) {
        if (!shell.ready || shell.failed != null || shell.wide) return@Box
        val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
        val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        // Hidden bars keep their room here: the screen below a sheet must not jump. Each screen has its own, also beside another one on their way past each other.
        fun room(name: String) = Room(top + BarHeight, if (name == "search" || Shell.isChat(name) || Shell.isThread(name)) roomBelow(shell.bars?.copy(covered = false, plain = null), bottom) else lift(bottom) + RowHeight + 8.dp)
        val holder = rememberSaveableStateHolder()
        DisposableEffect(holder) { shell.forgotten = { holder.removeState(it) }; onDispose { shell.forgotten = {} } }
        val slide = shell.slide
        val open = shell.screen
        val shown = if (slide != null) listOf(slide.from, slide.to) else listOfNotNull(open)
        for (name in shown) key(name) {
            val room = room(name)
            CompositionLocalProvider(LocalRoom provides room, LocalStill provides (name in shell.store.roots)) {
                val deeper = slide != null && slide.step > 0
                Box(Modifier.zIndex(if (slide == null || (name == slide.to) == deeper) 1f else 0f).fillMaxSize().graphicsLayer {
                    if (slide == null) return@graphicsLayer
                    val done = shell.travel.value
                    val aside = if (slide.whole) 1f else 0.3f
                    translationX = size.width * if (name == slide.to) { if (deeper) 1 - done else -(1 - done) * aside } else { if (deeper) -done * aside else done }
                }.then(if (name == slide?.from && !shell.pushes) Untouched else Modifier).background(palette.ground)) {
                    holder.SaveableStateProvider(name) { Screen(shell, name) }
                    TopFade(room.top, if (name.startsWith("page:")) palette.paper else palette.ground)
                }
            }
        }
    }
}

/** Pushed sideways, the first screen of a tab makes room for the one beside it. Whatever rolls sideways itself lies inside and
 *  takes the finger first. Rows stay where they are here (`LocalStill`). */
@Composable
private fun Modifier.turns(shell: Shell): Modifier {
    val focus = LocalFocusManager.current
    val fast = with(LocalDensity.current) { 500.dp.toPx() }
    var width by remember { mutableFloatStateOf(1f) }
    var started by remember { mutableStateOf<BarsState?>(null) }
    val gone = remember { floatArrayOf(0f) }
    return onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }.draggable(rememberDraggableState { by ->
        gone[0] += by
        val far = gone[0]
        started?.let { start -> shell.scope.launch { shell.push(start, if (far < 0) 1 else -1, abs(far) / width) } }
    }, Orientation.Horizontal, shell.turns, onDragStarted = { started = shell.bars; gone[0] = 0f; focus.clearFocus() }, onDragStopped = { speed ->
        val far = gone[0]
        // Whoever pushes back at the end stays.
        val goes = if (abs(speed) > fast) speed < 0 == far < 0 else abs(far) > width * 0.4f
        started?.let { start -> shell.scope.launch { shell.drop(start, if (far < 0) 1 else -1, goes && far != 0f) } }
        started = null
    })
}

/** The screen on its way out: the workspace is already on the next one, and a tap here would land there. */
private val Untouched = Modifier.pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } } }

@Composable
private fun Screen(shell: Shell, name: String) {
    val id = name.substringAfter(':')
    when {
        name == "home" -> HomeScreen(shell)
        name == "inbox" -> InboxScreen(shell)
        name == "search" -> SearchScreen(shell)
        name == "calendar" -> CalendarScreen(shell)
        name == "graph" -> GraphScreen(shell)
        name.startsWith("list:") -> ListScreen(shell, id)
        name.startsWith("page:") -> PageScreen(shell, id)
        name.startsWith("thread:") -> ThreadScreen(shell, id)
        name.startsWith("chat:") -> ChatScreen(shell, name)
        name.startsWith("panel:") -> PanelScreen(shell, id)
        name.startsWith("board:") -> BoardScreen(shell, id)
    }
}

/** What rolls away fades into the ground behind the clock and the bar, as in the workspace (phone/native.css). */
@Composable
private fun TopFade(height: Dp, ground: Color) {
    Box(Modifier.fillMaxWidth().height(height).drawBehind { drawRect(Brush.verticalGradient(0f to ground, 0.86f to ground.copy(alpha = 0.96f), 1f to ground.copy(alpha = 0f))) })
}

/** Everything around the content: the capsules or the way back at the top, one row at the bottom, sheets and menus. */
@Composable
fun BarsView(shell: Shell, retry: () -> Unit, escape: () -> Unit, wide: () -> Unit) = Themed(shell) {
    val bars = shell.bars
    Box(Modifier.fillMaxSize()) {
        if (!shell.ready || shell.failed != null) { if (shell.failed != null || shell.launch == null) Opening(shell, retry); return@Box }
        // On a wide window the workspace draws its own bars, but still asks here for menus and questions.
        if (bars == null) { BackHandler(shell.store.start == null) { wide() }; Asked(shell); return@Box }
        // The first start covers the bars and has a way back of its own.
        if (shell.store.start == null || bars.covered) WayBack(shell, bars, escape)
        if (!bars.hidden && !shell.starts) TopBar(shell, bars)
        if (hasRow(bars) && !shell.starts) BottomRow(shell, bars, Modifier.align(Alignment.BottomCenter))
        Asked(shell)
    }
    if (shell.failed == null) StartLayer(shell)
    if (bars != null) Sheets(shell)
}

/** The first thing one sees of Based: a figure on its table, as in the first start. */
@Composable
private fun Opening(shell: Shell, retry: () -> Unit) {
    Box(Modifier.fillMaxSize().background(palette.ground).verticalScroll(rememberScrollState()).padding(32.dp), Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            FigureDesk("run", "sun", Modifier.widthIn(max = 300.dp), 132.dp)
            Spacer(Modifier.height(24.dp))
            val failed = shell.failed
            if (failed == null) { Ring(); Words("Opening Based…", Modifier.padding(top = 12.dp)) }
            else { Words(failed, align = androidx.compose.ui.text.style.TextAlign.Center); SoftButton("Try again", Modifier.padding(top = 16.dp), act = retry) }
        }
    }
}

/** The gesture and the button of Android. A sheet of ours has its own; everything else ends here. */
@Composable
private fun WayBack(shell: Shell, bars: BarsState, escape: () -> Unit) {
    val leaves = bars.plain == true && !bars.covered || !bars.covered && bars.root == true && bars.tab == "home"
    val focus = LocalFocusManager.current
    PredictiveBackHandler(!leaves) { progress ->
        val pulls = shell.below != null
        val from = shell.screen
        // Meant for what the tap before it opens. Taken for the screen that is still there, it would skip that one, too.
        val early = shell.store.opens
        try {
            progress.collect { if (pulls && bars.stillHere(shell.bars)) shell.pull(it.progress) }
            if (shell.screen != from || !bars.stillHere(shell.bars) || early && !bars.covered) {
                if (pulls) shell.release(bars, false)
                return@PredictiveBackHandler
            }
            focus.clearFocus()
            when {
                bars.covered -> escape()
                bars.screen == "search" -> shell.store.act(Part.search, "close")
                pulls -> { shell.haptics.play(Haptics.Kind.Soft); shell.release(bars, true) }
                bars.root != true && bars.back != null -> shell.back()
                else -> shell.goHome()
            }
        } catch (stopped: CancellationException) {
            if (pulls) shell.scope.launch { shell.release(bars, false) }
            throw stopped
        }
    }
}

// Above

@Composable
private fun TopBar(shell: Shell, bars: BarsState) {
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Row(Modifier.padding(top = top).fillMaxWidth().height(BarHeight).padding(start = 12.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        when {
            bars.screen == "search" -> SearchBar(shell)
            bars.root == true -> {
                Capsules(shell, bars, Modifier.weight(1f))
                Actions(shell, bars)
            }
            else -> {
                Way(shell, bars.back)
                val shows = if (bars.screen == null) bars.showsTitle else shell.scrolled || Shell.isChat(bars.screen) || bars.screen == "graph" || Shell.isBoard(bars.screen)
                Words(if (shows) shell.store.heading(bars.screen) ?: bars.title else "", Modifier.weight(1f).padding(horizontal = 6.dp).semantics { heading() }, Type.body.semi(), lines = 1)
                Actions(shell, bars)
            }
        }
    }
}

@Composable
private fun Actions(shell: Shell, bars: BarsState) {
    // What makes something new stands below, except beside a conversation, which has no row.
    bars.actions.filter { it.create != true || Shell.isChat(bars.screen) }.forEach { action ->
        key(action.id) {
            val button = @Composable { act: () -> Unit ->
                if (action.symbol != null) SignButton(action.symbol, action.label, if (action.on == true) Modifier.semantics { selected = true } else Modifier, size = 24.dp, enabled = action.disabled != true, act = act)
                else TextButton(action.label, enabled = action.disabled != true, act = act)
            }
            if (action.menu == true) AskedMenu(shell, action.id) { button(it) } else button { shell.press(action.id) }
        }
    }
}

/** Asked when it opens: the workspace knows what applies right now. */
@Composable
private fun AskedMenu(shell: Shell, id: String, content: @Composable (() -> Unit) -> Unit) {
    var items by remember { mutableStateOf<List<MenuItem>?>(null) }
    Box {
        content { shell.haptics.play(Haptics.Kind.Soft); shell.ask("menu", id) { items = read<List<MenuItem>>(it)?.takeIf { all -> all.isNotEmpty() } } }
        EntryMenu(items != null, items.orEmpty().entries { shell.send("pick", id, it) }) { items = null }
    }
}

fun List<MenuItem>.entries(pick: (Int) -> Unit): List<Entry> = mapIndexed { index, item ->
    Entry(item.label, item.symbol, item.detail, item.heading, item.checked, item.danger == true, item.disabled != true) { pick(index) }
}

/** One step back; held, all the way home. A place opened from the menu has no step before it, there it is the house. */
@Composable
private fun Way(shell: Shell, back: String?) {
    var menu by remember { mutableStateOf(false) }
    Box(Modifier.size(Finger).clip(CircleShape).combinedClickable(role = Role.Button, onLongClick = { if (back != null) { shell.haptics.play(Haptics.Kind.Medium); menu = true } }) {
        if (back != null) shell.press(back) else shell.goHome()
    }.semantics { contentDescription = if (back == null) "Home" else "Back"; testTag = "native-back" }, Alignment.Center) {
        SignView(if (back == null) "house" else "chevron.backward", size = 24.dp)
        EntryMenu(menu, listOf(Entry("Home", "house") { shell.goHome() })) { menu = false }
    }
}

/** How far the signs of the places grow with the text. */
private const val SIGNS = 1.25f

/** The places of the workspace beside each other: its own sign, then one capsule each. Only the open one says its name. */
@Composable
private fun Capsules(shell: Shell, bars: BarsState, modifier: Modifier) {
    val open = shell.heading ?: bars.tab
    val name = bars.workspace ?: "Workspace"
    // With large text they don't fit beside each other. Then the row rolls instead of pressing the open one to a line.
    val large = largeText()
    // The signs stop growing before they outgrow the width of a finger: the last place stays in the row.
    val density = LocalDensity.current
    val calm = Density(density.density, minOf(density.fontScale, SIGNS))
    val roll = rememberScrollState()
    val seen = remember { BringIntoViewRequester() }
    if (large) LaunchedEffect(open) { delay(300); seen.bringIntoView() }
    // Every place takes a finger's width. Its ground is drawn smaller, as the signs of the bar are.
    Row(if (large) modifier.horizontalScroll(roll) else modifier, verticalAlignment = Alignment.CenterVertically) {
        AskedMenu(shell, "places") { act ->
            Box(Modifier.size(Finger).press(act = act).semantics { contentDescription = "$name, all places"; testTag = "native-places" }, Alignment.Center) {
                Box(Modifier.size(38.dp).background(palette.desk("sun"), CircleShape), Alignment.Center) { Words(firstLetter(name).ifEmpty { "B" }, style = Type.body.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold), color = palette.ink) }
            }
        }
        bars.tabs.forEach { tab ->
            val on = tab.id == open
            val back by animateColorAsState(if (on) palette.chosen else palette.chosen.copy(alpha = 0f), label = "capsule")
            // The open one takes the room its name needs, the others never share it.
            Box((if (!on) Modifier else if (large) Modifier.bringIntoViewRequester(seen) else Modifier.weight(1f, false)).sizeIn(minWidth = Finger, minHeight = Finger).press(role = Role.Tab) { shell.choose(tab.id) }
                .semantics { contentDescription = tab.label; selected = on; testTag = "tab-" + tab.id; tab.badge?.let { stateDescription = "$it new" } }, Alignment.Center) {
                Row(Modifier.shadow(if (on) 5.dp else 0.dp, CircleShape, ambientColor = Color.Black.copy(alpha = 0.25f), spotColor = Color.Black.copy(alpha = 0.25f)).background(back, CircleShape)
                    .height(38.dp).animateContentSize().padding(horizontal = if (on) 13.dp else 0.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
                    CompositionLocalProvider(LocalDensity provides calm) { SignView(tab.symbol, color = if (on) palette.text else palette.quiet) }
                    if (on) Text(tab.label, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = Type.body.semi())
                }
                if (!on && tab.badge != null) Box(Modifier.align(Alignment.TopEnd).offset((-8).dp, 10.dp).size(9.dp).background(palette.action, CircleShape))
            }
        }
    }
}

@Composable
private fun SearchBar(shell: Shell) {
    // Kept by the shell: a dialog above the search takes this field away for a while.
    val words = shell.searched
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (words.isEmpty()) focus.requestFocus() }
    val manager = LocalFocusManager.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        SearchLine(words, "Search", Modifier.weight(1f).semantics { testTag = "search-field" }, focus, go = { manager.clearFocus(); shell.store.act(Part.search, "go") }) { shell.searched = it; shell.store.act(Part.search, "query", it) }
        TextButton("Cancel") { shell.haptics.play(Haptics.Kind.Soft); manager.clearFocus(); shell.store.act(Part.search, "close") }
    }
}

/** A field to search in, with its sign and a way to empty it. */
@Composable
fun SearchLine(words: String, prompt: String, modifier: Modifier = Modifier, focus: FocusRequester? = null, go: () -> Unit = {}, change: (String) -> Unit) {
    Row(modifier.height(Finger).background(palette.raised, CircleShape).padding(start = 13.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
        SignView("magnifyingglass", size = 19.dp, color = palette.quiet)
        BasicTextField(words, change, Modifier.weight(1f).then(if (focus != null) Modifier.focusRequester(focus) else Modifier), singleLine = true, textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, imeAction = ImeAction.Search), keyboardActions = KeyboardActions { go() },
            decorationBox = { field -> Box(contentAlignment = Alignment.CenterStart) { if (words.isEmpty()) Words(prompt, color = palette.quiet, lines = 1); field() } })
        if (words.isNotEmpty()) SignButton("xmark", "Clear", size = 16.dp, color = palette.quiet) { change("") }
    }
}

// Below

/** What floats over something else keeps every tap to itself, also one that hits none of its signs. */
@Composable
fun Modifier.floats(shape: Shape = CircleShape): Modifier = shadow(10.dp, shape, ambientColor = Color.Black.copy(alpha = 0.3f), spotColor = Color.Black.copy(alpha = 0.3f)).background(if (palette.dark) palette.well else palette.card, shape).clip(shape).pointerInput(Unit) {}

/** The one row at the bottom: search, ask, something new. */
@Composable
private fun BottomRow(shell: Shell, bars: BarsState, modifier: Modifier) {
    val safe = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val asks = bars.recording != null || !bars.talks && (bars.ask != null || bars.speak != null)
    Row(modifier.padding(horizontal = 16.dp).padding(bottom = lift(safe)).widthIn(max = 560.dp).fillMaxWidth().height(RowHeight), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        // With large letters a recording needs the whole row for its name, its time and "Stop".
        val alone = bars.recording != null && largeText()
        if (!bars.talks && !alone) Round("magnifyingglass", "Search", "native-search") { shell.haptics.play(Haptics.Kind.Soft); shell.send("tab", "search") }
        if (asks) Box(Modifier.weight(1f).fillMaxHeight().floats()) { bars.recording?.let { Recording(shell, it) } ?: AskLine(shell, bars) } else Spacer(Modifier.weight(1f))
        val made = bars.actions.firstOrNull { it.create == true && it.disabled != true }
        if (!bars.talks && !alone && (bars.creates == true || made != null)) {
            if (made != null && made.menu != true) Round("square.and.pencil", made.label, "native-create") { shell.press(made.id) }
            // A button with a menu of its own ("New project") opens that one.
            else if (made != null) AskedMenu(shell, made.id) { Round("square.and.pencil", made.label, "native-create", it) }
            else AskedMenu(shell, "create") { Round("square.and.pencil", "New", "native-create", it) }
        }
    }
}

@Composable
private fun Round(symbol: String, label: String, tag: String, act: () -> Unit) {
    Box(Modifier.size(RowHeight).floats().clickable(role = Role.Button, onClick = act).semantics { contentDescription = label; testTag = tag }, Alignment.Center) { SignView(symbol, size = 24.dp) }
}

@Composable
private fun AskLine(shell: Shell, bars: BarsState) {
    Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).fillMaxHeight().clickable(bars.ask != null, role = Role.Button) { shell.haptics.play(Haptics.Kind.Soft); shell.send("ask") }.semantics { testTag = "native-ask" }.padding(start = 18.dp), Alignment.CenterStart) {
            bars.ask?.let { Words(it, color = palette.quiet, lines = 1) }
        }
        bars.speak?.let { label ->
            var menu by remember { mutableStateOf(false) }
            // Hold for the typed note. The tap keeps recording at once.
            Box(Modifier.width(54.dp).fillMaxHeight().combinedClickable(role = Role.Button, onLongClick = if (bars.types == true) { { shell.haptics.play(Haptics.Kind.Medium); menu = true } } else null) { shell.send("speak", "voice") }
                .semantics { contentDescription = label; testTag = "native-speak" }, Alignment.Center) {
                SignView("mic", size = 24.dp)
                EntryMenu(menu, listOf(Entry("Record an idea", "mic") { shell.send("speak", "voice") }, Entry("Type an idea", "square.and.pencil") { shell.send("speak", "text") })) { menu = false }
            }
        }
    }
}

@Composable
private fun Recording(shell: Shell, now: BarsState.Recording) {
    Row(Modifier.fillMaxSize().padding(start = 18.dp, end = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).background(if (now.live) palette.danger else palette.quiet, CircleShape))
        // One weight for both: a gap with a weight of its own would take half the room from the words.
        Row(Modifier.weight(1f), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            // With large letters the word goes as a whole, not as "Re…". The time says it along.
            Words(now.label, Modifier.weight(1f, false).then(if (now.time != null) Modifier.clearAndSetSemantics { }.whole() else Modifier), lines = 1)
            now.time?.let { Words(it, Modifier.semantics { contentDescription = now.label + ", " + it }, Type.body.semi().digits(), lines = 1) }
        }
        now.action?.let { TextButton(it, color = if (now.live) palette.danger else palette.text, style = Type.body.semi()) { shell.haptics.play(Haptics.Kind.Soft); shell.send("recording") } }
    }
}

// What the workspace asks the app to show

@Composable
private fun Asked(shell: Shell) {
    shell.menu?.let { ask ->
        Box(Modifier.offset(ask.at.x.dp, ask.at.y.dp).size(maxOf(ask.at.width, 1.0).dp, maxOf(ask.at.height, 1.0).dp)) {
            EntryMenu(true, ask.items.entries { ask.done(it) }) { ask.done(-1); shell.menu = null }
        }
    }
    shell.confirm?.let { asked ->
        fun end(yes: Boolean) { shell.confirm = null; asked.done(yes) }
        Question(asked.ask.title, asked.ask.message, asked.ask.action, asked.ask.danger) { end(it) }
    }
}

@Composable
fun Question(title: String, message: String, action: String, danger: Boolean, cancel: String = "Cancel", done: (Boolean) -> Unit) {
    AlertDialog({ done(false) }, { TextButton(action, color = if (danger) palette.danger else palette.accent, style = Type.body.semi()) { done(true) } },
        dismissButton = { TextButton(cancel) { done(false) } }, title = { Words(title, style = Type.strong) }, text = if (message.isEmpty()) null else { { Words(message, style = Type.sub, color = palette.quiet) } }, containerColor = palette.panel)
}
