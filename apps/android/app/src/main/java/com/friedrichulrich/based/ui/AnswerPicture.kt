// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.text
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A picture in an answer. What lies in the workspace stands there at once. Another address is asked only after a tap:
 *  loading it already tells its owner that somebody reads this answer. */
@Composable
fun AnswerPicture(source: String, name: String, host: String?, store: Store, part: Part) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val title = name.ifEmpty { "Image" }
    var image by remember { mutableStateOf<ImageBitmap?>(heldPicture(source)) }
    var asked by remember { mutableIntStateOf(if (host == null) 1 else 0) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var large by remember { mutableStateOf(false) }
    /** The file is on its way to be shared. */
    var sharing by remember { mutableStateOf(false) }
    LaunchedEffect(asked) {
        if (asked == 0 || image != null) return@LaunchedEffect
        loading = true
        val made = picture(store, part, source)
        loading = false
        failed = made == null
        image = made
        // At the end of a conversation the last words stay in sight.
        if (made != null && part == Part.chat) store.turns.grew()
    }
    val load = { store.haptics.play(Haptics.Kind.Soft); asked++; Unit }
    val shape = RoundedCornerShape(14.dp)
    val seen = image
    if (seen != null) {
        // Never larger than it is: a small sign stays small.
        val ratio = seen.width.toFloat() / seen.height
        val enlarge = { store.haptics.play(Haptics.Kind.Soft); large = true }
        Box(Modifier.press(act = enlarge).sizeIn(minWidth = Finger, minHeight = Finger).semantics { contentDescription = title; testTag = "answer-picture"; onClick("Open it large") { enlarge(); true } }, Alignment.CenterStart) {
            Image(seen, null, Modifier.widthIn(max = minOf(seen.width.toFloat(), 360 * ratio).dp).fillMaxWidth().aspectRatio(ratio).clip(shape))
        }
        if (large) PictureView(title, seen, {
            if (!sharing) scope.launch {
                sharing = true
                // What stands in the answer may have been made smaller (`small` halves until it fits). What goes out is the file
                // itself, but one that is whole here is not asked for at a stranger's address again.
                val data = if (host == null || maxOf(seen.width, seen.height) >= 800) original(store, part, source) else null
                val made = withContext(Dispatchers.IO) { runCatching { keep(context, title, data, seen) }.getOrNull() }
                sharing = false
                // Closed meanwhile, nobody waits for it any more.
                if (large && (made == null || !MainActivity.send(context, made.first, made.second))) Toast.makeText(context, "This image could not be shared. Try again.", Toast.LENGTH_SHORT).show()
            }
        }) { large = false }
    } else Row(Modifier.fillMaxWidth().background(palette.well, shape).padding(start = 14.dp, end = 8.dp).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        SignView("photo", size = 22.dp, color = palette.quiet)
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(2.dp)) {
            Words(title, lines = 2)
            if (failed) Words("This image could not be loaded.", style = Type.foot, color = palette.quiet) else host?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
        }
        when {
            loading -> Box(Modifier.size(Finger), Alignment.Center) { Ring() }
            failed && host != null -> TextButton("Open link", color = palette.accent, style = Type.sub.semi()) { MainActivity.visit(context, source.toUri()) }
            failed -> TextButton("Try again", color = palette.accent, style = Type.sub.semi()) { load() }
            host != null -> Box(Modifier.semantics { testTag = "answer-picture-load" }) { TextButton("Load", color = palette.accent, style = Type.sub.semi()) { load() } }
        }
    }
}

/** The file as it is, as large as it is. */
private suspend fun original(store: Store, part: Part, source: String): ByteArray? =
    if (source.startsWith("https:") || source.startsWith("http:")) withContext(Dispatchers.IO) { runCatching { fetched(source) }.getOrNull() }
    else {
        val text = if (source.startsWith("data:")) source.substringAfter(',') else store.ask(part, "image", source).text
        withContext(Dispatchers.Default) { runCatching { Base64.decode(text, Base64.DEFAULT) }.getOrNull() }
    }

/** The picture as it came, or else as it stands here, and its kind. */
private fun keep(context: Context, name: String, data: ByteArray?, seen: ImageBitmap): Pair<File, String> {
    val kind = data?.let { BitmapFactory.Options().apply { inJustDecodeBounds = true }.also { size -> BitmapFactory.decodeByteArray(data, 0, data.size, size) }.outMimeType }
    val types = MimeTypeMap.getSingleton()
    val type = kind ?: "image/png"
    // "photo.jpg" keeps its name.
    val whole = if (types.getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) == type) name else name + "." + (types.getExtensionFromMimeType(type) ?: "png")
    if (kind != null) return MainActivity.keep(context, whole, data) to type
    return MainActivity.keep(context, whole, ByteArray(0)).apply { outputStream().use { check(seen.asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)) } } to type
}
