// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.content.Context
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.Reader
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

/** Written and not confirmed. `base` stood there before anybody wrote, `sent`: it was on its way when this was stored. */
@Serializable
data class Draft(val text: String, val base: String = "", val sent: Boolean = false)

/** One of several handed over one after the other. Without `why` it has no answer yet. No data class: two may have the same words. */
@Serializable
class Handed(val text: String, val why: String? = null)

@Serializable
class KeptDrafts(val texts: Map<String, Draft> = emptyMap(), val tasks: List<Handed> = emptyList(), /** New rows of a list (Store.kt). */ val rows: List<UnsentRow> = emptyList()) { val isEmpty get() = texts.isEmpty() && tasks.isEmpty() && rows.isEmpty() }

/**
 * What was written into the sheets of a page and has not arrived, by what it is for. It outlasts the sheet, the page and the app:
 * whoever comes back finds it there again. What is on its way is known here too, so a sheet opened again sends nothing twice.
 */
@Stable
class PageDrafts(private val page: String = "", private val files: DraftFiles? = null) {
    /** How the last sending ended. Each is one of its own, also with the same words. */
    class Answer(val why: String?)

    private var texts by mutableStateOf(emptyMap<String, Draft>())
    private var tasks by mutableStateOf(emptyList<Handed>())
    private var going by mutableStateOf(emptySet<String>())
    private var answers by mutableStateOf(emptyMap<String, Answer>())

    init {
        files?.read(page)?.let { kept ->
            texts = kept.texts
            // Nobody can say any more whether these arrived.
            tasks = kept.tasks.map { if (it.why == null) Handed(it.text, UNSURE) else it }
        }
    }

    val isEmpty: Boolean get() = texts.isEmpty() && tasks.isEmpty() && going.isEmpty()
    operator fun get(what: String): Draft? = texts[what]
    private fun store() { files?.write(page, KeptDrafts(texts, tasks)) }

    /** `start` stands there on the page right now. To have emptied it is a change as well. */
    fun keep(what: String, text: String, start: String = "") {
        texts = if (text == start || start.isEmpty() && text.isBlank()) texts - what else texts + (what to Draft(text, texts[what]?.base ?: start))
        store()
    }
    fun drop(what: String) { texts = texts - what; store() }

    fun busy(what: String) = what in going
    fun answer(what: String): Answer? = answers[what]
    /** False while the one before is still on its way. */
    fun begin(what: String): Boolean {
        if (what in going) return false
        going = going + what
        texts[what]?.let { texts = texts + (what to it.copy(sent = true)); store() }
        return true
    }
    /** Only what was sent goes. */
    fun end(what: String, text: String, why: String?) {
        going = going - what
        answers = answers + (what to Answer(why))
        val held = texts[what] ?: return
        texts = if (why == null && held.text == text) texts - what else texts + (what to held.copy(sent = false))
        store()
    }

    // Sub-tasks, one after the other

    /** How many have no answer yet. */
    val open: Int get() = tasks.count { it.why == null }
    /** Those that could not be added. They come back into the field one by one. */
    val refused: List<Handed> get() = tasks.filter { it.why != null }

    /** What stood in the field for `what` is on its way now. */
    fun hand(what: String, text: String): Handed = Handed(text).also { tasks = tasks + it; texts = texts - what; store() }
    fun answered(one: Handed, why: String?) {
        tasks = tasks.filter { it !== one } + listOfNotNull(why?.let { Handed(one.text, it) })
        store()
    }
    /** The first that was refused stands in the field again. */
    fun next(what: String): Handed? = refused.firstOrNull()?.also { one -> tasks = tasks.filter { it !== one }; texts = texts + (what to Draft(one.text)); store() }

    companion object { const val UNSURE = "Based closed before this was confirmed. Check the list before you add it again." }
}

/**
 * A small file for each page with drafts, in the private folder of the app, which goes into no backup (res/xml/no_backup.xml).
 * There is one workspace in the app, and the id of a page belongs to one only. `work` runs one thing after the other beside
 * the main thread, after so many milliseconds.
 */
class DraftFiles(private val root: File, private val work: (Long, () -> Unit) -> Unit) {
    /** Not written yet. Of what is typed quickly only the last counts. */
    private val due = ConcurrentHashMap<String, KeptDrafts>()
    /** The id of a page becomes a path, so only letters, digits and dashes may stand in it. */
    private fun fileOf(page: String): File? = if (page.length in 1..120 && page.all { it == '-' || it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' }) File(root, "$page.json") else null

    /** True when another workspace was here before: its drafts are gone then. */
    fun enter(room: String): Boolean {
        val sign = File(root, "room")
        val before = runCatching { sign.readText() }.getOrNull()
        if (before == room) return false
        if (before != null) { due.clear(); root.listFiles()?.forEach { it.delete() } }
        runCatching { root.mkdirs(); sign.writeText(room) }
        return before != null
    }

    fun read(page: String): KeptDrafts? = due[page] ?: fileOf(page)?.takeIf { it.exists() }?.let { file -> runCatching { Reader.decodeFromString<KeptDrafts>(file.readText()) }.getOrNull() }

    fun write(page: String, kept: KeptDrafts) { if (fileOf(page) != null && due.put(page, kept) == null) settle(page) }

    private fun settle(page: String): Unit = work(200) {
        val file = fileOf(page)
        val now = due[page]
        if (file != null && now != null) {
            // Whole or not at all: the name comes last. No room on the disk: they still wait in memory.
            runCatching {
                if (now.isEmpty) file.delete() else {
                    root.mkdirs()
                    val made = File(root, "$page.new")
                    made.writeText(Reader.encodeToString(now))
                    made.renameTo(file)
                }
            }
            // Something else was written meanwhile.
            if (!due.remove(page, now)) settle(page)
        }
    }

    companion object {
        private val queue by lazy { Executors.newSingleThreadScheduledExecutor { act -> Thread(act, "based.page.drafts").apply { isDaemon = true } } }
        @Volatile private var one: DraftFiles? = null
        fun of(context: Context): DraftFiles = one ?: DraftFiles(File(context.filesDir, "page-drafts")) { after, act -> queue.schedule({ runCatching(act) }, after, TimeUnit.MILLISECONDS) }.also { one = it }
    }
}
