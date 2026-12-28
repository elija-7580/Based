// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import com.friedrichulrich.based.model.Reader

/** Something given to Based from another app. The same record as on the iPhone (Shared/CaptureQueue.swift). */
@Serializable
data class Capture(val id: String, val at: Long, val source: String, val mime: String, val name: String, val duration: Double? = null)

/**
 * What was shared waits here until the workspace has stored it. Each transaction becomes visible with one rename, even if
 * several photos were chosen. Only UUIDs address files: a name from another app never becomes a path.
 */
class CaptureQueue(private val directory: File) {
    init { directory.mkdirs() }

    /** `id`: a share that was ended in the middle and begins again takes its own place, and not a second one. */
    inner class Batch(private val id: String = UUID.randomUUID().toString()) : AutoCloseable {
        init { require(valid(id)); sweep() }
        private val staging = File(directory, ".$id").apply { deleteRecursively(); if (!mkdirs()) throw IOException("No room for the shared item.") }
        private var count = 0

        fun append(capture: Capture, data: ByteArray) {
            require(data.isNotEmpty() && valid(capture.id))
            if (data.size > MAX) throw TooLarge()
            File(staging, capture.id + ".bin").writeBytes(data)
            File(staging, capture.id + ".json").writeText(Reader.encodeToString(capture))
            count++
        }
        fun commit() { if (count == 0 || !staging.renameTo(File(directory, id))) throw IOException("The shared item could not be stored.") }
        override fun close() { staging.deleteRecursively() }
    }
    /** Stored already, and not yet taken by the workspace. */
    fun holds(id: String) = valid(id) && File(directory, id).exists()
    class TooLarge : IOException("This file is larger than 32 MB. Choose a smaller attachment.")

    /** What a share left behind that was ended in the middle. A younger one may still be writing. */
    fun sweep() { directory.listFiles { file -> file.name.startsWith(".") && System.currentTimeMillis() - file.lastModified() > 3_600_000 }?.forEach { it.deleteRecursively() } }

    private fun batches() = directory.listFiles { file -> file.isDirectory && valid(file.name) }.orEmpty()

    fun pending(): List<Capture> = batches().flatMap { batch ->
        batch.listFiles { file -> file.extension == "json" }.orEmpty().mapNotNull { file ->
            val item = runCatching { Reader.decodeFromString<Capture>(file.readText()) }.getOrNull()
            item?.takeIf { it.id == file.nameWithoutExtension && valid(it.id) && File(batch, it.id + ".bin").exists() }
        }
    }.distinctBy { it.id }.sortedBy { it.at }

    fun read(id: String): ByteArray {
        require(valid(id))
        return batches().map { File(it, "$id.bin") }.firstOrNull { it.exists() }?.readBytes() ?: throw IOException("This item is no longer available.")
    }

    fun done(id: String) {
        require(valid(id))
        for (batch in batches()) {
            File(batch, "$id.json").delete()
            File(batch, "$id.bin").delete()
            if (batch.list()?.isEmpty() == true) batch.delete()
        }
    }

    companion object {
        const val MAX = 32 * 1024 * 1024
        fun valid(id: String) = runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)
        fun of(context: android.content.Context) = CaptureQueue(File(context.filesDir, "captures"))
    }
}
