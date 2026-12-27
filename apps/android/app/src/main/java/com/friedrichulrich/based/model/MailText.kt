// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlinx.serialization.Serializable

/** One line of what somebody writes in a mail (apps/web/src/mobile/mailText.ts). The workspace turns the lines into the HTML
 *  that the browser writes too, and back. `start`: a new list or quote begins here, although the line above is of the same kind. */
@Serializable data class MailLine(val kind: String, val start: Boolean? = null, val runs: List<Run>) {
    /** `m` holds letters out of "bius", `size` and `color` what the browser can set and this field only shows. */
    @Serializable data class Run(val t: String, val m: String? = null, val link: String? = null, val size: String? = null, val color: String? = null)

    /** Looks like more than plain words, as `styled` in mailText.ts sees it. */
    val styled: Boolean get() = kind != "text" || runs.any { it.m != null || it.link != null || it.size != null || it.color != null }

    /** What goes back to the workspace: what a line does not have is left out. The same shape as on the iPhone. */
    val plain: Map<String, Any> get() = buildMap {
        put("kind", kind)
        if (start == true) put("start", true)
        put("runs", runs.map { run -> buildMap {
            put("t", run.t)
            run.m?.let { put("m", it) }
            run.link?.let { put("link", it) }
            run.size?.let { put("size", it) }
            run.color?.let { put("color", it) }
        } })
    }
}

/** The lines as the workspace holds them. A new `rev` means that it wrote them itself, then the field takes them over. */
@Serializable data class MailBody(val lines: List<MailLine>, val rev: Int)

/** What parts one address from the next while it is typed. */
val Apart = charArrayOf(',', ';', ' ', '\n', '\t')
/** What is left in a line of people once `done` has become an address: only what was typed behind it in the meantime. Whoever
 *  has gone on writing the same word keeps all of it. */
fun leftOf(now: String, done: String): String {
    val text = now.trimStart(*Apart)
    val said = done.trimStart(*Apart)
    if (!text.startsWith(said)) return now
    val more = text.substring(said.length)
    // "Anna " brings what parts it from the next word itself.
    return if (more.isEmpty() || more[0] in Apart || said.isNotEmpty() && said.last() in Apart) more.trimStart(*Apart) else now
}

/** What a letter of a mail looks like. */
data class MailLook(val marks: String = "", val size: String = "", val color: String = "", val link: String = "") {
    constructor(run: MailLine.Run) : this(run.m ?: "", run.size ?: "", run.color ?: "", run.link ?: "")

    fun with(mark: Char, on: Boolean) = copy(marks = "bius".filter { if (it == mark) on else it in marks })
    fun run(text: String) = MailLine.Run(text, marks.ifEmpty { null }, link.ifEmpty { null }, size.ifEmpty { null }, color.ifEmpty { null })

    companion object { val Plain = MailLook() }
}

/**
 * The text of a mail while it is written: its letters, how each looks, and what kind every line is. Every line ends with a
 * break, the last one too, so an empty line has something that says what it is. The rules are those of MailField.swift; the
 * field of Android (ui/MailField.kt) only shows what stands here.
 */
class MailText {
    data class Row(val kind: String = "text", val start: Boolean = false, val number: Int = 1)

    private val words = StringBuilder("\n")
    private val looks = arrayListOf(MailLook.Plain)
    private var lines = arrayListOf(Row())

    val text: CharSequence get() = words
    val rows: List<Row> get() = lines
    val length: Int get() = words.length
    /** Nothing written yet: one empty line of plain text. */
    val blank: Boolean get() = words.length == 1 && lines[0].kind == "text"

    fun load(given: List<MailLine>) {
        words.clear(); looks.clear(); lines.clear()
        for (line in given) {
            var start = line.start == true
            fun end() { words.append('\n'); looks.add(MailLook.Plain); lines.add(Row(line.kind, start)); start = false }
            for (run in line.runs) clean(run.t).split('\n').forEachIndexed { at, part -> if (at > 0) end(); words.append(part); repeat(part.length) { looks.add(MailLook(run)) } }
            end()
        }
        if (lines.isEmpty()) { words.append('\n'); looks.add(MailLook.Plain); lines.add(Row()) }
        tidy()
        past.clear(); ahead.clear()
    }

    fun read(): List<MailLine> {
        var at = 0
        return lines.map { row ->
            val runs = ArrayList<MailLine.Run>()
            while (words[at] != '\n') {
                val from = at
                while (words[at] != '\n' && looks[at] == looks[from]) at++
                runs.add(looks[from].run(words.substring(from, at)))
            }
            at++
            MailLine(row.kind, if (row.start) true else null, runs)
        }
    }

    // Places

    fun row(place: Int): Int { var row = 0; for (at in 0 until place.coerceIn(0, length - 1)) if (words[at] == '\n') row++; return row }
    fun start(place: Int): Int = words.lastIndexOf("\n", place.coerceIn(0, length - 1) - 1) + 1
    fun kind(place: Int): String = lines[row(place)].kind
    fun look(place: Int): MailLook = looks.getOrNull(place) ?: MailLook.Plain
    /** The rows a selection touches. One that ends right behind a break does not touch the line after it. */
    private fun touched(from: Int, to: Int): IntRange = row(from)..row(if (to > from) to - 1 else from)

    // Changing

    /** Numbers count on from the line above, and a list only begins anew below one of its own kind. */
    private fun tidy(goesOn: IntRange = IntRange.EMPTY) {
        var above = ""
        var count = 0
        for (at in lines.indices) {
            val row = lines[at]
            val start = row.start && row.kind == above && at !in goesOn
            count = if (row.kind == above && !start) count + 1 else 1
            above = row.kind
            lines[at] = Row(row.kind, start, count)
        }
    }

    /** Puts letters in the place of others. A line is of the kind of its first letter, as on the iPhone. */
    private fun put(from: Int, to: Int, more: String, look: MailLook) {
        val first = row(from)
        val last = row(to)
        val head = lines[first]
        val tail = lines[last]
        val breaks = more.count { it == '\n' }
        val made = List(breaks + 1) { at ->
            if (at == 0) { if (more.isEmpty() && from == start(from)) tail else head } else if (at == breaks && more.last() == '\n') tail else head
        }
        words.replace(from, to, more)
        val inside = looks.subList(from, to)
        inside.clear()
        inside.addAll(more.map { if (it == '\n') MailLook.Plain else look })
        val rows = lines.subList(first, last + 1)
        rows.clear()
        rows.addAll(made)
        // Lines made by a break go on with the list, they do not begin a new one.
        tidy(first + 1..first + breaks)
    }

    /** What was typed, pasted or deleted. The last break belongs to the field and is never touched. Answers with the caret. */
    fun insert(from: Int, to: Int, given: String, look: MailLook): Int {
        val more = clean(given)
        val a = from.coerceIn(0, length - 1)
        val b = to.coerceIn(a, length - 1)
        remember(a, b, more)
        put(a, b, more, look)
        return a + more.length
    }

    /** What the keyboard did: `from`–`to` became `given`. `caret` is where it stood, or -1 with a selection. Answers with the new one. */
    fun type(from: Int, to: Int, given: String, look: MailLook, caret: Int): Int {
        val row = row(from)
        if (to < length) {
            // Return in an empty point ends the list.
            if (given == "\n" && from == to && lines[row].kind != "text" && words[from] == '\n' && start(from) == from) { turn(from, from, "text"); return from }
            // Delete at the start of a point takes the point away first, then the line.
            if (given.isEmpty() && to - from == 1 && words[from] == '\n' && caret == to && kind(to) != "text") { turn(to, to, "text"); return to }
        }
        val all = from == 0 && to >= length && clean(given).isEmpty()
        val at = insert(from, to, given, look)
        // Whoever chooses everything and deletes it keeps an empty line to write on.
        if (all && lines[0].kind != "text") { lines[0] = Row(); tidy() }
        return at
    }

    /** The lines of a selection become this kind. */
    fun turn(from: Int, to: Int, kind: String) {
        remember(from, to)
        for (at in touched(from, to)) lines[at] = Row(kind)
        tidy()
    }

    fun paint(from: Int, to: Int, change: (MailLook) -> MailLook) {
        remember(from, to)
        for (at in from until minOf(to, length)) if (words[at] != '\n') looks[at] = change(looks[at])
    }

    // What the bar says

    /** Letters out of "bius" that hold for the whole selection. A break has no look and does not count. */
    fun marks(from: Int, to: Int): String {
        var all = "bius"
        for (at in from until minOf(to, length)) if (words[at] != '\n') all = all.filter { it in looks[at].marks }
        return all
    }
    /** The kind of all lines touched, or nothing if they differ. */
    fun kinds(from: Int, to: Int): String = touched(from, to).map { lines[it].kind }.distinct().singleOrNull() ?: ""

    /** How the text at the caret looks, for what is typed next. It never makes a link longer. */
    fun near(from: Int, to: Int): MailLook {
        val first = from == start(from)
        val look = look(if (to > from || first) from else from - 1)
        return if (to == from && (first || look(from).link != look.link)) look.copy(link = "") else look
    }

    /** The link a question is about: with words chosen these, in a link all of it, otherwise nothing. */
    fun link(from: Int, to: Int): Triple<Int, Int, String> {
        if (to > from) return Triple(from, minOf(to, length), look(from).link)
        val old = (if (from > 0) look(from - 1).link else "").ifEmpty { look(from).link }
        if (old.isEmpty()) return Triple(from, from, "")
        var a = from
        var b = from
        while (a > 0 && look(a - 1).link == old) a--
        while (look(b).link == old) b++
        return Triple(a, b, old)
    }

    // Undo

    private class Moment(val words: String, val looks: List<MailLook>, val lines: List<Row>, val from: Int, val to: Int)
    private val past = ArrayList<Moment>()
    private val ahead = ArrayList<Moment>()
    /** Where typing goes on. A word typed letter by letter is one step. */
    private var going = -1

    private fun now(from: Int, to: Int) = Moment(words.toString(), looks.toList(), lines.toList(), from, to)
    private fun remember(from: Int, to: Int, typed: String? = null) {
        val goes = typed != null && typed.isNotEmpty() && typed.none { it.isWhitespace() } && from == going && from == to
        going = if (typed != null) from + typed.length else -1
        ahead.clear()
        if (goes && past.isNotEmpty()) return
        past.add(now(from, to))
        if (past.size > MOST) past.removeAt(0)
    }

    /** Takes the last step back, or does it again. Answers with the selection, or null when there is none. */
    fun undo(from: Int, to: Int, again: Boolean = false): Pair<Int, Int>? {
        val source = if (again) ahead else past
        val back = source.removeLastOrNull() ?: return null
        (if (again) past else ahead).add(now(from, to))
        words.clear(); words.append(back.words)
        looks.clear(); looks.addAll(back.looks)
        lines = ArrayList(back.lines)
        going = -1
        return back.from.coerceIn(0, length - 1) to back.to.coerceIn(0, length)
    }

    companion object {
        private const val MOST = 100

        /** Line breaks of every kind become the one that ends a line here; other signs nobody sees stay out. */
        fun clean(text: String): String {
            if (text.none(::odd)) return text
            return text.replace("\r\n", "\n").map { if (it in "\r\u2028\u2029\u0085\u000B\u000C") '\n' else it }.filterNot(::odd).joinToString("")
        }
        private fun odd(sign: Char) = sign < ' ' && sign != '\t' && sign != '\n' || sign in "\u0085\u2028\u2029\uFFFC"
    }
}
