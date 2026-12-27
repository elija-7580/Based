// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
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
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.model.PanelModel
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.leftOf
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** A sheet with fields, described by the workspace (apps/web/src/mobile/nativeForm.ts). Every change goes back at once, and what
 *  the workspace makes of it comes here again: no field decides anything itself. */
@Composable
fun ColumnScope.FormSheet(shell: Shell, form: FormModel, spots: Spots) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val manager = LocalFocusManager.current
    // The field to begin with, once the sheet stands. What is filled in already is to be read first.
    LaunchedEffect(form.id) {
        val first = form.sections.flatMap { it.items }.firstOrNull { it.focus == true && it.value.isNullOrEmpty() } ?: return@LaunchedEffect
        delay(350)
        spots.go(first.id)
    }
    val busy = form.busy == true
    val label = form.close ?: if (form.save == null) "Done" else "Cancel"
    val close = { store.haptics.play(Haptics.Kind.Soft); manager.clearFocus(); store.act(Part.form, "close") }
    var checks by remember(form.id) { mutableStateOf(false) }
    /** An address that was typed and not finished is meant as well. If it is none, the form stays with it. */
    fun save() {
        if (checks) return
        store.haptics.play(Haptics.Kind.Light)
        val people = form.sections.flatMap { it.items }.filter { it.kind == "people" }
        if (people.isEmpty()) { manager.clearFocus(); store.act(Part.form, "save"); return }
        checks = true
        scope.launch {
            try {
                for (item in people) spots.gate(item.id).withLock {
                    val words = spots.typed[item.id].orEmpty().trim(*Apart)
                    if (words.isEmpty()) return@withLock
                    val fits = store.ask(Part.form, "set", item.id, words, true).text == "true"
                    if (store.form?.id != form.id) return@launch
                    if (!fits) { store.haptics.play(Haptics.Kind.Error); spots.go(item.id); return@launch }
                    spots.typed[item.id] = leftOf(spots.typed[item.id].orEmpty(), words)
                }
                // Who has gone on writing meanwhile isn't done yet.
                if (store.form?.id != form.id || people.any { !spots.typed[it.id].isNullOrBlank() }) return@launch
                manager.clearFocus()
                store.act(Part.form, "save")
            } finally { checks = false }
        }
    }
    SheetHead(form.title, {
        val save = form.save
        if (save == null) { if (label == "Done") TextButton(label, style = Type.body.semi(), act = close) }
        else if (busy) Box(Modifier.padding(horizontal = 16.dp)) { Ring() }
        else TextButton(save.label, Modifier.semantics { testTag = "form-save" }, palette.accent, Type.body.semi(), save.disabled != true) { save() }
    }) { if (!busy || form.save == null) close() }
    fun press(item: FormModel.Item) {
        store.haptics.play(if (item.role == "danger") Haptics.Kind.Light else Haptics.Kind.Soft)
        manager.clearFocus()
        scope.launch {
            val errand = store.ask(Part.form, "press", item.id)
            errand.errand("copy")?.let { copy(shell.context, store.haptics, it) }
            errand.errand("share")?.let { share(shell.context, it) }
        }
    }
    // The next step of a form begins at its top, with fields of its own.
    key(form.id) { LazyColumn(Modifier.weight(1f, form.half != true).fillMaxWidth().semantics { testTag = "form" }, contentPadding = PaddingValues(top = 8.dp, bottom = 20.dp)) {
        form.lead?.let { lead -> item("lead") {
            SelectionContainer(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 16.dp)) { Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { Words(lead.title, Modifier.semantics { heading() }, Type.head); lead.lines.forEach { Words(it, style = Type.sub, color = palette.quiet) } } }
        } }
        form.error?.let { item("error") { Trouble(it, Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 14.dp)) } }
        form.search?.let { item("search") { ScreenSearch(shell, Part.form, it.placeholder, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp), false) } }
        form.tabs?.let { tabs -> item("tabs") { TabLine(shell, tabs.choices) { store.act(Part.form, "set", tabs.id, it) } } }
        form.sections.forEach { part(shell, Part.form, it, spots, busy, false, ::press) }
    } }
}

/** The fields of a screen by their id, so the workspace can say where the hand begins. */
class Spots {
    private val all = HashMap<String, FocusRequester>()
    fun of(id: String) = all.getOrPut(id) { FocusRequester() }
    fun go(id: String) { runCatching { of(id).requestFocus() } }
    // What was written stays when its row rolls out of sight. The workspace never sends a password back.
    private val pens = HashMap<String, MailPen>()
    fun pen(id: String) = pens.getOrPut(id) { MailPen() }
    private val secrets = HashMap<String, Draft>()
    fun secret(id: String) = secrets.getOrPut(id) { Draft() }
    /** What stands in a line of people and is no address yet, and the order in which it becomes one. */
    val typed = mutableStateMapOf<String, String>()
    private val gates = HashMap<String, Mutex>()
    fun gate(id: String) = gates.getOrPut(id) { Mutex() }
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
    val name = "panel:$page"
    ScreenList(shell, name, null) {
        if (panel == null) { item("wait") { Box(Modifier.fillMaxWidth().padding(top = 48.dp), Alignment.Center) { Ring() } }; return@ScreenList }
        item("title") {
            ScreenTitle(panel.title, panel.detail) {
                // Search and what changes the view, beside the title as in every list.
                panel.search?.let { search -> SignButton(if (searches) "xmark" else "text.magnifyingglass", if (searches) "Close search" else search.placeholder, Modifier.semantics { testTag = "panel-search" }) { store.haptics.play(Haptics.Kind.Soft); searches = !searches; if (!searches) store.act(Part.panel, "search", "") } }
                panel.tools?.takeIf { it.isNotEmpty() }?.let { tools -> MenuBox({ tools.map { tool(shell, it) } }) { SignButton("line.3.horizontal.decrease", "View options", Modifier.semantics { testTag = "panel-options" }, act = it) } }
            }
        }
        panel.tabs?.let { tabs -> item("tabs") { TabLine(shell, tabs.choices) { store.act(Part.panel, "set", tabs.id, it) } } }
        if (searches) panel.search?.let { item("search") { ScreenSearch(shell, Part.panel, it.placeholder, Modifier.padding(horizontal = Margin).padding(bottom = 14.dp)) } }
        if (panel.loading == true) item("loading") { Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { Ring() } }
        panel.sections.forEach { part(shell, Part.panel, it, spots, false, page.startsWith("settings")) { item ->
            store.haptics.play(if (item.role == "danger") Haptics.Kind.Light else Haptics.Kind.Soft)
            manager.clearFocus()
            store.act(Part.panel, "press", item.id)
        } }
        panel.empty?.let { item("empty") { Blank(shell, page, it, searches) } }
    }
}

@Composable
private fun Blank(shell: Shell, page: String, empty: PanelModel.Blank, searches: Boolean) {
    // Nothing here yet: who stands there says what belongs here.
    val figure = when (page) { "team" -> "run" to "peach"; "connections" -> "plug" to "lilac"; "projects" -> "build" to "peach"; "customers" -> "crew" to "sky"; else -> "safe" to "mint" }
    val second: Pair<String, () -> Unit>? = empty.other?.let { label -> empty.pressOther?.let { id -> label to { shell.store.act(Part.panel, "press", id) } } }
    EmptyScreen(shell, Empty(empty.title, empty.text, empty.symbol, empty.button), if (searches) "magnifyingglass" else "tray", figure, second) { empty.press?.let { shell.store.act(Part.panel, "press", it) } }
}

private fun tool(shell: Shell, item: FormModel.Item): Entry {
    val store = shell.store
    fun set(value: Any?) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.panel, "set", item.id, value) }
    return when (item.kind) {
        "toggle" -> Entry(item.label, item.symbol, on = item.on == true) { set(item.on != true) }
        "menu" -> Entry(item.label, item.symbol, item.value, choices = item.items.orEmpty().entries { store.haptics.play(Haptics.Kind.Selection); store.act(Part.panel, "pick", item.id, it, item.items?.get(it)?.label) })
        else -> Entry(item.label, item.symbol, item.choices?.firstOrNull { it.id == item.value }?.label, choices = item.choices.orEmpty().map { choice -> Entry(choice.label, on = choice.id == item.value) { set(choice.id) } })
    }
}

/** One group of a screen or a sheet: its name, its fields and rows, and below what there is to say about it. `leads`: rows that
 *  lead somewhere say so with an arrow, as in Settings. */
private fun LazyListScope.part(shell: Shell, part: Part, model: FormModel.Part, spots: Spots, busy: Boolean, leads: Boolean, press: (FormModel.Item) -> Unit) {
    val fold = model.fold
    if (fold != null) item(model.id + "-head") {
        val turn by animateFloatAsState(if (model.open == false) -90f else 0f, label = "fold")
        Row(Modifier.padding(horizontal = Margin + 4.dp).fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, "press", fold) }.heightIn(min = 44.dp).semantics { stateDescription = if (model.open == false) "Collapsed" else "Expanded" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Words(model.title ?: "", style = Type.sub.semi(), color = palette.quiet); model.count?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
            Fill(); SignView("chevron.down", Modifier.rotate(turn), 16.dp, palette.quiet)
        }
    } else title(model.id, model.title)
    val bare = { item: FormModel.Item -> item.kind == "segments" || item.kind == "button" && item.role == "primary" }
    // The same id twice would bring the list down; the workspace means the first one.
    val all = model.items.distinctBy { it.id }
    items(all.size, { model.id + "/" + all[it].id }, { all[it].kind }) { index ->
        val item = all[index]
        val off = item.disabled == true || busy
        val row = @Composable { Box(Modifier.alpha(if (off) 0.45f else 1f)) { FormRow(shell, part, item, spots, !off, leads, press) } }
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
fun <T> Answer(value: T, tell: (T) -> Unit, content: @Composable (T, (T) -> Unit) -> Unit) {
    var said by remember { mutableStateOf<Said<T>?>(null) }
    LaunchedEffect(value) { if (said?.value == value) said = null }
    LaunchedEffect(said) { if (said != null) { delay(2000); said = null } }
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
internal fun FormRow(shell: Shell, part: Part, item: FormModel.Item, spots: Spots, enabled: Boolean, leads: Boolean, press: (FormModel.Item) -> Unit) {
    val store = shell.store
    fun set(vararg values: Any?) { store.haptics.play(Haptics.Kind.Selection); store.act(part, "set", item.id, *values) }
    val tall = Modifier.heightIn(min = 52.dp)
    when (item.kind) {
        "text" -> FormText(shell, part, item, spots, enabled)
        "toggle" -> Answer(item.on == true, { set(it) }) { on, say -> SwitchLine(on, say, Inside, enabled) { Box(Modifier.padding(vertical = 8.dp)) { Name(item) } } }
        "pick" -> Answer(item.value ?: "", { set(it) }) { now, say ->
            MenuBox({ item.choices.orEmpty().map { Entry(it.label, it.symbol, it.detail, on = it.id == now) { say(it.id) } } }) { open -> ValueLine(item, item.choices?.firstOrNull { it.id == now }?.label ?: "", "chevron.up.chevron.down", enabled, open) }
        }
        "segments" -> Answer(item.value ?: "", { set(it) }) { now, say -> Segments(item.choices.orEmpty(), now, enabled, say) }
        "find" -> { var open by remember { mutableStateOf(false) }; ValueLine(item, item.value ?: "", "chevron.right", enabled) { open = true }; if (open) FindSheet(shell, part, item) { open = false } }
        "chips" -> Column(Inside.padding(vertical = 10.dp), Arrangement.spacedBy(4.dp)) {
            Words(item.label)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { item.choices.orEmpty().forEach { choice -> key(choice.id) { Answer(choice.on == true, { set(choice.id, it) }) { on, say -> TabCapsule(choice.label, on, palette.raised) { if (enabled) say(!on) } } } } }
        }
        "date" -> Box(Inside) { DayField(shell, item.label, item.value, item.time, item.min, item.none, enabled) { store.act(part, "set", item.id, it) } }
        "people" -> PeopleField(shell, item.id, item.label, item.people.orEmpty(), { spots.typed[item.id].orEmpty() }, { spots.typed[item.id] = it }, spots.of(item.id), { read<List<Choice>>(store.ask(part, "find", item.id, it)).orEmpty() }, { text, on -> store.ask(part, "set", item.id, text, on).text == "true" }, Inside, enabled = enabled, gate = spots.gate(item.id))
        "info" -> when {
            item.link == true -> Row(Inside.press(enabled) { press(item) }.then(tall).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                item.symbol?.let { SignView(it, color = palette.quiet) }
                Words(if (part == Part.panel) item.label else item.value ?: item.label, Modifier.weight(1f))
                if (part == Part.panel) item.value?.let { Words(it, Modifier.widthIn(max = 190.dp), color = palette.quiet, lines = 1) }
                SignView(if (part == Part.panel) "chevron.right" else "arrow.up.forward", size = 16.dp, color = palette.quiet)
            }
            item.label.isEmpty() -> SelectionContainer(Inside.padding(vertical = 12.dp)) { Words(item.value ?: "") }
            // A sentence reads from the left, below its name. A short value stands at the end of the row.
            (item.value ?: "").length > 36 -> Column(Inside.padding(vertical = 10.dp), Arrangement.spacedBy(2.dp)) { Name(item); SelectionContainer { Words(item.value ?: "", style = Type.sub, color = palette.quiet) } }
            else -> Row(Inside.then(tall).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Box(Modifier.weight(1f)) { Name(item) }; SelectionContainer(Modifier.widthIn(max = 220.dp)) { Words(item.value ?: "", color = palette.quiet, align = TextAlign.End) } }
        }
        "row" -> item.row?.let { FormLine(shell, part, item, it, enabled, leads) }
        "words" -> Marked(item.label, Inside.padding(vertical = 12.dp), if (item.tone == null) Type.body else Type.sub, if (item.tone == "danger") palette.danger else if (item.tone == null) palette.text else palette.quiet)
        "blocks" -> AnswerView(item.blocks.orEmpty(), Inside.padding(vertical = 12.dp))
        "menu" -> MenuBox({ item.items.orEmpty().entries { store.haptics.play(Haptics.Kind.Selection); store.act(part, "pick", item.id, it, item.items?.get(it)?.label) } }) { ValueLine(item, item.value ?: "", "chevron.up.chevron.down", enabled, it) }
        "chart" -> FormChart(item)
        "attach" -> FormAttach(shell, part, item, enabled, Inside)
        "rich" -> FormRich(shell, part, item, spots.pen(item.id), enabled, Inside)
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

/** The name on the left and the value on the right. The value keeps more of the row, the name wraps in the rest. */
@Composable
private fun ValueLine(item: FormModel.Item, value: String, symbol: String, enabled: Boolean, act: () -> Unit) =
    Row(Inside.press(enabled, item.label, act = act).heightIn(min = 52.dp).padding(vertical = 8.dp).semantics { testTag = "form-" + item.id }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Name(item) }
        Words(value, Modifier.widthIn(max = 200.dp), color = palette.quiet, lines = 1)
        SignView(symbol, size = 15.dp, color = palette.quiet)
    }

/** The hand writes here, the workspace hears every letter. What it says back counts only when it is none of those. */
@Composable
private fun FormText(shell: Shell, part: Part, item: FormModel.Item, spots: Spots, enabled: Boolean) {
    val store = shell.store
    val secret = item.keys == "secret"
    val draft = remember { if (secret) spots.secret(item.id) else Draft(item.value ?: "") }
    val told = remember { ArrayList<String>() }
    val manager = LocalFocusManager.current
    LaunchedEffect(item.value) {
        if (secret) return@LaunchedEffect
        val new = item.value ?: ""
        // The oldest one: "a", "ab", "a" come back one after the other.
        val at = told.indexOf(new)
        if (at >= 0) told.subList(0, at + 1).clear() else if (new != draft.text) { told.clear(); draft.put(new) }
    }
    // Some fields never repeat what they hear. Long after the last letter nothing is on its way any more.
    LaunchedEffect(draft.text) { delay(5000); told.clear() }
    var on by remember { mutableStateOf(false) }
    val long = item.long == true
    val quiet = palette.quiet
    // A value of an area that became a field where it stands: name left, value right, so the row keeps its height.
    val inPlace = part == Part.panel && item.named == true && item.focus == true && !long
    val field = @Composable { modifier: Modifier ->
        BasicTextField(draft.value, { draft.type(it) { text, _ -> told.add(text); store.act(part, "set", item.id, text) } }, modifier.fills(item.fills).focusRequester(spots.of(item.id)).onFocusChanged { if (on && !it.isFocused) store.act(part, "leave", item.id); on = it.isFocused }.semantics { contentDescription = item.label; testTag = "form-" + item.id },
            enabled, textStyle = (if (long && item.keys == "code") Type.foot.copy(fontFamily = FontFamily.Monospace) else Type.body).copy(color = palette.text, textAlign = if (inPlace) TextAlign.End else TextAlign.Start), cursorBrush = SolidColor(palette.accent), singleLine = !long, minLines = if (long) 3 else 1, maxLines = if (long) 12 else 1,
            visualTransformation = if (item.keys == "secret") PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(if (item.keys == null) KeyboardCapitalization.Sentences else KeyboardCapitalization.None, item.keys == null, when (item.keys) { "url" -> KeyboardType.Uri; "email" -> KeyboardType.Email; "number" -> KeyboardType.Decimal; "secret" -> KeyboardType.Password; else -> KeyboardType.Text }, if (long) ImeAction.Default else ImeAction.Done),
            // Some fields save with Return, others once the hand leaves them.
            keyboardActions = KeyboardActions { store.act(part, "submit", item.id); manager.clearFocus() },
            decorationBox = { inner -> Box(Modifier.fillMaxWidth(), if (inPlace) Alignment.CenterEnd else if (long) Alignment.TopStart else Alignment.CenterStart) { if (draft.text.isEmpty()) Words(item.placeholder ?: item.label, color = quiet, lines = if (long) 3 else 1); inner() } })
    }
    Column(Inside.padding(vertical = if (inPlace) 8.dp else 13.dp), Arrangement.spacedBy(3.dp)) {
        if (inPlace) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Words(item.label, lines = 1); field(Modifier.weight(1f).background(palette.well, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) }
        else { if (item.named == true) Words(item.label, style = Type.foot, color = quiet); field(Modifier.fillMaxWidth()) }
        if (item.named == true || secret) item.detail?.let { Words(it, style = Type.foot, color = quiet) }
        item.problem?.let { Words(it, Modifier.semantics { testTag = "form-${item.id}-problem" }, Type.foot, palette.danger) }
    }
}

/** A day, with its time when there is one. Both are plain numbers: the sheet names the zone, nothing here may convert. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayField(shell: Shell, label: String, value: String?, time: String? = null, min: String? = null, none: String? = null, enabled: Boolean = true, tell: (String) -> Unit) {
    var day by remember { mutableStateOf(false) }
    var clock by remember { mutableStateOf(false) }
    val from = Day.of(min?.take(10)) ?: Int.MIN_VALUE
    val now = Day.of(value?.take(10))
    val say = { next: String -> shell.haptics.play(Haptics.Kind.Selection); tell(next) }
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Words(label, Modifier.weight(1f))
        QuietButton(now?.let(Day::short) ?: none ?: "Choose a day", enabled = enabled) { day = true }
        if (time != null && now != null) QuietButton(time, enabled = enabled) { clock = true }
    }
    if (day) Choose(label, { day = false }) {
        DayChoice(shell, value?.take(10), none != null, from) { next -> day = false; say(if (next.isEmpty() || time == null) next else "$next $time") }
    }
    if (clock && time != null && now != null) {
        val (hour, minute) = time.split(':').map { it.toIntOrNull() ?: 0 }.let { it[0] to (it.getOrNull(1) ?: 0) }
        val state = rememberTimePickerState(hour, minute, true)
        AlertDialog({ clock = false }, { TextButton("Done", color = palette.accent, style = Type.body.semi()) { clock = false; say(Day.iso(now) + " " + Day.clock(state.hour * 60 + state.minute)) } }, dismissButton = { TextButton("Cancel") { clock = false } }, text = { TimePicker(state) }, containerColor = palette.panel)
    }
}

/** Many answers: the workspace searches, a tap chooses and goes back. */
@Composable
private fun FindSheet(shell: Shell, part: Part, item: FormModel.Item, close: () -> Unit) {
    var words by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<Choice>?>(null) }
    LaunchedEffect(words) { found = read<List<Choice>>(shell.store.ask(part, "find", item.id, words)).orEmpty() }
    Choose(item.label, close) {
        SearchLine(words, "Search", Modifier.padding(horizontal = Margin).padding(bottom = 10.dp)) { words = it }
        LazyColumn(Modifier.heightIn(min = 320.dp).fillMaxWidth(), contentPadding = PaddingValues(horizontal = Margin + 4.dp)) {
            items(found.orEmpty().distinctBy { it.id }, { it.id }) { choice ->
                Row(Modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, "set", item.id, choice.id); close() }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) { Words(choice.label, Modifier.weight(1f)); if (choice.on == true) SignView("checkmark", color = palette.accent) }
            }
            if (found?.isEmpty() == true) item("none") { Words("No results", Modifier.padding(vertical = 24.dp), color = palette.quiet) }
        }
    }
}

// Rows among fields

/** One that leads somewhere is a button and holds the rest in its menu; one that only says something shows what can be done at its end. */
@Composable
private fun FormLine(shell: Shell, part: Part, item: FormModel.Item, row: RowModel, enabled: Boolean, leads: Boolean) {
    val store = shell.store
    when {
        item.tap == true && !enabled -> RowLine(row, Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), 3)
        item.tap == true && leads -> HoldBox(store, part, row) {
            Row(Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { RowLine(row, Modifier.weight(1f), 3); SignView("chevron.right", size = 16.dp, color = palette.quiet) }
        }
        item.tap == true -> ListRow(store, part, row, 3, back = if (part == Part.form) palette.well else palette.card)
        item.bold == true -> RowLine(row.copy(strong = true), Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), 3)
        else -> Row(Inside.heightIn(min = 52.dp).padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            // What a connection may read and write stands at the end of its description: never cut short.
            RowLine(row, Modifier.weight(1f), 12)
            val actions: List<RowAction> = row.actions.orEmpty()
            if (actions.size == 1) QuietButton(actions[0].label, color = if (actions[0].danger == true) palette.danger else palette.text, enabled = enabled) { store.run(actions[0], row, part) }
            else if (actions.isNotEmpty()) MenuBox({ holdEntries(store, part, row) }) { SignButton("ellipsis", "More for ${row.title}", color = palette.quiet, enabled = enabled, act = it) }
        }
    }
}

// Tabs

@Composable
private fun TabCapsule(label: String, on: Boolean, back: Color, act: () -> Unit) = Box(Modifier.press(act = act).heightIn(min = 44.dp).semantics { selected = on }, Alignment.Center) {
    Words(label, Modifier.background(if (on) palette.text else back, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp), Type.sub.medium(), if (on) palette.ground else palette.text, 1)
}

/** The parts of an area. A few short names stand side by side, more of them slide. */
@Composable
fun TabLine(shell: Shell, tabs: List<Choice>, choose: (String) -> Unit) {
    val now = (tabs.firstOrNull { it.on == true } ?: tabs.firstOrNull())?.id ?: return
    Answer(now, { shell.haptics.play(Haptics.Kind.Selection); choose(it) }) { on, say ->
        if (tabs.size <= 4 && tabs.sumOf { it.label.length } <= 36) Box(Modifier.padding(horizontal = Margin).padding(bottom = 14.dp).semantics { testTag = "tabs" }) { Segments(tabs, on, true, say) }
        else Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Margin).padding(bottom = 8.dp).semantics { testTag = "tabs" }, Arrangement.spacedBy(8.dp)) { tabs.forEach { tab -> TabCapsule(tab.label, tab.id == on, palette.raised) { say(tab.id) } } }
    }
}

@Composable
private fun Segments(choices: List<Choice>, on: String, enabled: Boolean, say: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().background(palette.raised, CircleShape).padding(3.dp)) {
        choices.forEach { choice ->
            val chosen = choice.id == on
            Box(Modifier.weight(1f).clip(CircleShape).background(if (chosen) (if (palette.dark) palette.quiet.copy(alpha = 0.45f) else palette.card) else Color.Transparent).press(enabled, role = Role.Tab) { say(choice.id) }.heightIn(min = 38.dp).semantics { selected = chosen }, Alignment.Center) {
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
