// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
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
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.ComposeModel
import com.friedrichulrich.based.int
import com.friedrichulrich.based.model.leftOf
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.readAtMost
import com.friedrichulrich.based.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/** The server takes 15 MiB with one mail. Something much larger isn't even read. */
private const val MOST = 16 shl 20

/** A mail being written. The workspace holds it, checks the addresses and sends; here are the fields. */
@Composable
fun ColumnScope.ComposeSheet(shell: Shell, model: ComposeModel, leaves: Boolean, setLeaves: (Boolean) -> Unit, setHolds: (Boolean) -> Unit) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val manager = LocalFocusManager.current
    val subject = remember(model.id) { Draft(model.subject) }
    val pen = remember(model.id) {
        MailPen().apply {
            changed = { store.act(Part.compose, "body", it) }
            asked = { store.act(Part.compose, "at", it) }
            address = { store.ask(Part.compose, "link", it).text }
            load(model.body?.lines.orEmpty(), model.body?.rev ?: 0)
        }
    }
    // The workspace has written the text itself, for example with another signature.
    LaunchedEffect(model.body?.rev) { model.body?.let { if (it.rev != pen.rev) pen.load(it.lines, it.rev) } }
    /** The tools for the text take the place of the others. Who opens a formatted mail finds them there. */
    var formats by remember(model.id) { mutableStateOf(pen.lines.any { line -> line.kind != "text" || line.runs.any { it.m != null || it.link != null } }) }
    /** Which line has the hand; the text says it itself. */
    var writes by remember(model.id) { mutableStateOf(false) }
    /** What stands in the lines of people and is no address yet. */
    val typed = remember(model.id) { mutableStateMapOf<String, String>() }
    /** One address after the other in each of them. */
    val gates = remember(model.id) { listOf("to", "cc", "bcc").associateWith { Mutex() } }
    var quote by remember(model.id) { mutableStateOf(false) }
    var fault by remember(model.id) { mutableStateOf<String?>(null) }
    var reading by remember(model.id) { mutableIntStateOf(0) }
    /** The workspace doesn't know of these yet: files on their way and words that are no address. They aren't left without a question either. */
    val loose = reading > 0 || typed.values.any { it.isNotBlank() }
    LaunchedEffect(loose) { setHolds(loose) }
    val spots = remember(model.id) { listOf("to", "cc", "bcc", "subject").associateWith { FocusRequester() } }
    fun go(name: String) { if (name == "text") pen.focus() else runCatching { spots.getValue(name).requestFocus() } }
    /** The keyboard goes, and with it the hand. */
    fun rest() { pen.blur(); manager.clearFocus() }
    LaunchedEffect(model.id) { delay(450); go(if (model.focus == "to" && model.to.isEmpty()) "to" else "text") }
    fun set(name: String, vararg values: Any?) = store.act(Part.compose, "set", name, *values)
    suspend fun person(line: String, address: String, on: Boolean) = store.ask(Part.compose, "person", line, address, on).text == "true"
    /** The addresses are being looked at, before the mail goes out or is saved. */
    var checks by remember(model.id) { mutableStateOf(false) }
    /** Whoever types an address and presses "Send" means it. If one is none, or the hand has gone on writing in the meantime,
     *  nothing happens: what leaves is what one could read when one pressed. */
    fun checked(then: () -> Unit) {
        if (checks) return
        checks = true
        scope.launch {
            try {
                for ((line, gate) in gates) gate.withLock {
                    // A suggestion just tapped comes first. It takes the words it was found with, only what is left is meant here.
                    val words = typed[line].orEmpty().trim(*Apart)
                    if (words.isEmpty()) return@withLock
                    val fits = person(line, words, true)
                    if (store.compose?.id != model.id) return@launch
                    if (!fits) { store.haptics.play(Haptics.Kind.Error); go(line); return@launch }
                    typed[line] = leftOf(typed[line] ?: "", words)
                }
                if (store.compose?.id != model.id) return@launch
                typed.entries.firstOrNull { it.value.isNotBlank() }?.let { go(it.key); return@launch }
                then()
            } finally { checks = false }
        }
    }
    fun send() = checked { store.haptics.play(Haptics.Kind.Light); rest(); store.act(Part.compose, "send") }
    /** A draft is kept with the files that are still being read. If one of them can't come along, the sheet stays and says so. */
    fun save() {
        scope.launch {
            if (reading > 0) { snapshotFlow { reading }.first { it == 0 }; if (fault != null) return@launch }
            if (store.compose?.id == model.id) checked { rest(); store.act(Part.compose, "save") }
        }
    }
    fun attach(urls: List<Uri>) {
        fault = null
        if (urls.isEmpty()) return
        reading++
        // One after the other: each lies in memory as a whole, and they arrive in the order they were chosen in.
        scope.launch {
            try {
                for (url in urls) {
                    val made = withContext(Dispatchers.IO) { load(shell.context, url) }
                    // Another mail may lie here by now.
                    if (store.compose?.id != model.id) break
                    if (made.data == null) { fault = "“${made.name}” could not be attached. One mail takes up to 15 MiB."; store.haptics.play(Haptics.Kind.Error) }
                    // Full: the workspace answers with the reason, and a smaller one after it would take the words away again.
                    else {
                        val said = store.ask(Part.compose, "attach", made.name, made.type, made.data).text
                        if (said != "true") { fault = "“${made.name}” could not be attached. ${said ?: "Try again."}"; store.haptics.play(Haptics.Kind.Error); break }
                    }
                }
            } finally { reading-- }
        }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10), ::attach)
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments(), ::attach)
    // The camera may cost the app its place in memory. Where the picture goes is still known then.
    var shot by rememberSaveable(model.id) { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken -> val url = shot?.toUri(); shot = null; if (url != null) { if (taken) attach(listOf(url)) else drop(shell.context, url) } }
    fun take() {
        runCatching {
            val url = FileProvider.getUriForFile(shell.context, shell.context.packageName + ".files", MainActivity.keep(shell.context, "Photo.jpg", ByteArray(0)))
            shot = url.toString()
            camera.launch(url)
        }.onFailure { shot = null; fault = if (it is ActivityNotFoundException) "No app can take a photo." else "The photo could not be taken." }
    }
    fun choose(open: () -> Unit) { runCatching(open).onFailure { fault = "No app can show files to choose from." } }
    // Based may use the camera for the code that pairs a device. Android then asks for it here as well.
    val allowed = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) take() else fault = "Based may not use the camera. Allow it in the settings of Android." }
    val busy = model.busy == true
    // Grey as long as it cannot go out. A tap still says what is missing.
    val ready = model.problems.isEmpty() && ((model.to + model.cc + model.bcc).isNotEmpty() || typed.values.any { '@' in it })

    SheetHead(model.title, {
        if (busy) Box(Modifier.padding(horizontal = 16.dp)) { Ring() } else TextButton(model.send, Modifier.semantics { testTag = "compose-send" }, if (ready) palette.accent else palette.quiet, Type.body.semi(), reading == 0) { send() }
    }) { if (!busy) { store.haptics.play(Haptics.Kind.Soft); rest(); if (model.dirty == true || loose) setLeaves(true) else store.act(Part.compose, "close", true) } }
    Column(Modifier.weight(1f).fillMaxWidth().onFocusChanged { writes = it.hasFocus }.alpha(if (busy) 0.6f else 1f).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
        (model.error ?: fault)?.let { Trouble(it, Modifier.padding(vertical = 12.dp).semantics { testTag = "compose-error" }) }
        model.from?.let { from ->
            MenuBox({ from.entries { set("from", it); store.haptics.play(Haptics.Kind.Selection) } }) { open ->
                Row(Modifier.press(!busy, "From", act = open).fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Words("From", color = palette.quiet); Words(from.label, Modifier.weight(1f, false), lines = 1); SignView("chevron.down", size = 13.dp, color = palette.quiet) }
            }
            Line()
        }
        val people = @Composable { id: String, label: String, list: List<Choice>, modifier: Modifier ->
            PeopleField(shell, id, label, list, { typed[id] ?: "" }, { typed[id] = it }, spots.getValue(id), { read<List<Choice>>(store.ask(Part.compose, "find", it)).orEmpty() }, { address, on -> person(id, address, on) }, modifier, model.problems[id], !busy, { set("typed", id) }, gate = gates.getValue(id))
        }
        Row {
            people("to", "To", model.to, Modifier.weight(1f))
            if (!model.copies) TextButton("Cc", color = palette.quiet, enabled = !busy) { store.haptics.play(Haptics.Kind.Selection); set("copies", ""); scope.launch { delay(80); go("cc") } }
        }
        Line()
        if (model.copies) { people("cc", "Cc", model.cc, Modifier); Line(); people("bcc", "Bcc", model.bcc, Modifier); Line() }
        Field(subject, "Subject", Modifier.padding(vertical = 13.dp).semantics { testTag = "compose-subject" }, !busy, 3, focus = spots["subject"], style = Type.body.semi()) { new, _ ->
            // A subject has one line; Return goes on to the text.
            if ('\n' in new) { subject.put(new.replace("\n", "")); go("text") }
            set("subject", subject.text)
        }
        Line()
        model.delivery?.takeIf { it.value == "later" }?.let { delivery ->
            DayField(shell, "Send", delivery.day, delivery.time, enabled = !busy) { set("at", it) }
            delivery.note?.let { Words(it, Modifier.padding(bottom = 10.dp), Type.foot, palette.quiet) }
            Line()
        }
        model.after?.takeIf { it.value != "none" }?.let { after ->
            Column(Modifier.padding(vertical = 12.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { SignView("checkmark.circle", size = 18.dp); Words(after.label, style = Type.sub, lines = 1) }
                after.note?.let { Words(it, style = Type.foot, color = palette.quiet) }
            }
            Line()
        }
        MailField(shell, pen, "Message", "compose-text", Modifier.padding(vertical = 14.dp), !busy, hint = "Write something…")
        Attached(shell, model, reading > 0, !busy)
        model.signature?.takeIf { it.on }?.let { Words(it.text, Modifier.padding(vertical = 8.dp), Type.sub, palette.quiet) }
        model.quoted?.let { quoted -> QuoteButton(quote) { store.haptics.play(Haptics.Kind.Selection); quote = !quote }; if (quote) Quoted { SelectionContainer { Words(quoted) } } }
        // A tap below the text writes on.
        Box(Modifier.fillMaxWidth().height(160.dp).clickable(remember { MutableInteractionSource() }, null) { go("text") })
    }
    if (pen.writes && !busy) model.suggest?.let { suggest -> Mentions(suggest) { id ->
        store.haptics.play(Haptics.Kind.Soft)
        scope.launch {
            // The answer counts for this place. Whoever has written on or put the caret elsewhere keeps what stands there.
            val (at, text) = pen.from to pen.text.text.toString()
            val answer = store.ask(Part.compose, "mention", id, pen.question) as? JsonObject ?: return@launch
            if (pen.from != at || pen.to != at || pen.text.text.toString() != text) return@launch
            pen.insert(answer["text"].text ?: return@launch, answer["gone"].int ?: 0)
        }
    } }
    Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp).background(palette.well, RoundedCornerShape(24.dp)).fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        SignButton("textformat", "Format", Modifier.semantics { testTag = "compose-format"; selected = formats }, on = formats, enabled = !busy) { store.haptics.play(Haptics.Kind.Selection); formats = !formats; if (formats) pen.focus() }
        if (formats) MailTools(shell, pen, Modifier.weight(1f), !busy) else {
        MenuBox({ listOfNotNull(if (shell.context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) Entry("Take photo", "camera") {
            rest()
            if (ContextCompat.checkSelfPermission(shell.context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) take() else allowed.launch(Manifest.permission.CAMERA)
        } else null, Entry("Photos", "photo.on.rectangle") { choose { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) } }, Entry("Files", "folder") { choose { files.launch(arrayOf("*/*")) } }) }) { SignButton("paperclip", "Attach", Modifier.semantics { testTag = "compose-attach" }, enabled = !busy, act = it) }
        model.delivery?.let { delivery ->
            // When it goes out, and how long "Undo" stays, are two questions.
            val (undo, whens) = delivery.choices.partition { it.id.toIntOrNull() != null }
            val all = { listOf(Entry(heading = "When")) + entries(whens, delivery.value) { store.haptics.play(Haptics.Kind.Selection); set("delivery", it) } + (if (undo.isEmpty()) emptyList() else listOf(Entry(heading = "Send, with time to undo"))) + entries(undo, delivery.value) { store.haptics.play(Haptics.Kind.Selection); set("delivery", it) } }
            MenuBox(all) { SignButton("clock", "Delivery", Modifier.semantics { testTag = "compose-delivery"; stateDescription = delivery.label }, on = delivery.value == "later", enabled = !busy, act = it) }
        }
        if (model.signature != null || model.signatures != null) MenuBox({
            listOfNotNull(model.signature?.let { Entry("Signature", on = it.on) { store.haptics.play(Haptics.Kind.Selection); set("signature", "", !it.on) } }) +
                (model.signatures?.let { kinds -> listOf(Entry(heading = "Which one")) + kinds.entries { store.haptics.play(Haptics.Kind.Selection); set("slot", it) } } ?: emptyList())
        }) { SignButton("signature", "Signature", on = model.signature?.on == true, enabled = !busy, act = it) }
        model.after?.let { after -> MenuBox({ after.entries { store.haptics.play(Haptics.Kind.Selection); set("after", it) } }) { SignButton("checkmark.circle", "After sending", Modifier.semantics { testTag = "compose-after"; stateDescription = after.label }, on = after.value != "none", enabled = !busy, act = it) } }
        Fill()
        }
        if (writes || pen.writes) SignButton("keyboard.chevron.compact.down", "Hide keyboard", enabled = !busy) { store.haptics.play(Haptics.Kind.Soft); rest() }
    }
    if (leaves) AlertDialog({ setLeaves(false) }, {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            MainButton("Save draft", Modifier.fillMaxWidth()) { setLeaves(false); save() }
            SoftButton("Discard", Modifier.fillMaxWidth(), danger = true) { setLeaves(false); store.haptics.play(Haptics.Kind.Medium); store.act(Part.compose, "close", true) }
            TextButton("Keep writing", Modifier.fillMaxWidth()) { setLeaves(false) }
        }
    }, title = { Words("Keep this message?", style = Type.strong) }, containerColor = palette.panel)
}

/** What an "@" at the caret may mean. Three of them are seen, the rest rolls. */
@Composable
private fun Mentions(suggest: ComposeModel.Suggest, pick: (String) -> Unit) = Column(Modifier.padding(horizontal = 12.dp).padding(top = 8.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(palette.well)) {
    Column(Modifier.heightIn(max = 48.dp * 3).verticalScroll(rememberScrollState())) {
        suggest.rows.forEach { row -> key(row.id) { // The finger takes who it went down on, also when others arrive meanwhile.
            Row(Modifier.fillMaxWidth().press { pick(row.id) }.heightIn(min = 48.dp).padding(horizontal = 12.dp).semantics { testTag = "compose-suggestion" }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                LeadView(row.lead)
                Words(row.title, Modifier.weight(1f, false), lines = 1)
                row.detail?.let { Words(it, style = Type.sub, color = palette.quiet, lines = 1) }
            }
        } }
    }
    suggest.note?.let { Words(it, Modifier.padding(horizontal = 12.dp, vertical = 6.dp), Type.foot, palette.quiet) }
}

@Composable
private fun Line() = Box(Modifier.fillMaxWidth().height(0.7.dp).background(palette.line))

private fun entries(choices: List<Choice>, value: String, pick: (String) -> Unit) = choices.map { Entry(it.label, on = it.id == value) { pick(it.id) } }
private fun ComposeModel.Pick.entries(pick: (String) -> Unit) = entries(choices, value, pick)

@Composable
private fun Attached(shell: Shell, model: ComposeModel, reading: Boolean, enabled: Boolean) {
    val store = shell.store
    if (model.files.isEmpty() && model.originals == null && !reading) return
    Column(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        model.originals?.let { originals ->
            Words(originals.title, style = Type.sub.semi(), color = palette.quiet)
            originals.choices.forEach { file ->
                Answer(file.on == true, { store.haptics.play(Haptics.Kind.Selection); store.act(Part.compose, "set", "original", file.id, it) }) { on, say ->
                    SwitchLine(on, say, enabled = enabled) { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Text(file.label, Modifier.weight(1f, false), style = Type.sub, maxLines = 1, overflow = TextOverflow.MiddleEllipsis); Words(file.detail ?: "", style = Type.sub, color = palette.quiet, lines = 1) } }
                }
            }
        }
        model.files.forEach { file ->
            Row(Modifier.background(palette.well, RoundedCornerShape(14.dp)).heightIn(min = 48.dp).padding(start = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                SignView(file.symbol, color = palette.quiet)
                Text(file.name, Modifier.weight(1f), style = Type.sub, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                Words(file.size, style = Type.sub.digits(), color = palette.quiet)
                SignButton("xmark", "Remove ${file.name}", size = 16.dp, color = palette.quiet, enabled = enabled) { store.haptics.play(Haptics.Kind.Light); store.act(Part.compose, "detach", file.id) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { if (reading) Ring(); model.weight?.let { Words(it, style = Type.foot.digits(), color = palette.quiet) } }
    }
}

/** A photo of ours has done its part once it is read. What belongs to another app stays. */
private fun drop(context: Context, url: Uri) { if (url.authority == context.packageName + ".files") runCatching { context.contentResolver.delete(url, null, null) } }

private class Loaded(val name: String, val type: String, val data: String?)

private fun load(context: Context, url: Uri): Loaded {
    val look = context.contentResolver
    val name = runCatching { look.query(url, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } }.getOrNull() ?: url.lastPathSegment?.substringAfterLast('/') ?: "File"
    val data = runCatching { look.openInputStream(url)?.use { readAtMost(it, MOST) } }.getOrNull()
    val type = runCatching { look.getType(url) }.getOrNull() ?: "application/octet-stream"
    drop(context, url)
    return Loaded(name, type, data?.let { Base64.encodeToString(it, Base64.NO_WRAP) })
}
