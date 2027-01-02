// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.ScanLine
import com.friedrichulrich.based.ScanPage
import com.friedrichulrich.based.ScanReader
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** The text of the pages of a scan. A page is read once: taken or cut anew it is another page, and what was known goes with the old
 *  one. Main thread only. */
@Stable
class ScanTexts {
    /** Which page is being read, from 0. */
    var at by mutableStateOf<Int?>(null)
        private set
    /** Which pages will have no text in the PDF. */
    var gap by mutableStateOf<String?>(null)
        private set
    /** Empty: no text on it. `null`: it could not be read. */
    private var known = emptyMap<ScanPage, List<ScanLine>?>()
    /** Pages without text that were named already. */
    private var told = emptySet<ScanPage>()
    private var reading: Job? = null

    /** Reads what hasn't been read yet, one page after the other. False when it was skipped. */
    suspend fun read(reader: ScanReader, pages: List<ScanPage>): Boolean = coroutineScope {
        known = known.filterKeys { it in pages }
        told = told.filter { it in pages }.toSet()
        if (pages.all { it in known }) return@coroutineScope true
        val mine = launch {
            try {
                pages.forEachIndexed { index, page ->
                    if (page in known) return@forEachIndexed
                    at = index
                    known = known + (page to reader.read(page))
                }
            } finally { at = null; reader.close() }
        }
        reading = mine
        mine.join()
        !mine.isCancelled
    }

    /** The PDF shall not wait for the text. */
    fun skip() { reading?.cancel() }

    /** What is said about pages without text, `null` when there are none or all of them were named before. */
    fun missing(pages: List<ScanPage>): String? {
        val without = pages.filter { known[it].isNullOrEmpty() }
        if (told.containsAll(without)) return null
        told = told + without
        val (unread, empty) = without.partition { known[it] == null }
        val said = listOfNotNull(
            if (empty.isEmpty()) null else "No text found on ${named(empty, pages)}.",
            if (unread.isEmpty()) null else "The text on ${named(unread, pages)} couldn’t be read.",
        )
        return (said + "You can scan again, or add the PDF as it is.").joinToString(" ")
    }

    private fun named(some: List<ScanPage>, pages: List<ScanPage>): String {
        val numbers = some.map { (pages.indexOf(it) + 1).toString() }
        val all = if (numbers.size == 1) numbers[0] else numbers.dropLast(1).joinToString(", ") + " and " + numbers.last()
        return (if (numbers.size == 1) "page " else "pages ") + all + " of ${pages.size}"
    }

    /** One entry for each page, empty for a page without text. */
    fun lines(pages: List<ScanPage>): List<List<ScanLine>> = pages.map { known[it].orEmpty() }

    fun tell(words: String?) { gap = words }

    /** Nothing of the pages stays. */
    fun drop() {
        reading?.cancel()
        reading = null
        known = emptyMap()
        told = emptySet()
        gap = null
    }
}
