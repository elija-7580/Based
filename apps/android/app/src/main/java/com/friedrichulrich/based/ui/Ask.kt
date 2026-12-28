// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.ApprovalModel
import com.friedrichulrich.based.model.AskModel
import com.friedrichulrich.based.model.Fact
import com.friedrichulrich.based.model.RowModel
import kotlinx.coroutines.delay

/** Who wants to do what, and the decision. What is allowed decides the workspace: it gets the key of the request that was read
 *  here, so a tap can never count for the next one. */
@Composable
fun ApprovalCard(store: Store, part: Part, model: ApprovalModel) {
    var full by remember(model.key) { mutableStateOf(false) }
    /** The text goes on below its four lines, however few letters it has. */
    var cut by remember(model.key) { mutableStateOf(false) }
    // Buttons wait half a second. A request that slips under a finger already on its way is not approved by it.
    var armed by remember(model.key, model.checked) { mutableStateOf(false) }
    LaunchedEffect(model.key, model.checked) { delay(500); armed = true }
    val free = armed && !model.busy && model.hold != true
    val may = free && model.checked
    fun answer(allow: Boolean, always: Boolean = false) = store.act(part, "answer", model.key, allow, always)
    Column(Modifier.semantics { testTag = "native-approval" }, Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LetterMark(model.who.take(1).uppercase())
            Column(Modifier.weight(1f)) { Words(model.who, style = Type.sub.semi()); Words(model.action, style = Type.sub, color = palette.quiet) }
            if (model.decide && (model.always == true || model.open != null)) MenuBox({
                listOfNotNull(Entry("Always allow this", "checkmark.circle", enabled = may) { answer(true, true) }.takeIf { model.always == true }, model.open?.let { Entry(it, "arrow.up.forward") { store.act(part, "open", model.key) } })
            }) { SignButton("ellipsis", "More", color = palette.quiet, act = it) }
        }
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Words(model.title, Modifier.semantics { heading() }, Type.strong)
                Facts(model.fields)
                model.body?.takeIf { it.isNotEmpty() }?.let { Text(it, color = if (full) palette.text else palette.quiet, style = Type.sub, maxLines = if (full) Int.MAX_VALUE else 4, overflow = TextOverflow.Ellipsis, onTextLayout = { laid -> if (!full) cut = laid.hasVisualOverflow }) }
                if (full) model.details.forEach { Column { Words(it.label, style = Type.foot, color = palette.quiet); Words(it.value, style = Type.sub) } }
            }
        }
        if (model.details.isNotEmpty() || (model.body?.length ?: 0) > 160 || cut) TextButton(if (full) "Show less" else "Show all", Modifier.offset((-8).dp), color = palette.quiet, style = Type.sub.medium()) { store.haptics.play(Haptics.Kind.Soft); full = !full }
        model.note?.takeIf { it.isNotEmpty() }?.let { Words(it, style = Type.sub) }
        model.error?.takeIf { it.isNotEmpty() }?.let { Trouble(it) }
        if (model.decide) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SoftButton("Deny", Modifier.weight(1f), free) { answer(false) }
            MainButton("Allow", Modifier.weight(1f), may, model.busy) { answer(true) }
        } else model.open?.let { MainButton(it, Modifier.fillMaxWidth()) { store.haptics.play(Haptics.Kind.Soft); store.act(part, "open", model.key) } }
    }
}

@Composable
fun Facts(list: List<Fact>) {
    if (list.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        list.forEach { Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) { Words(it.label, Modifier.width(72.dp), Type.sub, palette.quiet); Words(it.value, Modifier.weight(1f), Type.sub) } }
    }
}

/** The same button twice within a moment is one tap: the workspace would do it twice. */
class Once {
    private var last: String? = null
    private var time = 0L
    fun may(id: String, now: Long = SystemClock.uptimeMillis()): Boolean {
        if (id == last && now - time < 1000) return false
        last = id
        time = now
        return true
    }
}

/** A text the hand owns. The workspace may put another one in; that is not reported back to it. */
@Stable
class Draft(start: String = "") {
    var value by mutableStateOf(TextFieldValue(start, TextRange(start.length))); private set
    val text: String get() = value.text
    val empty: Boolean get() = text.isBlank()

    private var once = Once()
    private var sent: String? = null
    private var sentAt = 0L

    fun put(next: String) { sent = null; once = Once(); if (next != text) value = TextFieldValue(next, TextRange(next.length)) }
    /** True when this text may go. It stands here until the workspace has emptied the field, and a second tap would send it again. */
    fun send(now: Long = SystemClock.uptimeMillis()): Boolean {
        if (!once.may(text, now)) return false
        sent = text
        sentAt = now
        return true
    }
    /** A text went a moment ago. "Stop" then stands where "Send" was, and the second tap of a double one must not end the answer. */
    fun justSent(now: Long = SystemClock.uptimeMillis()) = now - sentAt < 600
    /** As `put`, but what the hand wrote behind a text just sent stays when the workspace empties the field for that one.
     *  `over`: what the workspace knew to stand here (`merged`). */
    fun follow(next: String, now: Long = SystemClock.uptimeMillis(), typed: (String, Int) -> Unit, over: List<String>? = null) {
        if (over != null) {
            val left = merged(text, next, over)
            if (left == next) { put(next); return }
            sent = null
            once = Once()
            // What is left of one's own words the workspace has yet to hear.
            val gone = text.length - left.length
            if (gone > 0) type(TextFieldValue(left, TextRange((value.selection.start - gone).coerceAtLeast(0), (value.selection.end - gone).coerceAtLeast(0))), typed)
            return
        }
        val old = sent
        val rest = if (next.isEmpty() && old != null && now - sentAt < 2000 && text.startsWith(old)) text.substring(old.length) else ""
        put(next)
        if (rest.isNotEmpty()) type(TextFieldValue(rest, TextRange(rest.length)), typed)
    }
    /** `typed` gets the text and where the hand is, counted as JavaScript counts. */
    fun type(next: TextFieldValue, typed: (String, Int) -> Unit) {
        val changed = next.text != text
        value = next
        if (changed) typed(next.text, next.selection.end)
    }
    /** Words that were spoken. They count as typed. */
    fun dictate(next: String, hand: Int, typed: (String, Int) -> Unit) = type(TextFieldValue(next, TextRange(hand.coerceIn(0, next.length))), typed)
    fun insert(more: String, typed: (String, Int) -> Unit) {
        val at = value.selection.min
        val before = text.substring(0, at)
        val gap = if (before.isEmpty() || before.last().isWhitespace()) "" else " "
        type(TextFieldValue(before + gap + more + text.substring(value.selection.max), TextRange(at + gap.length + more.length)), typed)
    }
}

/** What stands in a field after the workspace has put something into it. `over` is what it knew to stand there. If it is
 *  something else, that was written meanwhile and stays; only what was sent goes from its beginning. */
internal fun merged(text: String, put: String, over: List<String>): String =
    if (text in over) put else if (put.isNotEmpty()) text else text.removePrefix(over.filter { text.startsWith(it) }.maxByOrNull { it.length }.orEmpty())

/** A field without a frame of its own; it grows with its text. */
@Composable
fun Field(draft: Draft, prompt: String, modifier: Modifier = Modifier, enabled: Boolean = true, lines: Int = 6, least: Int = 1, focus: FocusRequester? = null, style: TextStyle = Type.body,
          keys: KeyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences), look: VisualTransformation = VisualTransformation.None, typed: (String, Int) -> Unit) {
    BasicTextField(draft.value, { draft.type(it, typed) }, modifier.fillMaxWidth().then(if (focus != null) Modifier.focusRequester(focus) else Modifier), enabled, textStyle = style.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
        singleLine = lines == 1, minLines = least, maxLines = lines, keyboardOptions = keys, visualTransformation = look,
        decorationBox = { field -> Box { if (draft.text.isEmpty()) Words(prompt, style = style, color = palette.quiet, lines = maxOf(1, least)); field() } })
}

@Composable
fun SendButton(enabled: Boolean, busy: Boolean = false, symbol: String = "arrow.up", label: String = "Send", act: () -> Unit) {
    Box(Modifier.size(44.dp).press(enabled && !busy, act = act).semantics { contentDescription = label }, Alignment.Center) {
        Box(Modifier.size(36.dp).alpha(if (enabled || busy) 1f else 0.4f).background(palette.action, CircleShape), Alignment.Center) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), Color.White, 2.dp) else SignView(symbol, size = 20.dp, color = Color.White)
        }
    }
}

/** Ask Based: a question, what became of it, and the field for the next one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ColumnScope.AskSheet(shell: Shell, model: AskModel) {
    val store = shell.store
    val draft = remember { Draft(model.draft.text) }
    val dictation = rememberDictation(shell, draft)
    val once = remember { Once() }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (!model.asked && model.writable) { delay(200); runCatching { focus.requestFocus() } } }
    val typed = { text: String, cursor: Int -> store.act(Part.ask, "type", text, cursor) }
    /** What the field has taken over last. */
    val rev = remember { intArrayOf(model.draft.rev) }
    LaunchedEffect(model.draft.rev) { if (rev[0] != model.draft.rev) { rev[0] = model.draft.rev; draft.follow(model.draft.text, over = model.draft.over, typed = typed) } }
    SheetHead(if (model.asked) "" else model.title) { store.act(Part.ask, "close", model.key) }
    CompositionLocalProvider(LocalOpen provides { url ->
        // Everything else is a thing of Based or nothing at all, as in a conversation. The workspace knows which.
        if (leaves(url)) MainActivity.visit(shell.context, url.toUri()) else store.act(Part.ask, "link", url)
    }) {
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp), Arrangement.spacedBy(18.dp)) {
            if (model.asked) {
                Words(model.title, Modifier.semantics { heading() }, Type.head)
                model.status?.let { Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { StateMark(it.state); Words(it.text, color = palette.quiet) } }
                model.lines.forEach { Marked(it) }
                Group(store, Part.ask, model.steps)
                if (model.answer.isNotEmpty()) AnswerView(model.answer, store = store, part = Part.ask)
                if (model.buttons.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    model.buttons.forEach { button -> SmallButton(button) { if (once.may(button.id + "\n" + model.key)) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.ask, "press", button.id, model.key) } } }
                }
                if (model.sources.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Words("Sources", style = Type.sub.semi(), color = palette.quiet); Group(store, Part.ask, model.sources) }
            } else {
                if (draft.text.isEmpty()) FigureDesk("call", "sky", height = 96.dp)
                Column(Modifier.alpha(if (model.writable) 1f else 0.4f)) { model.ideas.forEach { row -> RowLine(row, Modifier.press(model.writable && !model.sending) { store.tap(Part.ask, row) }.heightIn(min = 48.dp)) } }
            }
        }
    }
    Column(Modifier.padding(horizontal = 12.dp).padding(top = 8.dp, bottom = 10.dp), Arrangement.spacedBy(8.dp)) {
        // The field below gets its height first.
        SuggestRows(store, Part.ask, model.suggest, Modifier.weight(1f, false))
        DictateFault(shell, dictation)
        model.error?.let { Words(it, Modifier.padding(horizontal = 6.dp), Type.foot, palette.danger) }
        Column(Modifier.background(palette.well, RoundedCornerShape(24.dp)).padding(horizontal = 16.dp, vertical = 6.dp)) {
            model.notice?.let { notice ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Words(notice.text, Modifier.weight(1f, false), Type.foot, palette.quiet)
                    notice.button?.let { TextButton(it, style = Type.foot.semi()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.ask, "model") } }
                }
            }
            model.chips?.takeIf { it.isNotEmpty() }?.let { FieldChips(store, Part.ask, it) }
            Field(draft, if (dictation.on) "Listening…" else model.placeholder, Modifier.padding(top = 9.dp, bottom = 5.dp).semantics { testTag = "native-ask-field" }, model.writable, focus = focus, typed = typed)
            Row(verticalAlignment = Alignment.CenterVertically) {
                model.menu?.takeIf { it.isNotEmpty() }?.let { FieldMenu(store, Part.ask, it) }
                SignButton("at", "Mention", size = 21.dp, modifier = Modifier.padding(end = 2.dp), enabled = model.writable) { store.haptics.play(Haptics.Kind.Soft); draft.insert("@", typed); focus.requestFocus() }
                Box(Modifier.weight(1f)) { model.about?.let { about ->
                    Box(Modifier.press(role = Role.Switch) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.ask, "about") }.heightIn(min = 44.dp).clearAndSetSemantics { contentDescription = "About this page"; stateDescription = if (about.on) "On" else "Off"; role = Role.Switch; onClick { store.act(Part.ask, "about"); true } }, Alignment.Center) { Row(Modifier.heightIn(min = 36.dp).clip(CircleShape).background(if (about.on) palette.raised else Color.Transparent).padding(horizontal = 12.dp),
                        Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        val color = if (about.on) palette.text else palette.quiet
                        SignView(if (about.on) "doc.text.fill" else "doc.text", size = 17.dp, color = color); Words(about.title, style = Type.sub, color = color, lines = 1)
                    } }
                } }
                DictateButton(shell, dictation, draft, model.writable && !model.sending, typed = typed)
                SendButton(!draft.empty && model.writable, model.sending) { dictation.stop(); if (draft.send()) store.act(Part.ask, "send", draft.text, rev[0]) }
            }
        }
    }
}

/** Rows that belong together, inside a sheet. */
@Composable
fun Group(store: Store, part: Part, rows: List<RowModel>) {
    if (rows.isEmpty()) return
    Column(Modifier.clip(RoundedCornerShape(18.dp)).background(palette.well)) {
        rows.forEachIndexed { index, row ->
            if (index > 0) Box(Modifier.padding(start = if (row.lead != null) 54.dp else 14.dp, end = 14.dp).fillMaxWidth().heightIn(min = 0.7.dp).background(palette.line))
            // Only to read: no button.
            RowLine(row, (if (row.plain == true) Modifier.semantics(mergeDescendants = true) {} else Modifier.press { store.tap(part, row) }).heightIn(min = 50.dp).padding(horizontal = 14.dp, vertical = 8.dp))
        }
    }
}

/** What "/" and "@" offer above a field. All of them together are as low as they are, and where there is little room (large
 *  text, the phone on its side) they give way to the field and scroll. */
@Composable
fun SuggestRows(store: Store, part: Part, rows: List<RowModel>, modifier: Modifier = Modifier) {
    if (rows.isEmpty()) return
    Box(modifier.semantics { testTag = part.name + "-suggestions" }.heightIn(max = 260.dp).clip(RoundedCornerShape(18.dp)).verticalScroll(rememberScrollState())) { Group(store, part, rows) }
}

@Composable
fun SheetHead(title: String, trailing: @Composable () -> Unit = {}, back: Boolean = false, enabled: Boolean = true, close: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back) SignButton("chevron.backward", "Back", Modifier.semantics { testTag = "form-back" }, enabled = enabled, act = close) else SignButton("xmark", "Close", enabled = enabled, act = close)
        Words(title, Modifier.weight(1f).padding(horizontal = 6.dp).semantics { heading() }, Type.strong, lines = 1, align = TextAlign.Start)
        trailing()
    }
}
