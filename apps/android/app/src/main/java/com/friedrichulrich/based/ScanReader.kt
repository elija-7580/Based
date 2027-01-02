// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.io.File
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement

/** After this nobody believes in an answer any more. The first page also waits for the engine to start. */
private const val PATIENCE = 90_000L

/**
 * Reads the text of scanned pages on the phone. The engine runs in the page of the workspace (assets/web/ocr/worker.js, started by
 * bridge.js) and gets each page at an address of its own, which is good for one request and taken back in any case. `lend` puts a file
 * at such an address, or takes it away with `null`. `ask` goes to the bridge, with `null` to end the engine. Main thread only.
 */
class ScanReader(private val lend: (id: String, file: File?) -> Unit, private val patience: Long = PATIENCE, private val ask: (at: String?, done: (JsonElement?) -> Unit) -> Unit) {
    /** Empty for a page without text, `null` for one that could not be read. */
    suspend fun read(page: ScanPage): List<ScanLine>? {
        val id = UUID.randomUUID().toString()
        lend(id, page.file)
        val answer = try { withTimeoutOrNull(patience) { wait(Host.PICKED + id) } } finally { lend(id, null) }
        val lines = withContext(Dispatchers.Default) { ScanText.lines(answer, page) }
        // Whatever went wrong may still go on in there. The next page gets a new engine.
        if (lines == null) close()
        return lines
    }

    /** Ends the engine, and with it all it holds of the pages. */
    fun close() = ask(null) {}

    private suspend fun wait(at: String): JsonElement? = suspendCancellableCoroutine { waiting -> ask(at) { if (waiting.isActive) waiting.resume(it) } }
}
