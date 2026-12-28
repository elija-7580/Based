// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalFoundationApi::class)
package com.friedrichulrich.based.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.GetMultipleContents
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.BoardDoc
import com.friedrichulrich.based.BoardOutbox
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Routes
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.text
import java.io.File
import java.io.InputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/** Every button of a board is as large as a finger needs it. */
private val Key = 48.dp
private val BoardCard = RoundedCornerShape(20.dp)

/**
 * A whiteboard. The surface moves under the finger (BoardField), the tools lie below it, and above them what belongs to the
 * tool in hand or to the chosen objects. Which tools there are, the workspace says (apps/web/src/mobile/NativeBoard.tsx).
 */
@Composable
fun BoardScreen(shell: Shell, page: String) {
    val store = shell.store
    val doc = remember(page) { store.board(page).also { it.waitsIn(BoardOutbox.of(shell.context)) } }
    val room = LocalRoom.current
    val model = doc.model
    Column(Modifier.fillMaxSize().background(palette.ground).padding(top = room.top).semantics { testTag = "screen-board" }) {
        if (model == null) Box(Modifier.fillMaxSize(), Alignment.Center) { Ring() } else {
            BoardHead(store, doc, model)
            BoardBody(shell, doc, model, room.bottom)
        }
    }
}

/** Only to this board: if another one lies there by now, nothing happens. */
private fun Store.tell(doc: BoardDoc, name: String, vararg values: Any?) = act(Part.board, name, *values, seat = doc.id)

// Head

@Composable
private fun BoardHead(store: Store, doc: BoardDoc, model: BoardModel) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 4.dp).heightIn(min = Key), verticalAlignment = Alignment.CenterVertically) {
        val slide = model.present
        if (slide != null) {
            Words("${slide.at} of ${slide.of}", Modifier.padding(start = 4.dp), Type.body.semi().digits(), lines = 1)
            Words(slide.title, Modifier.weight(1f).padding(horizontal = 8.dp), color = palette.quiet, lines = 1)
            BoardSign(store, "xmark", "Stop presenting", "present-end") { store.tell(doc, "present", false) }
            return@Row
        }
        if (model.readOnly == true) Words("View only", Modifier.padding(start = 4.dp), Type.sub, palette.quiet) else {
            BoardSign(store, "arrow.uturn.left", "Undo", "undo", model.undo == true) { store.tell(doc, "undo") }
            BoardSign(store, "arrow.uturn.right", "Redo", "redo", model.redo == true) { store.tell(doc, "redo") }
        }
        Fill()
        // While someone writes the board stays with the text.
        val fits = model.count > 0 && model.edit == null
        Box(Modifier.heightIn(min = Key).clip(CircleShape).clickable(fits, "Show the whole board", Role.Button) { store.haptics.play(Haptics.Kind.Selection); store.tell(doc, "fit") }.semantics { contentDescription = "Show the whole board"; testTag = "board-fit" }, Alignment.Center) {
            Box(Modifier.heightIn(min = 36.dp).background(palette.raised.copy(alpha = if (fits) 1f else 0.4f), CircleShape).padding(horizontal = 14.dp), Alignment.Center) {
                Words("Fit", style = Type.sub.semi(), color = palette.text.copy(alpha = if (fits) 1f else 0.4f), lines = 1)
            }
        }
        if (model.count > 0) MenuBox({ listOfNotNull(
            Entry("Select all", "checkmark") { store.haptics.play(Haptics.Kind.Soft); store.tell(doc, "all") },
            if (model.slides != null) Entry("Present frames", "rectangle.on.rectangle") { store.haptics.play(Haptics.Kind.Soft); store.tell(doc, "present", true) } else null,
        ) }) { open -> SignButton("ellipsis", "Board options", Modifier.size(Key).semantics { testTag = "board-more" }, act = open) }
    }
}

@Composable
private fun BoardSign(store: Store, symbol: String, label: String, id: String, enabled: Boolean = true, act: () -> Unit) =
    SignButton(symbol, label, Modifier.size(Key).semantics { testTag = "board-$id" }, enabled = enabled) { store.haptics.play(Haptics.Kind.Soft); act() }

// Board

@Composable
private fun BoardBody(shell: Shell, doc: BoardDoc, model: BoardModel, below: Dp) {
    val store = shell.store
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val ground = palette.ground.toArgb()
    /** How high the tools are, in pixels. */
    var foot by remember { mutableIntStateOf(0) }
    val high = with(density) { foot.toDp() }
    val covered = below + if (foot > 0) high + 12.dp else 0.dp
    val field = remember(doc, density.density) { BoardField(shell.context, store, doc, scope, density.density, ground) }
    DisposableEffect(field) { onDispose { field.close() } }
    SideEffect { field.ground = ground; field.show(model, covered.value.toDouble()) }
    val adding = remember(doc) { BoardFiles(shell, doc.id, scope) }

    Box(Modifier.fillMaxSize().semantics { isTraversalGroup = true }) {
        Box(Modifier.fillMaxSize().semantics { testTag = "board-field"; contentDescription = "Whiteboard" }) {
            key(field) { AndroidView({ field }, Modifier.fillMaxSize().clipToBounds()) }
        }
        // For TalkBack each object is a button. A finger goes through them to the board. The smaller lie above: Compose leaves
        // out what is wholly covered.
        Box(Modifier.fillMaxSize().semantics { isTraversalGroup = true }) {
            field.spots.forEachIndexed { at, spot ->
                key(spot.item.id) {
                    Box(Modifier.offset(spot.place.x.dp, spot.place.y.dp).size(spot.place.w.dp, spot.place.h.dp).zIndex(-(spot.place.w * spot.place.h).toFloat()).semantics {
                        contentDescription = spot.item.label
                        role = Role.Button
                        testTag = "board-object"
                        traversalIndex = at.toFloat()
                        onClick { field.press(spot.item); true }
                    })
                }
            }
        }
        val empty = model.empty
        if (!doc.whole) Box(Modifier.fillMaxSize().padding(bottom = covered), Alignment.Center) { Ring() } else if (empty != null && doc.strokes.isEmpty()) BoardHint(empty, covered)
        if (model.edit != null) BoardBar(store, field, model.edit, below)
        Column(Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp).padding(bottom = below + 8.dp).onSizeChanged { foot = it.height }, Arrangement.spacedBy(8.dp)) {
            adding.fault?.let { words -> BoardPlate {
                Row(Modifier.padding(start = 16.dp, end = 4.dp)) {
                    Words(words, Modifier.weight(1f).padding(vertical = 14.dp).semantics { liveRegion = LiveRegionMode.Polite }, Type.sub)
                    BoardSign(store, "xmark", "Close", "fault") { adding.fault = null }
                }
            } }
            if (adding.count > 0 || (model.busy ?: 0) > 0) Row(Modifier.background(palette.panel, CircleShape).border(1.dp, palette.raised, CircleShape).heightIn(min = 36.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Ring(16.dp)
                Words("Adding…", style = Type.sub, color = palette.quiet)
            }
            if (model.present == null && model.edit == null) {
                model.pen?.let { BoardPens(store, doc, it) }
                model.chosen?.let { BoardChosen(store, doc, it) }
                model.tools?.let { BoardTools(store, doc, it, model, adding) }
            }
        }
    }
}

/** Over the empty surface, which already takes a stroke. */
@Composable
private fun BoardHint(empty: Empty, covered: Dp) {
    Box(Modifier.fillMaxSize().padding(bottom = covered).padding(horizontal = 40.dp), Alignment.Center) {
        Column(Modifier.semantics(mergeDescendants = true) { testTag = "board-empty" }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Words(empty.title, style = Type.body.semi(), align = TextAlign.Center)
            Words(empty.text, style = Type.sub, color = palette.quiet, align = TextAlign.Center)
        }
    }
}

/** Above the keyboard: the way out, and for a note the next one. */
@Composable
private fun BoxScope.BoardBar(store: Store, field: BoardField, edit: BoardModel.Edit, below: Dp) {
    val keys = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
    // The back gesture puts the keyboard away, and with it the writing.
    var typed by remember(field) { mutableStateOf(false) }
    LaunchedEffect(keys > 0.dp) { if (keys > 0.dp) typed = true else if (typed) { typed = false; field.hand(false) } }
    // Once it has come to rest, and with this bar above it.
    val covers = maxOf(keys, below) + 4.dp + Key + 8.dp
    LaunchedEffect(field, covers) { delay(60); field.typing(covers.value.toDouble()) }
    Row(Modifier.align(Alignment.BottomEnd).padding(horizontal = 12.dp).padding(bottom = maxOf(keys, below) + 4.dp).floats().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (edit.next == true) TextButton("Next note", Modifier.heightIn(min = Key).semantics { testTag = "board-next" }) { store.haptics.play(Haptics.Kind.Soft); field.hand(true) }
        TextButton("Done", Modifier.heightIn(min = Key).semantics { testTag = "board-done" }, palette.accent, Type.body.semi()) { store.haptics.play(Haptics.Kind.Soft); field.hand(false) }
    }
}

// Tools

/** Lies over the board and keeps the finger from it. */
@Composable
private fun BoardPlate(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val shade = Color.Black.copy(alpha = 0.3f)
    Box(modifier.fillMaxWidth().then(if (palette.dark) Modifier else Modifier.shadow(8.dp, BoardCard, ambientColor = shade, spotColor = shade)).background(palette.panel, BoardCard).border(1.dp, palette.raised, BoardCard).clip(BoardCard).pointerInput(Unit) {}) { content() }
}

/** Between groups. */
@Composable
private fun BoardLine() = Box(Modifier.padding(horizontal = 6.dp).size(1.dp, 24.dp).background(palette.raised))

/** A row that slides under the finger, and to what is chosen in it. */
@Composable
private fun BoardShelf(start: Dp = 8.dp, content: @Composable RowScope.() -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = start, end = 8.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, content = content)

/** One of several, of which one is on. */
@Composable
private fun BoardKey(store: Store, label: String, id: String, on: Boolean, state: String? = null, ring: Boolean = false, act: () -> Unit, content: @Composable () -> Unit) {
    val reach = remember { BringIntoViewRequester() }
    LaunchedEffect(on) { if (on) reach.bringIntoView() }
    Box(Modifier.bringIntoViewRequester(reach).size(Key).clip(RoundedCornerShape(14.dp)).background(if (on && !ring) palette.raised else Color.Transparent)
        .clickable(role = Role.Button) { store.haptics.play(Haptics.Kind.Selection); act() }
        .semantics { contentDescription = label; testTag = "board-$id"; if (state == null) selected = on else stateDescription = state }, Alignment.Center) { content() }
}

@Composable
private fun BoardTools(store: Store, doc: BoardDoc, tools: List<BoardModel.Tool>, model: BoardModel, adding: BoardFiles) {
    val photos = rememberLauncherForActivityResult(PickMultipleVisualMedia(10)) { adding.add(it) }
    val files = rememberLauncherForActivityResult(GetMultipleContents()) { adding.add(it) }
    BoardPlate(Modifier.semantics { testTag = "board-tools" }) {
        BoardShelf {
            for (tool in tools) key(tool.id) {
                if (tool.group == true) BoardLine()
                BoardKey(store, tool.label, "tool-" + tool.id, tool.id == model.tool, act = { store.tell(doc, "tool", tool.id) }) { SignView(tool.symbol, size = 23.dp) }
            }
            val adds = model.adds.orEmpty()
            if (adds.isNotEmpty()) BoardLine()
            for (add in adds) key("add-" + add.id) {
                if (add.id == "file") MenuBox({ listOf(
                    Entry("Photos", "photo") { adding.fault = null; runCatching { photos.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }.onFailure { adding.say("No app can choose photos.") } },
                    Entry("Files", "folder") { adding.fault = null; runCatching { files.launch("*/*") }.onFailure { adding.say("No app can choose files.") } },
                ) }) { open -> SignButton(add.symbol, add.label, Modifier.size(Key).semantics { testTag = "board-add-file" }, act = open) }
                else BoardSign(store, add.symbol, add.label, "add-" + add.id) { store.tell(doc, add.id) }
            }
        }
    }
}

// Pen

@Composable
private fun inkOf(doc: BoardDoc, name: String): Color = doc.inks[name]?.let { Color(it) } ?: palette.text

@Composable
private fun BoardSwatch(store: Store, doc: BoardDoc, choice: BoardModel.Ink, id: String, act: () -> Unit) {
    val on = choice.on == true
    BoardKey(store, choice.label, id, on, ring = true, act = act) {
        Box(Modifier.size(32.dp).border(2.dp, if (on) palette.text else Color.Transparent, CircleShape).padding(3.dp).background(inkOf(doc, choice.ink), CircleShape).border(1.dp, palette.text.copy(alpha = 0.18f), CircleShape))
    }
}

@Composable
private fun BoardPens(store: Store, doc: BoardDoc, pen: BoardModel.Pen) {
    BoardPlate(Modifier.semantics { testTag = "board-pens" }) {
        BoardShelf {
            for (color in pen.colors) key("ink-" + color.id) { BoardSwatch(store, doc, color, "ink-" + color.id) { store.tell(doc, "ink", mapOf("color" to color.id)) } }
            BoardLine()
            for (width in pen.widths) key("width-${width.id}") {
                BoardKey(store, width.label, "width-${width.id}", width.id == pen.width, act = { store.tell(doc, "ink", mapOf("width" to width.id)) }) {
                    Box(Modifier.size(22.dp, width.size.coerceIn(2.0, 20.0).dp).background(inkOf(doc, pen.ink), CircleShape))
                }
            }
            BoardLine()
            // A pen kept for later. Tapped while it is in use, it is forgotten.
            for (kept in pen.saved) key("saved-${kept.id}") {
                BoardKey(store, kept.label, "saved-${kept.id}", kept.on == true, if (kept.on == true) "In use. Tap to remove this pen" else null, act = { store.tell(doc, "saved", kept.id, kept.on == true) }) {
                    SignView(if (kept.marker == true) "highlighter" else "pencil.tip", size = 22.dp, color = inkOf(doc, kept.ink))
                }
            }
            if (pen.saves == true) BoardSign(store, "plus", "Remember this pen", "save") { store.tell(doc, "save") }
            pen.snap?.let { on -> BoardKey(store, "Hold for a clean shape", "snap", on, if (on) "On" else "Off", act = { store.tell(doc, "snap") }) { SignView("square.on.circle", size = 23.dp) } }
        }
    }
}

// Selection

@Composable
private fun BoardChosen(store: Store, doc: BoardDoc, chosen: BoardModel.Chosen) {
    // What is wanted most stands there itself, as far as there is room beside the name, the menu and the way out.
    val room = ((LocalConfiguration.current.screenWidthDp - 24 - 20 - 72 - 96) / 48).coerceAtLeast(0)
    val quick = if (LocalDensity.current.fontScale > 1.6f) emptyList() else listOf("text", "open", "duplicate", "delete").mapNotNull { id -> chosen.actions.firstOrNull { it.id == id } }.take(room)
    BoardPlate(Modifier.semantics { testTag = "board-selection" }) {
        Column(Modifier.padding(vertical = 4.dp)) {
            Row(Modifier.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Words(chosen.title, Modifier.weight(1f).padding(end = 8.dp), Type.sub.semi(), lines = 1)
                for (action in quick) BoardSign(store, action.symbol ?: "ellipsis", action.label, "do-" + action.id) { store.tell(doc, "action", action.id, "", chosen.key) }
                // The rest: what stands there itself is not said twice.
                if (chosen.actions.size > quick.size) MenuBox({ (chosen.actions - quick.toSet()).map { boardEntry(store, doc, it, chosen.key) } }) { open ->
                    SignButton("ellipsis", "More for the selection", Modifier.size(Key).semantics { testTag = "board-actions" }, act = open)
                }
                BoardSign(store, "xmark", "Clear selection", "clear") { store.tell(doc, "clear", chosen.key) }
            }
            for (row in chosen.rows) key(row.id) {
                BoardShelf(16.dp) {
                    Words(row.label, Modifier.padding(end = 8.dp), Type.foot, palette.quiet, 1)
                    for (color in row.colors) key(color.id) { BoardSwatch(store, doc, color, row.id + "-" + color.id) { store.tell(doc, "color", row.id, color.id, chosen.key) } }
                }
            }
        }
    }
}

/** `key` says for which selection it was drawn: by the time a tap arrives there may be another one. */
private fun boardEntry(store: Store, doc: BoardDoc, action: RowAction, key: Int): Entry = Entry(action.label, action.symbol ?: "ellipsis", danger = action.danger == true, choices = action.choices?.map { choice ->
    Entry(choice.label, choice.symbol, on = choice.on) { store.haptics.play(Haptics.Kind.Selection); store.tell(doc, "action", action.id, choice.id, key) }
}) { store.haptics.play(if (action.danger == true) Haptics.Kind.Light else Haptics.Kind.Soft); store.tell(doc, "action", action.id, "", key) }

// Files

private const val BOARD_PIECE = 3 shl 20
private const val BOARD_MOST = 100L shl 20
private class BoardFault(message: String) : Exception(message)

/** Photos and files on their way to the board, piece by piece: a large one in a single message would stop the finger.
 *  They belong to this board: `scope` ends with it, and the workspace refuses a piece for another page. */
private class BoardFiles(private val shell: Shell, private val page: String, private val scope: CoroutineScope) {
    /** The workspace takes one file at a time. */
    private val turn = Mutex()
    var count by mutableStateOf(0); private set
    var fault by mutableStateOf<String?>(null)

    fun say(words: String) { fault = words; shell.haptics.play(Haptics.Kind.Warning) }

    fun add(all: List<Uri>) {
        // Another app must not make Based read its own files for it.
        val own = all.filter { it.scheme == "content" && it.authority?.startsWith(shell.context.packageName) != true }
        if (own.isEmpty()) return
        count += own.size
        // One after the other: ten photos at once would not fit into memory.
        scope.launch { turn.withLock { for (uri in own) { try { add(uri) } finally { count-- } } } }
    }

    private suspend fun add(uri: Uri) {
        val context = shell.context
        var name = "File"
        var copy: File? = null
        try {
            val (given, size) = withContext(Dispatchers.IO) { boardFacts(context, uri) }
            name = given
            if (size > BOARD_MOST) throw BoardFault(large(name))
            val type = withContext(Dispatchers.IO) { context.contentResolver.getType(uri) } ?: "application/octet-stream"
            // The web view can't show the photos of an iPhone or of some cameras (HEIC).
            val plain = type == "image/heic" || type == "image/heif"
            val file = withContext(Dispatchers.IO) { MainActivity.keep(context, given, ByteArray(0)) }
            copy = file
            withContext(Dispatchers.IO) {
                if (plain) {
                    val picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                        // 50 million points are 200 MB. Beyond that half the width is more than a board can show.
                        if (info.size.width.toLong() * info.size.height > 50_000_000) decoder.setTargetSampleSize(2)
                    }
                    if (!file.outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, 90, it) }) throw BoardFault(unread(given))
                }
                else (context.contentResolver.openInputStream(uri) ?: throw BoardFault(unread(given))).use { from -> file.outputStream().use { boardCopy(from, it, given) } }
            }
            if (plain) name = given.substringBeforeLast('.') + ".jpg"
            hand(name, if (plain) "image/jpeg" else type, file)
            shell.haptics.play(Haptics.Kind.Success)
        } catch (stop: kotlinx.coroutines.CancellationException) { throw stop }
        catch (wrong: Exception) { say((wrong as? BoardFault)?.message ?: unread(name)) }
        catch (_: OutOfMemoryError) { say(unread(name)) }
        finally { copy?.delete() }
    }

    /** The first question goes without content: the workspace may refuse before anything is sent. */
    private suspend fun hand(name: String, type: String, file: File) {
        val size = file.length()
        tell(name, type, size, 0, "")
        file.inputStream().use { from ->
            val piece = ByteArray(BOARD_PIECE)
            var at = 0L
            while (at < size) {
                val (read, data) = withContext(Dispatchers.IO) { val read = boardFill(from, piece); read to Base64.encodeToString(piece, 0, read, Base64.NO_WRAP) }
                if (read == 0) throw BoardFault(unread(name))
                tell(name, type, size, at, data)
                at += read
            }
        }
    }

    private suspend fun tell(name: String, type: String, size: Long, at: Long, data: String) {
        val said = shell.store.ask(Part.board, "take", name, type, size, at, data, page, seat = page) as? JsonObject ?: throw BoardFault("“$name” couldn’t be added. Try again.")
        said["say"].text?.let { throw BoardFault(it) }
    }
}

private fun unread(name: String) = "“$name” couldn’t be read."
/** In the words of the workspace, which would refuse it anyway. */
private fun large(name: String) = "“$name” is larger than 100 MB. Files of that size can’t be stored."

/** Not every app says how large its file is. */
private fun boardCopy(from: InputStream, to: java.io.OutputStream, name: String) {
    val piece = ByteArray(1 shl 16)
    var all = 0L
    while (true) {
        val count = from.read(piece)
        if (count < 0) return
        all += count
        if (all > BOARD_MOST) throw BoardFault(large(name))
        to.write(piece, 0, count)
    }
}

/** What a file is called and how large it is, 0 when its app doesn't say. */
private fun boardFacts(context: Context, uri: Uri): Pair<String, Long> = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) Routes.fileName(it.getString(0) ?: "File") to it.getLong(1) else null }
}.getOrNull() ?: ("File" to 0L)

/** Fills the piece as far as there is something, because a stream may give less at once. */
private fun boardFill(from: InputStream, piece: ByteArray): Int {
    var count = 0
    while (count < piece.size) { val more = from.read(piece, count, piece.size - count); if (more < 0) break; count += more }
    return count
}
