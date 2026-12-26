// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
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
        Box(Modifier.press(act = enlarge).sizeIn(minWidth = 44.dp, minHeight = 44.dp).semantics { contentDescription = title; testTag = "answer-picture"; onClick("Open it large") { enlarge(); true } }, Alignment.CenterStart) {
            Image(seen, null, Modifier.widthIn(max = minOf(seen.width.toFloat(), 360 * ratio).dp).fillMaxWidth().aspectRatio(ratio).clip(shape))
        }
        if (large) PictureView(title, seen, {
            scope.launch {
                val file = withContext(Dispatchers.IO) { runCatching { MainActivity.keep(context, "$title.png", ByteArray(0)).apply { outputStream().use { check(seen.asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)) } } }.getOrNull() }
                if (file != null) MainActivity.send(context, file, "image/png")
            }
        }) { large = false }
    } else Row(Modifier.fillMaxWidth().background(palette.well, shape).padding(start = 14.dp, end = 8.dp).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        SignView("photo", size = 22.dp, color = palette.quiet)
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(2.dp)) {
            Words(title, lines = 2)
            if (failed) Words("This image could not be loaded.", style = Type.foot, color = palette.quiet) else host?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) }
        }
        when {
            loading -> Box(Modifier.size(44.dp), Alignment.Center) { Ring() }
            failed && host != null -> TextButton("Open link", color = palette.accent, style = Type.sub.semi()) { MainActivity.visit(context, source.toUri()) }
            failed -> TextButton("Try again", color = palette.accent, style = Type.sub.semi()) { load() }
            host != null -> Box(Modifier.semantics { testTag = "answer-picture-load" }) { TextButton("Load", color = palette.accent, style = Type.sub.semi()) { load() } }
        }
    }
}
