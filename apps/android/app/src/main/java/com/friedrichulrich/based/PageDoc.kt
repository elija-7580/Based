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

/** A page as the workspace last described it. The text itself lives in the field; this holds what it should become.
 *  `drafts`: what was written into a sheet of this page and has not arrived. */
@Stable
class PageDoc(val id: String, val drafts: PageDrafts = PageDrafts()) {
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
    /** The last comment the workspace led to. */
    var led: String? = null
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
    /** The first edit since the field last took back what was never heard. What is refused of an older one is known already. */
    private var since = 0
    /** What stood behind the caret in the title and is on its way into the text, with the number of that edit. */
    private var rest: Pair<Int, String>? = null
    val names = PageNames()
    /** Text of this page that found no place in it: the page was locked, or something else was written there. It waits for a hand to take it. */
    val unsaved: String? get() = drafts[UNSAVED]?.text
    fun lose(words: String) { if (words.isNotBlank()) drafts.keep(UNSAVED, listOfNotNull(unsaved, words).joinToString("\n")) }
    fun letGo() = drafts.drop(UNSAVED)
    /** The workspace was loaded again before it had answered everything, or it refused something. What it never heard still stands in the field. */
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
            // Of what was sent since the last time nothing is refused by this. Its answer is still to come.
            val known = patch.refused != null && patch.refused < since
            if (feed.isNotEmpty() && !settled && !known && (patch.feed != feed || patch.refused != null)) unheard = true
            rest?.let { (at, words) -> if (patch.refused == at || patch.feed != feed && patch.lines.firstOrNull()?.text?.startsWith(words) != true) { rest = null; lose(words) } }
            feed = patch.feed
            if (!known) due = 0
            lines = emptyList()
            suggest = emptyList()
            changed = null
        }
        lines = lines.subList(0, patch.at) + patch.lines + lines.subList(patch.at + patch.gone, lines.size)
        rev = patch.rev
        ack = patch.ack
        rest?.let { if (ack >= it.first) rest = null }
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
    fun shown() { changed = null; caret = null; if (unheard) since = seq + 1; unheard = false }
    fun next(): Int { due = ++seq; return due }
    /** The last edit takes this from the title into the text. */
    fun carries(words: String) { rest = if (words.isEmpty()) null else seq to words }

    private companion object { const val UNSAVED = "text" }
}

/** The titles written here, on their way to the workspace. Its answers come later than the next key. */
@Stable
class PageNames {
    private val sent = ArrayList<String>()
    private var turn = 0
    val last: String? get() = sent.lastOrNull()
    /** The last one was not taken. It stays where it was written. */
    var failed by mutableStateOf(false); private set
    fun say(title: String): Int { sent += title; return ++turn }
    fun answer(to: Int, taken: Boolean) { if (to == turn) failed = !taken }
    /** The page is called `title` now. False when that is an earlier one of ours, and a newer one is still to come. */
    fun heard(title: String): Boolean {
        val at = sent.indexOf(title)
        sent.subList(0, if (at < 0) sent.size else at + 1).clear()
        return sent.isEmpty()
    }
}

/** The break inside a block, as the workspace writes it. The field shows a plain one, at which Android begins a new line. */
const val SOFT = '\u2028'
/** What the field shows of a letter of the workspace. */
private fun alike(old: Char, new: Char) = old == new || old == SOFT && new == '\n'

/** Whether a list may be on its way after this was typed: some keyboards send "/he" at once. */
fun calls(typed: String): Boolean = Calling.containsMatchIn(typed)
private val Calling = Regex("(^|[\\s(])[/@][^\\s/@]*$")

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
        while (b > a && c > maxOf(a, caret) && alike(old[b - 1], now[c - 1])) { b--; c-- }
        // Never through the middle of an emoji.
        if (b < old.length && c < now.length && now[c].isLowSurrogate()) { b++; c++ }
        while (a < b && a < c && alike(old[a], now[a])) a++
        if (a > 0 && now[a - 1].isHighSurrogate()) a--
        return Typed(a, b, c)
    }
}

/** Where two texts differ: the first `head` and the last `tail` letters are the same. */
fun apart(old: CharSequence, new: CharSequence): Pair<Int, Int> {
    val most = minOf(old.length, new.length)
    var head = 0
    while (head < most && alike(old[head], new[head])) head++
    if (head > 0 && old[head - 1].isHighSurrogate()) head--
    var tail = 0
    while (tail < most - head && alike(old[old.length - 1 - tail], new[new.length - 1 - tail])) tail++
    if (tail > 0 && new[new.length - tail].isLowSurrogate()) tail--
    return head to tail
}

/** `from`–`to` of a text becomes `text`. `loose`: there is no place for it any more. */
data class Again(val from: Int, val to: Int, val text: String, val loose: Boolean = false)

/** The whole text of a state, and where each of its blocks begins (`starts`, at its end the length of all). */
class Told(val text: String, val ids: List<String>, val starts: IntArray) {
    companion object { val none = Told("", emptyList(), intArrayOf(0)) }
}

/**
 * What was written into `was`, so that it says `mine`, as a change of `now`, which came without it. Meanwhile other blocks may
 * have changed as well, so it is looked for between the nearest blocks both of them have. Null when nothing is missing.
 */
fun missing(was: Told, mine: CharSequence, now: Told): Again? {
    val (head, tail) = apart(was.text, mine)
    val end = was.text.length - tail
    if (head == end && mine.length == was.text.length) return null
    val there = HashMap<String, Int>().apply { now.ids.forEachIndexed { at, id -> put(id, now.starts[at]) } }
    var first = lineAt(head, was.starts)
    // At the beginning of a line it may as well have been written behind the one before.
    if (first > 0 && was.starts[first] == head) first--
    while (first > 0 && was.ids[first] !in there) first--
    var next = lineAt(maxOf(head, end - 1), was.starts) + 1
    while (next < was.ids.size && was.ids[next] !in there) next++
    val from = was.ids.getOrNull(first)?.let(there::get)
    val a = if (from == null) 0 else was.starts[first]
    val b = was.starts.getOrElse(next) { was.text.length }
    val c = was.ids.getOrNull(next)?.let(there::get) ?: now.text.length
    val start = from ?: 0
    // The blocks around it stand the other way round now.
    if (c < start) return Again(0, 0, mine.substring(head, mine.length - tail), true)
    return missing(was.text.substring(a, b), mine.substring(a, mine.length - (was.text.length - b)), now.text.substring(start, c))?.let { it.copy(from = it.from + start, to = it.to + start) }
}

/** The same for one stretch. `now` may have kept the first letters, or have made a list or a heading of the first signs. */
fun missing(was: CharSequence, mine: CharSequence, now: CharSequence): Again? {
    val (head, tail) = apart(was, mine)
    val typed = mine.substring(head, mine.length - tail)
    val gone = was.substring(head, was.length - tail)
    if (typed == gone) return null
    val end = now.length - tail
    if (end >= head && now.startsWith(was.subSequence(0, head)) && now.endsWith(was.subSequence(was.length - tail, was.length))) {
        val there = now.substring(head, end)
        if (there == typed || typed.endsWith(there) && Sign.matches(typed.dropLast(there.length))) return null
        if (there == gone || typed.startsWith(there)) return Again(head, end, typed)
    }
    // Something else has changed in it too. With what was typed in it, only that is different.
    val (same, rest) = apart(mine, now)
    if (typed.isNotEmpty() && (head + typed.length <= same || head >= mine.length - rest)) return null
    // Right beside each other they may be about the same thing, unless it is a line of its own.
    val (before, behind) = apart(was, now)
    val to = head + gone.length
    if (to < before || to == before && typed.endsWith('\n')) return Again(head, to, typed)
    if (head > was.length - behind) return (now.length - was.length).let { Again(head + it, to + it, typed) }
    return Again(0, 0, typed, true)
}
private val Sign = Regex("\\s*([-*+>]|\\d+[.)]|#{1,4}|\\[[ x]?])\\s")

/** The whole lines something was written in, so that whoever reads them knows what they were about. */
fun touched(was: CharSequence, mine: CharSequence): String {
    val (head, tail) = apart(was, mine)
    val text = mine.toString().replace(SOFT, '\n')
    val from = if (head == 0) 0 else text.lastIndexOf('\n', head - 1) + 1
    val to = text.indexOf('\n', maxOf(head, text.length - tail)).let { if (it < 0) text.length else it }
    return text.substring(from, maxOf(from, to)).replace("\uFFFC", "").trim('\n')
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
