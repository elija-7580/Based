// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.model.PanelModel
import com.friedrichulrich.based.model.QrCode
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.leftOf
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.text
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A sheet with fields, described by the workspace (apps/web/src/mobile/nativeForm.ts). Every change goes back at once, and what
 *  the workspace makes of it comes here again: no field decides anything itself. */
@Composable
fun ColumnScope.FormSheet(shell: Shell, form: FormModel, spots: Spots) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val manager = LocalFocusManager.current
    val seat = form.seat
    // The field to begin with, once the sheet stands. What is filled in already is to be read first.
    LaunchedEffect(form.id, spots.turn) {
        val first = form.sections.flatMap { it.items }.firstOrNull { it.focus == true && it.value.isNullOrEmpty() } ?: return@LaunchedEffect
        spots.rest()
        delay(350)
        // Whoever was quicker has chosen a field already.
        if (spots.at == null) spots.go(first.id)
    }
    val busy = form.busy == true
    val label = form.close ?: if (form.save == null) "Done" else "Cancel"
    val close = { store.haptics.play(Haptics.Kind.Soft); spots.hush(); manager.clearFocus(); store.act(Part.form, "close", seat = seat) }
    /** One page deeper the left side leads back; the sheet itself closes there again. */
    val back = form.back?.let { id -> { if (!busy) { store.haptics.play(Haptics.Kind.Soft); spots.hush(); manager.clearFocus(); store.act(Part.form, "press", id, seat = seat) } } }
    val leave = back ?: { if (!busy || form.save == null) close() }
    BackHandler(onBack = leave)
    var checks by remember(form.id, spots.turn) { mutableStateOf(false) }
    /** Still this form, and not the same one opened once more. */
    fun stands() = store.form?.id == form.id && store.formTurn == spots.turn
    /** An address that was typed and not finished is meant as well. If it is none, the form stays with it. */
    fun save() {
        // What is saved is what stands there. Words and files still on their way are waited for, and a second tap says nothing new.
        if (checks || spots.busy || !spots.once()) return
        spots.hush()
        // The button that stood there, not one that takes its place meanwhile.
        val told = listOfNotNull(form.save?.id).toTypedArray()
        store.haptics.play(Haptics.Kind.Light)
        val people = form.sections.flatMap { it.items }.filter { it.kind == "people" }
        if (people.isEmpty() && !spots.writes) { manager.clearFocus(); store.act(Part.form, "save", *told, seat = seat); return }
        checks = true
        scope.launch {
            try {
                // Never without the last words of a formatted text.
                if (!spots.settled()) { store.haptics.play(Haptics.Kind.Error); return@launch }
                if (!stands()) return@launch
                for (item in people) spots.gate(item.id).withLock {
                    val words = spots.typed[item.id].orEmpty().trim(*Apart)
                    if (words.isEmpty()) return@withLock
                    val fits = store.ask(Part.form, "set", item.id, words, true, seat = seat).text == "true"
                    if (!stands()) return@launch
                    if (!fits) { store.haptics.play(Haptics.Kind.Error); spots.go(item.id); return@launch }
                    spots.type(item.id, leftOf(spots.typed[item.id].orEmpty(), words)) { store.act(Part.form, "typed", item.id, it, seat = seat) }
                }
                // Who has gone on writing meanwhile isn't done yet.
                if (!stands() || spots.busy || people.any { !spots.typed[it.id].isNullOrBlank() }) return@launch
                manager.clearFocus()
                store.act(Part.form, "save", *told, seat = seat)
            } finally { checks = false }
        }
    }
    SheetHead(form.title, {
        val save = form.save
        if (save == null) { if (label == "Done") TextButton(label, style = Type.body.semi(), act = close) else if (back != null) SignButton("xmark", label, act = close) }
        else if (busy) Box(Modifier.padding(horizontal = 16.dp)) { Ring() }
        else TextButton(shortLabel(save.label), Modifier.semantics { testTag = "form-save"; contentDescription = save.label }, palette.accent, Type.body.semi(), save.disabled != true && !spots.busy) { save() }
    }, back != null, back == null || !busy, leave)
    fun press(item: FormModel.Item) {
        // It takes the text along, as saving does, so it waits like that one.
        if (item.waits == true && (spots.busy || !spots.once())) return
        store.haptics.play(if (item.role == "danger") Haptics.Kind.Light else Haptics.Kind.Soft)
        spots.hush()
        manager.clearFocus()
        // The sheet may close with this tap, and what it asked for is still to be done.
        shell.scope.launch {
            val errand = store.ask(Part.form, "press", item.id, seat = seat)
            errand.errand("copy")?.let { copy(shell.context, store.haptics, it) }
            errand.errand("share")?.let { share(shell.context, it) }
        }
    }
    // The next step of a form begins at its top, with fields of its own.
    key(form.id, spots.turn) { LazyColumn(Modifier.weight(1f, form.half != true).fillMaxWidth().semantics { testTag = "form" }, contentPadding = PaddingValues(top = 8.dp, bottom = 20.dp)) {
        form.lead?.let { lead -> item("lead") {
            SelectionContainer(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 16.dp)) { Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { if (lead.title != form.title) Words(lead.title, Modifier.semantics { heading() }, Type.head); lead.lines.forEach { Words(it, style = Type.sub, color = palette.quiet) } } }
        } }
        form.error?.let { item("error") { Trouble(it, Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 14.dp)) } }
        form.search?.let { item("search") { ScreenSearch(shell, Part.form, it.placeholder, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).rests(busy), false, it.id, it.value, seat) } }
        form.tabs?.let { tabs -> item("tabs") { TabLine(shell, tabs.choices, tabs.free == true, !busy) { store.act(Part.form, "set", tabs.id, it, seat = seat) } } }
        form.sections.forEach { part(shell, Part.form, it, spots, busy, false, seat, ::press) }
    } }
}

/** The title says what it is about, so a long button only says what it does: "Create", not "Create database". */
internal fun shortLabel(label: String): String {
    val verb = label.substringBefore(' ')
    return if (label.length <= 12 || verb in setOf("Turn", "Log", "Sign", "Set", "Try")) label else verb
}

/** Stands there and takes no finger while the sheet is at work. */
@Composable
private fun Modifier.rests(on: Boolean): Modifier = if (!on) this else alpha(0.45f).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } } }

/** The fields of a screen by their id, so the workspace can say where the hand begins. `turn`: the opening of the form they belong to. */
class Spots(val turn: Int = 0) {
    private val all = HashMap<String, FocusRequester>()
    fun of(id: String) = all.getOrPut(id) { FocusRequester() }
    fun go(id: String) { runCatching { of(id).requestFocus() } }
    /** The field that has the keyboard. */
    var at: String? = null; private set
    fun rest() { at = null }
    fun hold(id: String, on: Boolean) { if (on) at = id else if (at == id) at = null }
    // What was written stays when its row rolls out of sight. The workspace never sends a password back.
    private val pens = HashMap<String, MailPen>()
    fun pen(id: String) = pens.getOrPut(id) { MailPen() }
    val writes: Boolean get() = pens.isNotEmpty()
    /** The workspace has all that was written with formatting. */
    suspend fun settled() = pens.values.toList().all { it.settled() }
    /** A file on its way into a field. */
    private val files = mutableStateMapOf<String, Carried>()
    fun carried(id: String) = files.getOrPut(id) { Carried(turn) }
    /** The field that is being spoken into. There is one microphone, so the one before it ends. */
    private var ear by mutableStateOf<Dictation?>(null)
    fun hear(next: Dictation) { if (ear !== next) ear?.stop(); ear = next }
    fun hush() { ear?.stop(); ear = null }
    /** The form is gone. What was scanned for it and not taken over goes from the phone. */
    fun drop() { hush(); files.values.forEach { it.scan.drop() } }
    /** Words or a file for this form are still on their way. Nobody takes the form along before they are there. */
    val busy: Boolean get() = ear?.open == true || files.values.any { it.busy }
    private var tapped: Long? = null
    /** False for the second of two quick taps, which would save or hand over the same thing twice. `now` in milliseconds. */
    fun once(now: Long = System.nanoTime() / 1_000_000): Boolean {
        val last = tapped
        if (last != null && now - last < TWICE) return false
        tapped = now
        return true
    }
    private val secrets = HashMap<String, Draft>()
    fun secret(id: String) = secrets.getOrPut(id) { Draft() }
    /** What stands in a line of people and is no address yet, and the order in which it becomes one. */
    val typed = mutableStateMapOf<String, String>()
    /** The workspace knows every letter, so that "Save" leaves nothing out. A comma behind it is no news, and would take the word about it away. */
    fun type(id: String, text: String, tell: (String) -> Unit) { val old = typed[id].orEmpty(); if (old != text) { typed[id] = text; if (old.trim(*Apart) != text.trim(*Apart)) tell(text) } }
    private val gates = HashMap<String, PeopleGate>()
    fun gate(id: String) = gates.getOrPut(id) { PeopleGate() }

    private companion object {
        /** Two taps within this many milliseconds are one, as on the iPhone. */
        const val TWICE = 600L
    }
}

/** Every area without a screen of its own: agents, settings, connections, Drive, people. The workspace reads what the area holds
 *  (apps/web/src/mobile/nativeMirror.ts), and it is drawn here with our elements. A tap goes back with the id it means. */
@Composable
fun PanelScreen(shell: Shell, page: String) {
    val store = shell.store
    val panel = store.panels[page]
    val spots = remember { Spots() }
    var searches by rememberSaveable { mutableStateOf(false) }
    val manager = LocalFocusManager.current
    // A name or an amount turns into a field where it stands: the hand writes on.
    val writes = panel?.sections?.firstNotNullOfOrNull { part -> part.items.firstOrNull { it.focus == true }?.id }
    LaunchedEffect(writes) { if (writes != null) { delay(60); spots.go(writes) } }
    // A list that comes up filtered says by what.
    LaunchedEffect(panel != null) { if (!panel?.search?.value.isNullOrEmpty()) searches = true }
    val name = "panel:$page"
    val list = rememberLazyListState()
    // A form that opened between the groups comes into the middle, even if it began below the edge. Then its field gets the keyboard.
    val opens = panel?.sections?.firstOrNull { it.form == true && it.items.isNotEmpty() }?.let { part -> part.id + "/" + (part.items.firstOrNull { it.focus == true } ?: part.items[0]).id }
    val opened = remember(panel == null) { arrayOf(opens) }
    LaunchedEffect(opens) {
        if (opens == opened[0]) return@LaunchedEffect
        opened[0] = opens
        if (opens == null || panel == null) return@LaunchedEffect
        delay(100)
        fun place() = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == opens }
        val before = 1 + listOf(panel.tabs != null, searches && panel.search != null, panel.loading == true).count { it }
        val at = panel.sections.takeWhile { it.form != true }.sumOf { rowsOf(it) } + panel.sections.first { it.form == true }.let { part -> (if (part.fold != null || part.title != null) 1 else 0) + part.items.distinctBy { it.id }.indexOfFirst { part.id + "/" + it.id == opens } }
        if (place() == null) list.animateScrollToItem(before + at)
        place()?.let { list.animateScrollBy(it.offset + it.size / 2f - (list.layoutInfo.viewportStartOffset + list.layoutInfo.viewportEndOffset) / 2f) }
        if (writes != null) { delay(50); spots.go(writes) }
    }
    ScreenList(shell, name, null, list) {
        if (panel == null) { item("wait") { Box(Modifier.fillMaxWidth().padding(top = 48.dp), Alignment.Center) { Ring() } }; return@ScreenList }
        item("title") {
            ScreenTitle(panel.title, panel.detail) {
                // Search and what changes the view, beside the title as in every list.
                panel.search?.let { search -> SignButton(if (searches) "xmark" else "text.magnifyingglass", if (searches) "Close search" else search.placeholder, Modifier.semantics { testTag = "panel-search" }) { store.haptics.play(Haptics.Kind.Soft); searches = !searches; if (!searches) store.act(Part.panel, "search", "", *listOfNotNull(search.id).toTypedArray(), seat = page) } }
                panel.tools?.takeIf { it.isNotEmpty() }?.let { tools -> MenuBox({ tools.map { tool(shell, page, it) } }) { SignButton("line.3.horizontal.decrease", "View options", Modifier.semantics { testTag = "panel-options" }, act = it) } }
            }
        }
        panel.tabs?.let { tabs -> item("tabs") { TabLine(shell, tabs.choices, tabs.free == true) { store.act(Part.panel, "set", tabs.id, it, seat = page) } } }
        if (searches) panel.search?.let { item("search") { ScreenSearch(shell, Part.panel, it.placeholder, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp), it.value.isEmpty(), it.id, it.value, page) } }
        if (panel.loading == true) item("loading") { Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { Ring() } }
        panel.sections.forEach { part(shell, Part.panel, it, spots, false, page.startsWith("settings"), page) { item ->
            store.haptics.play(if (item.role == "danger") Haptics.Kind.Light else Haptics.Kind.Soft)
            manager.clearFocus()
            store.act(Part.panel, "press", item.id, seat = page)
        } }
        panel.empty?.let { item("empty") { Blank(shell, page, it, searches) } }
    }
}

@Composable
private fun Blank(shell: Shell, page: String, empty: PanelModel.Blank, searches: Boolean) {
    // Nothing here yet: who stands there says what belongs here.
    val figure = when (page) { "team" -> "run" to "peach"; "connections" -> "plug" to "lilac"; "projects" -> "build" to "peach"; "customers" -> "crew" to "sky"; else -> "safe" to "mint" }
    val second: Pair<String, () -> Unit>? = empty.other?.let { label -> empty.pressOther?.let { id -> label to { shell.store.act(Part.panel, "press", id, seat = page) } } }
    EmptyScreen(shell, Empty(empty.title, empty.text, empty.symbol, empty.button), if (searches) "magnifyingglass" else "tray", figure, second) { empty.press?.let { shell.store.act(Part.panel, "press", it, seat = page) } }
}

private fun tool(shell: Shell, page: String, item: FormModel.Item): Entry {
    val store = shell.store
    fun set(value: Any?) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.panel, "set", item.id, value, seat = page) }
    val enabled = item.disabled != true
    return when (item.kind) {
        "toggle" -> Entry(item.label, item.symbol, on = item.on == true, enabled = enabled) { set(item.on != true) }
        "menu" -> Entry(item.label, item.symbol, item.value, enabled = enabled, choices = item.items.orEmpty().entries { store.haptics.play(Haptics.Kind.Selection); store.act(Part.panel, "pick", item.id, it, item.items?.get(it)?.label, seat = page) })
        else -> Entry(item.label, item.symbol, item.choices?.firstOrNull { it.id == item.value }?.label, enabled = enabled, choices = item.choices.orEmpty().map { choice -> Entry(choice.label, on = choice.id == item.value, enabled = choice.disabled != true) { set(choice.id) } })
    }
}

/** How many pieces of the list `part` makes of a group. */
private fun rowsOf(model: FormModel.Part) = (if (model.fold != null || model.title != null) 1 else 0) + model.items.distinctBy { it.id }.size + (if (model.note != null) 1 else 0) + 1

/** One group of a screen or a sheet: its name, its fields and rows, and below what there is to say about it. `leads`: rows that
 *  lead somewhere say so with an arrow, as in Settings. */
private fun LazyListScope.part(shell: Shell, part: Part, model: FormModel.Part, spots: Spots, busy: Boolean, leads: Boolean, seat: String?, press: (FormModel.Item) -> Unit) {
    val fold = model.fold
    if (fold != null) item(model.id + "-head") {
        val turn by animateFloatAsState(if (model.open == false) -90f else 0f, label = "fold")
        Row(Modifier.padding(horizontal = Margin + 4.dp).fillMaxWidth().alpha(if (busy) 0.45f else 1f).press(!busy) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, "press", fold, seat = seat) }.heightIn(min = 48.dp).semantics { stateDescription = if (model.open == false) "Collapsed" else "Expanded" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Words(model.title ?: "", style = Type.sub.semi(), color = palette.quiet); model.count?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
            Fill(); SignView("chevron.down", Modifier.rotate(turn), 16.dp, palette.quiet)
        }
    } else title(model.id, model.title)
    val bare = { item: FormModel.Item -> item.kind == "segments" || item.kind == "button" && item.role == "primary" }
    // The same id twice would bring the list down; the workspace means the first one.
    val all = model.items.distinctBy { it.id }
    items(all.size, { model.id + "/" + all[it].id }, { all[it].kind }) { index ->
        val item = all[index]
        val off = item.disabled == true || busy || item.waits == true && spots.busy
        val row = @Composable { Box(Modifier.alpha(if (off) 0.45f else 1f)) { FormRow(shell, part, item, spots, !off, leads, seat, press) } }
        // Fields are well coloured cards on the white of a sheet, and white cards on the ground of a screen.
        if (bare(item)) Box(Modifier.padding(horizontal = Margin, vertical = 4.dp)) { row() }
        else GroupPiece(index == 0 || bare(all[index - 1]), index == all.lastIndex || bare(all[index + 1]), if (index == 0) 0.dp else if (item.row?.lead != null || item.symbol != null) 56.dp else 16.dp, if (part == Part.form) palette.well else palette.card) { row() }
    }
    model.note?.let { item(model.id + "-note") { Words(it, Modifier.padding(horizontal = Margin + 4.dp).padding(top = 8.dp), Type.foot, palette.quiet) } }
    gap(model.id, 20.dp)
}

/** What the hand has just said, until the workspace says the same. Otherwise a switch would jump back for a moment, also when the
 *  answer to the choice before arrives after the next one. */
@Composable
fun <T> Answer(value: T, tell: (T) -> Unit, wait: Long = 2000, content: @Composable (T, (T) -> Unit) -> Unit) {
    var said by remember { mutableStateOf<Said<T>?>(null) }
    LaunchedEffect(value) { if (said?.value == value) said = null }
    LaunchedEffect(said) { if (said != null) { delay(wait); said = null } }
    val now = said?.value ?: value
    content(now) { next -> if (next != now) { said = Said(next); tell(next) } }
}
private class Said<T>(val value: T)

@Composable
fun SwitchLine(on: Boolean, say: (Boolean) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().toggleable(on, enabled, Role.Switch, say).heightIn(min = 52.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { content() }
        Switch(on, null, enabled = enabled, colors = SwitchDefaults.colors(checkedTrackColor = palette.action, uncheckedTrackColor = palette.raised, uncheckedBorderColor = palette.raised, uncheckedThumbColor = Color.White))
    }
}

private val Inside = Modifier.fillMaxWidth().padding(horizontal = 16.dp)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FormRow(shell: Shell, part: Part, item: FormModel.Item, spots: Spots, enabled: Boolean, leads: Boolean, seat: String? = shell.store.seat(part), press: (FormModel.Item) -> Unit) {
    val store = shell.store
    fun set(vararg values: Any?) { store.haptics.play(Haptics.Kind.Selection); store.act(part, "set", item.id, *values, seat = seat) }
    val tall = Modifier.heightIn(min = 52.dp)
    when (item.kind) {
        "text" -> FormText(shell, part, item, spots, enabled, seat)
        "toggle" -> Answer(item.on == true, { set(it) }) { on, say ->
            Row(Inside, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                SwitchLine(on, say, Modifier.weight(1f), enabled) { Box(Modifier.padding(vertical = 8.dp)) { Name(item) } }
                item.row?.let { if (!it.actions.isNullOrEmpty()) More(store, part, it, enabled, seat) }
            }
        }
        "pick" -> Answer(item.value ?: "", { set(it) }) { now, say ->
            MenuBox({ item.choices.orEmpty().map { Entry(it.label, it.symbol, it.detail, on = it.id == now, enabled = it.disabled != true) { say(it.id) } } }) { open -> ValueLine(item, item.choices?.firstOrNull { it.id == now }?.label ?: "", "chevron.up.chevron.down", enabled, open) }
        }
        "segments" -> Answer(item.value ?: "", { set(it) }) { now, say -> Segments(item.choices.orEmpty(), now, enabled, say) }
        "find" -> { var open by remember { mutableStateOf(false) }; ValueLine(item, item.value ?: "", "chevron.right", enabled) { open = true }; if (open) FindSheet(shell, part, item, seat) { open = false } }
        "chips" -> Column(Inside.padding(vertical = 10.dp), Arrangement.spacedBy(4.dp)) {
            Words(item.label)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { item.choices.orEmpty().forEach { choice -> key(choice.id) { Answer(choice.on == true, { set(choice.id, it) }) { on, say -> TabCapsule(choice.label, on, palette.raised, enabled && choice.disabled != true) { say(!on) } } } } }
        }
        "date" -> Box(Inside) { DayField(shell, item.label, item.value, item.time, item.min, item.none, enabled) { store.act(part, "set", item.id, it, seat = seat) } }
        "time" -> Box(Inside) { TimeField(shell, item.label, item.value, item.none, enabled) { store.act(part, "set", item.id, it, seat = seat) } }
        "people" -> PeopleField(shell, item.id, item.label, item.people.orEmpty(), { spots.typed[item.id].orEmpty() }, { text -> spots.type(item.id, text) { store.act(part, "typed", item.id, it, seat = seat) } }, spots.of(item.id), { read<List<Choice>>(store.ask(part, "find", item.id, it, seat = seat)).orEmpty() },
            // Without an answer it has not arrived: the text stays.
            { text, on -> store.ask(part, "set", item.id, text, on, seat = seat).text == "true" }, Inside, enabled = enabled, focused = { spots.hold(item.id, it) }, gate = spots.gate(item.id))
        "info" -> when {
            item.link == true -> Row(Inside.press(enabled) { press(item) }.then(tall).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                item.symbol?.let { SignView(it, color = palette.quiet) }
                val goes = part == Part.panel || item.more == true
                val value = if (goes) item.value else null
                // Beside each other while both are whole, otherwise the value goes below. A long address left no room for its name.
                if (value != null) Beside(Modifier.weight(1f), first = { Words(item.label) }) { Words(value, color = palette.quiet) }
                else Words(if (goes) item.label else item.value ?: item.label, Modifier.weight(1f))
                SignView(if (goes) "chevron.right" else "arrow.up.forward", size = 16.dp, color = palette.quiet)
            }
            item.label.isEmpty() -> SelectionContainer(Inside.padding(vertical = 12.dp)) { Words(item.value ?: "") }
            // A sentence reads from the left, below its name. A short value stands at the end of the row.
            (item.value ?: "").length > 36 -> Column(Inside.padding(vertical = 10.dp), Arrangement.spacedBy(2.dp)) { Name(item); SelectionContainer { Words(item.value ?: "", style = Type.sub, color = palette.quiet) } }
            else -> Beside(Inside.then(tall).padding(vertical = 8.dp), first = { Name(item) }) { SelectionContainer { Words(item.value ?: "", color = palette.quiet) } }
        }
        "row" -> item.row?.let { FormLine(shell, part, item, it, enabled, leads, seat) }
        "words" -> Marked(item.label, Inside.padding(vertical = 12.dp), if (item.tone == null) Type.body else Type.sub, if (item.tone == "danger") palette.danger else if (item.tone == null) palette.text else palette.quiet)
        "blocks" -> AnswerView(item.blocks.orEmpty(), Inside.padding(vertical = 12.dp))
        "menu" -> MenuBox({ item.items.orEmpty().entries { store.haptics.play(Haptics.Kind.Selection); store.act(part, "pick", item.id, it, item.items?.get(it)?.label, seat = seat) } }) { ValueLine(item, item.value ?: "", "chevron.up.chevron.down", enabled, it) }
        "chart" -> FormChart(item)
        "qr" -> CodePicture(item.value ?: "", item.label)
        "attach" -> FormAttach(shell, part, item, enabled, spots.carried(item.id), Inside, seat)
        "rich" -> FormRich(shell, part, item, spots.pen(item.id), enabled, Inside, seat)
        "frame" -> FormFrame(shell, part, item)
        else -> if (item.role == "primary") MainButton(item.label, Modifier.fillMaxWidth(), enabled) { press(item) }
            else Row(Inside.press(enabled) { press(item) }.then(tall).padding(vertical = 8.dp).semantics { if (item.on == true) selected = true }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Name(item, item.role == "danger") }
                if (item.on == true) SignView("checkmark", color = palette.accent)
            }
    }
}

@Composable
private fun Name(item: FormModel.Item, danger: Boolean = false) = Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
    item.symbol?.let { SignView(it, color = if (danger) palette.danger else palette.quiet) }
    Column { Words(item.label, color = if (danger) palette.danger else palette.text); item.detail?.let { Words(it, style = Type.foot, color = palette.quiet) } }
}

/** A name and what is chosen for it. */
@Composable
private fun ValueLine(item: FormModel.Item, value: String, symbol: String, enabled: Boolean, act: () -> Unit) =
    Row(Inside.press(enabled, item.label, act = act).heightIn(min = 52.dp).padding(vertical = 8.dp).semantics { testTag = "form-" + item.id }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        if (value.isEmpty()) Box(Modifier.weight(1f)) { Name(item) } else Beside(Modifier.weight(1f), first = { Name(item) }) { Words(value, color = palette.quiet) }
        SignView(symbol, size = 15.dp, color = palette.quiet)
    }

/** What was written into a field and may still come back from the workspace. */
internal class Told(private val same: (String, String) -> Boolean = { one, other -> one == other }) {
    class Word(val text: String)
    private val words = ArrayList<Word>()
    fun add(text: String) = Word(text).also { words.add(it) }
    /** True for something written here. The oldest one: "a", "ab", "a" come back one after the other. */
    fun hears(text: String): Boolean { val at = words.indexOfFirst { same(it.text, text) }; if (at >= 0) words.subList(0, at + 1).clear(); return at >= 0 }
    fun forget(word: Word) { val at = words.indexOf(word); if (at >= 0) words.subList(0, at + 1).clear() }
    fun clear() = words.clear()
}

/** "1," on its way to "1,5" comes back as "1", and a comma as a point. That is the number of the hand and must not take its place. */
internal fun sameNumber(one: String, other: String): Boolean = one == other || one.replace(',', '.').toDoubleOrNull().let { it != null && it == other.replace(',', '.').toDoubleOrNull() }

/** The hand writes here, the workspace hears every letter. What it says back counts only when it is none of those. */
@Composable
private fun FormText(shell: Shell, part: Part, item: FormModel.Item, spots: Spots, enabled: Boolean, seat: String?) {
    val store = shell.store
    val secret = item.keys == "secret"
    val draft = remember { if (secret) spots.secret(item.id) else Draft(item.value ?: "") }
    val same: (String, String) -> Boolean = if (item.keys == "number") ::sameNumber else { one, other -> one == other }
    val told = remember { Told(same) }
    val scope = rememberCoroutineScope()
    val manager = LocalFocusManager.current
    LaunchedEffect(item.value) {
        if (secret) return@LaunchedEffect
        val new = item.value ?: ""
        if (!told.hears(new) && !same(new, draft.text)) { told.clear(); draft.put(new) }
    }
    /** At once, so nothing told after it arrives before it. */
    fun tell(text: String) {
        val word = told.add(text)
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            store.ask(part, "set", item.id, text, seat = seat)
            // Some fields never repeat what they hear. Long after it has arrived nothing of it is on its way any more.
            delay(5000)
            told.forget(word)
        }
    }
    var on by remember { mutableStateOf(false) }
    // Taken away in the workspace, a secret must not stand here as if it were still kept. What is just being typed stays.
    val had = remember { booleanArrayOf(false) }
    LaunchedEffect(item.filled) { val has = item.filled == true; if (secret && had[0] && !has && !on) draft.put(""); had[0] = has }
    val long = item.long == true
    val quiet = palette.quiet
    // The same microphone as in a chat. What is said stands in the field like something typed and goes nowhere by itself.
    val dictation = if (item.dictate == true && !secret) rememberDictation(shell, draft.text) else null
    LaunchedEffect(enabled) { if (!enabled) dictation?.stop() }
    // A value of an area that became a field where it stands: name left, value right, so the row keeps its height.
    // Larger text needs the whole width for the name.
    val inPlace = part == Part.panel && item.named == true && item.focus == true && !long && LocalDensity.current.fontScale < 1.2f
    // What is filled in already shows as dots, as in every other app. The name stays when it stands nowhere else.
    val filled = secret && item.filled == true
    val prompt = if (dictation?.on == true) "Listening…" else if (!filled) item.placeholder ?: (if (item.named == true) "" else item.label) else if (item.named == true) "••••••••" else item.label + " ••••••••"
    val field = @Composable { modifier: Modifier ->
        BasicTextField(draft.value, { draft.type(it) { text, _ -> tell(text) } }, modifier.fills(item.fills).focusRequester(spots.of(item.id)).onFocusChanged { if (on && !it.isFocused) store.act(part, "leave", item.id, seat = seat); on = it.isFocused; spots.hold(item.id, on) }.semantics { contentDescription = item.label; if (filled && draft.text.isEmpty()) stateDescription = "Filled in already"; testTag = "form-" + item.id },
            enabled, textStyle = (if (long && item.keys == "code") Type.foot.copy(fontFamily = FontFamily.Monospace) else Type.body).copy(color = palette.text, textAlign = if (inPlace) TextAlign.End else TextAlign.Start), cursorBrush = SolidColor(palette.accent), singleLine = !long, minLines = if (long) 3 else 1, maxLines = if (long) 12 else 1,
            visualTransformation = if (item.keys == "secret") PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(if (item.keys == null) KeyboardCapitalization.Sentences else KeyboardCapitalization.None, item.keys == null, when (item.keys) { "url" -> KeyboardType.Uri; "email" -> KeyboardType.Email; "number" -> KeyboardType.Decimal; "phone" -> KeyboardType.Phone; "secret" -> KeyboardType.Password; else -> KeyboardType.Text }, if (long) ImeAction.Default else ImeAction.Done),
            // Some fields save with Return, others once the hand leaves them.
            // What stands there goes along, except an empty secret: nothing typed is no answer, what is filled in already stays.
            keyboardActions = KeyboardActions { if (secret && draft.text.isEmpty()) store.act(part, "submit", item.id, seat = seat) else store.act(part, "submit", item.id, draft.text, seat = seat); manager.clearFocus() },
            decorationBox = { inner -> Box(Modifier.fillMaxWidth(), if (inPlace) Alignment.CenterEnd else if (long) Alignment.TopStart else Alignment.CenterStart) { if (draft.text.isEmpty()) Words(prompt, color = quiet, lines = if (long) 3 else 1); inner() } })
    }
    // The name above belongs to the field, and so does what stands below it.
    val edge = if (inPlace) 8.dp else 13.dp
    Column(Modifier.pointerInput(enabled) { if (enabled) detectTapGestures { spots.go(item.id) } }.then(Inside).padding(top = edge, bottom = if (dictation == null) edge else 4.dp), Arrangement.spacedBy(3.dp)) {
        if (inPlace) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Words(item.label, lines = 1); field(Modifier.weight(1f).background(palette.well, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) }
        else { if (item.named == true) Words(item.label, style = Type.foot, color = quiet); field(Modifier.fillMaxWidth()) }
        item.detail?.let { Words(it, style = Type.foot, color = quiet) }
        item.problem?.let { Words(it, Modifier.semantics { testTag = "form-${item.id}-problem" }, Type.foot, palette.danger) }
        // Below the field, where the thumb is. The keyboard stays as it is: whoever speaks doesn't need it.
        dictation?.let { ear ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Box(Modifier.weight(1f).offset((-6).dp)) { DictateFault(shell, ear) }
                Box(Modifier.offset(12.dp)) {
                    DictateButton(shell, ear, { draft.text to draft.value.selection.end }, enabled, { spots.hear(ear) }) { text, hand -> draft.type(TextFieldValue(text, TextRange(hand.coerceIn(0, text.length)))) { all, _ -> tell(all) } }
                }
            }
        }
    }
}

/** A day, with its time when there is one. Both are plain numbers: the sheet names the zone, nothing here may convert. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayField(shell: Shell, label: String, value: String?, time: String? = null, min: String? = null, none: String? = null, enabled: Boolean = true, tell: (String) -> Unit) {
    var day by remember { mutableStateOf(false) }
    var clock by remember { mutableStateOf(false) }
    val from = Day.of(min?.take(10)) ?: Int.MIN_VALUE
    // Day and time are one answer: who changes the one right after the other must not send its old half along.
    Answer(dayTime(value?.take(10).orEmpty(), time), { shell.haptics.play(Haptics.Kind.Selection); tell(it) }, 5000) { shown, say ->
        val now = Day.of(shown.take(10))
        val at = time?.let { shown.drop(11).ifEmpty { it } }
        NameAbove(label) {
            QuietButton(now?.let(Day::short) ?: none ?: "Choose a day", enabled = enabled) { day = true }
            if (at != null && now != null) QuietButton(at, enabled = enabled) { clock = true }
        }
        if (day) Choose(label, { day = false }) { DayChoice(shell, shown.take(10), none != null, from) { next -> day = false; say(dayTime(next, at)) } }
        if (clock && at != null && now != null) ClockDialog(at, { clock = false }) { say(dayTime(Day.iso(now), it)) }
    }
}

/** "2026-12-25 14:30", without a time only the day, and nothing without a day. */
internal fun dayTime(day: String, time: String?): String = if (day.isEmpty() || time == null) day else "$day $time"

/** The name on the left, what can be chosen on the right. With large text it stands above: beside the buttons it would break in the middle. */
@Composable
private fun NameAbove(label: String, content: @Composable () -> Unit) =
    if (largeText()) Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) { Words(label); Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { content() } }
    else Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Words(label, Modifier.weight(1f)); content() }

/** The minutes of a time like "09:30", nothing when it is none. */
internal fun minuteOf(time: String?): Int? {
    val parts = time.orEmpty().split(':').map { it.toIntOrNull() ?: return null }
    return if (parts.size >= 2 && parts[0] in 0..23 && parts[1] in 0..59) parts[0] * 60 + parts[1] else null
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClockDialog(time: String?, close: () -> Unit, done: (String) -> Unit) {
    val from = minuteOf(time) ?: (9 * 60)
    val state = rememberTimePickerState(from / 60, from % 60, true)
    AlertDialog(close, { TextButton("Done", color = palette.accent, style = Type.body.semi()) { close(); done(Day.clock(state.hour * 60 + state.minute)) } }, dismissButton = { TextButton("Cancel", act = close) }, text = { TimePicker(state) }, containerColor = palette.panel)
}

/** A time of day on its own ("09:00"), for what repeats. `none`: it may be missing, and this is what it says then. */
@Composable
fun TimeField(shell: Shell, label: String, value: String?, none: String? = null, enabled: Boolean = true, tell: (String) -> Unit) {
    var clock by remember { mutableStateOf(false) }
    Answer(value.orEmpty(), { shell.haptics.play(Haptics.Kind.Selection); tell(it) }) { now, say ->
        NameAbove(label) {
            QuietButton(now.ifEmpty { none ?: "Choose a time" }, enabled = enabled) { clock = true }
            if (none != null && now.isNotEmpty()) SignButton("xmark", "Remove " + label.lowercase(), size = 16.dp, color = palette.quiet, enabled = enabled) { say("") }
        }
        if (clock) ClockDialog(now, { clock = false }, say)
    }
}

/** A code for the camera of another device, drawn here from what it says. Black on white in the dark as well: many cameras
 *  read nothing else. Its content goes nowhere, and no file is made of it. */
@Composable
private fun CodePicture(text: String, label: String) {
    val code = remember(text) { QrCode.of(text) }
    if (code == null) { Words(label, Inside.padding(vertical = 12.dp), color = palette.quiet); return }
    Box(Modifier.fillMaxWidth().padding(vertical = 14.dp), Alignment.Center) {
        Canvas(Modifier.size(240.dp).background(Color.White, RoundedCornerShape(14.dp)).padding(16.dp).semantics { contentDescription = label; role = Role.Image; testTag = "qr-code" }) {
            // Whole points: a gap between two squares could be read as a white one.
            val one = floor(size.minDimension / code.size).coerceAtLeast(1f)
            val edge = (size.minDimension - one * code.size) / 2
            for (y in 0 until code.size) for (x in 0 until code.size) if (code.dark(x, y)) drawRect(Color.Black, Offset(floor(edge) + x * one, floor(edge) + y * one), Size(one, one))
        }
    }
}

/** Many answers: the workspace searches, a tap chooses and goes back. */
@Composable
private fun FindSheet(shell: Shell, part: Part, item: FormModel.Item, seat: String?, close: () -> Unit) {
    var words by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<Choice>?>(null) }
    /** What they were found for. Those of other words stay in sight until the next ones come, but can't be chosen. */
    var asked by remember { mutableStateOf("") }
    val fresh = asked == words
    val dim by animateFloatAsState(if (fresh) 1f else 0.45f, label = "found")
    /** The search itself went wrong, which is something else than no result. */
    var failed by remember { mutableStateOf(false) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(words, tries) { found = read<List<Choice>>(shell.store.ask(part, "find", item.id, words, seat = seat)); asked = words; failed = found == null }
    Choose(item.label, close) {
        SearchLine(words, "Search", Modifier.padding(horizontal = Margin).padding(bottom = 10.dp)) { words = it }
        LazyColumn(Modifier.heightIn(min = 320.dp).fillMaxWidth(), contentPadding = PaddingValues(horizontal = Margin + 4.dp)) {
            items(found.orEmpty().distinctBy { it.id }, { it.id }) { choice ->
                Row(Modifier.fillMaxWidth().alpha(if (choice.disabled == true) 0.45f else dim).press(choice.disabled != true && fresh) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, "set", item.id, choice.id, seat = seat); close() }.semantics { if (choice.on == true) selected = true }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) { Words(choice.label, Modifier.weight(1f)); if (choice.on == true) SignView("checkmark", color = palette.accent) }
            }
            if (failed) item("failed") { EmptyScreen(shell, Empty("Search didn’t work", "Your entry is unchanged.", button = "Try again"), "magnifyingglass") { tries++ } }
            if (found?.isEmpty() == true) item("none") { Words("No results", Modifier.padding(vertical = 24.dp), color = palette.quiet) }
        }
    }
}

// Rows among fields

/** One that leads somewhere is a button and holds the rest in its menu; one that only says something shows what can be done at its end. */
@Composable
private fun FormLine(shell: Shell, part: Part, item: FormModel.Item, row: RowModel, enabled: Boolean, leads: Boolean, seat: String?) {
    val store = shell.store
    /** The answer that counts among several rows. */
    val chosen = item.on == true
    when {
        item.tap == true && !enabled -> RowLine(row, Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), 3, chosen = chosen)
        item.tap == true && leads -> HoldBox(store, part, row, Modifier.semantics { if (chosen) selected = true }, seat = seat) {
            Row(Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { RowLine(row, Modifier.weight(1f), 3, chosen = chosen); SignView("chevron.right", size = 16.dp, color = palette.quiet) }
        }
        item.tap == true -> ListRow(store, part, row, 3, back = if (part == Part.form) palette.well else palette.card, chosen = chosen, seat = seat)
        // It explains what follows and opens nothing: said in full, or nobody reads its end.
        item.bold == true -> RowLine(row.copy(strong = true), Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), 12, chosen = chosen)
        else -> {
            val actions: List<RowAction> = row.actions.orEmpty()
            val room = Inside.heightIn(min = 52.dp).padding(vertical = 8.dp)
            // What a connection may read and write stands at the end of its description: never cut short.
            val words = @Composable { modifier: Modifier -> RowLine(row, modifier, 12, chosen = chosen) }
            // Beside a long button the words would stand in single letters: then it goes below them.
            if (actions.size == 1) Beside(room, between = 6.dp, first = { words(Modifier.fillMaxWidth()) }) {
                QuietButton(actions[0].label, color = if (actions[0].danger == true) palette.danger else palette.text, enabled = enabled) { store.run(actions[0], row, part, seat = seat) }
            } else Row(room, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { words(Modifier.weight(1f)); if (actions.isNotEmpty()) More(store, part, row, enabled, seat) }
        }
    }
}

@Composable
private fun More(store: Store, part: Part, row: RowModel, enabled: Boolean, seat: String?) =
    MenuBox({ holdEntries(store, part, row, seat = seat) }) { SignButton("ellipsis", "More for ${row.title}", color = palette.quiet, enabled = enabled, act = it) }

// Tabs

@Composable
private fun TabCapsule(label: String, on: Boolean, back: Color, enabled: Boolean = true, act: () -> Unit) = Box(Modifier.alpha(if (enabled) 1f else 0.45f).press(enabled, act = act).heightIn(min = 48.dp).semantics { selected = on }, Alignment.Center) {
    Words(label, Modifier.background(if (on) palette.text else back, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp), Type.sub.medium(), if (on) palette.ground else palette.text, 1)
}

/** In front of a tab that the hand has just closed. */
private const val SHUT = "-"

/** The parts of an area, side by side. What doesn't fit slides, with `wraps` it goes on in the next line. `free`: none of them may be open, and a second
 *  tap on the open one closes it. */
@Composable
fun TabLine(shell: Shell, tabs: List<Choice>, free: Boolean = false, enabled: Boolean = true, wraps: Boolean = false, choose: (String) -> Unit) {
    val now = tabs.firstOrNull { it.on == true }?.id ?: if (free) "" else tabs.firstOrNull()?.id ?: return
    // The workspace opens and closes with the same tap, so what is told is always the tab the hand meant.
    Answer(now, { shell.haptics.play(Haptics.Kind.Selection); choose(if (free) it.removePrefix(SHUT) else it) }) { on, say ->
        val slide = rememberScrollState()
        /** Where each stands, so that the open one comes into sight. */
        val spots = remember { HashMap<String, IntRange>() }
        LaunchedEffect(on) { withFrameNanos {}; spots[on]?.let { slide.animateScrollTo((it.first + it.last - slide.viewportSize) / 2) } }
        val capsules = @Composable { tabs.forEach { tab -> key(tab.id) { TabWord(tab.label, tab.id == on, enabled && tab.disabled != true, Modifier.onPlaced { val left = it.positionInParent().x.roundToInt(); spots[tab.id] = left..left + it.size.width }) { say(if (free && tab.id == on) SHUT + tab.id else tab.id) } } } }
        val room = Modifier.padding(horizontal = Margin - 4.dp).padding(bottom = 8.dp).semantics { testTag = "tabs" }
        if (wraps) FlowRow(room, Arrangement.spacedBy(2.dp)) { capsules() }
        else Row(Modifier.horizontalScroll(slide).then(room), Arrangement.spacedBy(2.dp)) { capsules() }
    }
}

/** Only the open one has a ground, as the places at the top of the app. */
@Composable
private fun TabWord(label: String, on: Boolean, enabled: Boolean, modifier: Modifier, act: () -> Unit) = Box(modifier.alpha(if (enabled) 1f else 0.45f).press(enabled, role = Role.Tab, act = act).heightIn(min = 48.dp).semantics { selected = on }, Alignment.Center) {
    Box((if (on) Modifier.shadow(2.dp, CircleShape).background(palette.chosen, CircleShape) else Modifier).heightIn(min = 34.dp).padding(horizontal = 14.dp, vertical = 6.dp), Alignment.Center) { Words(label, style = Type.sub.medium(), color = if (on) palette.text else palette.quiet, lines = 1) }
}

@Composable
private fun Segments(choices: List<Choice>, on: String, enabled: Boolean, say: (String) -> Unit) {
    // With large text they slide, each as wide as its word.
    val large = largeText()
    Row(Modifier.fillMaxWidth().background(palette.raised, CircleShape).padding(horizontal = 3.dp).then(if (large) Modifier.horizontalScroll(rememberScrollState()) else Modifier)) {
        choices.forEach { choice ->
            val chosen = choice.id == on
            Box((if (large) Modifier else Modifier.weight(1f)).press(enabled && choice.disabled != true, role = Role.Tab) { say(choice.id) }.padding(vertical = 3.dp).clip(CircleShape).background(if (chosen) (if (palette.dark) palette.quiet.copy(alpha = 0.45f) else palette.card) else Color.Transparent).alpha(if (choice.disabled == true) 0.45f else 1f).heightIn(min = 42.dp).padding(horizontal = if (large) 14.dp else 0.dp).semantics { selected = chosen }, Alignment.Center) {
                Words(choice.label, style = if (chosen) Type.sub.semi() else Type.sub.medium(), color = if (chosen) palette.text else palette.quiet, lines = 1)
            }
        }
    }
}

/** Bars per day or group, read from what the chart of the workspace says about itself. */
@Composable
private fun FormChart(item: FormModel.Item) {
    val points = item.points.orEmpty()
    val high = points.maxOfOrNull { it.value } ?: 0.0
    // Without anything to show there is still something to divide by.
    val most = high.takeIf { it > 0 } ?: 1.0
    val (bar, line) = palette.action to palette.line
    Column(Inside.padding(vertical = 14.dp).semantics(true) { contentDescription = item.label + ": " + points.joinToString { it.label + " " + number(it.value) } }, Arrangement.spacedBy(10.dp)) {
        Row { Words(item.label, Modifier.weight(1f), Type.sub, palette.quiet); Words("Most: " + number(high), style = Type.sub.digits(), color = palette.quiet) }
        Canvas(Modifier.fillMaxWidth().height(140.dp)) {
            for (at in 0..2) drawRect(line, Offset(0f, (size.height - 1) * at / 2), Size(size.width, 1f))
            val step = size.width / points.size.coerceAtLeast(1)
            points.forEachIndexed { index, point -> val high = (point.value / most * size.height).toFloat(); drawRoundRect(bar, Offset(index * step + step * 0.15f, size.height - high), Size(step * 0.7f, high), CornerRadius(3.dp.toPx())) }
        }
        // The first, the middle and the last name. All of them would stand on each other.
        val names = if (points.size <= 5) points.map { it.label } else listOf(points.first().label, points[points.size / 2].label, points.last().label)
        Row(Modifier.fillMaxWidth(), if (points.size <= 5) Arrangement.SpaceAround else Arrangement.SpaceBetween) { names.forEach { Words(it, style = Type.tiny, color = palette.quiet, lines = 1) } }
    }
}
private fun number(value: Double) = if (value % 1.0 == 0.0) value.toLong().toString() else "%.2f".format(value)
