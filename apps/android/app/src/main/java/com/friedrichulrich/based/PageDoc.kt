// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.FieldsModel
import com.friedrichulrich.based.model.GithubModel
import com.friedrichulrich.based.model.PageCell
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PageModel
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.PageSuggestion
import com.friedrichulrich.based.model.PeerModel
import com.friedrichulrich.based.model.RunLinkModel
import com.friedrichulrich.based.model.SubtasksModel
import com.friedrichulrich.based.model.TalkModel

/** A page as the workspace last described it. The text itself lives in the field; this holds what it should become. */
@Stable
class PageDoc(val id: String) {
    var model by mutableStateOf<PageModel?>(null)
    // What stands around the text when the page is a row of a database.
    var fields by mutableStateOf<FieldsModel?>(null)
    var run by mutableStateOf<RunLinkModel?>(null)
    var subtasks by mutableStateOf<SubtasksModel?>(null)
    var github by mutableStateOf<GithubModel?>(null)
    var talk by mutableStateOf<TalkModel?>(null)
    /** The carets of others, null while the page is not live. */
    var peers by mutableStateOf<List<PeerModel>?>(null)
    var suggest by mutableStateOf<List<PageSuggestion>>(emptyList()); private set
    /** What was written into a sheet of this page and not sent, by what it is for. Whoever wipes the sheet away finds it there again. */
    val drafts = HashMap<String, String>()
    /** `start` stood there before anybody wrote. */
    fun keep(what: String, text: String, start: String = "") { if (text.isBlank() || text == start) drafts.remove(what) else drafts[what] = text }
    /** Only what was sent goes. Meanwhile something else may have been written there. */
    fun arrived(what: String, text: String) { if (drafts[what] == text) drafts.remove(what) }
    /** Sub-tasks that could not be added, each with the reason. They come back into the field one after the other. */
    val refused = ArrayDeque<Pair<String, String>>()
    var allFields by mutableStateOf(false)
    /** The last wish for the caret that was granted, and the last search. They outlive the screen. */
    var focused = 0.0
    var found: Int? = null

    var lines: List<PageLine> = emptyList(); private set
    var feed = ""; private set
    var rev = 0; private set
    var ack = 0; private set
    var caret: PagePatch.Caret? = null; private set
    /** Lines that changed since the field took over the last state: from, and to without it. */
    var changed: IntRange? = null; private set
    var textChanged: (() -> Unit)? = null
    /** A block that was just made and asks for something: its file, its address. */
    var begin: String? = null
    /** What stands in the tables of the page, by block. */
    val tables = HashMap<String, TableSheet>()
    var tablesChanged: ((ids: List<String>, next: PageCell?) -> Unit)? = null
    /** How high the cards and tables were when they were last seen, by block. The text keeps that much room for them. */
    val heights = HashMap<String, Int>()
    /** The width and the text size those hold for. */
    var measured = ""
    /** Counts on through every new beginning: an edit still on its way then raises `ack` once more, and one counted anew from 1 would pass for an old one. */
    private var seq = 0
    /** The last edit since the last beginning. 0: none, and nothing is to be waited for. */
    private var due = 0
    /** The workspace was loaded again before it had answered everything. What it never heard still stands in the field. */
    var unheard = false; private set
    /** The number of our last edit. */
    val last: Int get() = seq

    /** Everything we sent is in what the workspace says now. */
    val settled: Boolean get() = ack >= due

    fun take(patch: PagePatch): Boolean {
        val first = patch.first == true
        val count = if (first) 0 else lines.size
        // Each state follows the one before. If one is missing, the lines no longer say what the workspace means. Nothing has changed then, and it begins anew.
        if (!first && (patch.feed != feed || patch.rev != rev + 1) || patch.at < 0 || patch.gone < 0 || patch.at > count || patch.gone > count - patch.at) return false
        val sheets = patch.tables.orEmpty()
        if (!sheets.all { TableSheet.fits(it, tables[it.id]?.rows?.size ?: 0) }) return false
        if (first) {
            if (feed.isNotEmpty() && patch.feed != feed && !settled) unheard = true
            feed = patch.feed
            due = 0
            lines = emptyList()
            suggest = emptyList()
            changed = null
        }
        lines = lines.subList(0, patch.at) + patch.lines + lines.subList(patch.at + patch.gone, lines.size)
        rev = patch.rev
        ack = patch.ack
        caret = patch.caret
        patch.suggest?.let { suggest = it }
        patch.begin?.let { begin = it }
        val to = patch.at + patch.lines.size
        val old = changed
        changed = when {
            patch.first == true -> 0 until lines.size
            old == null -> patch.at until to
            else -> {
                // The lines counted before may have moved with this patch.
                val before = old.last + 1
                val end = if (before > patch.at + patch.gone) before + patch.lines.size - patch.gone else minOf(before, to)
                minOf(old.first, patch.at) until maxOf(end, to)
            }
        }
        sheets.forEach { tables.getOrPut(it.id) { TableSheet(it.id) }.take(it) }
        val touched = sheets.mapTo(LinkedHashSet()) { it.id }
        for ((id, sheet) in tables) if (sheet.heard(ack)) touched += id
        if (tables.isNotEmpty()) tablesChanged?.invoke(touched.toList(), patch.cell)
        textChanged?.invoke()
        return true
    }

    /** The field shows `lines` now. Where the caret goes is said once: drawn again later, it stays where the hand has put it. */
    fun shown() { changed = null; caret = null; unheard = false }
    fun next(): Int { due = ++seq; return due }
}

/** Typed and not sent yet: `from`–`to` of the old text is now `from`–`end`. */
data class Typed(val from: Int, val to: Int, val end: Int) {
    /** One more change, at `at`: `gone` letters became `come`. */
    fun and(at: Int, gone: Int, come: Int): Typed {
        val before = at + gone
        val more = maxOf(0, before - end)
        return Typed(minOf(from, at), to + more, end + more + come - gone)
    }

    /**
     * Keyboards replace the whole word with every letter. Sent like that, a word in bold would lose its look, so only what
     * really differs goes out. Not past the caret: the answer places it at the end of what went out.
     */
    fun trim(old: CharSequence, now: CharSequence, caret: Int): Typed {
        if (to > old.length || end > now.length) return this
        var (a, b, c) = this
        while (b > a && c > maxOf(a, caret) && old[b - 1] == now[c - 1]) { b--; c-- }
        // Never through the middle of an emoji.
        if (b < old.length && c < now.length && now[c].isLowSurrogate()) { b++; c++ }
        while (a < b && a < c && old[a] == now[a]) a++
        if (a > 0 && now[a - 1].isHighSurrogate()) a--
        return Typed(a, b, c)
    }
}

/** Where two texts differ: the first `head` and the last `tail` letters are the same. */
fun apart(old: CharSequence, new: CharSequence): Pair<Int, Int> {
    val most = minOf(old.length, new.length)
    var head = 0
    while (head < most && old[head] == new[head]) head++
    if (head > 0 && old[head - 1].isHighSurrogate()) head--
    var tail = 0
    while (tail < most - head && old[old.length - 1 - tail] == new[new.length - 1 - tail]) tail++
    if (tail > 0 && new[new.length - tail].isLowSurrogate()) tail--
    return head to tail
}

/** `from`–`to` of a text becomes `text`. */
data class Again(val from: Int, val to: Int, val text: String)

/**
 * What was written into `was`, so that it says `mine`, as a change of `now`, which came without it. `now` may have kept the first
 * letters. Null when nothing is missing, or when something else stands there by now.
 */
fun missing(was: CharSequence, mine: CharSequence, now: CharSequence): Again? {
    val (head, tail) = apart(was, mine)
    val end = now.length - tail
    if (end < head || !now.startsWith(was.subSequence(0, head)) || !now.endsWith(was.subSequence(was.length - tail, was.length))) return null
    val there = now.substring(head, end)
    val typed = mine.substring(head, mine.length - tail)
    return if (there != typed && (there == was.substring(head, was.length - tail) || typed.startsWith(there))) Again(head, end, typed) else null
}

/** Whether a change of `from`–`to` reaches into the word the keyboard is still writing (`start`–`end`, below 0 without one). Only then
 *  the keyboard has to look at the text again. Asked to for no reason, it drops the letters that are on their way at that moment. */
fun reaches(from: Int, to: Int, start: Int, end: Int): Boolean = start in 0..<end && from < end && to > start

/** The line at a place of the text. `starts` holds where each begins, and at its end the length of all. */
fun lineAt(place: Int, starts: IntArray): Int {
    var low = 0
    var high = maxOf(0, starts.size - 2)
    while (low < high) {
        val middle = (low + high + 1) / 2
        if (starts[middle] <= place) low = middle else high = middle - 1
    }
    return low
}

private val Port = Regex("^(localhost|[^:/?#@\\s]+\\.[^:/?#@\\s]+):\\d{1,5}(?=[/?#]|$)")
/** What a hand writes as an address, as a whole one. */
fun wholeLink(typed: String): String {
    val text = typed.trim()
    // "example.org:8443" has a port, no scheme.
    return if (text.isEmpty() || ':' in text && !Port.containsMatchIn(text)) text else if ('@' in text) "mailto:$text" else "https://$text"
}
