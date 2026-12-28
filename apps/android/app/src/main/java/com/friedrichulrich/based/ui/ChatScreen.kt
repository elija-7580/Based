// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.text.format.DateUtils
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.RecordingService
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.Turn
import com.friedrichulrich.based.model.ChatModel
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.TurnModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** A card inside a screen that is one long column. */
@Composable
fun Modifier.card(): Modifier = clip(RoundedCornerShape(20.dp)).background(palette.card)

/** Links of the web and addresses leave the app. */
fun leaves(url: String) = url.substringBefore(':').lowercase() in setOf("https", "http", "mailto", "tel")

/** A conversation: what was said, what waits for a decision, and the field for the next message. */
@Composable
fun ChatScreen(shell: Shell, name: String) {
    val store = shell.store
    val model = store.chat
    val turns = store.turns
    val scope = rememberCoroutineScope()
    val speaker = remember { Speaker(shell.context, scope) }
    DisposableEffect(speaker) { onDispose { speaker.close() } }
    val room = LocalRoom.current
    val list = rememberLazyListState()
    val slack = with(LocalDensity.current) { 60.dp.roundToPx() }
    val near by remember(list) { derivedStateOf { list.layoutInfo.let { seen -> seen.visibleItemsInfo.lastOrNull()?.let { it.index == seen.totalItemsCount - 1 && it.offset + it.size <= seen.viewportEndOffset + slack } ?: true } } }
    /** New words pull the conversation along, until a hand has moved it up. */
    var follows by remember { mutableStateOf(true) }
    LaunchedEffect(list) { snapshotFlow { near to (list.isScrollInProgress && list.lastScrolledBackward) }.collect { (end, up) -> if (end) follows = true else if (up) follows = false } }
    /** Counted from what the list below is made of: its own number is still the one before the newest words. */
    suspend fun toEnd(slow: Boolean) {
        val last = 1 + turns.all.size + (store.chat?.let { chat -> chat.queue.size + chat.notes.size + listOfNotNull(chat.approval, chat.error).size } ?: 0)
        if (slow) list.animateScrollToItem(last) else list.scrollToItem(last)
    }
    LaunchedEffect(turns.chat) { follows = true; speaker.stop() }
    // A recording begins: it must not hear this.
    LaunchedEffect(RecordingService.on) { if (RecordingService.on) speaker.stop() }
    /** On the way to a message that was searched for. Until it is there, new words don't pull to the end. */
    var leaps by remember { mutableStateOf(false) }
    LaunchedEffect(turns.beat, turns.chat) { if (follows && !leaps) toEnd(false) }
    // Larger text makes every message taller: whoever read the end stays there.
    val type = LocalDensity.current.fontScale
    val typed = remember { floatArrayOf(type) }
    LaunchedEffect(type) { if (typed[0] != type) { typed[0] = type; delay(60); if (follows && !leaps) toEnd(false) } }
    LaunchedEffect(model?.approval?.key) { if (model?.approval != null && follows && !leaps) toEnd(true) }
    // A question of Based, an error or a waiting message below the last words comes into sight as well.
    val below = model?.let { chat -> chat.notes.map { it.id } + chat.queue.map { it.id } + listOfNotNull(chat.error?.let { "error" }) }.orEmpty()
    val stood = remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(below) { val more = below.any { it !in stood.value }; stood.value = below.toSet(); if (more && follows && !leaps) toEnd(true) }
    // Requests arrive after the words, also in an answer that has some. One that is gone must not move what is being read.
    val requests = store.asked.values.sumOf { 1 + (it.waits ?: 0) }
    val before = remember { intArrayOf(0) }
    LaunchedEffect(requests) { val more = requests > before[0]; before[0] = requests; if (more && follows && !leaps) toEnd(true) }
    LaunchedEffect(model?.focus) {
        val focus = model?.focus ?: return@LaunchedEffect
        leaps = true
        try {
            delay(250)
            // The messages may come later than the wish. One that never comes must not pull the hand back much later.
            val at = withTimeoutOrNull(15_000) { snapshotFlow { turns.all.indexOfFirst { it.id == focus.at } }.first { it >= 0 } } ?: return@LaunchedEffect
            follows = false
            list.animateScrollToItem(at + 1)
            follows = near
        } finally { leaps = false }
    }
    LaunchedEffect(shell.screen) { if (shell.screen == name) shell.scrolled = false }
    val keyboard = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
    // The keyboard takes half the screen: the last words move up with the field.
    LaunchedEffect(keyboard) { if (follows) toEnd(false) }
    CompositionLocalProvider(LocalOpen provides { url -> if (leaves(url)) MainActivity.visit(shell.context, url.toUri()) else { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "link", url) } }) {
        Column(Modifier.fillMaxSize().padding(bottom = maxOf(keyboard, room.bottom))) {
            Box(Modifier.weight(1f)) {
                LazyColumn(Modifier.fillMaxSize().semantics { testTag = "screen-chat" }, list, PaddingValues(start = 16.dp, end = 16.dp, top = room.top + 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    item("head") {
                        when {
                            model == null || model.loading == true -> Box(Modifier.fillMaxWidth().padding(top = 48.dp), Alignment.Center) { Ring() }
                            model.empty != null -> EmptyScreen(shell, model.empty, "bubble.left", "call" to "sky")
                            model.detail != null -> Words(model.detail, Modifier.padding(horizontal = 4.dp), Type.sub, palette.quiet)
                        }
                    }
                    items(turns.all, { "turn/" + it.id }) { TurnView(shell, it, speaker, scope) }
                    if (model != null) {
                        items(model.queue, { "wait/" + it.id }) { Waiting(store, it) }
                        model.approval?.let { item("approval") { Box(Modifier.card().padding(16.dp)) { key(it.key) { ApprovalCard(store, Part.chat, it) } } } }
                        items(model.notes, { "note/" + it.id }) { note -> NoteCard(store, note, Modifier.card().padding(16.dp)) { store.act(Part.chat, "button", note.id, it.id) } }
                        model.error?.let { item("error") { Trouble(it, Modifier.padding(horizontal = 4.dp)) } }
                    }
                    item("end") { Box(Modifier.fillMaxWidth().height(1.dp)) }
                }
                // At the edge, where lines end: in the middle it lay on the words.
                androidx.compose.animation.AnimatedVisibility(!near && turns.all.isNotEmpty(), Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 10.dp), fadeIn(), fadeOut()) {
                    Box(Modifier.size(44.dp).floats().clickable { store.haptics.play(Haptics.Kind.Soft); scope.launch { toEnd(true) } }.semantics { contentDescription = "Scroll to latest"; testTag = "chat-latest" }, Alignment.Center) { SignView("arrow.down") }
                }
            }
            model?.field?.let { Composer(shell, it) { follows = true; scope.launch { toEnd(true) } } }
        }
    }
}

/** Written while Based still answered. It goes out next, unless one sends it now. Whole: "Send now" and "Remove" are about all of it. */
@Composable
private fun Waiting(store: Store, item: ChatModel.Waiting) {
    Row(Modifier.fillMaxWidth().padding(start = 32.dp), Arrangement.End, Alignment.CenterVertically) {
        Words(item.text, Modifier.weight(1f, false).border(1.5.dp, palette.raised, RoundedCornerShape(20.dp)).padding(horizontal = 16.dp, vertical = 10.dp), color = palette.quiet)
        MenuBox({ listOf(Entry("Send now", "arrow.up") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "now", item.id) }, Entry("Remove", "trash", danger = true) { store.haptics.play(Haptics.Kind.Light); store.act(Part.chat, "drop", item.id) }) }) {
            SignButton("ellipsis", "Queued message", color = palette.quiet, act = it)
        }
    }
}

// One message

@Composable
private fun TurnView(shell: Shell, turn: Turn, speaker: Speaker, scope: CoroutineScope) {
    val store = shell.store
    val model = turn.model
    // The errands belong to the conversation: a message that rolls out of sight meanwhile is still copied.
    /** Wanted to read aloud while something records. */
    var busy by remember { mutableStateOf(false) }
    if (busy) AlertDialog({ busy = false }, { TextButton("OK", color = palette.accent, style = Type.body.semi()) { busy = false } }, text = { Words("Stop the recording first. Then this can be read aloud.") }, containerColor = palette.panel)
    /** The workspace knows the text: copying and reading come back as an errand. */
    fun use(tool: String) {
        store.haptics.play(Haptics.Kind.Soft)
        if (tool == "speak" && speaker.reading == turn.id) { speaker.stop(); return }
        val wish = if (tool == "speak") speaker.ask() else 0
        scope.launch {
            // With the version that stands here: the workspace may have turned to another one already.
            val errand = store.ask(Part.chat, "tool", turn.id, tool, model.version?.at ?: 0)
            errand.errand("copy")?.let { copy(shell.context, store.haptics, it) }
            errand.errand("speak")?.let { if (!speaker.read(it, turn.id, wish)) { store.haptics.play(Haptics.Kind.Warning); busy = true } }
        }
    }
    when (model.kind) {
        "ask" -> Asked(store, model, ::use)
        "mark" -> Mark(store, model)
        else -> Answered(store, model, speaker.reading == model.id, ::use)
    }
}

private fun List<Choice>.entries(reading: Boolean = false, use: (String) -> Unit) = map { tool ->
    if (tool.id == "speak" && reading) Entry("Stop reading", "stop.circle") { use(tool.id) } else Entry(tool.label, tool.symbol ?: "circle", enabled = tool.disabled != true) { use(tool.id) }
}

/** One's own message: on the right, held for what can be done with it. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun Asked(store: Store, model: TurnModel, use: (String) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.End) {
        model.about?.let { about ->
            Row(Modifier.padding(start = 48.dp).press(label = "About $about") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "about", model.id) }.heightIn(min = 36.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                SignView("doc.text", size = 17.dp, color = palette.quiet); Words(about, style = Type.sub, color = palette.quiet, lines = 1)
            }
        }
        val open = LocalOpen.current
        val link = palette.accent
        val words = remember(model.runs, link, open) {
            buildAnnotatedString { model.runs.orEmpty().forEach { run -> if (run.link == null) append(run.t) else withLink(LinkAnnotation.Clickable(run.link, TextLinkStyles(SpanStyle(link))) { open(run.link) }) { append(run.t) } } }
        }
        Box(Modifier.padding(start = 48.dp)) {
            Column(Modifier.clip(RoundedCornerShape(22.dp)).background(palette.raised).then(if (model.tools.isNullOrEmpty()) Modifier else Modifier.combinedClickable(onClickLabel = null, onLongClick = { store.haptics.play(Haptics.Kind.Medium); menu = true }) {}).padding(horizontal = 16.dp, vertical = 11.dp).semantics { testTag = "chat-asked" }, Arrangement.spacedBy(4.dp)) {
                model.tag?.let { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { SignView("magnifyingglass", size = 15.dp, color = palette.quiet); Words(it, style = Type.foot.semi(), color = palette.quiet) } }
                Text(words, style = Type.body)
            }
            EntryMenu(menu, model.tools.orEmpty().entries(use = use)) { menu = false }
        }
        model.activity?.let { Box(Modifier.fillMaxWidth().padding(top = 12.dp)) { ActivityLine(store, model.id, it) } }
    }
}

/** From here on only the summary counts for the model. */
@Composable
private fun Mark(store: Store, model: TurnModel) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.animateContentSize(), Arrangement.spacedBy(10.dp)) {
        Unfold(open, { store.haptics.play(Haptics.Kind.Selection); open = !open }) { Words(model.label ?: "", Modifier.weight(1f, false), Type.sub, palette.quiet) }
        if (open) model.pieces.orEmpty().forEach { Quietly { AnswerView(it.blocks.orEmpty(), store = store) } }
    }
}

@Composable
private fun Quietly(content: @Composable () -> Unit) = CompositionLocalProvider(LocalContentColor provides palette.quiet, content = content)

/** A line that opens what lies below it. */
@Composable
fun Unfold(open: Boolean, act: () -> Unit, modifier: Modifier = Modifier, content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "unfold")
    Row(modifier.press(act = act).heightIn(min = 44.dp).semantics { stateDescription = if (open) "Expanded" else "Collapsed" }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        content()
        SignView("chevron.down", Modifier.rotate(turn), 14.dp, palette.quiet)
    }
}

/** What Based is doing, or how long it took. A tap shows the steps. */
@Composable
private fun ActivityLine(store: Store, id: String, model: TurnModel.Activity) {
    val line = @Composable {
        if (model.needs == true) StateMark("needs", 17.dp) else if (model.live == true) StateMark("running", 17.dp)
        Words(model.label, style = Type.sub, color = palette.quiet, lines = 1)
        model.count?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
        if (model.live == true && model.needs != true && model.since != null) {
            val now by produceState(System.currentTimeMillis()) { while (true) { delay(1000); value = System.currentTimeMillis() } }
            Words(DateUtils.formatElapsedTime(((now - model.since.toLong()) / 1000).coerceAtLeast(0)), style = Type.sub.digits(), color = palette.quiet)
        }
    }
    if (model.open != null) Unfold(model.open, { store.haptics.play(Haptics.Kind.Selection); store.act(Part.chat, "details", id) }, Modifier.semantics { testTag = "chat-activity" }) { line() }
    else Row(Modifier.heightIn(min = 32.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { line() }
}

/** Something said before, with a bar at its edge. */
@Composable
fun Quoted(content: @Composable () -> Unit) = Row(Modifier.height(IntrinsicSize.Min)) {
    Box(Modifier.width(3.dp).fillMaxHeight().background(palette.raised, CircleShape))
    Box(Modifier.padding(start = 11.dp)) { Quietly(content) }
}

@Composable
private fun Answered(store: Store, model: TurnModel, reading: Boolean, use: (String) -> Unit) {
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        model.activity?.let { ActivityLine(store, model.id, it) }
        model.pieces.orEmpty().forEach { piece ->
            piece.blocks?.let { AnswerView(it, store = store) }
            piece.steps?.let { Steps(store, model.id, it) }
            piece.thought?.let { Quoted { CompositionLocalProvider(LocalTextStyle provides Type.sub) { AnswerView(it, store = store) } } }
            piece.artifact?.let { artifact ->
                Row(Modifier.press { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "artifact", model.id, piece.id, model.version?.at) }.fillMaxWidth().card().padding(horizontal = 16.dp, vertical = 12.dp).semantics { testTag = "chat-artifact" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    SignView(artifact.symbol, size = 25.dp, color = palette.quiet)
                    Column(Modifier.weight(1f)) { Words(artifact.title, style = Type.body.medium(), lines = 1); Words(artifact.detail, style = Type.sub, color = palette.quiet) }
                    SignView("chevron.forward", size = 16.dp, color = palette.quiet)
                }
            }
        }
        model.lines.orEmpty().forEach { Words(it, style = Type.foot, color = palette.quiet) }
        model.notes.orEmpty().forEach { note -> NoteCard(store, note, Modifier.card().padding(16.dp)) { store.act(Part.chat, "note", model.id, note.id, it.id) } }
        model.meta?.let { Words(it, style = Type.foot.digits(), color = palette.quiet) }
        store.asked[model.id]?.let { RequestCards(store, it) }
        if (model.version != null || !model.tools.isNullOrEmpty()) Foot(store, model, reading, use)
    }
}

/** Copying is one tap, everything else one more. */
@Composable
private fun Foot(store: Store, model: TurnModel, reading: Boolean, use: (String) -> Unit) {
    val tools = model.tools.orEmpty()
    val rest = tools.filter { it.id != "copy" }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        tools.firstOrNull { it.id == "copy" }?.let { SignButton(it.symbol ?: "doc.on.doc", it.label, size = 20.dp, color = palette.quiet) { use(it.id) } }
        if (reading) SignButton("stop.circle", "Stop reading", size = 20.dp, color = palette.quiet) { use("speak") }
        if (rest.isNotEmpty()) MenuBox({ rest.entries(reading, use) }) { SignButton("ellipsis", "Answer options", Modifier.semantics { testTag = "chat-options" }, 20.dp, palette.quiet, act = it) }
        model.version?.let { version ->
            Fill()
            fun go(at: Int) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.chat, "version", model.id, at) }
            SignButton("chevron.backward", "Previous version", size = 18.dp, color = palette.quiet, enabled = version.at > 0) { go(version.at - 1) }
            Words("${version.at + 1} of ${version.count}", Modifier.semantics { contentDescription = listOfNotNull("Version ${version.at + 1} of ${version.count}", version.label).joinToString(", ") }, Type.sub.digits(), palette.quiet)
            SignButton("chevron.forward", "Next version", size = 18.dp, color = palette.quiet, enabled = version.at < version.count - 1) { go(version.at + 1) }
        }
    }
}

/** What was done, one row each. A tap shows what came of it. */
@Composable
private fun Steps(store: Store, turn: String, steps: List<TurnModel.Step>) {
    var open by remember { mutableStateOf(emptySet<String>()) }
    val large = largeText()
    Column(Modifier.fillMaxWidth().card().animateContentSize().semantics { testTag = "chat-steps" }) {
        steps.forEachIndexed { index, step ->
            if (index > 0) Box(Modifier.padding(start = 48.dp, end = 14.dp).fillMaxWidth().height(0.7.dp).background(palette.line))
            val more = !step.output.isNullOrEmpty() || !step.items.isNullOrEmpty() || folds(step.failed.orEmpty(), large)
            val shown = step.id in open
            Column(Modifier.padding(horizontal = 14.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
                val line = @Composable {
                    Box(Modifier.width(24.dp), Alignment.Center) { StateMark(step.state) }
                    val quiet = palette.quiet
                    Text(buildAnnotatedString { append(step.label); step.target?.let { withStyle(SpanStyle(quiet)) { append(" $it") } } }, Modifier.weight(1f), style = Type.sub, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    step.count?.let { Words(it.toString(), style = Type.sub.digits(), color = quiet) }
                }
                if (more) Unfold(shown, { store.haptics.play(Haptics.Kind.Selection); open = if (shown) open - step.id else open + step.id }) { line() }
                else Row(Modifier.heightIn(min = 44.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { line() }
                val inside = Modifier.padding(start = 34.dp)
                step.failed?.let { Words(it, inside, Type.sub, palette.danger, if (shown) Int.MAX_VALUE else 2) }
                if (shown) {
                    step.items.orEmpty().forEach { Words(it, inside, Type.sub, palette.quiet) }
                    step.output?.let { SelectionContainer(inside) { Words(it, style = Type.foot.copy(fontFamily = FontFamily.Monospace), color = palette.quiet) } }
                    if (step.cut == true) QuietButton("Show all", inside) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "whole", turn, step.id) }
                }
                step.note?.let { Words(it, inside, Type.sub, palette.quiet) }
                if (step.open == true || step.undo != null) Row(inside, Arrangement.spacedBy(8.dp)) {
                    if (step.open == true) QuietButton("Open") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "open", turn, step.id) }
                    if (step.undo != null) QuietButton("Undo", enabled = step.undo != "busy") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "undo", turn, step.id) }
                }
            }
        }
    }
}

/** More than the two lines that stand there anyway. */
internal fun folds(failed: String, large: Boolean) = failed.length > (if (large) 24 else 60) || '\n' in failed

/** A small capsule at the end of a row. */
@Composable
fun QuietButton(label: String, modifier: Modifier = Modifier, color: Color = palette.text, enabled: Boolean = true, act: () -> Unit) =
    Box(modifier.press(enabled, act = act).alpha(if (enabled) 1f else 0.4f).heightIn(min = 44.dp), Alignment.Center) { Words(label, Modifier.background(palette.raised, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp), Type.sub.semi(), color, 1) }

// Field

/** The field at the bottom. The text lives in the workspace: it knows "@", "/" and the draft of every chat. */
@Composable
private fun Composer(shell: Shell, field: ChatModel.Field, sent: () -> Unit) {
    val store = shell.store
    val draft = remember { Draft(field.draft.text) }
    var from by remember { mutableStateOf(field.draft) }
    val focus = remember { FocusRequester() }
    val manager = LocalFocusManager.current
    var writing by remember { mutableStateOf(false) }
    // To the chat it was written in, even if another one opens at this moment.
    val typed = { text: String, cursor: Int -> store.act(Part.chat, "type", text, cursor, seat = from.id) }
    // Also with the same number: back from another screen the workspace counts from the start again.
    LaunchedEffect(field.draft) {
        val next = field.draft
        if (next == from) return@LaunchedEffect
        // Put in while one is writing ("Edit message", a command): the hand goes on from there.
        if (from.id == next.id && from.rev != next.rev && next.text.isNotEmpty()) runCatching { focus.requestFocus() }
        val same = from.id == next.id
        from = next
        if (!same) draft.put(next.text)
        else if (next.over == null) draft.follow(next.text, typed = typed)
        else {
            val known = draft.text in next.over
            // Only a hand that is in the field has written on. If the workspace heard something else, it hears now what stands here.
            val text = if (writing && next.over != null) merged(draft.text, next.text, next.over) else next.text
            if (text != draft.text) { draft.put(text); if (!known) typed(text, text.length) } else if (known) draft.put(text)
        }
    }
    Column(Modifier.background(palette.ground).padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        if (field.suggest.isNotEmpty()) Column(Modifier.heightIn(max = 260.dp).card().verticalScroll(rememberScrollState()).semantics { testTag = "chat-suggestions" }) {
            field.suggest.forEach { row -> RowLine(row, Modifier.press { store.tap(Part.chat, row) }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp)) }
        }
        Column(Modifier.background(palette.card, RoundedCornerShape(26.dp)).border(1.dp, palette.raised, RoundedCornerShape(26.dp)).padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 4.dp)) {
            if (field.chips.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(6.dp)) {
                field.chips.forEach { chip ->
                    Box(Modifier.press(label = "Remove") { store.haptics.play(Haptics.Kind.Light); store.act(Part.chat, "chip", chip.id) }.heightIn(min = 44.dp), Alignment.Center) {
                        Row(Modifier.background(palette.raised, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Words(chip.label, style = Type.sub, lines = 1); SignView("xmark", size = 13.dp, color = palette.quiet) }
                    }
                }
            }
            Field(draft, field.placeholder, Modifier.padding(vertical = 8.dp).onFocusChanged { writing = it.isFocused }.semantics { testTag = "chat-field" }, field.write, 7, focus = focus, typed = typed)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (field.menu.isNotEmpty()) MenuBox({
                    field.menu.map { it.tool { id, choice -> store.haptics.play(if (choice == null) Haptics.Kind.Soft else Haptics.Kind.Selection); if (choice == null) store.act(Part.chat, "menu", id) else store.act(Part.chat, "menu", id, choice) } }
                }) { SignButton("plus", "Add and options", Modifier.semantics { testTag = "chat-menu" }, act = it) }
                SignButton("at", "Mention", size = 21.dp, enabled = field.write) { store.haptics.play(Haptics.Kind.Soft); draft.insert("@", typed); focus.requestFocus() }
                // The box takes the free room, so that a long name may use all of it.
                Box(Modifier.weight(1f)) { field.model?.let { model ->
                    Row(Modifier.press(label = "Model") { store.haptics.play(Haptics.Kind.Soft); manager.clearFocus(); store.act(Part.chat, "model") }.heightIn(min = 44.dp).padding(horizontal = 4.dp).semantics { testTag = "chat-model" }, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                        field.logo?.let { SignView(it, size = 18.dp) }; Words(model, Modifier.weight(1f, false), Type.sub, palette.quiet, 1); SignView("chevron.down", size = 13.dp, color = palette.quiet)
                    }
                } }
                // While Based answers and nothing is written, it stops the answer.
                if (field.running == true && draft.empty) Box(Modifier.size(44.dp).press { if (!draft.justSent()) { store.haptics.play(Haptics.Kind.Medium); store.act(Part.chat, "stop", seat = field.draft.id) } }.semantics { contentDescription = "Stop"; testTag = "chat-send" }, Alignment.Center) {
                    Box(Modifier.size(36.dp).background(palette.text, CircleShape), Alignment.Center) { SignView("stop.fill", size = 17.dp, color = palette.ground) }
                } else Box(Modifier.semantics { testTag = "chat-send" }) {
                    SendButton(!draft.empty && field.send && field.write, label = if (field.running == true) "Queue message" else "Send") {
                        if (draft.send()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.chat, "send", draft.text, from.rev, seat = from.id); manager.clearFocus(); sent() }
                    }
                }
            }
        }
    }
}
