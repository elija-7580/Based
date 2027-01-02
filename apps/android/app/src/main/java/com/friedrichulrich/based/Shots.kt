// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.Reader
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

/** Photos just taken, until they are in the form they were taken for. The camera may cost Based its place in memory: then a photo
 *  lies here and nobody waits for it. It is never put anywhere by itself. Where the same kind of form of the same workspace stands
 *  again, it is offered (ui/FormAttach.kt), for a day. The folder belongs to the app alone, and no name or text is kept with it. */
class Shots(private val folder: File, private val now: () -> Long = System::currentTimeMillis) {
    /** What the photo was taken for. */
    @Serializable
    private class Note(val room: String, val form: String, val item: String, val at: Long)

    /** An empty file for the camera. One nobody could offer again later has no note, and goes sooner. */
    @Synchronized
    fun begin(room: String?, form: String?, item: String): File {
        sweep()
        val one = File(folder, UUID.randomUUID().toString())
        if (!one.mkdirs()) throw IOException("No room for a photo.")
        val kind = kind(form)
        if (room != null && kind != null) File(one, NOTE).writeText(Reader.encodeToString(Note(room, kind, item, now())))
        return File(one, PHOTO).apply { writeBytes(ByteArray(0)) }
    }

    /** The newest photo that was taken for this field and never arrived. `except`: the one the camera has open. */
    @Synchronized
    fun waiting(room: String?, form: String?, item: String, except: String? = null): File? {
        val kind = kind(form)
        if (room == null || kind == null) return null
        sweep()
        return all().mapNotNull { one -> note(one)?.let { it to File(one, PHOTO) } }
            .filter { (note, photo) -> note.room == room && note.form == kind && note.item == item && photo.length() > 0 && photo.path != except }
            .maxByOrNull { (note, _) -> note.at }?.second
    }

    /** It is in its place, or nobody wants it. Only what lies here is deleted. */
    @Synchronized
    fun end(photo: File) {
        val one = photo.parentFile ?: return
        if (one.parentFile == folder) one.deleteRecursively()
    }

    /** Another workspace is open. Photos meant for the one before don't wait for it. */
    @Synchronized
    fun only(room: String) = all().forEach { one -> if (note(one)?.let { it.room != room } == true) one.deleteRecursively() }

    /** What is too old goes. One without a note may still be open in the camera, so it has an hour. */
    @Synchronized
    fun sweep() = all().forEach { one ->
        val note = note(one)
        val stays = if (note == null) fresh(one.lastModified(), HOUR) else fresh(note.at, DAY)
        if (!stays) one.deleteRecursively()
    }

    private fun all(): List<File> = folder.listFiles()?.toList().orEmpty()
    private fun note(one: File): Note? = runCatching { Reader.decodeFromString<Note>(File(one, NOTE).readText()) }.getOrNull()
    /** A clock that was set back says nothing about the age any more. */
    private fun fresh(at: Long, most: Long) = now() - at in -MINUTE..most

    companion object {
        private const val NOTE = "note.json"
        private const val PHOTO = "Photo.jpg"
        private const val MINUTE = 60_000L
        private const val HOUR = 60 * MINUTE
        private const val DAY = 24 * HOUR

        /** Which form it is, whatever session it was opened in. Only for the quick note may a photo wait: every other form is about
         *  one thing, and its name doesn't say which. */
        internal fun kind(form: String?): String? = form?.substringBefore(':')?.takeIf { it == "quick-note" }
    }
}
