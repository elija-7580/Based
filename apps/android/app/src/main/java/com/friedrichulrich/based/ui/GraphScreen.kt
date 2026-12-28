// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
package com.friedrichulrich.based.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.splineBasedDecay
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.GraphModel
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.read
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

private val Sheet = RoundedCornerShape(20.dp)

/** All pages and how they are linked. The surface moves under the finger (GraphField), a card at the bottom says what was
 *  tapped, search and filters stand in the one line at the top. */
@Composable
fun GraphScreen(shell: Shell) {
    val store = shell.store
    val room = LocalRoom.current
    val model = store.graph
    if (model == null) { Box(Modifier.fillMaxSize(), Alignment.Center) { Ring() }; return }
    var searches by remember { mutableStateOf(false) }
    /** The found pages hide the graph only while one is writing. */
    var lists by remember { mutableStateOf(true) }
    var fitted by remember { mutableIntStateOf(0) }
    val focus = LocalFocusManager.current
    // Opened anew, the workspace shows everything again: the field must not claim otherwise.
    LaunchedEffect(model.visit) { searches = false; lists = true }
    LaunchedEffect(model.search?.words) { lists = true }
    val show = { row: RowModel -> store.haptics.play(Haptics.Kind.Selection); store.act(Part.graph, "show", row.id) }
    Column(Modifier.fillMaxSize().padding(top = room.top + 6.dp)) {
        ScreenControls(shell, Part.graph, model.views, model.tools, tabs = model.tabs.orEmpty(), tab = model.tab, find = "Find a page", searches = searches,
            search = { searches = !searches; lists = true; if (!searches) store.act(Part.graph, "search", "") }) { Amount(model) }
        if (searches) ScreenSearch(shell, Part.graph, "Page title", Modifier.padding(horizontal = Margin).padding(bottom = 8.dp)) {
            // Nothing found: the words that say so stay, and there is no page to go to.
            if (model.search?.rows?.isEmpty() != true) { lists = false; focus.clearFocus(); store.act(Part.graph, "next") }
        }
        // The keyboard lies over the graph instead of pushing it together.
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val high = maxHeight
            val net = store.net
            // The pages come by themselves. Only what got lost on the way is asked for.
            if (net == null && model.empty == null) LaunchedEffect(Unit) { while (true) { delay(2000); store.act(Part.graph, "net") } }
            when {
                model.empty != null -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = room.bottom)) {
                    EmptyScreen(shell, model.empty, model.empty.symbol ?: "point.3.connected.trianglepath.dotted", if (model.empty.symbol == null) "build" to "lilac" else null) { store.act(Part.graph, "clear") }
                }
                net == null -> Column(Modifier.align(Alignment.Center), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) { Ring(); model.waits?.let { Words(it, style = Type.sub, color = palette.quiet) } }
                else -> {
                    var card by remember { mutableIntStateOf(0) }
                    val over = with(LocalDensity.current) { card.toDp() }
                    GraphCanvas(shell, net, model, room.bottom + if (model.selected == null) 0.dp else over + 12.dp, fitted)
                    Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = room.bottom + 4.dp)) {
                        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.Bottom) {
                            Box(Modifier.weight(1f)) { if (model.around != null) AroundPill(store, model.around) else if (model.hint != null && model.selected == null && !largeText()) Hint(model.hint) }
                            Pill("Fit", Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Show the whole graph"; testTag = "graph-fit" }, menu = false) { store.haptics.play(Haptics.Kind.Selection); fitted++ }
                        }
                        // While it goes, the card still says what it said.
                        var last by remember { mutableStateOf(model.selected) }
                        if (model.selected != null) last = model.selected
                        AnimatedVisibility(model.selected != null, Modifier.padding(top = 4.dp), fadeIn(), fadeOut()) {
                            last?.let { node -> PageCard(store, node, high * 0.75f, Modifier.onSizeChanged { card = it.height }, show) }
                        }
                    }
                    val search = model.search
                    if (searches && lists && search != null) Found(search, high) { lists = false; focus.clearFocus(); show(it) } else model.waits?.let { Waits(it) }
                }
            }
        }
    }
}

/** How much there is, as far as there is room for it. */
@Composable
private fun RowScope.Amount(model: GraphModel) {
    val detail = model.detail ?: return
    if (largeText()) return
    val measure = rememberTextMeasurer()
    BoxWithConstraints(Modifier.weight(1f).padding(horizontal = 6.dp), Alignment.CenterEnd) {
        val fits = listOf(detail, model.brief ?: detail).firstOrNull { measure.measure(it, Type.foot, softWrap = false, maxLines = 1).size.width <= constraints.maxWidth }
        if (fits != null) Words(fits, Modifier.clearAndSetSemantics { contentDescription = detail }, Type.foot, palette.quiet, 1)
    }
}

/** What the overview leaves out. */
@Composable
private fun Hint(text: String) = Words(text, Modifier.padding(bottom = 8.dp).background(palette.ground.copy(alpha = 0.88f), RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 4.dp), Type.foot, palette.quiet)

/** Only a part of the graph is shown. One tap leads back to all of it. */
@Composable
private fun AroundPill(store: Store, around: GraphModel.Around) {
    Box(Modifier.press(label = around.button) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.graph, "whole") }.semantics { contentDescription = around.button; stateDescription = around.text; testTag = "graph-around" }.heightIn(min = 48.dp), Alignment.Center) {
        Row(Modifier.heightIn(min = 36.dp).background(palette.raised, CircleShape).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Words(around.text, Modifier.weight(1f, false), Type.sub.medium(), lines = 1)
            SignView("xmark", size = 14.dp, color = palette.quiet)
        }
    }
}

@Composable
private fun BoxScope.Waits(text: String) {
    Row(Modifier.align(Alignment.TopCenter).heightIn(min = 36.dp).background(palette.panel, CircleShape).border(1.dp, palette.raised, CircleShape).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Ring(16.dp); Words(text, style = Type.sub, color = palette.quiet)
    }
}

/** A surface over the graph. A finger on it doesn't move what lies below. */
@Composable
private fun Modifier.sheet(): Modifier = shadow(if (palette.dark) 0.dp else 8.dp, Sheet).background(palette.panel, Sheet).border(1.dp, palette.raised, Sheet).clip(Sheet).pointerInput(Unit) { detectTapGestures { } }

// Card

@Composable
private fun PageCard(store: Store, node: GraphModel.Node, most: Dp, modifier: Modifier, show: (RowModel) -> Unit) {
    Column(modifier.fillMaxWidth().heightIn(max = most).sheet().semantics { testTag = "graph-card" }.verticalScroll(key(node.id) { rememberScrollState() }).padding(vertical = 16.dp), Arrangement.spacedBy(8.dp)) {
        Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.Top) {
            LeadView(node.lead)
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Words(node.title, Modifier.semantics { heading(); testTag = "graph-title" }, Type.body.semi(), lines = 2)
                Words(node.detail, style = Type.sub, color = palette.quiet, lines = 2)
                Words(node.facts, style = Type.sub, color = palette.quiet, lines = 2)
            }
            SignButton("xmark", "Close", Modifier.offset(8.dp, (-10).dp).size(48.dp).semantics { testTag = "graph-close" }, color = palette.quiet) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.graph, "close", node.id) }
        }
        if (node.links.isNotEmpty() && !largeText()) key(node.id) { Links(store, node, show) }
        FlowRow(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
            node.buttons.distinctBy { it.id }.forEach { button ->
                val main = button.primary == true
                Box(Modifier.press(button.disabled != true) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.graph, "action", node.id, button.id) }.semantics { testTag = "graph-" + button.id }.heightIn(min = 48.dp).alpha(if (button.disabled == true) 0.4f else 1f), Alignment.Center) {
                    Box(Modifier.heightIn(min = 36.dp).background(if (main) palette.action else palette.raised, CircleShape).padding(horizontal = 18.dp, vertical = 6.dp), Alignment.Center) {
                        Words(button.label, style = Type.sub.semi(), color = if (main) androidx.compose.ui.graphics.Color.White else palette.text)
                    }
                }
            }
            if (largeText() && node.links.isNotEmpty()) Linked(node, show)
        }
    }
}

/** With very large text the row of links would push the graph from the screen: there they stand in a menu. */
@Composable
private fun Linked(node: GraphModel.Node, show: (RowModel) -> Unit) =
    MenuBox({ node.links.map { row -> Entry(row.title) { show(row) } } + listOfNotNull(node.more?.let { Entry(it, enabled = false) }) }) { open ->
        Pill("Links", Modifier.heightIn(min = 48.dp).semantics { testTag = "graph-linked" }, act = open)
    }

/** The pages beside it. A tap goes over there. The row runs to the edge of the card, as every shelf. */
@Composable
private fun Links(store: Store, node: GraphModel.Node, show: (RowModel) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        node.links.distinctBy { it.id }.forEach { row ->
            key(row.id) {
                var open by remember { mutableStateOf(false) }
                Box(Modifier.combinedClickable(role = Role.Button, onLongClick = { store.haptics.play(Haptics.Kind.Medium); open = true }) { show(row) }.semantics { contentDescription = row.title }.heightIn(min = 48.dp), Alignment.Center) {
                    Row(Modifier.heightIn(min = 34.dp).background(palette.well, CircleShape).padding(horizontal = 12.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        val lead = row.lead
                        // The colour of the page, as on Home and in the card above.
                        val tile = lead?.tone?.let { Modifier.background(palette.desk(it), RoundedCornerShape(7.dp)).padding(4.dp) } ?: Modifier
                        Box(tile, Alignment.Center) { if (lead?.emoji != null) Words(lead.emoji, style = Type.foot) else if (lead?.symbol != null) SignView(lead.symbol, size = 16.dp, color = if (lead.tone == null) palette.quiet else palette.ink) }
                        Words(com.friedrichulrich.based.model.GraphNaming.short(row.title, 28), style = Type.sub, lines = 1)
                    }
                    EntryMenu(open, if (open) holdEntries(store, Part.graph, row) else emptyList()) { open = false }
                }
            }
        }
        node.more?.let { Words(it, Modifier.padding(horizontal = 4.dp), Type.sub, palette.quiet, 1) }
    }
}

// Search

/** Four and a half rows: half a one says that there are more, and all of them stand above the keyboard. */
@Composable
private fun BoxScope.Found(search: GraphModel.Search, high: Dp, pick: (RowModel) -> Unit) {
    val empty = search.rows.isEmpty()
    // The keyboard lies over the graph: the last row must not stay below it.
    val free = high - WindowInsets.ime.asPaddingValues().calculateBottomPadding() - 8.dp
    val scroll = rememberScrollState()
    val keyboard = LocalSoftwareKeyboardController.current
    // Where hardly a row is left, looking further down takes the keyboard away.
    LaunchedEffect(search.words) { scroll.scrollTo(0) }
    LaunchedEffect(scroll.isScrollInProgress) { if (scroll.isScrollInProgress && free < 150.dp) keyboard?.hide() }
    Column(Modifier.align(Alignment.TopCenter).padding(horizontal = 16.dp).fillMaxWidth().heightIn(max = free.coerceIn(72.dp, 260.dp)).sheet().verticalScroll(scroll).padding(bottom = if (empty) 0.dp else 8.dp)) {
        Words(search.text, Modifier.padding(horizontal = 16.dp).padding(top = 12.dp, bottom = if (empty) 12.dp else 2.dp), Type.foot, palette.quiet)
        search.rows.distinctBy { it.id }.forEach { row ->
            key(row.id) { RowLine(row, Modifier.fillMaxWidth().press { pick(row) }.semantics { testTag = "graph-found" }.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 4.dp)) }
        }
    }
}

// Surface

@Composable
private fun GraphCanvas(shell: Shell, net: GraphNet, model: GraphModel, covered: Dp, asked: Int) {
    val store = shell.store
    val colors = palette
    val density = LocalDensity.current
    // Very large names would leave room for two of them. The card and the list grow without a limit.
    val letter = with(density) { 12.sp.toDp().value }.coerceIn(8f, 20f)
    val ink = remember(colors, letter, density.density) { GraphInk(colors.ground.toArgb(), colors.text.toArgb(), colors.quiet.toArgb(), letter, density.density) }
    val scope = rememberCoroutineScope()
    val field = remember(density.density) { GraphField(scope, density.density, splineBasedDecay(density), store.haptics::play) { name, id -> store.act(Part.graph, name, id) } }
    LaunchedEffect(field, net, model, covered, asked, ink) { field.show(net, model, covered.value, asked, ink) }
    Box(Modifier.fillMaxSize().clipToBounds().onSizeChanged { field.resize(it.width / density.density, it.height / density.density) }.semantics { contentDescription = "Graph"; testTag = "graph-field"; isTraversalGroup = true }) {
        Canvas(Modifier.fillMaxSize().pointerInput(field) { graphFinger(field) }) { field.draw(this) }
        Spots(store, field, model)
        val held = field.held
        var actions by remember(held) { mutableStateOf<List<RowAction>>(emptyList()) }
        LaunchedEffect(held) { if (held != null) actions = read<List<RowAction>>(store.ask(Part.graph, "menu", held.id)) ?: emptyList() }
        if (held != null) Box(Modifier.offset { IntOffset(held.at.x.roundToInt(), held.at.y.roundToInt()) }.size(1.dp)) {
            // The name says which page was meant in the crowd.
            EntryMenu(actions.isNotEmpty(), listOf(Entry(heading = held.title)) + actions.map { action ->
                Entry(action.label, action.symbol ?: "circle", danger = action.danger == true) { store.haptics.play(if (action.danger == true) Haptics.Kind.Light else Haptics.Kind.Soft); store.act(Part.graph, "action", held.id, action.id) }
            }) { field.held = null }
        }
    }
}

private const val SPOKEN = 80

/** A graph can't be read out, a list of its pages can: the chosen one and what it is linked to, what the search found, or the
 *  most connected ones. The search leads to all others. They lie over the surface and take no touch. */
@Composable
private fun Spots(store: Store, field: GraphField, model: GraphModel) {
    val net = field.settled ?: return
    val picked = model.selected?.id?.let { net.places[it] }
    val marks = model.search?.marks?.takeIf { it.rev == net.rev }
    // `near` is another one with every net of the workspace, also when only a link has changed, but not while a page is pulled.
    val nodes = remember(net.near, picked, marks) {
        when {
            picked != null -> listOf(picked) + net.near[picked].distinct().filter { it != picked }.sorted().take(SPOKEN - 1)
            marks != null -> marks.at.filter { it in net.ids.indices }.distinct().sorted().take(SPOKEN)
            else -> net.ids.indices.take(SPOKEN)
        }
    }
    Layout({
        nodes.forEachIndexed { index, node ->
            val id = net.ids[node]
            key(id) {
                val chosen = node == picked
                val links = net.near[node].size
                val kind = if (node in net.databases) "Database" else if (net.kinds[node] == 0) "Row" else if (net.kinds[node] == 2) "Top-level page" else "Page"
                val more = net.more[node]
                Box(Modifier.semantics {
                    contentDescription = net.titles[node]
                    stateDescription = kind + ", " + (if (links == 1) "1 link" else "$links links") + if (more == 0) "" else if (more == 1) ", 1 sub-page grouped" else ", $more sub-pages grouped"
                    role = Role.Button
                    selected = chosen
                    testTag = "graph-page"
                    traversalIndex = index.toFloat()
                    onClick(if (chosen) "Opens the page" else "Shows its links") { field.choose(id); true }
                    customActions = listOf(
                        CustomAccessibilityAction("Open") { store.act(Part.graph, "action", id, "open"); true },
                        CustomAccessibilityAction(if (id == model.around?.id) "Show whole graph" else "Show neighbourhood") { store.act(Part.graph, "action", id, "around"); true },
                    )
                })
            }
        }
    }, Modifier.fillMaxSize()) { boxes, limits ->
        val side = 48.dp.roundToPx()
        val placed = boxes.map { it.measure(Constraints.fixed(side, side)) }
        layout(limits.maxWidth, limits.maxHeight) {
            val view = field.rested
            val now = field.settled
            // The first one lies on top: what is covered can't be found. One outside stands at the edge, so that it can be reached.
            for (index in placed.indices.reversed()) {
                val node = nodes[index]
                if (now == null || node !in now.ids.indices) continue
                val x = (view.placeX(now.x[node]) * density).roundToInt() - side / 2
                val y = (view.placeY(now.y[node]) * density).roundToInt() - side / 2
                placed[index].place(x.coerceIn(0, maxOf(0, limits.maxWidth - side)), y.coerceIn(0, maxOf(0, limits.maxHeight - side)))
            }
        }
    }
}
