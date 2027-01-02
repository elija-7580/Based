// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.BitmapFactory
import android.text.SpannableString
import android.text.style.URLSpan
import android.text.util.Linkify
import android.util.Base64
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.ConnectedModel
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.MailFile
import com.friedrichulrich.based.model.Press
import com.friedrichulrich.based.model.ThreadModel
import com.friedrichulrich.based.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private val Inner = RoundedCornerShape(14.dp)

/** The messages one below the other, each a card. Older ones are folded; answering floats at the bottom. */
@Composable
fun ThreadScreen(shell: Shell, page: String) {
    val store = shell.store
    val model = store.threads[page]
    val roll = rememberScrollState()
    /** Where the title ends, which may take several lines. */
    var ends by remember { mutableIntStateOf(0) }
    val edge = with(LocalDensity.current) { 44.dp.roundToPx() }
    Follow(shell, "thread:$page", roll) { if (ends > 0) ends else edge }
    /** An address writes, everything else leaves the app. Links of Based in a mail come from outside and do nothing. */
    val follow = remember(store, page) { { url: String ->
        // Whole, because a subject, copies and a text may stand in it too. The workspace reads it.
        if (url.startsWith("mailto:", true)) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.thread, "write", url, seat = page) }
        else if (leaves(url)) MainActivity.visit(shell.context, url.toUri())
        Unit
    } }
    val room = LocalRoom.current
    // A long conversation opens where it goes on, not where it began months ago.
    var reached by rememberSaveable { mutableStateOf(false) }
    var goal by remember { mutableIntStateOf(0) }
    val first = model?.messages?.firstOrNull { it.open }?.id?.takeIf { id -> model.messages.size > 5 && id != model.messages[0].id }
    LaunchedEffect(model?.messages?.isNotEmpty()) {
        if (reached || model?.messages.isNullOrEmpty()) return@LaunchedEffect
        delay(120)
        // A slow phone has not laid it out yet. Whoever scrolls in the meantime is not pulled away.
        if (first != null) withTimeoutOrNull(3000) { snapshotFlow { goal }.first { it > 0 } }?.let { if (roll.value == 0) roll.scrollTo(it) }
        reached = true
    }
    CompositionLocalProvider(LocalOpen provides follow) {
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().semantics { testTag = "screen-thread" }.verticalScroll(roll).padding(start = 16.dp, end = 16.dp, top = room.top + 4.dp, bottom = room.bottom + 80.dp), Arrangement.spacedBy(12.dp)) {
                if (model == null) { Box(Modifier.fillMaxWidth().padding(top = 48.dp), Alignment.Center) { Ring() }; return@Column }
                SelectionContainer { Words(model.title, Modifier.padding(horizontal = 4.dp).onSizeChanged { ends = it.height }.semantics { heading() }, Type.head) }
                model.notes.forEach { note -> NoteCard(store, note, Modifier.card().padding(16.dp)) { store.act(Part.thread, "note", "", note.id, it.id, seat = model.page) } }
                if (model.error != null) EmptyScreen(shell, Empty("This mail could not be loaded", model.error, "exclamationmark.triangle", "Try again"), "envelope") { store.act(Part.thread, "retry", seat = model.page) }
                else if (model.loading == true) Box(Modifier.fillMaxWidth().padding(top = 48.dp), Alignment.Center) { Ring() }
                val above = with(LocalDensity.current) { (room.top + 4.dp).roundToPx() }
                model.messages.forEach { message ->
                    key(message.id) { Box(if (message.id == first) Modifier.onGloballyPositioned { goal = it.positionInParent().y.toInt() - above } else Modifier) { MessageCard(shell, model.page, message) } }
                }
                model.links?.let { store.links[it] }?.let { ThreadLinks(store, it) }
            }
            if (model != null && model.buttons.isNotEmpty()) Answers(store, model.page, model.buttons, Modifier.align(Alignment.BottomCenter).padding(bottom = lift(room.bottom)))
        }
    }
}

@Composable
private fun Answers(store: Store, page: String, buttons: List<Press>, modifier: Modifier) {
    Row(modifier.fillMaxWidth().padding(horizontal = 16.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        buttons.forEachIndexed { index, button ->
            if (index == 1) Fill()
            val front = (if (button.primary == true) Color.White else palette.text).copy(alpha = if (button.disabled == true) 0.4f else 1f)
            // The first says what it does, the others are the signs known from every mail app.
            val named = index == 0 || button.symbol == null
            Row(Modifier.floats().then(if (button.primary == true) Modifier.background(palette.action, CircleShape) else Modifier).clickable(button.disabled != true) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.thread, "press", button.id, seat = page) }
                .semantics { contentDescription = button.label; testTag = "thread-" + button.id }.height(50.dp).padding(horizontal = if (named) 20.dp else 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                button.symbol?.let { SignView(it, color = front) }
                if (named) Words(button.label, style = Type.body.semi(), color = front, lines = 1)
            }
        }
    }
}

/** One message: who, when, to whom, then what was written, with its files. */
@Composable
private fun MessageCard(shell: Shell, page: String, message: ThreadModel.Message) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val open = LocalOpen.current
    var details by rememberSaveable { mutableStateOf(false) }
    var quote by rememberSaveable { mutableStateOf(false) }
    /** The file on its way. */
    var fetching by remember { mutableStateOf<String?>(null) }
    fun fetch(file: String) {
        if (fetching != null) return
        store.haptics.play(Haptics.Kind.Soft)
        fetching = file
        scope.launch {
            // Without an end to it, a download that hangs would keep every other file of this message shut.
            val said = withTimeoutOrNull(180_000) { store.ask(Part.thread, "file", message.id, file, true) }
            val name = said.errand("name")
            val data = said.errand("data")
            // The sender chose the name. `keep` leaves only its last part, and never a hidden one.
            val made = if (name == null || data == null) null else withContext(Dispatchers.IO) { runCatching { MainActivity.keep(shell.context, name, Base64.decode(data, Base64.DEFAULT)) }.getOrNull() }
            fetching = null
            // By the time it was there another screen stood in place of this conversation. Then nothing opens.
            if (said.errand("left") == "true") return@launch
            if (made == null || !MainActivity.send(shell.context, made, null, true)) store.haptics.play(Haptics.Kind.Error)
        }
    }
    Column(Modifier.fillMaxWidth().card().animateContentSize()) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp), Arrangement.spacedBy(12.dp)) {
            Box(Modifier.padding(top = 14.dp)) { LetterMark(message.letter) }
            Column(Modifier.weight(1f)) {
                Column(Modifier.press { store.haptics.play(Haptics.Kind.Selection); store.act(Part.thread, "toggle", message.id) }.fillMaxWidth().heightIn(min = Finger).padding(top = 14.dp, end = if (message.open) 0.dp else 12.dp, bottom = if (message.open) 2.dp else 12.dp)
                    .semantics { stateDescription = if (message.open) "Expanded" else "Collapsed"; testTag = "message-head" }, Arrangement.spacedBy(2.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Words(if (message.who == "me") "Me" else message.who, Modifier.weight(1f), Type.body.semi(), lines = 1)
                        Words(message.time, style = Type.sub.digits(), color = palette.quiet)
                    }
                    if (!message.open) Words(message.snippet, style = Type.sub, color = palette.quiet, lines = 1)
                }
                if (message.open) message.to?.let { to -> Unfold(details, { store.haptics.play(Haptics.Kind.Selection); details = !details }, Modifier.semantics { testTag = "message-details" }) { Words(to, Modifier.weight(1f, false), Type.sub, palette.quiet, 1) } }
            }
            // The whole mail as a file has no id of its own.
            if (message.open && !message.tools.isNullOrEmpty()) MenuBox({ message.tools.map { tool -> Entry(tool.label, tool.symbol ?: "circle") { if (tool.id == "eml") fetch("") else { store.haptics.play(Haptics.Kind.Soft); store.act(Part.thread, "tool", message.id, tool.id) } } } }, Modifier.padding(top = 5.dp)) {
                SignButton("ellipsis", "Message options", Modifier.semantics { testTag = "message-options" }, color = palette.quiet, act = it)
            }
        }
        if (!message.open) return@Column
        if (details) Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp).fillMaxWidth().background(palette.well, Inner).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
            val facts = message.details.orEmpty()
            val large = largeText()
            // The first column is as wide as its longest word, at every size.
            val (measure, style) = rememberTextMeasurer() to Type.sub
            val first = with(LocalDensity.current) { (facts.maxOfOrNull { measure.measure(it.label, style, maxLines = 1).size.width } ?: 0).toDp() } + 1.dp
            SelectionContainer { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { facts.forEach {
                // Beside each other the words would break in the middle.
                if (large) Column { Words(it.label, style = style, color = palette.quiet); Words(it.value, style = style) }
                else Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { Words(it.label, Modifier.width(first), style, palette.quiet, 1); Words(it.value, Modifier.weight(1f), style) }
            } } }
            Row(Modifier.press { store.haptics.play(Haptics.Kind.Soft); store.act(Part.thread, "write", message.address, seat = page) }.heightIn(min = Finger), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { SignView("square.and.pencil", size = 19.dp); Words("Write to ${message.address}", style = Type.sub.medium()) }
        }
        message.notes.orEmpty().forEach { note ->
            NoteCard(store, note, Modifier.padding(horizontal = 12.dp).padding(bottom = 10.dp).background(palette.well, Inner).padding(12.dp)) { button ->
                scope.launch { store.ask(Part.thread, "note", message.id, note.id, button.id).errand("open")?.let(open) }
            }
        }
        message.html?.let { MailWeb(shell, message.id, it, message.paper == true) }
        message.text?.let { text ->
            Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
                Linked(text)
                message.quoted?.let { quoted -> QuoteButton(quote) { store.haptics.play(Haptics.Kind.Selection); quote = !quote }; if (quote) Quoted { Linked(quoted) } }
            }
        }
        if (!message.files.isNullOrEmpty()) Column(Modifier.padding(horizontal = 12.dp).padding(top = if (message.html == null) 0.dp else 12.dp, bottom = 12.dp), Arrangement.spacedBy(8.dp)) {
            message.files.forEach { file -> key(file.id) {
                Column(Modifier.press { fetch(file.id) }.clip(Inner).background(palette.well).semantics { testTag = "message-file" }) {
                    if (file.image == true) MailPicture(store, message.id, file)
                    Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        SignView(file.symbol, color = palette.quiet)
                        Text(file.name, Modifier.weight(1f), style = Type.sub, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.MiddleEllipsis)
                        if (fetching == file.id) Ring() else Words(file.size, style = Type.sub.digits(), color = palette.quiet)
                    }
                }
            } }
        }
    }
}

@Composable
fun QuoteButton(open: Boolean, act: () -> Unit) = Box(Modifier.press(act = act).heightIn(min = Finger).semantics { contentDescription = if (open) "Hide quoted text" else "Show quoted text"; testTag = "message-quote" }, Alignment.Center) {
    Box(Modifier.background(palette.raised, CircleShape).padding(horizontal = 12.dp, vertical = 3.dp)) { SignView("ellipsis", size = 18.dp, color = palette.quiet) }
}

/** Each comes as a whole and is large in memory until it is made smaller: never many at once. */
private val Pictures = Semaphore(2)

/** Whether a picture is held in memory. `top`: where it begins, `room`: how tall the window is. A few windows around count as
 *  near. One further up is still fetched once, so that its height is `known`: it would push away what is being read otherwise. */
internal fun holdsPicture(top: Float, room: Int, known: Boolean) = top < room * 3f && (!known || top > room * -2f)

/** A picture that came with a mail, right where it is attached. */
@Composable
private fun MailPicture(store: Store, message: String, file: MailFile) {
    var missing by remember { mutableStateOf(false) }
    var held by remember { mutableStateOf(false) }
    /** How tall it stood here. It keeps this room while it is not held. */
    var tall by remember { mutableIntStateOf(0) }
    val image by produceState<ImageBitmap?>(null, file.id, held) {
        if (!held) { value = null; return@produceState }
        value = Pictures.withPermit {
            val data = withTimeoutOrNull(60_000) { store.ask(Part.thread, "file", message, file.id) }.errand("data")
            withContext(Dispatchers.Default) { data?.let { small(it, 1400) } }
        }
        missing = value == null
    }
    if (missing) return
    val seen = image
    Box(Modifier.fillMaxWidth().onGloballyPositioned { held = holdsPicture(it.positionInRoot().y, it.findRootCoordinates().size.height, tall > 0) }) {
        if (seen != null) Image(seen, null, Modifier.fillMaxWidth().heightIn(max = 320.dp).onSizeChanged { tall = it.height }, contentScale = ContentScale.Fit)
        else Box(Modifier.fillMaxWidth().height(if (tall > 0) with(LocalDensity.current) { tall.toDp() } else 120.dp), Alignment.Center) { Ring() }
    }
}

/** A picture from Base64, no larger than asked: the longer side is at most twice `most`. */
fun small(data: String, most: Int): ImageBitmap? = runCatching { Base64.decode(data.substringAfter("base64,"), Base64.DEFAULT) }.getOrNull()?.let { small(it, most) }
fun small(bytes: ByteArray, most: Int): ImageBitmap? = runCatching {
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
    var by = 1
    while (maxOf(size.outWidth, size.outHeight) / by > most) by *= 2
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = by })?.asImageBitmap()
}.getOrNull()

/** Plain text with its links, numbers and addresses to tap. */
@Composable
fun Linked(text: String, style: TextStyle = LocalTextStyle.current) {
    val open by rememberUpdatedState(LocalOpen.current)
    val link = palette.accent
    // With another text the old one goes at once, and its links with it.
    val linked by key(text) { produceState(AnnotatedString(text), text, link) {
        value = withContext(Dispatchers.Default) {
            val made = SpannableString(text)
            Linkify.addLinks(made, Linkify.WEB_URLS or Linkify.EMAIL_ADDRESSES or Linkify.PHONE_NUMBERS)
            AnnotatedString.Builder(text).apply {
                for (span in made.getSpans(0, made.length, URLSpan::class.java)) addLink(LinkAnnotation.Clickable(span.url, TextLinkStyles(SpanStyle(link))) { open(span.url) }, made.getSpanStart(span), made.getSpanEnd(span))
            }.toAnnotatedString()
        }
    } }
    SelectionContainer { Text(linked, Modifier.fillMaxWidth(), style = style) }
}

/** What the conversation is linked to: tasks, people, pages. */
@Composable
private fun ThreadLinks(store: Store, model: ConnectedModel) {
    val rows = model.sections.flatMap { it.rows }
    if (rows.isEmpty() && model.tools.isEmpty() && model.note == null) return
    val tools = { model.tools.map { tool -> Entry(tool.label, tool.symbol ?: "link") { store.haptics.play(Haptics.Kind.Soft); store.act(Part.connected, "tool", tool.id, seat = model.page) } } }
    Column(Modifier.fillMaxWidth().card().padding(vertical = 4.dp)) {
        if (rows.isEmpty()) { if (model.tools.isNotEmpty()) MenuBox(tools) { open ->
            Row(Modifier.press(act = open).fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp).semantics { testTag = "thread-connect" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { SignView("link", color = palette.quiet); Words("Connect to a task, a person or a page", style = Type.sub, color = palette.quiet) }
        } } else {
            Row(Modifier.heightIn(min = 48.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Words("Connected", Modifier.weight(1f).semantics { heading() }, Type.body.semi())
                if (model.tools.isNotEmpty()) MenuBox(tools) { SignButton("plus", "Connect", Modifier.semantics { testTag = "thread-connect" }, color = palette.quiet, act = it) }
            }
            rows.forEach { row -> key(row.id) { HoldBox(store, Part.connected, row, seat = model.page) { RowLine(row, Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 6.dp)) } } }
        }
        model.note?.let { note -> Row(Modifier.padding(horizontal = 16.dp).heightIn(min = Finger), verticalAlignment = Alignment.CenterVertically) { Words(note.text, Modifier.weight(1f, false), Type.sub, palette.quiet); note.button?.let { TextButton(it, style = Type.sub.semi()) { store.haptics.play(Haptics.Kind.Light); store.act(Part.connected, "note", seat = model.page) } } } }
    }
}

// A mail with its own look

/** It is as tall as it is long and scrolls with the conversation, never in itself. Nothing in it runs or loads but what the
 *  workspace put into the document (mailDocument in apps/web/src/mail/body.ts). `rev` changes with the document. `paper`: the
 *  mail brings its own colours, so it stands on white in the dark too. */
@Composable
fun MailWeb(shell: Shell, message: String, rev: String, paper: Boolean, part: Part = Part.thread) {
    var html by remember(message) { mutableStateOf<String?>(null) }
    var failed by remember(message) { mutableStateOf(false) }
    var ready by remember(message) { mutableStateOf(false) }
    /** Grows when the process behind the view has died: the view is made anew, but not for a document that always ends it. */
    var life by remember(message) { mutableIntStateOf(0) }
    var held by remember { mutableStateOf<String?>(null) }
    /** What stands here is older than what was asked for. */
    var stale by remember(message) { mutableStateOf(false) }
    var tries by remember(message) { mutableIntStateOf(0) }
    val place = remember(message) { if (part == Part.form) shell.store.form?.seat else null }
    val follow by rememberUpdatedState(LocalOpen.current)
    // Only the last one asked for counts: with another `rev` or another try the one before is no longer waited for.
    LaunchedEffect(message, rev, tries) { val text = shell.store.ask(part, "document", message, seat = place).text; if (text != null) { html = text; failed = false; stale = false } else if (html == null) failed = true else stale = true }
    val again = { shell.haptics.play(Haptics.Kind.Light); life = 0; failed = false; tries++; Unit }
    Column(Modifier.fillMaxWidth()) {
    Box(Modifier.fillMaxWidth().background(if (paper) Color.White else Color.Transparent).heightIn(min = 88.dp), Alignment.Center) {
        val text = html
        if (failed) Untold("This message can’t be shown.", again) else if (!ready) Ring()
        if (text != null) key(life) {
            AndroidView({ context ->
                WebView(context).apply {
                    layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
                    setBackgroundColor(android.graphics.Color.TRANSPARENT)
                    isVerticalScrollBarEnabled = false
                    isHorizontalScrollBarEnabled = false
                    overScrollMode = WebView.OVER_SCROLL_NEVER
                    settings.apply {
                        javaScriptEnabled = false
                        allowFileAccess = false
                        allowContentAccess = false
                        domStorageEnabled = false
                        // Many mails are laid out for a wide window. What does not fit is made smaller as a whole.
                        useWideViewPort = true
                        loadWithOverviewMode = true
                        setSupportZoom(false)
                        cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
                        textZoom = (100 * context.resources.configuration.fontScale).toInt().coerceIn(85, 160)
                    }
                    webViewClient = object : WebViewClient() {
                        /** Only our own document loads. A link leaves the mail, everything else it tries is refused. */
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean { if (request.isForMainFrame && request.hasGesture()) follow(request.url.toString()); return true }
                        override fun onPageFinished(view: WebView, url: String?) { ready = true }
                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { ready = false; if (life < 3) life++ else { html = null; failed = true }; return true }
                    }
                    // Held, a link says where it leads.
                    setOnLongClickListener { val hit = hitTestResult; if (hit.type == WebView.HitTestResult.SRC_ANCHOR_TYPE || hit.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) { held = hit.extra; held != null } else false }
                }
            }, Modifier.fillMaxWidth().heightIn(max = 20_000.dp).alpha(if (ready) 1f else 0f), onRelease = { it.stopLoading(); it.destroy() }) { view ->
                if (view.tag != text) { view.tag = text; view.loadDataWithBaseURL(null, text, "text/html", "utf-8", null) }
            }
        }
        held?.let { url -> EntryMenu(true, listOf(Entry(heading = url), Entry("Open", "arrow.up.forward") { follow(url) }, Entry("Copy link", "doc.on.doc") { copy(shell.context, shell.haptics, url) })) { held = null } }
    }
    if (stale && !failed) Untold("This message could not be updated.", again)
    }
}

@Composable
private fun Untold(words: String, again: () -> Unit) = Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    Words(words, Modifier.weight(1f, false), Type.sub, palette.quiet)
    TextButton("Try again", style = Type.sub.semi(), act = again)
}
