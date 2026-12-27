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
    /** One share, however often its window is made anew (the phone is turned, the look of the system changes). */
    private lateinit var share: String

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        share = state?.getString(SHARE) ?: UUID.randomUUID().toString()
        val running = share in windows
        windows[share] = this
        // It is being stored already. This window only waits for it.
        if (running) return
        val given = intent
        // The permission to read what was shared ends with this activity, so it stays until all is stored.
        thread(name = "share") {
            val said = try { store(given); "Added to Based" } catch (error: Exception) {
                refusal(error, filesDir.usableSpace)
            }
            runOnUiThread { Toast.makeText(applicationContext, said, Toast.LENGTH_SHORT).show(); windows.remove(share)?.finish() }
        }
    }

    override fun onSaveInstanceState(state: Bundle) { super.onSaveInstanceState(state); state.putString(SHARE, share) }

    private fun store(given: Intent) {
        val queue = CaptureQueue.of(this)
        // Android ended the app right after it was stored, and begins the window again.
        if (queue.holds(share)) return
        queue.Batch(share).use { batch ->
            val now = System.currentTimeMillis()
            shared(given).forEachIndexed { index, piece ->
                val (uri, text) = piece
                val id = UUID.randomUUID().toString()
                if (uri == null) { batch.append(Capture(id, now + index, "share", "text/plain", "Shared.txt"), text.orEmpty().toByteArray()); return@forEachIndexed }
                // Another app must not make Based read its own files for it.
                require(uri.scheme == "content" && uri.authority?.startsWith(packageName) != true)
                val type = contentResolver.getType(uri).orEmpty()
                val mime = if (type.startsWith("image/")) type else if (type.startsWith("text/")) "text/plain" else throw Refused("This kind of file can’t be added here. Share a photo, a link or text.")
                batch.append(Capture(id, now + index, "share", mime, Routes.fileName(name(uri) ?: if (mime == "text/plain") "Shared.txt" else "Photo")), bytes(uri))
            }
            batch.commit()
        }
    }

    /** Pictures and words in their order. */
    private fun shared(given: Intent): List<Pair<Uri?, String?>> {
        val several = given.action == Intent.ACTION_SEND_MULTIPLE
        val streams: List<Uri> = if (several) (if (Build.VERSION.SDK_INT >= 33) given.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") given.getParcelableArrayListExtra(Intent.EXTRA_STREAM)).orEmpty()
            else listOfNotNull(if (Build.VERSION.SDK_INT >= 33) given.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else @Suppress("DEPRECATION") given.getParcelableExtra(Intent.EXTRA_STREAM))
        val texts = (if (several) given.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT) else null) ?: listOfNotNull(given.getCharSequenceExtra(Intent.EXTRA_TEXT))
        val clip = given.clipData?.let { clip -> (0 until clip.itemCount).map(clip::getItemAt) }.orEmpty()
        return pieces(streams, texts.map { it: CharSequence? -> it?.toString().orEmpty() }, clip.mapNotNull { it.uri }, clip.mapNotNull { it.text?.toString() }, given.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(), given.type?.startsWith("image/") == true)
    }

    private fun name(uri: Uri) = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }

    private fun bytes(uri: Uri): ByteArray {
        val made = try { contentResolver.openInputStream(uri)?.use { readAtMost(it, CaptureQueue.MAX) } } catch (error: CaptureQueue.TooLarge) { throw error } catch (_: Exception) { null }
        return made?.takeIf { it.isNotEmpty() } ?: throw Refused("This file could not be read. Open it in its app and share it again.")
    }
}

/** What was shared can't be taken, in words for whoever shared it. */
internal class Refused(message: String) : IOException(message)

/** Why nothing was added. `room`: so many bytes are free. */
internal fun refusal(error: Exception, room: Long): String = when {
    error is Refused || error is CaptureQueue.TooLarge -> error.message.orEmpty()
    error is IOException -> if (room < CaptureQueue.MAX) "There is not enough free storage on this device." else "This could not be stored. Try again."
    else -> "Select a photo, a web link or some text."
}

private const val SHARE = "share"
/** Shares being stored, each with the window that waits for it. Only touched by the main thread. */
private val windows = HashMap<String, ShareActivity>()

/** What was shared, each thing once: a file or some words. Android copies the extras into the clip, so that one only counts for what
 *  they leave out. Beside words that are no picture's (`images`), a file in it is only a preview of the link. */
internal fun <T : Any> pieces(streams: List<T>, texts: List<String>, clipFiles: List<T>, clipTexts: List<String>, subject: String?, images: Boolean): List<Pair<T?, String?>> {
    val said = texts.map { it.trim() }
    val files = streams.ifEmpty { if (images || said.all { it.isEmpty() }) clipFiles else emptyList() }.distinct()
    val words = if (said.any { it.isNotEmpty() }) said else clipTexts.map { it.trim() }
    if (files.isEmpty()) {
        val text = words.filter { it.isNotEmpty() }.joinToString("\n")
        val title = subject?.trim().orEmpty()
        val whole = if (title.isNotEmpty() && title !in text) "$title\n$text" else text
        require(whole.isNotBlank())
        return listOf(null to whole)
    }
    // The words beside a picture. Its subject is only a file name most of the time.
    if (words.size == files.size) return files.zip(words).flatMap { (file, text) -> listOfNotNull(file to null, if (text.isEmpty()) null else null to text) }
    return files.map { it to null } + words.filter { it.isNotEmpty() }.map { null to it }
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
