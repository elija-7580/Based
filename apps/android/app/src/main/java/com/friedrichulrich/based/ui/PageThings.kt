// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class)
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.GetContent
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.int
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.ThingCard
import com.friedrichulrich.based.model.ThingErrand
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.text
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

internal val ThingPad = 12.dp
internal val ThingShape = RoundedCornerShape(12.dp)
private val SignRoom = 28.dp
private val Gap = 10.dp

/** Does what the workspace answers to a tap on a card (PageThings.swift). */
@Stable
class PageThings(private val shell: Shell, private val doc: PageDoc, internal var field: PageField, internal var tables: PageTables) {
    private val store = shell.store
    /** Files on their way, by block: how much has arrived. */
    val parts = mutableStateMapOf<String, Double>()
    val player = ThingPlayer(shell.context, shell.scope, { say("The sound is in use right now, for example by a call. Try again in a moment.") }) { say(UNPLAYABLE) }
    /** What is open over the page. */
    sealed interface Open {
        class Film(val name: String, val address: Uri, val file: File?) : Open
        class Picture(val name: String, val image: ImageBitmap, val file: File) : Open { var shared = false }
        class Html(val name: String, val html: String) : Open
    }
    var open by mutableStateOf<Open?>(null); private set
    /** A sentence somebody has to read. */
    var said by mutableStateOf<String?>(null)
    /** The block a picture or a film is being chosen for: from the photos or from the files? */
    var asks by mutableStateOf<Pair<String, String>?>(null)
    /** Opens the choice of Android. True if there is an app for it. */
    var photos: (film: Boolean) -> Boolean = { false }
    var files: (type: String) -> Boolean = { false }
    /** Rolls the page to a place of the text. */
    var roll: suspend (IntRange, always: Boolean) -> Unit = { _, _ -> }
    private var picking: Pair<String, String>? = null
    /** Taps nobody has answered yet: the same one again would start the same thing twice. */
    private val asking = HashSet<Triple<String, String, String?>>()
    /** One tap: which one it was, on which visit, and how often the sound had been silenced by then. */
    private inner class Tap { val order = ++taps; val visit = this@PageThings.visit; val hush = hushes }
    private var taps = 0
    private var hushes = 0
    /** The tap whose answer came over the page last. An earlier one that is slower no longer takes its place. */
    private var front = 0
    /** The answer may come when somebody has already gone on: then nothing opens or plays any more. */
    private val here get() = shell.screen == "page:" + doc.id
    /** Which sound, file and picture was wanted last. A slower one that comes later is no longer meant. */
    private val turns = HashMap<String, Int>()
    private fun turn(lane: String): Int = ((turns[lane] ?: 0) + 1).also { turns[lane] = it }
    /** Counts how often the page was left. What was tapped before opens nothing when somebody comes back. */
    private var visit = 0

    /** Nothing plays or opens where nobody sees it. */
    fun leave() { player.stop(); close(); asks = null; visit++; front = ++taps; turns.keys.toList().forEach(::turn) }
    /** Nobody looks any more: what plays stops, and what still loads doesn't begin. */
    fun hush() { hushes++; player.pause() }
    fun close() {
        (open as? Open.Film)?.file?.parentFile?.deleteRecursively()
        // Another app may still read what was shared. That copy goes later, with the next file (MainActivity.keep).
        (open as? Open.Picture)?.takeIf { !it.shared }?.file?.parentFile?.deleteRecursively()
        open = null
    }

    fun say(text: String) { shell.haptics.play(Haptics.Kind.Warning); said = text }

    // Taps

    /** `plan`: what the button in sight says it runs. If it is another one by then, it doesn't. */
    fun act(id: String, what: String, value: String? = null, stays: Boolean = false, plan: String? = null) {
        val asked = Triple(id, what, value)
        if (id in parts || asked in asking) return
        shell.haptics.play(if (what == "delete") Haptics.Kind.Medium else Haptics.Kind.Soft)
        if (what == "tap" && player.id == id && player.playing) { player.pause(); return }
        if (!stays) { if (field.writing) field.leave() else if (tables.at != null) tables.end() }
        asking += asked
        val tap = Tap()
        shell.scope.launch {
            val answer = try { if (plan != null) store.ask(Part.page, "thing", id, what, value, plan, seat = doc.id) else if (value != null) store.ask(Part.page, "thing", id, what, value, seat = doc.id) else store.ask(Part.page, "thing", id, what, seat = doc.id) } finally { asking -= asked }
            val errand = read<ThingErrand>(answer)
            if (errand == null) shell.haptics.play(Haptics.Kind.Error) else run(errand, id, what == "row", tap)
        }
    }

    /** A tap on a meeting. Who writes notes while it records keeps the keyboard. */
    fun talk(id: String, what: String, value: String?) {
        if (what == "write") { shell.haptics.play(Haptics.Kind.Soft); field.go("write", "id" to id); return }
        if (what == "start" || what == "play") { turn("sound"); player.pause() }
        act(id, what, value, what in STAYS)
    }

    private suspend fun run(errand: ThingErrand, id: String, far: Boolean, tap: Tap) {
        // Worth reading on another screen too.
        errand.say?.let(::say)
        val stays = here && tap.visit == visit
        // A button may lead to another page and to an address in one: then it was the button that went on.
        if (stays || doc.lines.any { it.id == id && it.thing?.card?.look == "button" }) errand.open?.let(field.follow)
        // The answer took its time, and somebody went on.
        if (!stays) return
        errand.pick?.let { pick(it, id) }
        if (errand.image != null || errand.html != null || errand.show != null && errand.show != "audio") { if (tap.order < front) return; front = tap.order }
        errand.image?.let { enlarge(it, errand.name ?: "Picture", tap) }
        errand.html?.let { close(); open = Open.Html(errand.name ?: "HTML", it) }
        errand.show?.let { show(it, errand.url, id, errand.name, errand.source, tap) }
        errand.to?.let { line ->
            // What a button just made arrives a moment after its answer.
            for (n in 1..20) { if (field.height(line) != null || tap.visit != visit) break; delay(100) }
            if (here && tap.visit == visit) field.height(line)?.let { roll(it, far) }
        }
    }

    // Show and play

    private suspend fun show(kind: String, address: String?, id: String, name: String?, source: String?, tap: Tap) {
        val lane = if (kind == "file") "file" else "sound"
        val mine = turn(lane)
        val wanted = { here && turns[lane] == mine && if (kind == "audio") hushes == tap.hush else front == tap.order }
        if (!wanted()) return
        if (kind == "audio" && player.id == id && player.source == source) { player.resume(); return }
        if (address != null) {
            val url = address.toUri()
            if (url.scheme != "https" && url.scheme != "http") { say("This address can’t be opened."); return }
            if (kind == "audio") player.play(id, url, null, source) else film(name ?: "Video", url, null)
            return
        }
        try {
            val (file, type) = fetch(id, source, wanted)
            // A recording may have begun while it was loading. It must not hear this.
            val may = if (lane == "sound") store.ask(Part.page, "sounds", seat = doc.id).text else "true"
            if (may != "true" || !wanted()) {
                file.parentFile?.deleteRecursively()
                if (may == "false") say("Stop the recording first. Then this plays.")
                return
            }
            when (kind) {
                "audio" -> player.play(id, Uri.fromFile(file), file, source)
                "video" -> film(file.name, Uri.fromFile(file), file)
                else -> look(file, type, wanted)
            }
        } catch (stop: CancellationException) { throw stop } catch (wrong: Exception) { say((wrong as? Fault)?.message ?: "This file could not be opened.") }
    }

    private fun film(name: String, address: Uri, file: File?) { player.stop(); close(); open = Open.Film(name, address, file) }

    /** Pictures are shown here, everything else by the app Android has for it. */
    private suspend fun look(file: File, type: String, wanted: () -> Boolean) {
        val image = if (type.startsWith("image/") && type != "image/svg+xml") withContext(Dispatchers.IO) { runCatching { picture(file) }.getOrNull() } else null
        if (!wanted()) { file.parentFile?.deleteRecursively(); return }
        if (image != null) { close(); open = Open.Picture(file.name, image, file) }
        else if (!runCatching { MainActivity.send(shell.context, file, type.takeIf { it.isNotEmpty() && it != "application/octet-stream" }, true) }.getOrDefault(false)) say("This file could not be opened.")
    }

    /** Upright, as the camera held it, and no larger than a screen can show. */
    private fun picture(file: File): ImageBitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, about, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSampleSize(maxOf(1, (maxOf(about.size.width, about.size.height) + 4095) / 4096))
    }.asImageBitmap()

    /** Piece by piece into a file, so not even a long film has to fit into the memory as one text. What is not whole counts as nothing. */
    private suspend fun fetch(id: String, source: String?, wanted: () -> Boolean): Pair<File, String> {
        parts[id] = 0.0
        var place: File? = null
        var done = false
        try {
            var at = 0
            var first: Pair<String, Int?>? = null
            while (true) {
                val answer = store.ask(Part.page, "file", id, at, source, seat = doc.id)
                // Somebody went on in the meantime.
                if (!wanted()) throw CancellationException()
                val said = answer as? JsonObject ?: throw Fault(UNLOADED)
                said["error"].text?.let { throw Fault(it) }
                val name = said["name"].text
                val data = said["data"].text
                if (name == null || data == null) throw Fault(UNLOADED)
                val type = said["type"].text.orEmpty()
                // Another file took its place on the way: the rest would not belong to what is here.
                val whole = name to said["size"].int
                if (whole != (first ?: whole)) throw Fault(UNLOADED)
                first = whole
                val file = place ?: withContext(Dispatchers.IO) { MainActivity.keep(shell.context, named(name, type), ByteArray(0)) }.also { place = it }
                val count = withContext(Dispatchers.IO) { val piece = Base64.decode(data, Base64.DEFAULT); java.io.FileOutputStream(file, true).use { it.write(piece) }; piece.size }
                at += count
                val next = said["next"].int
                val size = whole.second ?: 0
                if (next == null) { if (whole.second != null && size != at) throw Fault(UNLOADED); done = true; return file to type }
                if (count == 0 || next != at) throw Fault(UNLOADED)
                if (size > 0) parts[id] = at.toDouble() / size
            }
        } finally {
            parts.remove(id)
            // The workspace holds the whole file until its last piece was asked for.
            if (!done) { place?.parentFile?.deleteRecursively(); store.act(Part.page, "release", id, seat = doc.id) }
        }
    }

    /** Android tells by the ending what it is. */
    private fun named(name: String, type: String): String {
        val ending = if ('.' in name.trimStart('.')) null else android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(type)
        return if (ending == null) name else "$name.$ending"
    }

    /** A diagram as large as it is, on the paper of the page: its colours are made for that. */
    private suspend fun enlarge(source: String, name: String, tap: Tap) {
        val text = store.ask(Part.page, "image", source, seat = doc.id).text
        val paper = Palette(shell.look ?: (shell.context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES)).paper.toArgb()
        val made = if (text == null) null else withContext(Dispatchers.IO) { runCatching {
            val bytes = Base64.decode(text.substringAfter("base64,"), Base64.DEFAULT)
            val image = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@runCatching null
            val sheet = Bitmap.createBitmap(image.width + EDGE * 2, image.height + EDGE * 2, Bitmap.Config.ARGB_8888)
            Canvas(sheet).apply { drawColor(paper); drawBitmap(image, EDGE.toFloat(), EDGE.toFloat(), null) }
            val file = MainActivity.keep(shell.context, "$name.png", ByteArray(0))
            if (!file.outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }) { file.parentFile?.deleteRecursively(); return@runCatching null }
            sheet to file
        }.getOrNull() }
        if (!here || front != tap.order) { made?.second?.parentFile?.deleteRecursively(); return }
        if (made == null) { say("This picture could not be opened."); return }
        close()
        open = Open.Picture(name, made.first.asImageBitmap(), made.second)
    }

    // Choose

    private fun pick(kind: String, id: String) { if (kind == "image" || kind == "video") asks = id to kind else choose(id, kind) }
    fun choose(id: String, kind: String) = ask(id, kind, "No app can choose files.") { files(when (kind) { "image", "video", "audio" -> "$kind/*"; "pdf" -> "application/pdf"; else -> "*/*" }) }
    fun library(id: String, kind: String) = ask(id, kind, "No app can choose photos.") { photos(kind == "video") }
    private fun ask(id: String, kind: String, none: String, opens: () -> Boolean) {
        asks = null
        // One choice at a time: Android doesn't say which one an answer belongs to.
        if (picking != null) return
        picking = id to kind
        if (!opens()) { picking = null; say(none) }
    }

    fun chosen(uri: Uri?, photo: Boolean) {
        val (id, kind) = picking ?: return
        picking = null
        // Another app must not make Based read its own files for it.
        if (uri == null || uri.scheme != "content" || uri.authority?.startsWith(shell.context.packageName) == true || id in parts) return
        parts[id] = 0.0
        shell.scope.launch {
            var copy: File? = null
            var done = false
            try {
                send(uri, id, kind, photo) { copy = it }
                done = true
                shell.haptics.play(Haptics.Kind.Success)
                parts.remove(id)
            } catch (stop: CancellationException) { throw stop } catch (wrong: Exception) {
                parts.remove(id)
                say((wrong as? Fault)?.message ?: if (copy == null) UNREAD else "This file could not be added.")
            } finally { parts.remove(id); if (!done) store.act(Part.page, "release", id, seat = doc.id); copy?.parentFile?.deleteRecursively() }
        }
    }

    /** The first question goes without content: does it fit at all? `wants` is what the block was when somebody chose. */
    private suspend fun send(uri: Uri, id: String, wants: String, photo: Boolean, held: (File) -> Unit) {
        val context = shell.context
        val (facts, kind) = withContext(Dispatchers.IO) { facts(context, uri) to (context.contentResolver.getType(uri) ?: "application/octet-stream") }
        val (given, told) = facts
        suspend fun tell(name: String, type: String, size: Long, at: Long, data: String) {
            val said = store.ask(Part.page, "take", id, name, type, size, at, data, wants, seat = doc.id) as? JsonObject ?: throw Fault("“$name” couldn’t be added. Try again.")
            said["say"].text?.let { throw Fault(it) }
        }
        if (told > 0) tell(given, kind, told, 0, "")
        // The web view can't show the photos of an iPhone or of some cameras (HEIC).
        val plain = kind == "image/heic" || kind == "image/heif"
        val name = if (plain) given.substringBeforeLast('.') + ".jpg" else given
        val type = if (plain) "image/jpeg" else kind
        val unread = if (photo) "This photo could not be loaded." else UNREAD
        val file = withContext(Dispatchers.IO) { runCatching { MainActivity.keep(context, name, ByteArray(0)) }.getOrNull() } ?: throw Fault(unread)
        held(file)
        try {
            withContext(Dispatchers.IO) {
                if (plain) check(file.outputStream().use { turn(uri, it) })
                else (context.contentResolver.openInputStream(uri) ?: throw Fault(unread)).use { from -> file.outputStream().use { out ->
                    val piece = ByteArray(1 shl 16)
                    var copied = 0L
                    var most = STRETCH
                    while (true) {
                        val count = from.read(piece)
                        if (count < 0) break
                        out.write(piece, 0, count)
                        copied += count
                        // Some apps don't say how large it is. Then the workspace is asked on the way, before the copy fills the phone.
                        if (copied > most) { most += STRETCH; withContext(Dispatchers.Main) { tell(name, type, copied, 0, "") } }
                    }
                } }
            }
        } catch (stop: CancellationException) { throw stop } catch (wrong: Exception) { throw wrong as? Fault ?: Fault(unread) }
        val size = withContext(Dispatchers.IO) { file.length() }
        tell(name, type, size, 0, "")
        withContext(Dispatchers.IO) { file.inputStream() }.use { from ->
            val piece = ByteArray(PIECE)
            var at = 0L
            while (at < size) {
                val (count, data) = withContext(Dispatchers.IO) { val count = from.fill(piece); count to Base64.encodeToString(piece, 0, count, Base64.NO_WRAP) }
                if (count == 0) throw Fault("“$name” could not be read.")
                tell(name, type, size, at, data)
                at += count
                parts[id] = at.toDouble() / size
            }
        }
    }

    /** A photo as every web view can show it, upright and no larger than the memory of a phone can hold. */
    private fun turn(uri: Uri, out: java.io.OutputStream): Boolean = ImageDecoder.decodeBitmap(ImageDecoder.createSource(shell.context.contentResolver, uri)) { decoder, about, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        var by = 1
        while (about.size.width.toLong() * about.size.height / (by * by) > PIXELS) by++
        decoder.setTargetSampleSize(by)
    }.compress(Bitmap.CompressFormat.JPEG, 90, out)

    private companion object {
        const val EDGE = 60
        const val PIXELS = 50_000_000L
        const val STRETCH = 32L * 1024 * 1024
        const val UNPLAYABLE = "This can’t be played on this phone."
        const val UNLOADED = "This file could not be loaded."
        const val UNREAD = "This file could not be read."
        val STAYS = setOf("pause", "resume", "stop", "play", "hush")
    }
}

// Over the text

/** Every card and table of the page, over the room the text keeps for it. `screen` is as wide as the page, `top` says where
 *  the text begins in the column that rolls, `high` how much of that can be seen. */
@Composable
fun ThingsLayer(shell: Shell, things: PageThings, tables: PageTables, field: PageField, doc: PageDoc, scroll: ScrollState, screen: Int, high: Int, top: () -> Int) {
    val places = field.places
    val size = LocalDensity.current.let { "$screen ${it.density} ${it.fontScale}" }
    remember(size) { if (doc.measured != size) { doc.measured = size; doc.heights.clear() }; size }
    // One whose height nobody knows yet is measured at once, also far below. Otherwise the page would jump when it comes near.
    val near by remember(places, high) { derivedStateOf {
        val from = scroll.value - top() - high
        places.filter { place -> doc.heights[place.id].let { it == null || place.y + it > from && place.y < from + high * 3 } }
    } }
    for (place in near) key(size, place.id) {
        val card = place.thing.card
        val sheet = if (place.thing.table == true) doc.tables[place.id] else null
        if (sheet != null) PageTableView(tables, sheet, place, field, screen, { val from = scroll.value - top() - place.y; from..from + high }) { field.tall(place.id, it) }
        else if (card != null) ThingCardView(shell, things, field, place, card)
    }
}

@Composable
private fun ThingCardView(shell: Shell, things: PageThings, field: PageField, place: ThingPlace, card: ThingCard) {
    val id = place.id
    val thing = place.thing
    var menu by remember { mutableStateOf(false) }
    val hold: (() -> Unit)? = if (card.menu.isNullOrEmpty()) null else ({ shell.haptics.play(Haptics.Kind.Medium); menu = true })
    val held by rememberUpdatedState(hold)
    val wide = with(LocalDensity.current) { place.width.toDp() }
    Box(Modifier.offset { IntOffset(place.x, place.y) }.width(wide).onSizeChanged { field.tall(id, it.height) }
        // What answers no tap must not hand it to the text below.
        .pointerInput(id) { detectTapGestures(onLongPress = { held?.invoke() }) { } }
        .semantics { testTag = "thing-" + card.look; if (hold != null) onLongClick("Options") { hold(); true } }) {
        val tap: (() -> Unit)? = if (card.taps == true) ({ things.act(id, "tap", plan = card.plan) }) else null
        when (card.look) {
            "audio" -> ThingAudio(things, id, thing, card.source, hold)
            "video" -> ThingVideo(thing, things.parts[id], wide, Modifier.touch(tap, hold))
            "picture" -> ThingPicture(shell, thing, card, wide, Modifier.touch(tap, hold))
            "words" -> Column(Modifier.fillMaxWidth().clip(ThingShape).background(palette.well).touch(tap, hold).heightIn(min = 48.dp).padding(ThingPad), Arrangement.spacedBy(6.dp)) {
                Words(thing.title, style = Type.sub.copy(fontFamily = FontFamily.Monospace), lines = 12)
                thing.detail?.let { Words(it, style = Type.foot, color = palette.danger, lines = 3) }
            }
            "list" -> ThingList(things, id, thing, card, hold)
            "button" -> Box(Modifier.touch(tap, hold).heightIn(min = 48.dp).background(palette.raised, CircleShape).padding(horizontal = 20.dp, vertical = 10.dp), Alignment.Center) { Words(thing.title, style = Type.body.medium(), color = if (card.quiet == true) palette.quiet else palette.text, lines = 2) }
            "meeting", "meetingFoot", "transcript" -> MeetingCard(shell, thing, card) { what, value -> things.talk(id, what, value) }
            // A look this version doesn't know still has its name.
            else -> ThingLine(thing, Modifier.clip(ThingShape).background(palette.well).touch(tap, hold), card.quiet == true) { things.parts[id]?.let { ThingPart(it) } }
        }
        EntryMenu(menu, card.menu.orEmpty().map { action -> Entry(action.label, action.symbol ?: "ellipsis", danger = action.danger == true, enabled = id !in things.parts) { things.act(id, action.id) } }) { menu = false }
        val asks = things.asks?.takeIf { it.first == id }
        EntryMenu(asks != null, listOf(Entry("Photo Library", "photo.on.rectangle") { asks?.let { things.library(it.first, it.second) } }, Entry("Choose File", "folder") { asks?.let { things.choose(it.first, it.second) } })) { things.asks = null }
    }
}

/** Gives way under the finger like everything one can press, and holds a menu. Without `act` it is only something to read. */
@Composable
private fun Modifier.touch(act: (() -> Unit)?, hold: (() -> Unit)?): Modifier {
    if (act == null) return semantics(true) {}
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    val alpha by animateFloatAsState(if (down) 0.55f else 1f, label = "press")
    return alpha(alpha).combinedClickable(source, null, role = Role.Button, onLongClickLabel = if (hold == null) null else "Options", onLongClick = hold, onClick = act)
}

// Cards

/** Sign, name and a quiet line. */
@Composable
private fun ThingLine(thing: PageLine.Thing, modifier: Modifier, quiet: Boolean = false, end: @Composable RowScope.() -> Unit) =
    Row(modifier.fillMaxWidth().heightIn(min = if (thing.detail == null) 48.dp else 60.dp).padding(horizontal = ThingPad, vertical = 10.dp), Arrangement.spacedBy(Gap), Alignment.CenterVertically) {
        thing.lead?.let { LeadView(it) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            val large = LocalDensity.current.fontScale > 1.4f
            Words(thing.title, style = if (thing.detail == null) Type.body else Type.sub.semi(), color = if (quiet && thing.detail == null) palette.quiet else palette.text, lines = if (thing.detail == null || large) 2 else 1)
            thing.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = if (large) 6 else 2) }
        }
        end()
    }

/** On its way: a ring that turns until the first piece is there, then how much. */
@Composable
private fun ThingPart(part: Double) = Box(Modifier.size(SignRoom).semantics { contentDescription = "Loading" }, Alignment.Center) { if (part > 0) PartRing(part) else Ring() }

/** A recording or a song, played where it stands. */
@Composable
private fun ThingAudio(things: PageThings, id: String, thing: PageLine.Thing, source: String?, hold: (() -> Unit)?) {
    val player = things.player
    // Another file stands here by now: the old sound must not go on under the new name.
    val other = player.id == id && source != null && player.source != source
    LaunchedEffect(other) { if (other) player.stop() }
    val mine = player.id == id && !other
    val plays = mine && player.playing
    Row(Modifier.fillMaxWidth().background(palette.well, ThingShape).heightIn(min = 72.dp).padding(horizontal = ThingPad, vertical = 8.dp), Arrangement.spacedBy(Gap), Alignment.CenterVertically) {
        val part = things.parts[id]
        val said = if (part != null) "Loading" else if (plays) "Pause" else "Play"
        Box(Modifier.touch(if (part != null) null else ({ things.act(id, "tap") }), hold).size(48.dp).background(palette.raised, CircleShape).semantics { contentDescription = said; stateDescription = thing.title + if (part != null && part > 0) ", ${(part * 100).toInt()} percent" else ""; testTag = "thing-play" }, Alignment.Center) {
            if (part != null) ThingPart(part) else SignView(if (plays) "pause.fill" else "play.fill", size = 20.dp)
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Words(thing.title, style = Type.sub.semi(), lines = if (LocalDensity.current.fontScale > 1.4f) 2 else 1)
            if (mine) PlayScale(player.at, player.length, Modifier.height(34.dp), player::move, player::drop) else thing.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
        }
    }
}

/** A calm field that says there is a film. A still would need the whole file first. */
@Composable
private fun ThingVideo(thing: PageLine.Thing, part: Double?, wide: Dp, modifier: Modifier) =
    Box(modifier.fillMaxWidth().heightIn(min = (wide * (9f / 16f)).coerceIn(160.dp, 240.dp)).background(palette.well, ThingShape)) {
        Box(Modifier.align(Alignment.Center).size(56.dp).background(palette.raised, CircleShape), Alignment.Center) { if (part != null) ThingPart(part) else SignView("play.fill", size = 24.dp) }
        Column(Modifier.align(Alignment.BottomStart).padding(ThingPad)) {
            Words(thing.title, style = Type.sub.semi(), lines = 1)
            thing.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
        }
    }

/** A formula or a diagram as the workspace painted it: never wider than the column, never higher than most of a screen.
 *  Formulas grow with the text around them. */
@Composable
private fun ThingPicture(shell: Shell, thing: PageLine.Thing, card: ThingCard, wide: Dp, modifier: Modifier) {
    val image = pictureOf(shell, card.image)
    val (x, y) = card.size?.takeIf { it.size == 2 && it[0] > 0 && it[1] > 0 }?.let { it[0].toFloat() to it[1].toFloat() } ?: (wide.value to 120f)
    val by = minOf(maxOf(1f, LocalDensity.current.fontScale), wide.value / x, 480 / y)
    Box(modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = ThingPad).semantics { contentDescription = thing.title }, Alignment.Center) {
        val room = Modifier.size((x * by).dp, (y * by).dp)
        if (image != null) Image(image, null, room, contentScale = ContentScale.FillBounds) else Box(room)
    }
}

/** A database with its first pages, or the headings of this page. */
@Composable
private fun ThingList(things: PageThings, id: String, thing: PageLine.Thing, card: ThingCard, hold: (() -> Unit)?) {
    // Headings stand in the page like text; only what has a sign of its own lies on a card.
    val plain = thing.lead == null
    val large = LocalDensity.current.fontScale > 1.4f
    Column(Modifier.fillMaxWidth().then(if (plain) Modifier else Modifier.clip(ThingShape).background(palette.well))) {
        if (!plain) ThingLine(thing, Modifier.touch({ things.act(id, "tap") }, hold).semantics { testTag = "thing-open" }) { SignView("chevron.right", size = 16.dp, color = palette.quiet) }
        card.rows.orEmpty().distinctBy { it.id }.forEach { row ->
            key(row.id) {
                val depth = row.depth ?: 0
                Row(Modifier.fillMaxWidth().touch({ things.act(id, "row", row.id) }, hold).heightIn(min = 48.dp).padding(start = if (plain) (depth * 16).dp else ThingPad, end = if (plain) 0.dp else ThingPad).padding(vertical = 8.dp), Arrangement.spacedBy(Gap), Alignment.CenterVertically) {
                    if (!plain) row.lead?.let { LeadView(it) }
                    Column(Modifier.weight(1f)) {
                        Words(row.title, color = if (depth > 0) palette.quiet else palette.text, lines = if (large) 2 else 1)
                        if (large) row.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
                    }
                    if (!large) row.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
                }
            }
        }
        card.more?.let { Box(Modifier.fillMaxWidth().touch({ things.act(id, "tap") }, hold).heightIn(min = 48.dp).padding(start = ThingPad + SignRoom + Gap), Alignment.CenterStart) { Words(it, style = Type.foot, color = palette.quiet) } }
    }
}

// What opens over the page

/** The choices of Android, what is being looked at, and what somebody has to know. */
@Composable
fun ThingsHost(shell: Shell, things: PageThings, field: PageField, seen: Boolean) {
    val photos = rememberLauncherForActivityResult(PickVisualMedia()) { things.chosen(it, true) }
    val files = rememberLauncherForActivityResult(GetContent()) { things.chosen(it, false) }
    SideEffect {
        things.photos = { film -> runCatching { photos.launch(PickVisualMediaRequest(if (film) PickVisualMedia.VideoOnly else PickVisualMedia.ImageOnly)) }.isSuccess }
        things.files = { type -> runCatching { files.launch(type) }.isSuccess }
        field.begins = { if (seen) things.act(it, "tap") }
        field.hidden = { things.hush() }
    }
    DisposableEffect(things) { onDispose { things.leave() } }
    LaunchedEffect(seen) { if (!seen) things.leave() }
    // What plays now would be on the recording.
    val live = shell.bars?.recording?.live == true
    LaunchedEffect(live) { if (live) things.player.pause() }
    // Another film in the place of the last one gets a view of its own.
    key(things.open) { when (val open = things.open) {
        is PageThings.Open.Film -> FilmView(open.name, open.address, { things.say("This can’t be played on this phone.") }, things::close)
        is PageThings.Open.Picture -> PictureView(open.name, open.image, { open.shared = true; MainActivity.send(shell.context, open.file, "image/*".takeIf { open.file.extension.isEmpty() }) }, things::close)
        is PageThings.Open.Html -> HtmlView(open.name, open.html, field.follow, things::close)
        null -> Unit
    } }
    things.said?.let { text -> AlertDialog({ things.said = null }, { TextButton("OK", color = palette.accent, style = Type.body.semi()) { things.said = null } }, text = { Words(text) }, containerColor = palette.panel) }
}
