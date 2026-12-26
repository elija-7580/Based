// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.Toast
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.UUID
import kotlin.concurrent.thread

/** "Add to Based" in the share sheet of Android. Text, links and pictures wait in the queue until the workspace is open. */
class ShareActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val given = intent
        // The permission to read what was shared ends with this activity, so it stays until all is stored.
        thread(name = "share") {
            val said = try { store(given); "Added to Based" } catch (error: Exception) {
                (error as? CaptureQueue.TooLarge)?.message ?: "Select a photo, a web link or some text."
            }
            runOnUiThread { Toast.makeText(applicationContext, said, Toast.LENGTH_SHORT).show(); finish() }
        }
    }

    private fun store(given: Intent) = CaptureQueue.of(this).Batch().use { batch ->
        val now = System.currentTimeMillis()
        val files = files(given)
        files.forEachIndexed { index, uri ->
            // Another app must not make Based read its own files for it.
            require(uri.scheme == "content" && uri.authority?.startsWith(packageName) != true)
            val mime = contentResolver.getType(uri)?.takeIf { it.startsWith("image/") } ?: throw IOException("Not a picture.")
            batch.append(Capture(UUID.randomUUID().toString(), now + index, "share", mime, Routes.fileName(name(uri) ?: "Photo")), bytes(uri))
        }
        val text = given.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        // The words beside a picture. Its subject is only a file name most of the time.
        if (files.isNotEmpty() && text.isNotEmpty()) batch.append(Capture(UUID.randomUUID().toString(), now + files.size, "share", "text/plain", "Shared.txt"), text.toByteArray())
        if (files.isEmpty()) {
            val title = given.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()?.trim().orEmpty()
            val whole = if (title.isNotEmpty() && title !in text) "$title\n$text" else text
            require(whole.isNotBlank())
            batch.append(Capture(UUID.randomUUID().toString(), now, "share", "text/plain", "Shared.txt"), whole.toByteArray())
        }
        batch.commit()
    }

    private fun files(given: Intent): List<Uri> = when {
        given.action == Intent.ACTION_SEND_MULTIPLE ->
            (if (Build.VERSION.SDK_INT >= 33) given.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") given.getParcelableArrayListExtra(Intent.EXTRA_STREAM)).orEmpty()
        else -> listOfNotNull(if (Build.VERSION.SDK_INT >= 33) given.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") given.getParcelableExtra(Intent.EXTRA_STREAM))
    }

    private fun name(uri: Uri) = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }

    private fun bytes(uri: Uri): ByteArray = contentResolver.openInputStream(uri)?.use { readAtMost(it, CaptureQueue.MAX) } ?: throw IOException("Unreadable.")
}

/** Stops reading at the limit instead of filling the memory first. */
fun readAtMost(from: java.io.InputStream, limit: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val part = ByteArray(64 * 1024)
    while (true) {
        val count = from.read(part)
        if (count < 0) return out.toByteArray()
        if (out.size() + count > limit) throw CaptureQueue.TooLarge()
        out.write(part, 0, count)
    }
}
