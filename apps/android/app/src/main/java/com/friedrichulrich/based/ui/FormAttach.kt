// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.GetContent
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Routes
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Shots
import com.friedrichulrich.based.externalFile
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.text
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/** So much goes through the bridge at once. */
internal const val PIECE = 3 shl 20
internal class Fault(message: String) : Exception(message)

/** A photo from the library, one just taken, or a file, for a form (apps/web/src/mobile/nativeForm.ts, `attach`). It goes to
 *  the workspace piece by piece. How large it may be and what becomes of it is decided there. */
@Composable
fun FormAttach(shell: Shell, part: Part, item: FormModel.Item, enabled: Boolean, carried: Carried, modifier: Modifier = Modifier, seat: String? = shell.store.seat(part)) {
    val context = shell.context
    val scan = carried.scan
    var arrived by carried::arrived
    fun into(name: String) = Upload(shell, part, name, seat, carried.turn)

    /** `false` when one is on its way already. */
    fun run(name: () -> String, work: suspend (Upload) -> Unit): Boolean {
        if (arrived != null) return false
        carried.say(null)
        arrived = 0.0
        val way = into(item.id)
        shell.scope.launch {
            try { work(way); shell.haptics.play(Haptics.Kind.Success) }
            catch (stop: CancellationException) { throw stop }
            // Whoever has closed the form has given up the file too.
            catch (wrong: Exception) { if (!way.stands) return@launch; carried.say((wrong as? Fault)?.message ?: "“${name()}” could not be read."); shell.haptics.play(Haptics.Kind.Error) }
            finally { arrived = null }
        }
        return true
    }
    suspend fun hand(way: Upload, name: String, type: String, file: File) = way.hand(name, type, file) { arrived = it }
    /** The form a photo is kept for, `null` where none may wait for its return: a guest has no workspace it could belong to. */
    val kept = if (part == Part.form && shell.bars?.room != null) shell.store.form?.id?.takeIf { Shots.kind(it) != null } else null
    /** A photo goes from the phone once it is in its place, or once nobody wants it any more. After a fault, or when Based has to end, it is offered again. */
    suspend fun bring(way: Upload, photo: File) {
        var done = false
        try { hand(way, "Photo.jpg", "image/jpeg", photo); done = true } finally { if (done || kept == null || !way.stands) shell.shots.end(photo) }
    }
    fun chosen(uri: Uri) {
        // Another app must not make Based read its own files for it.
        if (!externalFile(uri.scheme, uri.authority, context.packageName)) return
        var given = "File"
        run({ given }) { way ->
            // The app behind it may be slow, or ask a server first.
            val (facts, type) = withContext(Dispatchers.IO) { facts(context, uri) to (context.contentResolver.getType(uri) ?: "application/octet-stream") }
            val size = facts.second
            given = facts.first
            // Too large is said before anything is read.
            if (size > 0) way.tell(given, type, size, 0, "")
            val copy = withContext(Dispatchers.IO) { MainActivity.keep(context, given, ByteArray(0)) }
            try {
                // The web view can't show the photos of an iPhone or of some cameras (HEIC).
                val plain = type == "image/heic" || type == "image/heif"
                withContext(Dispatchers.IO) {
                    if (plain) jpeg(context, uri, copy, given)
                    else (context.contentResolver.openInputStream(uri) ?: throw Fault("“$given” could not be read.")).use { from -> copy.outputStream().use { copied(from, it, given) } }
                }
                if (plain) hand(way, given.substringBeforeLast('.') + ".jpg", "image/jpeg", copy) else hand(way, given, type, copy)
            } finally { copy.delete() }
        }
    }

    val photos = rememberLauncherForActivityResult(PickVisualMedia()) { it?.let(::chosen) }
    val files = rememberLauncherForActivityResult(GetContent()) { it?.let(::chosen) }
    val photo = rememberCamera(shell, { shell.shots.begin(shell.bars?.room, kept, item.id).also { carried.taking = it.path } }, { carried.taking = null; shell.shots.end(it) }, carried::say) { file ->
        carried.taking = null
        when {
            file.length() == 0L -> { shell.shots.end(file); carried.say("The photo could not be read. Take it again.") }
            // Another form stands here by now. It doesn't get the photo, but may offer it.
            kept != null && !into(item.id).stands -> {}
            !run({ "Photo.jpg" }) { way -> bring(way, file) } -> shell.shots.end(file)
        }
    }
    // One that was taken and never arrived, because Based had to end or the form was gone. It lies there until somebody says what it is for.
    var left by remember { mutableStateOf<LeftPhoto?>(null) }
    var asked by remember { mutableIntStateOf(0) }
    val idle = arrived == null
    val seen = LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(kept, idle, seen, asked) {
        val room = shell.bars?.room
        left = if (kept == null || !idle) null else withContext(Dispatchers.IO) { shell.shots.waiting(room, kept, item.id, carried.taking)?.let { file -> glimpse(file)?.let { LeftPhoto(file, it) } } }
    }
    // A page belongs to the form the camera was opened from. With that one gone, also when the same one stands there again, so is the page.
    val page = rememberCamera(shell, { MainActivity.keep(context, "Page.jpg", ByteArray(0)) }, { it.delete() }, { why, locked -> if (scan.open) scan.say(why, locked) else carried.say(why, locked) }) { file ->
        if (into(item.id).stands) scan.read(shell, file) else file.delete()
    }

    Column(modifier) {
        MenuBox({
            val camera = context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
            listOfNotNull(
                if (camera) Entry("Take photo", "camera", pick = photo) else null,
                if (camera && item.scan != null) Entry("Scan document", "doc.text") { carried.say(null); scan.aim(null); page() } else null,
                Entry("Photos", "photo.on.rectangle") { runCatching { photos.launch(PickVisualMediaRequest(PickVisualMedia.ImageAndVideo)) }.onFailure { carried.say("No app can choose photos.") } },
                Entry("Files", "folder") { runCatching { files.launch("*/*") }.onFailure { carried.say("No app can choose files.") } },
            )
        }) { open ->
            Row(Modifier.press(enabled && arrived == null, item.label, act = open).heightIn(min = 52.dp).padding(vertical = 8.dp).semantics { testTag = "form-" + item.id }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                SignView(item.symbol ?: "paperclip", color = palette.quiet)
                Words(item.label, Modifier.weight(1f))
                arrived?.let { Box(Modifier.semantics { contentDescription = "Loading" }) { if (it > 0) PartRing(it) else Ring() } }
            }
        }
        carried.fault?.let { Refusal(shell, it, carried.locked, Modifier.padding(bottom = 12.dp)) }
        left?.let { one ->
            LeftPhotoView(one, enabled, { shell.haptics.play(Haptics.Kind.Light); left = null; shell.shots.end(one.file); asked++ }) { left = null; run({ "Photo.jpg" }) { way -> bring(way, one.file) } }
        }
    }
    if (scan.open) ScanSheet(shell, scan, { at -> scan.aim(at); page() }) {
        item.scan?.let { scan.send(shell, into(it)) } ?: scan.say("The scan couldn’t be added. Try again.")
    }
}

/** A photo that waits, and what it shows. */
private class LeftPhoto(val file: File, val picture: ImageBitmap)

/** It is shown, so nobody puts a picture into a note that it isn't for. */
@Composable
private fun LeftPhotoView(photo: LeftPhoto, enabled: Boolean, drop: () -> Unit, add: () -> Unit) {
    Column(Modifier.padding(top = 4.dp, bottom = 14.dp).semantics { testTag = "form-shot" }, Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Image(photo.picture, "Photo that wasn’t added", Modifier.size(56.dp).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Crop)
            Words("A photo you took wasn’t added. Is it for this note?", Modifier.weight(1f), Type.sub)
        }
        Buttons {
            SoftButton("Delete photo", it.semantics { testTag = "form-shot-delete" }, enabled, true, act = drop)
            SoftButton("Add photo", it.semantics { testTag = "form-shot-add" }, enabled, act = add)
        }
    }
}

/** A small view of a photo, upright. Nothing for one the camera hasn't finished. */
private fun glimpse(photo: File): ImageBitmap? = runCatching {
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(photo)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSampleSize(maxOf(1, minOf(info.size.width, info.size.height) / 240))
    }.asImageBitmap()
}.getOrNull()

/** The camera of the phone, for one picture at a time. `make` says where it goes, `drop` gets a place nothing came to. `fail` gets
 *  why there is none, and whether only the settings of Android help. */
@Composable
private fun rememberCamera(shell: Shell, make: () -> File, drop: (File) -> Unit, fail: (String, Boolean) -> Unit, taken: (File) -> Unit): () -> Unit {
    val context = shell.context
    // The camera may cost the app its place in memory. Where the picture goes is still known then.
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { came ->
        val file = shot?.let(::File)
        shot = null
        if (file != null) { if (came) taken(file) else drop(file) }
    }
    fun take() {
        val file = runCatching(make).getOrElse { fail("There is no room for a photo.", false); return }
        shot = file.path
        runCatching { camera.launch(FileProvider.getUriForFile(context, context.packageName + ".files", file)) }.onFailure { shot = null; drop(file); fail("No app can take a photo.", false) }
    }
    // Based may use the camera for the code that pairs a device. Android then asks for it here as well.
    val allowed = rememberLauncherForActivityResult(RequestPermission()) { if (it) take() else fail("Based may not use the camera. Allow it in the settings of Android.", true) }
    return { if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) take() else allowed.launch(Manifest.permission.CAMERA) }
}

/** What becomes of a file. It belongs to the form and not to the row: rolled out of sight, that one begins anew while the file is still on its way. */
class Carried(val turn: Int = 0) {
    /** On its way: how much has arrived. */
    var arrived by mutableStateOf<Double?>(null)
    var fault by mutableStateOf<String?>(null)
        private set
    /** Only the settings of Android help. */
    var locked by mutableStateOf(false)
        private set
    /** Pages from the camera that become one PDF. */
    val scan = Scan()
    /** Where the camera puts the photo it is open for. */
    var taking: String? = null
    /** Something for the form isn't there yet. */
    val busy: Boolean get() = arrived != null || scan.open
    fun say(why: String?, locked: Boolean = false) { fault = why; this.locked = locked }
}

/** The way into the form a file was chosen in. Once another one stands there, nothing arrives any more, also when it has a field
 *  of the same name or is the same one opened once more: whoever has closed the form has given up the file too. `turn` is the
 *  opening the file was chosen in. */
internal class Upload(private val shell: Shell, private val part: Part, private val item: String, private val seat: String?, private val turn: Int) {
    private val form = shell.store.form?.id
    val stands get() = part != Part.form || (form != null && shell.store.form?.id == form && shell.store.formTurn == turn)
    /** True once the file is whole and in its place. */
    suspend fun tell(name: String, type: String, size: Long, at: Long, data: String): Boolean {
        if (!stands) throw CancellationException()
        val said = shell.store.ask(part, "take", item, name, type, size, at, data, seat = seat) as? JsonObject
        if (!stands) throw CancellationException()
        if (said == null) throw Fault("“$name” couldn’t be added. Try again.")
        said["say"].text?.let { throw Fault(it) }
        return said["done"].text == "true"
    }
    /** A whole file, piece by piece. `arrived` gets how much of it is there. */
    suspend fun hand(name: String, type: String, file: File, arrived: (Double) -> Unit = {}) {
        val size = file.length()
        tell(name, type, size, 0, "")
        var kept = false
        withContext(Dispatchers.IO) { file.inputStream() }.use { from ->
            val piece = ByteArray(PIECE)
            var at = 0L
            while (at < size) {
                val (count, data) = withContext(Dispatchers.IO) { val count = from.fill(piece); count to Base64.encodeToString(piece, 0, count, Base64.NO_WRAP) }
                if (count == 0) throw Fault("“$name” could not be read.")
                kept = tell(name, type, size, at, data)
                at += count
                arrived(at.toDouble() / size)
            }
        }
        // Only the workspace knows whether the file is in its place.
        if (!kept) throw Fault("“$name” couldn’t be added. Try again.")
    }
}

/** A picture in a form the web view can show. One with more points than any phone needs is read smaller, or the memory wouldn't do. */
private fun jpeg(context: Context, uri: Uri, to: File, name: String) {
    val image = try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSampleSize(sampleOf(info.size.width, info.size.height))
        }
    } catch (_: OutOfMemoryError) { throw Fault("“$name” is too large for the memory of this phone.") }
    if (!to.outputStream().use { image.compress(Bitmap.CompressFormat.JPEG, 90, it) }) throw Fault("“$name” could not be read.")
}

/** By how much a picture is read smaller, so that no more than 50 million points are left. */
internal fun sampleOf(width: Int, height: Int): Int { var by = 1; while (width.toLong() / by * (height / by) > 50_000_000) by *= 2; return by }

/** Not every app says how large its file is. The workspace takes less than this, so nothing beyond needs to be read. */
private const val MOST = 100L shl 20
internal fun copied(from: InputStream, to: OutputStream, name: String, most: Long = MOST) {
    val piece = ByteArray(1 shl 16)
    var all = 0L
    while (true) {
        val count = from.read(piece)
        if (count < 0) return
        all += count
        if (all > most) throw Fault("“$name” is too large.")
        to.write(piece, 0, count)
    }
}

/** What a file is called and how large it is, 0 when its app doesn't say. */
internal fun facts(context: Context, uri: Uri): Pair<String, Long> = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) Routes.fileName(it.getString(0) ?: "File") to it.getLong(1) else null }
}.getOrNull() ?: ("File" to 0L)

/** Fills the piece as far as there is something, because a stream may give less at once. */
internal fun InputStream.fill(piece: ByteArray): Int {
    var count = 0
    while (count < piece.size) { val more = read(piece, count, piece.size - count); if (more < 0) break; count += more }
    return count
}
