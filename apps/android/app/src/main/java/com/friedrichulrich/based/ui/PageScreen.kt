// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class)
package com.friedrichulrich.based.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.res.Configuration
import android.view.ContextThemeWrapper
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import androidx.emoji2.emojipicker.EmojiPickerView
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.R
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.PageModel
import com.friedrichulrich.based.model.PageSuggestion
import com.friedrichulrich.based.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val BarTall = 48.dp

/** What stands above the keyboard in place of the suggestions. */
private enum class Panel { None, Turn, Color, More }

/**
 * A page with text: title, for a row its properties, the text in one field of Android, and below it what belongs to it. All
 * of it scrolls as one column, so the field is as tall as its text (PageField.kt).
 */
@Composable
fun PageScreen(shell: Shell, page: String) {
    val store = shell.store
    val doc = remember(page) { store.doc(page) }
    val model = doc.model
    val name = "page:$page"
    val open = shell.screen == name
    val scroll = rememberScrollState()
    var titleEnd by remember(page) { mutableIntStateOf(200) }
    val scope = rememberCoroutineScope()
    val colors = palette
    val density = LocalDensity.current
    val room = LocalRoom.current
    val ink = remember(colors, density) { PageInk(colors, density.density, density.fontScale) }
    val reach = remember(page) { BringIntoViewRequester() }
    val titleFocus = remember(page) { FocusRequester() }
    var panel by remember(page) { mutableStateOf(Panel.None) }
    var asked by remember(page) { mutableStateOf<Asked?>(null) }
    var linking by remember(page) { mutableStateOf<PageField.Piece?>(null) }
    var finding by remember(page) { mutableStateOf(false) }
    val follow = remember(store, page) { { link: String ->
        if (link.startsWith("based:")) store.act(Part.page, "open", link, seat = page) else MainActivity.visit(shell.context, link.toUri())
    } }

    BoxWithConstraints(Modifier.fillMaxSize().background(colors.paper).semantics { testTag = "screen-page" }) {
        val margin = maxOf(20.dp, (maxWidth - 700.dp) / 2)
        val field = remember(doc, ink) { PageField(shell.context, store, doc, scope, ink, with(density) { margin.roundToPx() }) }
        DisposableEffect(field) { onDispose { field.close() } }
        // What stands between the lines (PageThings.kt, PageTable.kt).
        val tables = remember(field) { PageTables(shell, doc, field) }
        DisposableEffect(tables) { onDispose { tables.close() } }
        // Other colours make another field. What is chosen, loaded or played at that moment goes on.
        val things = remember(doc) { PageThings(shell, doc, field, tables) }
        SideEffect { things.field = field; things.tables = tables }
        val focuses = LocalFocusManager.current
        var textTop by remember(page) { mutableIntStateOf(0) }
        val (screen, high) = with(density) { maxWidth.roundToPx() to maxHeight.roundToPx() }
        val above = with(density) { (room.top + 12.dp).toPx() }
        val under = with(density) { 16.dp.toPx() }
        val side = with(density) { margin.roundToPx() }
        // Before its words are there, and while it slides past, nobody would take what is written on it.
        val still = model?.readOnly == true || !open || !field.fed
        SideEffect {
            if (field.paddingLeft != side) field.setPadding(side, 0, side, 0)
            field.follow = follow
            field.enlarge = { things.act(it, "tap") }
            tables.release = { focuses.clearFocus(true) }
            field.readOnly = still
            field.up = { titleFocus.requestFocus() }
            // The bar covers the top of the column, so the line needs that much air above it.
            field.moved = { place -> scope.launch { reach.bringIntoView(Rect(0f, place.top - above, 1f, place.bottom + under)) } }
        }
        val keys = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
        val writing = field.writing && open
        val cell = tables.at != null && open
        // With a list or a menu open the bar is higher. The line one writes in stays above all of it.
        var bar by remember(page) { mutableIntStateOf(0) }
        val foot = when { finding -> maxOf(keys, room.bottom) + BarTall + 8.dp; writing || cell -> maxOf(keys, room.bottom) + maxOf(BarTall, with(density) { bar.toDp() }) + 8.dp; else -> keys }
        val most = (maxHeight - maxOf(keys, room.bottom) - room.top - BarTall - 64.dp).coerceIn(48.dp, 260.dp)
        // The keyboard has just taken half of the screen: once it stands, the line one writes in must still be seen.
        LaunchedEffect(foot, writing) { if (writing) { delay(60); field.reveal() } }
        LaunchedEffect(writing) { if (!writing) panel = Panel.None }
        // The back gesture puts the keyboard away, and with it the writing.
        var typed by remember(field) { mutableStateOf(false) }
        LaunchedEffect(keys > 0.dp, writing || cell) { if (keys > 0.dp && (writing || cell)) typed = true else if (typed && keys == 0.dp) { typed = false; if (writing) field.clearFocus() else if (cell) tables.end() } else if (!writing && !cell) typed = false }
        LaunchedEffect(model?.readOnly == true || !open) { if (tables.at != null) tables.end() }

        val focus = model?.focus
        LaunchedEffect(focus, open, field, field.fed) {
            // Before the words have come nothing can be written behind them.
            if (!open || focus == null || focus.rev == doc.focused || focus.at != "title" && !field.fed) return@LaunchedEffect
            // The screen is still sliding in.
            delay(360)
            doc.focused = focus.rev
            // A finger was faster.
            if (field.writing || tables.at != null) return@LaunchedEffect
            if (focus.at == "title") titleFocus.requestFocus() else field.go("end")
        }
        SideEffect {
            things.roll = { place, always ->
                val from = textTop + place.first
                // Between the bar above and what lies below. What can be seen already stays where it is, unless somebody asked for it.
                if (always || from - scroll.value < above || textTop + place.last - scroll.value > high - under) scroll.animateScrollTo((from - above).toInt().coerceAtLeast(0))
            }
        }
        val find = model?.find
        LaunchedEffect(find, open) { if (open && find != null && find != doc.found) { doc.found = find; finding = true } }

        Column(Modifier.fillMaxSize().padding(bottom = foot).verticalScroll(scroll)) {
            if (model != null) PageHead(shell, doc, model, open && model.readOnly != true, { field.fed && !field.readOnly }, titleFocus, margin, { titleEnd = it - with(density) { room.top.roundToPx() } }) { rest -> field.enter(); field.setSelection(0); field.edit("op" to "start", "text" to rest) }
            model?.notes?.takeIf { it.isNotEmpty() }?.let { PageNotes(shell, page, it, Modifier.padding(horizontal = margin).padding(bottom = 16.dp)) }
            doc.fields?.let { fields -> if (fields.fields.isNotEmpty() || fields.failed != null) FieldsView(shell, doc, fields, Modifier.padding(horizontal = margin).padding(bottom = 16.dp), follow) { asked = it } }
            Box(Modifier.onPlaced { textTop = it.positionInParent().y.toInt() }) {
                key(field) { AndroidView({ field }, Modifier.fillMaxWidth().bringIntoViewRequester(reach)) }
                if (model?.stuck == true && !field.fed) Row(Modifier.padding(horizontal = margin), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Words("This page could not be loaded.", Modifier.weight(1f, false), Type.sub, colors.quiet)
                    TextButton("Try again", color = colors.accent) { store.act(Part.page, "again", seat = page) }
                }
                if (field.blank && model?.readOnly != true) Words("Write something…", Modifier.padding(start = margin, top = 3.dp), color = colors.quiet)
                key(field) { ThingsLayer(shell, things, tables, field, doc, scroll, screen, high) { textTop } }
                key(field) { PeersLayer(field, doc) }
            }
            PageBelow(shell, doc, model, Modifier.padding(horizontal = margin), follow) { asked = it }
            // The rest of the page belongs to the text: a tap below the last line goes on writing.
            Box(Modifier.fillMaxWidth().height(room.bottom + if (writing || cell || doc.talk != null) 24.dp else 160.dp).clickable(null, null, !still && doc.talk == null) { field.go("end") })
        }

        if (writing && !finding) Column(Modifier.align(Alignment.BottomCenter).padding(bottom = maxOf(keys, room.bottom) + 4.dp).padding(horizontal = 8.dp).onSizeChanged { bar = it.height }) {
            val close = { panel = Panel.None }
            when {
                doc.suggest.isNotEmpty() -> Suggestions(shell, doc.suggest, minOf(most, 216.dp)) { field.edit("op" to "pick", "id" to it) }
                panel == Panel.Turn -> TurnPanel(shell, field.kind, most) { field.here("turn", "type" to it); close() }
                panel == Panel.Color -> ColorPanel(shell, most) { field.color(it); close() }
                panel == Panel.More -> Plate { Row(Modifier.padding(6.dp)) {
                    PanelLine("Duplicate", "plus.square.on.square", Modifier.weight(1f)) { shell.haptics.play(Haptics.Kind.Soft); field.here("duplicate"); close() }
                    PanelLine("Delete block", "trash", Modifier.weight(1f), palette.danger) { shell.haptics.play(Haptics.Kind.Medium); field.here("delete"); close() }
                } }
            }
            WriteBar(shell, field, panel, { panel = if (panel == it) Panel.None else it }) { linking = field.linked(); if (linking == null) shell.haptics.play(Haptics.Kind.Warning) }
        }
        if (cell && !finding) TableBar(shell, tables, doc, Modifier.align(Alignment.BottomCenter).padding(bottom = maxOf(keys, room.bottom) + 4.dp).onSizeChanged { bar = it.height })
        ThingsHost(shell, things, field, open)
        if (finding) FindBar(field, Modifier.align(Alignment.BottomCenter).padding(bottom = maxOf(keys, room.bottom) + 4.dp).padding(horizontal = 8.dp)) { finding = false; field.look("") }
        linking?.let { on -> LinkAsk(shell, on.link, { linking = null; field.enter() }, { store.ask(Part.page, "link", it, seat = page).text }) { address -> field.link(on, address).also { if (it) linking = null } } }
    }
    if (open) doc.unsaved?.let { words -> Unsaved(shell, words, doc::letGo) }
    asked?.let { RowSheet(shell, doc, it) { asked = null } }
    // The bar names the page once its title has gone under it.
    Follow(shell, name, scroll) { titleEnd }
}

// Above the text

/** Cover, icon, title and the quiet line below it. */
@Composable
private fun PageHead(shell: Shell, doc: PageDoc, model: PageModel, editable: Boolean, ready: () -> Boolean, focus: FocusRequester, margin: Dp, ends: (Int) -> Unit, left: (String) -> Unit) {
    val store = shell.store
    val room = LocalRoom.current
    var title by remember(doc) { mutableStateOf((doc.names.last ?: model.title).let { TextFieldValue(it, TextRange(it.length)) }) }
    var writing by remember { mutableStateOf(false) }
    // Who is writing sees what they write; the answers come later than the next key.
    /** The one the workspace said last. */
    var heard by remember(doc) { mutableStateOf(model.title) }
    LaunchedEffect(model.title, writing) {
        val settled = if (heard != model.title) doc.names.heard(model.title) else doc.names.last == null
        heard = model.title
        // Somebody else may have renamed the page meanwhile. Who only looked in here sees that now.
        if (!writing && title.text != model.title && !doc.names.failed && (settled || title.text.isEmpty())) { title = TextFieldValue(model.title, TextRange(model.title.length)) }
    }
    fun wrote() {
        val words = title.text
        val turn = doc.names.say(words)
        shell.scope.launch { doc.names.answer(turn, store.ask(Part.page, "title", words, seat = doc.id).text == "true") }
    }
    var choosing by remember { mutableStateOf(false) }
    // With keys pressed in a sheet, Android looks for a place for them on the page below: it must not be the title.
    val window = LocalWindowInfo.current
    val cover = pictureOf(shell, model.cover)
    val sign = pictureOf(shell, model.iconImage)
    val has = model.icon != null || model.iconImage != null
    if (model.cover != null) Box(Modifier.fillMaxWidth().height(room.top + 124.dp).background(palette.well).clipToBounds()) { cover?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
    else Spacer(Modifier.height(room.top + 8.dp))
    Column(Modifier.padding(horizontal = margin).then(if (model.cover != null) Modifier.padding(top = if (has) 0.dp else 16.dp) else Modifier)) {
        if (has) MenuBox({ listOf(Entry("Change icon", "face.smiling") { choosing = true }, Entry("Remove icon", "trash", danger = true) { store.act(Part.page, "icon", "", seat = doc.id) }) }, Modifier.offset(y = if (model.cover != null) (-36).dp else 0.dp)) { open ->
            Box(Modifier.size(72.dp).clickable(null, null, editable, "Change icon", Role.Button, open).semantics { contentDescription = "Page icon"; testTag = "page-icon" }, Alignment.CenterStart) {
                if (sign != null) Image(sign, null, Modifier.size(64.dp).clip(RoundedCornerShape(12.dp))) else model.icon?.let { Words(it, style = Type.huge.copy(fontSize = 50.sp, lineHeight = 64.sp), lines = 1) }
            }
        } else if (editable && writing) Row(Modifier.press { choosing = true }.heightIn(min = Finger).semantics { testTag = "page-icon" }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { SignView("face.smiling", size = 18.dp, color = palette.quiet); Words("Add icon", style = Type.sub, color = palette.quiet) }
        val quiet = palette.quiet
        // Return leaves the title: what stood behind the caret goes on in the text.
        fun leave() {
            // Until the text below can take what goes there, the title stays whole.
            if (!ready()) return
            val at = title.selection.min
            val rest = title.text.substring(title.selection.max)
            title = TextFieldValue(title.text.substring(0, at), TextRange(at))
            wrote()
            left(rest)
        }
        BasicTextField(title, { next ->
            val old = title.text
            val picked = title.selection
            if (next.text.length == old.length - picked.length + 1 && next.text.getOrNull(picked.min) == '\n') { leave(); return@BasicTextField }
            // Pasted lines become one title.
            title = oneLine(next)
            if (title.text != old) wrote()
        }, Modifier.fillMaxWidth().focusRequester(focus).focusProperties { canFocus = writing || window.isWindowFocused }.onFocusChanged { writing = it.isFocused }.onGloballyPositioned { ends((it.positionInParent().y + (it.parentLayoutCoordinates?.positionInParent()?.y ?: 0f)).toInt() + it.size.height) }.semantics { contentDescription = "Title"; testTag = "page-title" },
            editable, textStyle = TitleType.copy(color = palette.text), cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next), keyboardActions = KeyboardActions { leave() },
            decorationBox = { inner -> Box { if (title.text.isEmpty()) Words("Untitled", style = TitleType, color = quiet); inner() } })
        if (doc.names.failed) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Words("This title was not saved.", Modifier.weight(1f, false).semantics { liveRegion = LiveRegionMode.Polite }, Type.sub, palette.quiet)
            TextButton("Try again", color = palette.accent) { wrote() }
        }
        model.detail?.takeIf { it.isNotEmpty() }?.let { Words(it, Modifier.padding(top = 4.dp), Type.sub, palette.quiet, 1) }
        Spacer(Modifier.height(14.dp))
    }
    if (choosing) Choose("Icon", { choosing = false }) {
        val dark = palette.dark
        AndroidView({ context ->
            // The picker takes its colours from the look of the phone. Based may be set to another one.
            val look = ContextThemeWrapper(context, R.style.Based).apply { applyOverrideConfiguration(Configuration().apply { uiMode = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO }) }
            EmojiPickerView(look).apply { emojiGridColumns = 8; setOnEmojiPickedListener { choosing = false; shell.haptics.play(Haptics.Kind.Selection); store.act(Part.page, "icon", it.emoji, seat = doc.id) } }
        }, Modifier.fillMaxWidth().height(380.dp).padding(horizontal = 8.dp))
    }
}
private val TitleType = Type.huge

@Composable
internal fun pictureOf(shell: Shell, source: String?): ImageBitmap? = key(source) { produceState(source?.let(::heldPicture), source) {
    if (source == null) return@produceState
    value = picture(shell.store, Part.page, source)
    // Without a network it may come a little later. Not for ever: an address can also be wrong.
    repeat(5) { if (value == null) { delay(30_000); value = picture(shell.store, Part.page, source) } }
}.value }

// Above the keyboard

/** A surface of its own over the text. */
@Composable
internal fun Plate(content: @Composable () -> Unit) =
    Box(Modifier.fillMaxWidth().padding(bottom = 8.dp).shadow(10.dp, PlateShape, ambientColor = Color.Black.copy(alpha = 0.3f), spotColor = Color.Black.copy(alpha = 0.3f)).background(palette.panel, PlateShape).border(1.dp, palette.raised, PlateShape).clip(PlateShape)) { content() }
private val PlateShape = RoundedCornerShape(18.dp)

/** What "/" and "@" offer. */
@Composable
private fun Suggestions(shell: Shell, rows: List<PageSuggestion>, most: Dp, pick: (String) -> Unit) = Plate {
    Column(Modifier.heightIn(max = most).verticalScroll(rememberScrollState())) {
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth().press { shell.haptics.play(Haptics.Kind.Soft); pick(row.id) }.heightIn(min = 48.dp).padding(horizontal = 12.dp).semantics { testTag = "page-suggestion" }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                LeadView(row.lead)
                Words(row.title, Modifier.weight(1f, false), lines = 1)
                row.detail?.let { Words(it, style = Type.sub, color = palette.quiet, lines = 1) }
            }
        }
    }
}

@Composable
internal fun PanelLine(label: String, symbol: String?, modifier: Modifier, color: Color = palette.text, on: Boolean = false, swatch: Pair<Color, Color>? = null, act: () -> Unit) =
    Row(modifier.clip(RoundedCornerShape(12.dp)).background(if (on) palette.well else Color.Transparent).press(act = act).heightIn(min = Finger).padding(horizontal = 10.dp).semantics { selected = on }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        if (swatch != null) SwatchView(swatch) else if (symbol == null) Spacer(Modifier.size(20.dp)) else SignView(symbol, size = 20.dp, color = if (color == palette.text) palette.quiet else color)
        Words(label, style = Type.sub.medium(), color = color, lines = 1)
    }

private val Kinds = listOf(
    Triple("text", "Text", "textformat") to "text", Triple("todo", "To-do", "checklist") to "todo", Triple("heading1", "Heading 1", "textformat.size") to "h1", Triple("bulletedList", "Bulleted list", "list.bullet") to "bullet",
    Triple("heading2", "Heading 2", "textformat.size") to "h2", Triple("numberedList", "Numbered list", "list.number") to "number", Triple("heading3", "Heading 3", "textformat.size") to "h3", Triple("toggle", "Toggle", "chevron.right.circle") to "toggle",
    Triple("quote", "Quote", "text.quote") to "quote", Triple("callout", "Callout", "exclamationmark.bubble") to "callout", Triple("code", "Code", "chevron.left.forwardslash.chevron.right") to "code",
)

/** What a line can become, in two columns. The keyboard stays, so the line stays in sight. */
@Composable
private fun TurnPanel(shell: Shell, kind: String, most: Dp, turn: (String) -> Unit) = Plate {
    Column(Modifier.heightIn(max = most).verticalScroll(rememberScrollState()).padding(6.dp).semantics { testTag = "page-turn" }) {
        // In half the width "Heading 1" loses its number with larger text.
        val beside = if (LocalDensity.current.fontScale > 1.2f) 1 else 2
        Kinds.chunked(beside).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                pair.forEach { (it, own) -> PanelLine(it.second, it.third, Modifier.weight(1f), on = own == kind) { shell.haptics.play(Haptics.Kind.Selection); turn(it.first) } }
                if (pair.size < beside) Spacer(Modifier.weight(1f))
            }
        }
    }
}

internal val Colors = listOf("gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red")

@Composable
private fun ColorPanel(shell: Shell, most: Dp, choose: (String) -> Unit) = Plate {
    val say = { name: String -> shell.haptics.play(Haptics.Kind.Selection); choose(name) }
    Column(Modifier.heightIn(max = most).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) { Words("Text", Modifier.weight(1f), Type.foot.semi(), palette.quiet); TextButton("Default", style = Type.sub.medium()) { say("") } }
        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp)) { Colors.forEach { name -> Swatch(name, "text", { say(name) }) { Words("A", style = Type.strong, color = palette.inks[name] ?: palette.text) } } }
        Words("Background", style = Type.foot.semi(), color = palette.quiet)
        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp)) { Colors.forEach { name -> Swatch(name, "background", { say(name + PageInk.GROUND) }) { Box(Modifier.size(30.dp).background(palette.grounds[name] ?: palette.well, RoundedCornerShape(9.dp)).border(1.dp, palette.raised, RoundedCornerShape(9.dp))) } } }
    }
}
@Composable
private fun Swatch(name: String, what: String, act: () -> Unit, content: @Composable () -> Unit) = Box(Modifier.press(act = act).size(Finger).semantics { contentDescription = name.replaceFirstChar(Char::uppercase) + " " + what }, Alignment.Center) { content() }

/** What can be done with the text at the caret. It slides, the way out stays at its end. */
@Composable
private fun WriteBar(shell: Shell, field: PageField, panel: Panel, show: (Panel) -> Unit, link: () -> Unit) {
    val marks = field.marksOn
    Row(Modifier.fillMaxWidth().height(BarTall).floats().semantics { testTag = "page-bar" }, verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()).padding(start = 6.dp)) {
            @Composable fun tool(symbol: String, label: String, on: Boolean = false, act: () -> Unit) =
                Box(Modifier.size(48.dp, BarTall).clickable(role = Role.Button) { shell.haptics.play(Haptics.Kind.Soft); act() }.semantics { contentDescription = label; testTag = "page-$label"; selected = on }, Alignment.Center) {
                    Box(Modifier.size(38.dp, 36.dp).background(if (on) palette.raised else Color.Transparent, RoundedCornerShape(11.dp)), Alignment.Center) { SignView(symbol, size = 21.dp) }
                }
            tool("plus", "Insert") { show(Panel.None); field.sign("/") }
            tool("textformat.size", "Turn into", panel == Panel.Turn) { show(Panel.Turn) }
            tool("checklist", "To-do", field.kind == "todo") { field.here("turn", "type" to if (field.kind == "todo") "text" else "todo") }
            tool("bold", "Bold", 'b' in marks) { field.format("b") }
            tool("italic", "Italic", 'i' in marks) { field.format("i") }
            tool("underline", "Underline", 'u' in marks) { field.format("u") }
            tool("strikethrough", "Strikethrough", 's' in marks) { field.format("s") }
            tool("chevron.left.forwardslash.chevron.right", "Code", 'c' in marks) { field.format("c") }
            tool("link", "Link", act = link)
            tool("paintpalette", "Color", panel == Panel.Color) { show(Panel.Color) }
            tool("decrease.indent", "Outdent") { field.here("outdent") }
            tool("increase.indent", "Indent") { field.here("indent") }
            tool("arrow.up", "Move up") { field.here("up") }
            tool("arrow.down", "Move down") { field.here("down") }
            tool("at", "Mention") { show(Panel.None); field.sign("@") }
            tool("arrow.uturn.backward", "Undo") { field.edit("op" to "undo") }
            tool("arrow.uturn.forward", "Redo") { field.edit("op" to "redo") }
            tool("ellipsis", "More", panel == Panel.More) { show(Panel.More) }
        }
        Box(Modifier.padding(vertical = 12.dp).size(1.dp, 24.dp).background(palette.raised))
        SignButton("keyboard.chevron.compact.down", "Hide keyboard", Modifier.padding(horizontal = 4.dp), 22.dp) { shell.haptics.play(Haptics.Kind.Soft); field.leave() }
    }
}

/** Search in this page: what was found stands out in the text, the arrows lead from one to the next. */
@Composable
private fun FindBar(field: PageField, modifier: Modifier, close: () -> Unit) {
    var words by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    // Other colours make another field, which has not looked for anything yet.
    LaunchedEffect(field) { if (words.isNotEmpty()) field.look(words) }
    val quiet = palette.quiet
    Row(modifier.fillMaxWidth().height(BarTall).floats().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        BasicTextField(words, { words = it; field.look(it) }, Modifier.weight(1f).focusRequester(focus).semantics { testTag = "page-find" }, singleLine = true, textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions { field.go(field.hit + 1) }, decorationBox = { inner -> Box { if (words.isEmpty()) Words("Find in page", color = quiet, lines = 1); inner() } })
        if (words.isNotEmpty()) Words(if (field.hits.isEmpty()) "None" else "${field.hit + 1} of ${field.hits.size}", Modifier.padding(horizontal = 6.dp), Type.sub.digits(), quiet, 1)
        SignButton("chevron.up", "Previous", size = 20.dp, enabled = field.hits.isNotEmpty()) { field.go(field.hit - 1) }
        SignButton("chevron.down", "Next", size = 20.dp, enabled = field.hits.isNotEmpty()) { field.go(field.hit + 1) }
        SignButton("xmark", "Close search", size = 20.dp, act = close)
    }
}

@Composable
private fun LinkAsk(shell: Shell, old: String, close: () -> Unit, whole: suspend (String) -> String?, set: (String) -> Boolean) {
    var address by remember { mutableStateOf(TextFieldValue(old, TextRange(0, old.length))) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val quiet = palette.quiet
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf(false) }
    var wrong by remember { mutableStateOf<String?>(null) }
    fun put(link: String) { if (!set(link)) wrong = "This text has changed. Close this and select it again." }
    fun go() {
        val typed = address.text.trim()
        if (asking) return
        if (typed == old) { close(); return }
        if (typed.isEmpty()) { put(""); return }
        asking = true
        // The workspace knows what is meant: "example.org:8080" has a port, "ann@example.org" is a mail. Without an answer what was typed stays.
        scope.launch { val link = whole(typed); asking = false; if (address.text.trim() != typed) return@launch /* Written on meanwhile: this is not the one any more. */; if (link != null) put(link) else { shell.haptics.play(Haptics.Kind.Warning); wrong = "Enter a web address or an email address." } }
    }
    AlertDialog(close, { TextButton("Done", color = palette.accent, style = Type.body.semi()) { go() } }, title = { Words("Link", style = Type.strong) }, containerColor = palette.panel,
        dismissButton = { Row { if (old.isNotEmpty()) TextButton("Remove link", color = palette.danger) { put("") }; TextButton("Cancel", act = close) } },
        text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            BasicTextField(address, { if (it.text != address.text) wrong = null; address = it }, Modifier.fillMaxWidth().background(palette.well, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 13.dp).focusRequester(focus).semantics { testTag = "page-link" }, singleLine = true, textStyle = Type.body.copy(color = palette.text),
                cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { go() },
                decorationBox = { inner -> Box { if (address.text.isEmpty()) Words("https://", color = quiet, lines = 1); inner() } })
            wrong?.let { Words(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Type.sub, quiet) }
        } })
}

/** Text the page did not take: it was locked, or changed elsewhere at the same time. Only a button lets go of it. */
@Composable
private fun Unsaved(shell: Shell, words: String, done: () -> Unit) = AlertDialog({}, { TextButton("Copy", color = palette.accent, style = Type.body.semi()) {
    // Android refuses what is too long for it. Then it stays here.
    if (runCatching { shell.context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Based", words)) }.isSuccess) { shell.haptics.play(Haptics.Kind.Success); done() } else shell.haptics.play(Haptics.Kind.Error)
} }, title = { Words("This text was not saved", style = Type.strong) }, containerColor = palette.panel,
    dismissButton = { TextButton("Discard", color = palette.danger, act = done) },
    text = { Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()).semantics { testTag = "page-unsaved" }, Arrangement.spacedBy(8.dp)) { Words("The page was locked or changed in the same place.", style = Type.sub, color = palette.quiet); Words(words) } })

/** Pasted lines become one title. What stands behind them moves along, also the caret and the word the keyboard is writing. */
internal fun oneLine(value: TextFieldValue): TextFieldValue {
    if ('\n' !in value.text) return value
    val breaks = Breaks.findAll(value.text).map { it.range }.toList()
    fun move(at: Int) = breaks.fold(at) { to, gap -> if (at > gap.last) to - (gap.last - gap.first) else if (at > gap.first) to - (at - gap.first - 1) else to }
    fun move(at: TextRange) = TextRange(move(at.start), move(at.end))
    return TextFieldValue(value.text.replace(Breaks, " "), move(value.selection), value.composition?.let(::move))
}
private val Breaks = Regex("\\s*\\n\\s*")
