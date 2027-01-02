// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
package com.friedrichulrich.based.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.Draft
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.PageDrafts
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.ConnectedModel
import com.friedrichulrich.based.model.FieldsModel
import com.friedrichulrich.based.model.FoundModel
import com.friedrichulrich.based.model.PageModel
import com.friedrichulrich.based.model.PropertyModel
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.SubtasksModel
import com.friedrichulrich.based.model.TalkModel
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a part of a row asks for. Its sheet belongs to the screen. */
sealed interface Asked {
    class Find(val field: PropertyModel) : Asked
    class Days(val field: PropertyModel) : Asked
    class Words(val field: PropertyModel) : Asked
    data object Subtask : Asked
    data object Comment : Asked
    class Edit(val post: TalkModel.Post) : Asked
    class Remove(val post: TalkModel.Post) : Asked
}

private const val FEW = 8

/** The properties, name on the left, value on the right. Empty ones stay away while there are many. */
@Composable
fun FieldsView(shell: Shell, doc: PageDoc, model: FieldsModel, modifier: Modifier, follow: (String) -> Unit, ask: (Asked) -> Unit) {
    val store = shell.store
    // Sub-tasks have their own list below the text.
    val fields = if (doc.subtasks?.rows.isNullOrEmpty()) model.fields else model.fields.filter { it.listed != true }
    /** Long values shown to their end. */
    var unfolded by remember(doc) { mutableStateOf(emptySet<String>()) }
    val shown = if (doc.allFields || fields.size <= FEW) fields else fields.filterIndexed { index, it -> !it.empty || index < 4 }
    Column(modifier.fillMaxWidth()) {
        model.failed?.let { Row(Modifier.heightIn(min = Finger), verticalAlignment = Alignment.CenterVertically) { Words(it, style = Type.sub, color = palette.quiet); TextButton("Try again", style = Type.sub.semi()) { store.act(Part.fields, "retry", seat = doc.id) } } }
        shown.forEach { field -> key(field.id) { FieldRow(shell, doc, field, field.id in unfolded, { unfolded = if (field.id in unfolded) unfolded - field.id else unfolded + field.id }, follow, ask) } }
        val rest = fields.size - shown.size
        if (rest > 0) Row(Modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Soft); doc.allFields = true }.heightIn(min = Finger), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Box(Modifier.width(20.dp), Alignment.Center) { SignView("chevron.down", size = 16.dp, color = palette.quiet) }
            Words("$rest empty " + if (rest == 1) "property" else "properties", style = Type.sub, color = palette.quiet)
        }
        if (fields.isNotEmpty()) Box(Modifier.padding(top = 10.dp).fillMaxWidth().height(1.dp).background(palette.line))
    }
}

/** Where a value leads: its address, or the pages it links. */
private fun away(shell: Shell, doc: PageDoc, field: PropertyModel, follow: (String) -> Unit): List<Entry> {
    val address = field.link?.takeIf(::leaves)
    val kind = address?.substringBefore(':')
    return listOfNotNull(
        address?.let { Entry(if (kind == "tel") "Call" else if (kind == "mailto") "Write a mail" else "Open link", if (kind == "tel") "phone" else if (kind == "mailto") "envelope" else "safari") { follow(it) } },
        address?.let { Entry("Copy", "doc.on.doc") { copy(shell.context, shell.haptics, field.source ?: field.text) } },
    ) + field.pages.orEmpty().map { page -> Entry(page.label.ifEmpty { "Untitled" }, "arrow.up.forward") { shell.haptics.play(Haptics.Kind.Soft); shell.store.act(Part.fields, "open", page.id, seat = doc.id) } }
}

@Composable
private fun FieldRow(shell: Shell, doc: PageDoc, field: PropertyModel, unfolded: Boolean, unfold: () -> Unit, follow: (String) -> Unit, ask: (Asked) -> Unit) {
    val store = shell.store
    val soft = { act: () -> Unit -> { shell.haptics.play(Haptics.Kind.Soft); act() } }
    val leads = field.link?.takeIf(::leaves)
    val page = field.pages?.firstOrNull()
    var menu by remember { mutableStateOf<List<Entry>?>(null) }
    val act: (() -> Unit)? = when (field.edit) {
        "pick" -> ({ menu = field.choices.orEmpty().map { choice -> Entry(choice.label, on = choice.on) { shell.haptics.play(Haptics.Kind.Selection); store.act(Part.fields, "pick", field.id, choice.id, seat = doc.id) } } + listOf(Entry(), Entry("Search or create…", "magnifyingglass") { ask(Asked.Find(field)) }) })
        "check" -> ({ shell.haptics.play(Haptics.Kind.Selection); store.act(Part.fields, "check", field.id, field.on != true, seat = doc.id) })
        "find" -> soft { ask(Asked.Find(field)) }
        "date" -> soft { ask(Asked.Days(field)) }
        "line", "text" -> soft { ask(Asked.Words(field)) }
        "web" -> soft { store.act(Part.fields, "web", field.id, seat = doc.id) }
        // Only to read, but with more than one page to go to: which one?
        null -> if (leads != null) ({ follow(leads) }) else if (field.pages.orEmpty().size > 1) ({ shell.haptics.play(Haptics.Kind.Soft); menu = away(shell, doc, field, follow) }) else if (page != null) soft { store.act(Part.fields, "open", page.id, seat = doc.id) } else if (isLong(field)) soft(unfold) else null
        else -> null
    }
    // Only to read, a tap follows it: a long one is unfolded and copied here.
    val folds = field.edit == null && (leads != null || page != null) && isLong(field)
    val holds = field.edit != null && (leads != null || page != null) || folds
    val more = { away(shell, doc, field, follow) + if (folds) listOf(Entry(if (unfolded) "Show less" else "Show all", if (unfolded) "chevron.up" else "chevron.down") { shell.haptics.play(Haptics.Kind.Soft); unfold() }) else emptyList() }
    val large = largeText()
    Box {
        val line = Modifier.fillMaxWidth().then(if (act == null) Modifier else Modifier.combinedClickable(null, null, role = if (field.on == null) Role.Button else Role.Checkbox, onLongClick = if (holds) ({ shell.haptics.play(Haptics.Kind.Medium); menu = more() }) else null, onClick = act))
            .heightIn(min = Finger).padding(vertical = 9.dp).clearAndSetSemantics { contentDescription = field.label; stateDescription = field.on?.let { if (it) "On" else "Off" } ?: field.text.ifEmpty { field.pills?.joinToString { it.label }?.ifEmpty { null } ?: "Empty" }; testTag = "field-" + field.label }
        val name = @Composable {
            Row((if (large) Modifier else Modifier.width(132.dp)).heightIn(min = 24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Box(Modifier.width(20.dp), Alignment.Center) { SignView(field.symbol, size = 17.dp, color = palette.quiet) }
                Words(field.label, style = Type.sub, color = palette.quiet, lines = if (large) Int.MAX_VALUE else 2)
            }
        }
        if (large) Column(line, Arrangement.spacedBy(2.dp)) { name(); FieldValue(field, unfolded) }
        else Row(line, Arrangement.spacedBy(12.dp)) { name(); Box(Modifier.weight(1f).heightIn(min = 24.dp), Alignment.CenterStart) { FieldValue(field, unfolded) } }
        EntryMenu(menu != null, menu.orEmpty()) { menu = null }
    }
}

/** It may not fit into the lines it gets, and there is no sheet that shows all of it. */
internal fun isLong(field: PropertyModel) = field.on == null && field.pills == null && field.state == null && (field.text.length > 40 || '\n' in field.text)

@Composable
private fun FieldValue(field: PropertyModel, unfolded: Boolean) {
    when {
        field.on != null -> Box(Modifier.size(24.dp).background(if (field.on) palette.action else Color.Transparent, BoxShape).then(if (field.on) Modifier else Modifier.border(1.5.dp, palette.quiet, BoxShape)), Alignment.Center) { if (field.on) SignView("checkmark", size = 16.dp, color = Color.White) }
        field.pills != null -> FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            field.pills.forEach { Words(it.label, Modifier.background(palette.grounds[it.color] ?: palette.well, RoundedCornerShape(7.dp)).padding(horizontal = 9.dp, vertical = 3.dp), Type.sub, lines = 1) }
        }
        field.text.isEmpty() -> Words("Empty", color = palette.quiet.copy(alpha = if (field.edit == null) 0.6f else 1f))
        field.state != null -> Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) { StateDisc(field.state, 17.dp); Words(field.text) }
        else -> Words(field.text, lines = if (unfolded) Int.MAX_VALUE else 4)
    }
}
private val BoxShape = RoundedCornerShape(8.dp)

// Below the text

/** What belongs to a row, and the pages that lead here. */
@Composable
fun PageBelow(shell: Shell, doc: PageDoc, model: PageModel?, modifier: Modifier, follow: (String) -> Unit, ask: (Asked) -> Unit) {
    val store = shell.store
    val connected = store.links[doc.id]
    val links = model?.links.orEmpty()
    CompositionLocalProvider(LocalOpen provides follow) {
        Column(modifier.fillMaxWidth(), Arrangement.spacedBy(28.dp)) {
            // The same air to the text above as between the parts, the gap itself counts once.
            Spacer(Modifier.height(0.dp))
            doc.run?.let { Rows(shell, listOf(it.row), Part.run, doc.id) }
            doc.subtasks?.let { Subtasks(shell, it, doc.id) { ask(Asked.Subtask) } }
            doc.github?.let { GithubPart(shell, it, follow) }
            connected?.let { Connected(shell, it, doc.id) }
            doc.talk?.let { Activity(shell, doc, it, ask) }
            val title = model?.linksTitle
            if (links.isNotEmpty() && title != null) Column {
                Box(Modifier.fillMaxWidth().height(1.dp).background(palette.line))
                Words(title, Modifier.padding(top = 12.dp, bottom = 4.dp).semantics { heading() }, Type.sub.semi(), palette.quiet)
                Rows(shell, links, Part.page, doc.id)
            }
        }
    }
}

@Composable
private fun Title(text: String, modifier: Modifier = Modifier, detail: String? = null) = Row(modifier.semantics(true) { heading() }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    Words(text, style = Type.strong); detail?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
}

@Composable
private fun Rows(shell: Shell, rows: List<RowModel>, part: Part, seat: String) = Column {
    rows.forEach { row -> key(row.id) { HoldBox(shell.store, part, row, seat = seat) { RowLine(row, Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 6.dp)) } } }
}

@Composable
private fun Subtasks(shell: Shell, model: SubtasksModel, seat: String, add: () -> Unit) = Column {
    Title("Sub-tasks", Modifier.padding(bottom = 4.dp), if (model.rows.isEmpty()) null else "${model.done}/${model.rows.size}")
    Rows(shell, model.rows, Part.subtasks, seat)
    if (model.create == true) Row(Modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Soft); add() }.heightIn(min = 48.dp).semantics { testTag = "row-add-subtask" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(28.dp), Alignment.Center) { SignView("plus", color = palette.quiet) }; Words("Add a sub-task", color = palette.quiet)
    }
}

@Composable
private fun Connected(shell: Shell, model: ConnectedModel, seat: String) = Column {
    val store = shell.store
    Row(verticalAlignment = Alignment.CenterVertically) {
        Title("Connected", Modifier.weight(1f))
        if (model.tools.isNotEmpty()) MenuBox({ model.tools.map { tool -> Entry(tool.label, tool.symbol ?: "link") { shell.haptics.play(Haptics.Kind.Soft); store.act(Part.connected, "tool", tool.id, seat = seat) } } }) { SignButton("plus", "Connect", Modifier.semantics { testTag = "row-connect" }, color = palette.quiet, act = it) }
    }
    model.note?.let { note -> Row(Modifier.heightIn(min = Finger), verticalAlignment = Alignment.CenterVertically) { Words(note.text, Modifier.weight(1f, false), Type.sub, palette.quiet); note.button?.let { TextButton(it, style = Type.sub.semi()) { shell.haptics.play(Haptics.Kind.Light); store.act(Part.connected, "note", seat = seat) } } } }
    if (model.sections.isEmpty()) Words("Nothing linked yet.", Modifier.padding(vertical = 6.dp), Type.sub, palette.quiet)
    model.sections.forEach { Rows(shell, it.rows, Part.connected, seat) }
}

@Composable
private fun Activity(shell: Shell, doc: PageDoc, model: TalkModel, ask: (Asked) -> Unit) = Column {
    val store = shell.store
    val seat = doc.id
    val reach = remember(doc) { BringIntoViewRequester() }
    // Whoever came here for one post sees it, once. The screen is still sliding in.
    LaunchedEffect(model.focus) { if (model.focus != null && model.focus != doc.led && model.items.any { it.id == model.focus }) { delay(360); doc.led = model.focus; reach.bringIntoView() } }
    val soft = { act: () -> Unit -> shell.haptics.play(Haptics.Kind.Soft); act() }
    Title("Activity", Modifier.padding(bottom = 4.dp))
    model.items.forEach { post ->
        key(post.id) {
            val led = if (post.id == model.focus) Modifier.bringIntoViewRequester(reach) else Modifier
            if (post.line != null) Row(led.fillMaxWidth().press { soft { store.act(Part.talk, "run", post.id, seat = seat) } }.heightIn(min = Finger), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Box(Modifier.width(28.dp), Alignment.Center) { StateMark(post.state ?: "open") }
                Words(post.line + " · " + post.`when`, Modifier.weight(1f), Type.sub, palette.quiet)
                SignView("chevron.right", size = 15.dp, color = palette.quiet)
            } else Row(led.padding(vertical = 10.dp), Arrangement.spacedBy(12.dp)) {
                LetterMark(firstLetter(post.who))
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    // Above the text below it, which would take the lower edge of the button.
                    Row(Modifier.zIndex(1f).heightIn(min = 28.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        Words(post.who, style = Type.sub.semi(), lines = 1)
                        Words(post.`when`, Modifier.weight(1f), Type.sub, palette.quiet, 1)
                        if (post.source != null) MenuBox({ listOf(Entry("Edit", "pencil") { soft { ask(Asked.Edit(post)) } }, Entry("Delete", "trash", danger = true) { ask(Asked.Remove(post)) }) }) { SignButton("ellipsis", "Comment actions", Modifier.height(28.dp).requiredHeight(Finger), color = palette.quiet, act = it) }
                    }
                    AnswerView(post.text.orEmpty(), store = store, part = Part.talk)
                }
            }
        }
    }
    model.error?.let { Words(it, Modifier.padding(vertical = 6.dp), Type.sub, palette.danger) }
    if (model.writable == true) {
        Row(Modifier.padding(top = 10.dp).fillMaxWidth().press { soft { ask(Asked.Comment) } }.heightIn(min = 48.dp).background(palette.well, CircleShape).padding(horizontal = 16.dp).semantics { testTag = "row-comment" }, verticalAlignment = Alignment.CenterVertically) {
            Words("Write a comment…", Modifier.weight(1f), color = palette.quiet); if (model.busy == true) Ring()
        }
        FlowRow(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp)) {
            model.quick.forEach { quick -> Chip(quick.label, "sparkles", model.busy != true) { soft { store.act(Part.talk, "quick", quick.id, seat = seat) } } }
            if (model.assign == true) Chip("Assign to agent…", "person.badge.plus") { store.act(Part.talk, "assign", seat = seat) }
        }
    }
}

@Composable
private fun Chip(label: String, symbol: String, enabled: Boolean = true, act: () -> Unit) = Box(Modifier.press(enabled, act = act).heightIn(min = Finger), Alignment.Center) {
    Row(Modifier.heightIn(min = 36.dp).border(1.dp, palette.raised, CircleShape).padding(horizontal = 14.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) { SignView(symbol, size = 17.dp); Words(label, style = Type.sub, lines = 1) }
}

// Sheets

@Composable
fun RowSheet(shell: Shell, doc: PageDoc, asked: Asked, close: () -> Unit) {
    val store = shell.store
    val about = doc.model?.title.orEmpty()
    when (asked) {
        is Asked.Find -> FieldFind(shell, doc, asked.field, close)
        is Asked.Days -> FieldDays(shell, doc, asked.field, close)
        is Asked.Words -> asked.field.let { field ->
            WriteSheet(shell, doc.drafts, "field\n" + field.id, field.label, about, "Save", field.source.orEmpty(), field.unit.orEmpty(), "Empty", field.keys, long = field.edit == "text", close = close) { text ->
                store.ask(Part.fields, "text", field.id, text, seat = doc.id).text.let { said ->
                    // Without an answer it did not arrive: that says nothing about the number.
                    if (said == "true") null else if (field.keys == "number" && said == "false") "Enter a number" else "Couldn’t save this."
                }
            }
        }
        // Return on an empty line ends it, as in a list.
        Asked.Subtask -> WriteSheet(shell, doc.drafts, "subtask", "New sub-task", "", "Add", hint = "Name", many = true, close = close) { text -> if (text.isBlank() || store.ask(Part.subtasks, "add", text, seat = doc.id).text == "true") null else "Couldn’t add this. It stays here." }
        Asked.Comment -> WriteSheet(shell, doc.drafts, "comment", "Comment", about, "Send", hint = "@Main agent to ask an agent", long = true, once = true, close = close) { text ->
            if (text.isBlank()) "Write something first." else if (store.ask(Part.talk, "post", text, seat = doc.id).text == "true") null else "Couldn’t send this. It stays here."
        }
        is Asked.Edit -> WriteSheet(shell, doc.drafts, "edit\n" + asked.post.id, "Edit comment", "", "Save", asked.post.source.orEmpty(), long = true, close = close) { text ->
            if (text.isBlank()) "A comment can’t be empty." else if (store.ask(Part.talk, "edit", asked.post.id, text, seat = doc.id).text == "true") null else "Couldn’t save this. It stays here."
        }
        is Asked.Remove -> AlertDialog(close, { TextButton("Delete", color = palette.danger, style = Type.body.semi()) { shell.haptics.play(Haptics.Kind.Medium); store.act(Part.talk, "remove", asked.post.id, seat = doc.id); close() } }, dismissButton = { TextButton("Cancel", act = close) },
            title = { Words("Delete this comment?", style = Type.strong) }, text = { Words("Runs it started and their answers stay.", color = palette.quiet) }, containerColor = palette.panel)
    }
}

/** What to say about something that was left here the last time. `old` stands on the page now, `once`: sent twice, it would be there twice. */
internal fun draftNote(draft: Draft?, old: String, once: Boolean): String? = when {
    draft == null -> null
    once -> if (draft.sent) "Based closed while sending this. Check the page before you send it again." else null
    draft.base != old -> if (old.isEmpty()) "This was emptied elsewhere after you wrote yours." else "This was changed elsewhere after you wrote yours. It now says “" + (if (old.length > 200) old.take(200) + "…" else old) + "”."
    else -> "You wrote this earlier. It’s not saved yet."
}

/** Something written into a sheet: a value, a comment, sub-tasks one after the other. `name` is what `drafts` holds it under, `old` what
 *  stands on the page. `send` answers why it could not be taken. Closed with the cross, a change of `old` is given up; wiped away, it is
 *  kept. `many`: what could not be taken while the next one was already being written comes back by itself once the field is free. */
@Composable
private fun WriteSheet(
    shell: Shell, drafts: PageDrafts, name: String, title: String, about: String, button: String, old: String = "", unit: String = "", hint: String = "", keys: String? = null,
    long: Boolean = false, many: Boolean = false, once: Boolean = false, close: () -> Unit, send: suspend (String) -> String?,
) {
    // Changed at once and not with the next picture: after Return the field is empty before the next letter arrives.
    val field = remember { TextFieldState(drafts[name]?.text ?: old) }
    /** What of it is known here. The rest the hand has written since. */
    val known = remember { arrayOf(field.text.toString()) }
    fun put(text: String) { known[0] = text; field.setTextAndPlaceCursorAtEnd(text) }
    var error by remember { mutableStateOf<String?>(null) }
    /** On its way, perhaps since before this sheet was opened again. */
    val busy = drafts.busy(name)
    // Only what stood here at the beginning, not what is being written now.
    val early = remember { if (many || busy) null else draftNote(drafts[name], old, once) }
    /** Of several: the sheet goes once all of them have arrived. */
    var ends by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    fun next() { drafts.next(name)?.let { put(it.text); error = it.why } }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(Unit) { snapshotFlow { field.text.toString() }.collect { if (it != known[0]) { known[0] = it; error = null; ends = false; drafts.keep(name, it, old) } } }
    val refused = if (many) drafts.refused else emptyList()
    LaunchedEffect(refused) { if (refused.isNotEmpty()) { ends = false; if (field.text.isEmpty()) next() else error = refused.first().why } }
    val open = drafts.open
    LaunchedEffect(ends, open) { if (ends && open == 0) { shell.haptics.play(Haptics.Kind.Success); close() } }
    // The answer finds whichever sheet stands here by then.
    val first = remember { drafts.answer(name) }
    val answer = drafts.answer(name)
    LaunchedEffect(answer) { if (answer != null && answer !== first) { if (answer.why == null) close() else error = answer.why } }
    fun go() {
        val sent = field.text.toString()
        if (many && sent.isBlank() && drafts.refused.isNotEmpty()) { next(); return }
        if (many && sent.isBlank() && drafts.open > 0) { ends = true; return }
        if (many && sent.isNotBlank()) {
            // The field is free at once, so what is typed while the last one is on its way stays whole.
            put("")
            error = null
            shell.haptics.play(Haptics.Kind.Soft)
            val one = drafts.hand(name, sent)
            next()
            shell.scope.launch { val why = send(sent); if (why != null) shell.haptics.play(Haptics.Kind.Error); drafts.answered(one, why) }
            return
        }
        if (!drafts.begin(name)) return
        shell.scope.launch { val why = send(sent); shell.haptics.play(if (why == null) Haptics.Kind.Success else Haptics.Kind.Error); drafts.end(name, sent, why) }
    }
    val quiet = palette.quiet
    Sheeted(title, about, close, { TextButton(button, color = palette.accent, style = Type.body.semi(), enabled = !busy && !ends) { go() } }, { if (!many && !busy) drafts.drop(name); close() }) {
        Row(Modifier.padding(horizontal = 20.dp).padding(top = 10.dp, bottom = if (long) 24.dp else 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            BasicTextField(field, Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = if (unit.isEmpty()) title else "$title in $unit"; testTag = "row-write" },
                // What goes out now is what the answer is about: nothing more is written into it until then.
                readOnly = busy, lineLimits = if (long) TextFieldLineLimits.MultiLine(3, 12) else TextFieldLineLimits.SingleLine, textStyle = Type.strong.copy(color = palette.text, fontWeight = null), cursorBrush = SolidColor(palette.accent),
                keyboardOptions = KeyboardOptions(if (keys == null) KeyboardCapitalization.Sentences else KeyboardCapitalization.None, keys == null, when (keys) { "number" -> KeyboardType.Decimal; "url" -> KeyboardType.Uri; "email" -> KeyboardType.Email; "phone" -> KeyboardType.Phone; else -> KeyboardType.Text }, if (long) ImeAction.Default else ImeAction.Done),
                onKeyboardAction = { go() }, decorator = { inner -> Box { if (field.text.isEmpty()) Words(hint, style = Type.strong.copy(fontWeight = null), color = quiet, lines = 1); inner() } })
            if (unit.isNotEmpty()) Words(unit, color = quiet)
        }
        val why = error
        if (why != null) Words(why, Modifier.padding(horizontal = 20.dp).padding(bottom = 16.dp), Type.sub, palette.danger)
        else if (early != null) Words(early, Modifier.padding(horizontal = 20.dp).padding(bottom = 16.dp), Type.sub, quiet)
    }
}

/** A sheet with its button at the top, and under its name the page it belongs to. */
@Composable
private fun Sheeted(title: String, about: String, close: () -> Unit, button: @Composable () -> Unit, drop: () -> Unit = close, content: @Composable ColumnScope.() -> Unit) = Bare(close) {
    SheetHead(title, button, close = drop)
    if (about.isNotEmpty()) Words(about, Modifier.padding(horizontal = 20.dp).padding(bottom = 4.dp), Type.foot, palette.quiet, 1)
    content()
}

/** Search in a field and tick: options, people, linked pages. */
@Composable
private fun FieldFind(shell: Shell, doc: PageDoc, field: PropertyModel, close: () -> Unit) {
    val store = shell.store
    var words by remember { mutableStateOf("") }
    /** What was found, for which words and after which choice. Null: the search failed. */
    var found by remember { mutableStateOf<Triple<String, Int, FoundModel?>?>(null) }
    /** Grows with each choice: the ticks are asked for again. */
    var turn by remember { mutableIntStateOf(0) }
    LaunchedEffect(words, turn) { val asked = words.trim(); val round = turn; found = Triple(asked, round, read<FoundModel>(store.ask(Part.fields, "find", field.id, asked, seat = doc.id))) }
    // Until the answer to these words is there, with the ticks as they are now, the last one stays in sight, but nobody can choose from it.
    val fresh = found?.first == words.trim() && found?.second == turn
    val now = found?.third
    fun after() { if (field.many == true) turn++ else close() }
    Sheeted(field.label, "", close, { TextButton("Done", style = Type.body.semi(), act = close) }) {
        SearchLine(words, "Search", Modifier.padding(horizontal = Margin).padding(bottom = 10.dp)) { words = it }
        LazyColumn(Modifier.heightIn(min = 320.dp).fillMaxWidth(), contentPadding = PaddingValues(horizontal = Margin + 4.dp)) {
            items(now?.choices.orEmpty().distinctBy { it.id }, { it.id }) { choice ->
                Row(Modifier.fillMaxWidth().press(fresh) { shell.haptics.play(Haptics.Kind.Selection); store.act(Part.fields, "pick", field.id, choice.id, seat = doc.id); after() }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) { Words(choice.label.ifEmpty { "Untitled" }, Modifier.weight(1f)); if (choice.on == true) SignView("checkmark", color = palette.accent) }
            }
            now?.add?.let { name -> item("\nadd") { Row(Modifier.fillMaxWidth().press(fresh) { shell.haptics.play(Haptics.Kind.Soft); store.act(Part.fields, "add", field.id, name, seat = doc.id); words = ""; after() }.heightIn(min = 48.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { SignView("plus", color = palette.quiet); Words("Add “$name”") } } }
            if (found != null && now == null) item("\nfailed") { Row(verticalAlignment = Alignment.CenterVertically) { Words("Couldn’t search.", color = palette.quiet); TextButton("Try again", style = Type.body.semi()) { turn++ } } }
            now?.let { if (it.choices.isEmpty() && it.add == null) item("\nnone") { Words(it.hint ?: "Nothing found", Modifier.padding(vertical = 24.dp), color = palette.quiet) } }
        }
    }
}

/** Tells what somebody else has set from the answers to what was saved here: those come in its order, and only once each. */
internal class Echoes<T>(private var here: T) {
    private val open = ArrayDeque<T>()
    fun said(value: T) { if (open.isNotEmpty() || value != here) open.addLast(value) }
    /** Whether the workspace says something now that did not come from here. */
    fun news(value: T): Boolean {
        val same = value == here
        here = value
        val at = open.indexOf(value)
        if (at >= 0) { repeat(at + 1) { open.removeFirst() }; return false }
        if (!same) open.clear()
        return !same
    }
}

/** A date with what may belong to it: a time, an end. Every change is saved at once, as everywhere in Based. */
@Composable
private fun FieldDays(shell: Shell, doc: PageDoc, field: PropertyModel, close: () -> Unit) {
    val old = field.date
    val here = doc.fields?.fields?.firstOrNull { it.id == field.id }
    val now = here?.date
    /** What was saved here. Anything else was set somewhere else in the meantime, and saving must not take it back. */
    val own = remember { Echoes(old) }
    var start by remember { mutableStateOf(old?.start?.take(10) ?: Day.iso(Day.now)) }
    var end by remember { mutableStateOf(old?.end?.take(10)) }
    var clock by remember { mutableStateOf(old?.start?.substringAfter('T', "")?.take(5)?.ifEmpty { null } ?: "12:00") }
    var endClock by remember { mutableStateOf(old?.end?.substringAfter('T', "")?.take(5)?.ifEmpty { null } ?: clock) }
    var timed by remember { mutableStateOf(old?.time == true) }
    var has by remember { mutableStateOf(old != null) }
    fun save() {
        shell.haptics.play(Haptics.Kind.Selection)
        // The end never lies before the start. Written like this, days and times compare as text.
        if ((end ?: start) < start) end = start
        if (end == start && endClock < clock) endClock = clock
        has = true
        val from = if (timed) start + "T" + clock else start
        val to = end?.let { if (timed) it + "T" + endClock else it }
        own.said(PropertyModel.Date(from, to, if (timed) true else null))
        shell.store.act(Part.fields, "date", field.id, from, to.orEmpty(), timed, seat = doc.id)
    }
    LaunchedEffect(now, here == null) {
        // Without its field on the page nobody says anything about the day.
        if (here == null || !own.news(now)) return@LaunchedEffect
        has = now != null
        if (now == null) { start = Day.iso(Day.now); end = null; timed = false; clock = "12:00"; endClock = clock; return@LaunchedEffect }
        start = now.start.take(10)
        end = now.end?.take(10)
        timed = now.time == true
        if (timed) { clock = now.start.drop(11); endClock = now.end?.drop(11) ?: clock }
    }
    val today = Day.now
    Sheeted(field.label, "", close, { TextButton("Done", style = Type.body.semi(), act = close) }) {
        val edge = Modifier.padding(horizontal = 20.dp)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
            // The calendar always marks a day, and choosing that one would look like no change to it.
            if (!has) Row(edge.fillMaxWidth().press { start = Day.iso(today); save() }.heightIn(min = 48.dp).semantics { testTag = "date-today" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { SignView("star", color = palette.quiet); Words("Today", Modifier.weight(1f)); Words("No date yet", style = Type.sub, color = palette.quiet) }
            MonthView(shell, chooser(shell, Day.of(start) ?: today, today), Modifier.padding(horizontal = MonthEdge).background(palette.well, CardShape), knows = null) { start = Day.iso(it); save() }
            Column(edge) {
                SwitchLine(timed, { timed = it; save() }, Modifier.padding(top = 8.dp)) { Words("Time") }
                if (timed) DayField(shell, "Starts", start, clock) { next -> start = next.take(10); clock = next.drop(11); save() }
                SwitchLine(end != null, { on -> end = if (on) start else null; save() }) { Words("End date") }
                if (end != null) DayField(shell, "Ends", end, if (timed) endClock else null, start) { next -> end = next.take(10); if (timed) endClock = next.drop(11); save() }
                if (has) TextButton("Clear", color = palette.danger) { shell.haptics.play(Haptics.Kind.Soft); shell.store.act(Part.fields, "date", field.id, "", "", false, seat = doc.id); close() }
            }
        }
    }
}
