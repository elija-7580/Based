// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.TableMove
import com.friedrichulrich.based.TablePlan
import com.friedrichulrich.based.TableSheet
import com.friedrichulrich.based.TableSpot
import com.friedrichulrich.based.after
import com.friedrichulrich.based.apart
import com.friedrichulrich.based.merged
import com.friedrichulrich.based.model.PageCell
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PageTableRow
import java.util.IdentityHashMap
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Pad = 12.dp

/** What the tables need of the text they stand in. */
interface TableText {
    val readOnly: Boolean
    val writing: Boolean
    /** The text shows what the workspace said last. */
    var caughtUp: () -> Unit
    fun follow(link: String)
    fun edit(vararg edit: Pair<String, Any?>)
    fun front(id: String): Int?
    /** Null at the end of the page. */
    fun behind(id: String): Int?
    /** The text of the page goes on there. */
    fun enter(place: Int?)
}
private class FieldText(private val field: PageField) : TableText {
    override val readOnly get() = field.readOnly
    override val writing get() = field.writing
    override var caughtUp by field::caughtUp
    override fun follow(link: String) = field.follow(link)
    override fun edit(vararg edit: Pair<String, Any?>) = field.edit(*edit)
    override fun front(id: String) = field.front(id)
    override fun behind(id: String) = field.behind(id)?.takeIf { it < field.length() }
    override fun enter(place: Int?) { field.enter(); field.setSelection((place ?: field.length()).coerceIn(0, field.length())) }
}

/**
 * Writes in the cells of the tables of a page. Like the title, a cell is a field of its own inside the page; what is typed
 * goes to the workspace with every key, and its answer comes back as a new state of the table. The rules are those of
 * PageTable.swift.
 */
@Stable
class PageTables internal constructor(private val haptics: Haptics, private val scope: CoroutineScope, private val doc: PageDoc, private val field: TableText, private val copies: (String) -> Unit) {
    constructor(shell: Shell, doc: PageDoc, field: PageField) : this(shell.haptics, shell.scope, doc, FieldText(field), { copy(shell.context, shell.haptics, it) })

    /** The cell being written. */
    var at by mutableStateOf<TableSpot?>(null); private set
    var value by mutableStateOf(TextFieldValue()); private set
    /** Writing goes on there as soon as it is on the screen, but not much later: that must not call the keyboard. */
    var want by mutableStateOf<Pair<PageCell, Long>?>(null); private set
    /** A command asked where writing goes on, and nobody has gone elsewhere since. */
    private var waits = false
    /** Until then a cell that goes away went with our "Undo". */
    private var undone = 0L
    /** Rows and columns that come or go have no answer yet. What is typed meanwhile already names its cell as it stands after them. */
    private var asked = emptyList<TableMove>()
    /** Our last edit when the hand left a cell. Where writing goes on after an edit up to there no longer counts. */
    private var left = doc.last
    /** A locked page only shows its tables and opens links. */
    val reads get() = field.readOnly
    /** Gives the keyboard back. */
    var release: () -> Unit = {}
    private var sent = ""
    /** What the workspace said in this cell before anything was typed, all that it may say because of us, and whether anything was typed. */
    private var ground = ""
    private var own = HashSet<String>()
    private var wrote = false
    /** The last letters still have to be said again. */
    private var owed = false
    /** The workspace was loaded again: what was typed in cells that were left may never have reached it. */
    private var missed = false
    /** What the field showed before something else was put into it, until it shows that. A key pressed in between was meant for the old words. */
    private var before: String? = null
    /** That was another cell. */
    private var other = false
    private val taken: (List<String>, PageCell?) -> Unit = { ids, next -> changed(ids, next) }

    init {
        doc.tablesChanged = taken
        // The text shows what the workspace said.
        field.caughtUp = {
            if (missed) {
                missed = false
                for (sheet in doc.tables.values) for ((spot, words) in sheet.owed()) {
                    // The one being written speaks for itself.
                    if (field.readOnly || at?.let { it.id == sheet.id && it.row == spot.row && it.col == spot.col } == true) continue
                    send(sheet.spot(spot.row, spot.col), "op" to "cell", "text" to words)
                    sheet.keep(words, spot.row, spot.col, doc.last)
                }
            }
            if (owed) { owed = false; say() }
        }
    }

    fun close() { finish(); if (doc.tablesChanged === taken) doc.tablesChanged = null }

    // From the workspace

    private fun changed(ids: List<String>, next: PageCell?) {
        if (doc.unheard) missed = true else if (!missed) ids.forEach { doc.tables[it]?.owed() }
        // Without a cell it is a table just put into the text: its first cell takes over while somebody still writes there.
        if (next != null && (waits || at == null && field.writing && doc.ack > left)) want = next to System.currentTimeMillis() + 2000
        if (doc.settled) waits = false
        val (done, rest) = asked.partition { doc.settled || it.seq <= doc.ack }
        asked = rest
        val spot = at ?: return
        if (doc.lines.none { it.id == spot.id }) { drop(); return }
        // With the last answer also a table it doesn't name: what an earlier one said about it was not taken over yet.
        if (spot.id in ids || doc.settled) follow(spot, spot.after(done))
    }

    private fun TableSpot.after(moves: List<TableMove>): TableSpot? = moves.filter { it.id == id }.fold(this as TableSpot?) { spot, move -> spot?.after(move) }
    /** Where the workspace finds a cell once it has done everything asked before. Null: it is gone, or on its way out. */
    private fun there(spot: TableSpot): TableSpot? = if (doc.tables[spot.id]?.meet(spot, own) == null) null else spot.after(asked)

    /** The cell being written may stand elsewhere now, be gone, or say something else (Undo, another device). `next`: where our own commands
     *  have put it. Loaded again, the workspace may never have heard of them. */
    private fun follow(old: TableSpot, next: TableSpot?) {
        val sheet = doc.tables[old.id] ?: return
        val spot = (if (doc.unheard) listOf(old, next) else listOf(next, old)).filterNotNull().firstNotNullOfOrNull { one -> sheet.meet(one, own)?.let { one.copy(row = it) } }
        // Another cell may stand in its place now. With the place to go on already said, the keyboard stays, and what is typed until
        // then goes there.
        if (spot == null) {
            // Our own "Undo" took it away: the hand goes on in the cell that is there now. Without one the keyboard would look for the
            // next field, and what is typed then would land in the title.
            if (System.currentTimeMillis() < undone && sheet.rows.isNotEmpty() && sheet.cols > 0) { begin(old.id, min(old.row, sheet.rows.size - 1), min(old.col, sheet.cols - 1), null, true); return }
            if (want?.first?.id != old.id) drop()
            // It doesn't wait for it forever.
            else scope.launch { delay(2000); if (at == old && doc.tables[old.id]?.find(old) == null) drop() }
            return
        }
        val (row, col) = spot.row to spot.col
        // Not answered yet, but the workspace has it before it hears the next.
        at = sheet.spot(row, col).let { if (doc.settled) it else it.says(sent) }
        val now = sheet.said(row, col)
        // The workspace was loaded again and never heard what was typed last. It is told once the text shows its new beginning. What
        // somebody else has written there stays beside it, and where nothing was typed it simply counts.
        if (doc.unheard) {
            val words = if (now in own) value.text else merged(ground, value.text, now)
            if (words != now) { if (words != value.text) put(words); ground = now; own += now; sent = now; owed = true; return }
        }
        // What was typed counts until the workspace has all of it.
        if (doc.settled && value.text == sent) { if (now != sent) fill(sheet, row, col) else { ground = now; own = hashSetOf(now); wrote = false } }
    }

    private fun drop() { sent = value.text; at = null; waits = false; left = doc.last; release() }

    // Writing in a cell

    fun tap(sheet: TableSheet, row: Int, col: Int, letter: Int?) {
        if (field.readOnly) linkAt(sheet.runs(row, col), letter)?.let { haptics.play(Haptics.Kind.Soft); field.follow(it) }
        else begin(sheet.id, row, col, letter)
    }

    fun begin(id: String, row: Int, col: Int, letter: Int? = null) = begin(id, row, col, letter, false)
    /** `heir`: it takes the place of the one being written. */
    private fun begin(id: String, row: Int, col: Int, letter: Int?, heir: Boolean) {
        val sheet = doc.tables[id] ?: return
        if (field.readOnly || !sheet.has(row, col) || sheet.rows[row].id == null && asked.any { it.id == id && (it.what == "row" || it.what == "deleteRow") }) return
        if (!heir) undone = 0
        val here = at != null
        val typed = value.takeIf { heir && it.text != sent && at?.let { old -> doc.tables[old.id]?.find(old) } == null }
        val said = sent
        finish()
        waits = false
        want = null
        at = sheet.spot(row, col)
        fill(sheet, row, col)
        if (here) other = before != null else before = null
        if (typed != null) { value = moved(said, typed, value); say() }
        if (letter != null) value = value.copy(selection = TextRange(letter.coerceIn(0, value.text.length)))
    }

    /** The table with the cell to go on in is on the screen. */
    fun wanted(id: String) {
        val (cell, until) = want ?: return
        if (cell.id != id) return
        want = null
        // A colour or a heading for the cell that is being written: the hand stays where it is.
        if (at?.let { it.id == id && it.col == cell.col && doc.tables[id]?.find(it) == cell.row } == true) return
        // Tapped twice, "Add row" still has a second answer to come.
        val more = waits
        if (System.currentTimeMillis() < until && !field.readOnly && doc.tables[id]?.has(cell.row, cell.col) == true) { begin(id, cell.row, cell.col, null, true); waits = more }
        // The cell before may be gone, and only this one kept the keyboard.
        else at?.let { if (doc.tables[it.id]?.find(it) == null) drop() }
    }

    private fun fill(sheet: TableSheet, row: Int, col: Int) {
        val words = sheet.plain(row, col)
        put(words)
        sent = words
        ground = sheet.said(row, col)
        own = hashSetOf(words, ground).apply { addAll(sheet.sent(row, col)) }
        wrote = false
    }
    private fun put(words: String) {
        if (before == null && value.text != words) before = value.text
        value = TextFieldValue(words, TextRange(words.length))
    }

    /** The field shows these words now. */
    fun shown(words: String) { if (words == value.text) { before = null; other = false } }

    fun type(typed: TextFieldValue) {
        val next = before?.let { if (other) moved(it, typed, value) else carried(it, typed, value.text) } ?: typed
        before = null
        other = false
        // Return leads down, also when the keyboard corrects the last word with it. Pasted lines stay in the cell.
        val at = next.selection.min
        val down = next.selection.collapsed && isReturn(value.text, next.text, at, value.composition)
        value = if (down) TextFieldValue(next.text.removeRange(at - 1, at), TextRange(at - 1)) else next
        say()
        if (down) use("down")
    }

    fun breaks() {
        val (from, to) = value.selection.min to value.selection.max
        value = TextFieldValue(value.text.replaceRange(from, to, "\n"), TextRange(from + 1))
        say()
    }

    /** The cell is left. Until the answer is there it says what was typed. */
    private fun finish() {
        val old = at ?: return
        say()
        at = null
        left = doc.last
        // Only looked into, it goes on saying what the workspace says.
        if (wrote && !doc.settled) doc.tables[old.id]?.let { sheet -> sheet.find(old)?.let { sheet.keep(sent, it, old.col, doc.last, own) } }
    }

    /** Nobody writes in a cell any more. */
    fun end() { finish(); waits = false; want = null; release() }

    /** The field has left its cell. */
    fun left(id: String) { if (at?.id == id) { finish(); waits = false } }

    private fun say() {
        val spot = at ?: return
        if (value.text == sent) return
        // Its row or column is on its way out: the cell that takes its place gets this.
        val there = there(spot) ?: return
        sent = value.text
        own += sent
        wrote = true
        send(there, "op" to "cell", "text" to sent)
        at = spot.says(sent)
    }

    private fun send(spot: TableSpot, vararg more: Pair<String, Any?>) = field.edit(*spot.about(*more))

    /** What a cell says right now, also while it is written. */
    private fun said(spot: TableSpot): String {
        val sheet = doc.tables[spot.id] ?: return ""
        // The row of an old menu may be gone. The one that stands in its place now was not meant.
        val row = if (spot.rid != null) sheet.rows.indexOfFirst { it.id == spot.rid } else spot.row
        if (row !in sheet.rows.indices) return ""
        return if (at?.let { it.id == spot.id && it.row == row && it.col == spot.col } == true) value.text else sheet.plain(row, spot.col)
    }

    // Commands

    fun use(tool: String) {
        val spot = at ?: return
        val sheet = doc.tables[spot.id] ?: return
        val last = sheet.rows.size - 1
        when (tool) {
            "next" -> if (spot.col < sheet.cols - 1) begin(spot.id, spot.row, spot.col + 1) else if (spot.row < last) begin(spot.id, spot.row + 1, 0) else run("row", spot.copy(col = 0))
            "previous" -> if (spot.col > 0) begin(spot.id, spot.row, spot.col - 1) else if (spot.row > 0) begin(spot.id, spot.row - 1, sheet.cols - 1) else haptics.play(Haptics.Kind.Warning)
            "down" -> if (spot.row < last) begin(spot.id, spot.row + 1, spot.col) else leave(spot)
            // The arrow keys, at the edge of the words.
            "left" -> if (spot.col > 0) begin(spot.id, spot.row, spot.col - 1) else if (spot.row > 0) begin(spot.id, spot.row - 1, sheet.cols - 1)
            "right" -> if (spot.col < sheet.cols - 1) begin(spot.id, spot.row, spot.col + 1, 0) else if (spot.row < last) begin(spot.id, spot.row + 1, 0, 0)
            "up" -> if (spot.row > 0) begin(spot.id, spot.row - 1, spot.col) else field.front(spot.id)?.let(::out)
            "below" -> if (spot.row < last) begin(spot.id, spot.row + 1, spot.col) else field.behind(spot.id)?.let(::out)
            "row", "column" -> run(tool, spot)
            "undo" -> { say(); undone = System.currentTimeMillis() + 2000; field.edit("op" to "undo") }
            "close" -> end()
        }
    }

    /** Below the last row the text goes on. */
    private fun leave(spot: TableSpot) {
        out(field.behind(spot.id))
        send(spot, "op" to "table", "do" to "leave")
    }

    /** The text of the page goes on there. */
    private fun out(place: Int?) {
        finish()
        waits = false
        want = null
        field.enter(place)
    }

    private fun run(what: String, spot: TableSpot, vararg more: Pair<String, Any?>) {
        // A row of an old table has no name. With another number of rows by now, another one may stand in its place.
        if (spot.rid == null && what != "delete" && doc.tables[spot.id]?.rows?.size != spot.count) { haptics.play(Haptics.Kind.Warning); return }
        val writes = at?.id == spot.id
        if (writes) say()
        // The menu was made before the last letters of this row.
        val meant = at?.takeIf { writes && it.row == spot.row }?.let { spot.copy(was = it.was) } ?: spot
        // Nobody can say which one is meant once it is gone. The table itself is always the same.
        val there = there(meant) ?: if (what in TableMove.ALL || what == "color") { haptics.play(Haptics.Kind.Warning); return } else meant
        if (writes && what == "delete") { at = null; release() }
        if (writes && what != "delete") waits = true
        if (writes && what != "delete") send(there, "op" to "table", "do" to what, "write" to true, *more) else send(there, "op" to "table", "do" to what, *more)
        if (what in TableMove.ALL) asked = asked + TableMove(spot.id, what, there.row, there.col, doc.last)
    }

    /** The colours that can lie behind a cell, its row or its column. `now` has the check. */
    private fun grounds(colors: Palette, spot: TableSpot, now: String?, whole: String? = null): List<Entry> = (listOf<String?>(null) + Colors).map { name ->
        val color = name?.let { it + PageInk.GROUND }
        Entry(name?.replaceFirstChar(Char::uppercase) ?: "Default", on = whole == null && color == now?.takeIf { it != "default" }, swatch = (name?.let { colors.grounds[it] } ?: colors.paper) to (name?.let { colors.inks[it] } ?: colors.quiet)) {
            haptics.play(Haptics.Kind.Selection)
            run("color", spot, *listOfNotNull(color?.let { "color" to it }, whole?.let { "whole" to it }).toTypedArray())
        }
    }

    fun options(colors: Palette, sheet: TableSheet, row: Int, col: Int): List<Entry> {
        val spot = sheet.spot(row, col)
        val read = sheet.runs(row, col).mapNotNull { run -> run.link?.let { link -> Entry("Open “${run.t}”", "link") { field.follow(link) } } } +
            // Read when it is chosen: the menu may be older than the last letters.
            listOfNotNull(if (said(spot).isEmpty()) null else Entry("Copy", "doc.on.doc") { said(spot).takeIf { it.isNotEmpty() }?.let { words -> copies(words) } })
        if (field.readOnly) return read
        fun act(label: String, symbol: String?, what: String, danger: Boolean = false, on: Boolean? = null, enabled: Boolean = true) =
            Entry(label, symbol, on = on, danger = danger, enabled = enabled) { haptics.play(if (danger) Haptics.Kind.Medium else Haptics.Kind.Soft); run(what, spot) }
        return (if (read.isEmpty()) read else read + Entry()) + listOf(
            act("Add row below", "table.row.below", "row"), act("Add column to the right", "table.column.right", "column"), Entry(),
            // The whole row and column first, or they would lie below nine colours.
            Entry("Color", "paintpalette", choices = listOf(Entry("Whole row", choices = grounds(colors, spot, null, "row")), Entry("Whole column", choices = grounds(colors, spot, null, "column")), Entry()) + grounds(colors, spot, sheet.color(row, col))), Entry(),
            act("Header row", null, "headerRow", on = sheet.headerRow), act("Header column", null, "headerColumn", on = sheet.headerColumn), Entry(),
            act("Delete row", "trash", "deleteRow", true, enabled = sheet.rows.size > 1), act("Delete column", "trash", "deleteColumn", true, enabled = sheet.cols > 1), act("Delete table", "trash", "delete", true),
        )
    }
}

/** Return, perhaps together with the last word the keyboard corrected: `word` is the one it was still writing. Whatever else comes with a
 *  break at its end was pasted, and the break stays in the cell. */
internal fun isReturn(old: String, now: String, at: Int, word: TextRange? = null): Boolean {
    if (now.getOrNull(at - 1) != '\n' || now.count { it == '\n' } != old.count { it == '\n' } + 1) return false
    val head = apart(old, now).first
    return head >= at - 1 || word != null && head in word.min..word.max && now.substring(head, at - 1).none(Char::isWhitespace)
}

/** What was typed while the field still showed `old`, in what stands there by now. Null when both changed the same place: then the hand counts. */
internal fun carried(old: String, typed: TextFieldValue, now: String): TextFieldValue? {
    if (old == now) return typed
    val (head, tail) = apart(old, typed.text)
    val (from, to) = stillAt(old, now, head, old.length - tail) ?: return null
    val words = typed.text.substring(head, typed.text.length - tail)
    return TextFieldValue(now.replaceRange(from, to, words), TextRange(from + words.length))
}

/** What was typed while the field still showed `old`, the words of the cell before this one: it is written where the caret stands now. */
internal fun moved(old: String, typed: TextFieldValue, now: TextFieldValue): TextFieldValue {
    val (head, tail) = apart(old, typed.text)
    val words = typed.text.substring(head, typed.text.length - tail)
    return TextFieldValue(now.text.replaceRange(now.selection.min, now.selection.max, words), TextRange(now.selection.min + words.length))
}

/** Where an arrow key leads out of the words, or null while it still moves within. */
internal fun way(key: Key, at: TextFieldValue, laid: TextLayoutResult?): String? {
    if (!at.selection.collapsed) return null
    val caret = at.selection.start
    val line = laid?.takeIf { it.layoutInput.text.text == at.text }?.getLineForOffset(caret)
    return when (key) {
        Key.DirectionLeft -> "left".takeIf { caret == 0 }
        Key.DirectionRight -> "right".takeIf { caret == at.text.length }
        Key.DirectionUp -> "up".takeIf { line == 0 }
        Key.DirectionDown -> "below".takeIf { line != null && line == laid?.lineCount?.minus(1) }
        else -> null
    }
}

/** The link under a finger. Where a cell has only one, all of it leads there; without a place (TalkBack) the first counts. */
internal fun linkAt(runs: List<PageLine.Run>, letter: Int?): String? {
    val links = runs.mapNotNull { it.link }.distinct()
    if (letter == null || links.size < 2) return links.firstOrNull()
    var end = 0
    // Behind the last letter a tap still means that one.
    for (run in runs) { end += run.t.length; if (letter < end || letter == end && run === runs.last()) return run.link }
    return null
}

// How cells look

private fun ground(colors: Palette, sheet: TableSheet, row: Int, col: Int): Color =
    sheet.color(row, col)?.takeIf { it.endsWith(PageInk.GROUND) }?.let { colors.grounds[it.removeSuffix(PageInk.GROUND)] } ?: if (sheet.isHeader(row, col)) colors.well else colors.paper

private fun cellType(colors: Palette, sheet: TableSheet, row: Int, col: Int): TextStyle =
    Type.sub.copy(color = sheet.color(row, col)?.let { colors.inks[it] } ?: colors.text, fontWeight = if (sheet.isHeader(row, col)) FontWeight.SemiBold else FontWeight.Normal)

private fun cellWords(colors: Palette, sheet: TableSheet, row: Int, col: Int): AnnotatedString = buildAnnotatedString {
    for (run in sheet.runs(row, col)) {
        val marks = run.m.orEmpty()
        val lines = listOfNotNull(if ('s' in marks) TextDecoration.LineThrough else null, if ('u' in marks || run.link != null) TextDecoration.Underline else null)
        val back = run.color?.takeIf { it.endsWith(PageInk.GROUND) }?.let { colors.grounds[it.removeSuffix(PageInk.GROUND)] } ?: if ('c' in marks) colors.well else Color.Unspecified
        withStyle(SpanStyle(
            color = run.color?.let { colors.inks[it] } ?: Color.Unspecified, background = back, fontWeight = if ('b' in marks) FontWeight.SemiBold else null, fontStyle = if ('i' in marks) FontStyle.Italic else null,
            fontFamily = if ('c' in marks) FontFamily.Monospace else null, fontSize = if ('c' in marks) 0.9.em else androidx.compose.ui.unit.TextUnit.Unspecified, textDecoration = if (lines.isEmpty()) null else TextDecoration.combine(lines),
        )) { append(run.t) }
    }
}

/** What is being typed keeps the look of what was there: only the letters that differ are plain until the answer comes. */
private fun dressed(typed: String, base: AnnotatedString): AnnotatedString {
    if (typed == base.text) return base
    val (head, tail) = apart(base.text, typed)
    return buildAnnotatedString {
        append(base.subSequence(0, head))
        append(typed.substring(head, typed.length - tail))
        append(base.subSequence(base.length - tail, base.length))
    }
}

/** A cell as it is seen: also with what was typed there and has no answer yet. */
private fun seenWords(colors: Palette, sheet: TableSheet, row: Int, col: Int): AnnotatedString =
    cellWords(colors, sheet, row, col).let { words -> sheet.typed(row, col)?.let { dressed(it, words) } ?: words }

/** Measures the cells of one table. A row that stays the same is measured once. */
private class TableMeasure(private val sheet: TableSheet, private val measurer: TextMeasurer, private val density: Density, private val colors: Palette) {
    /** `wide`: each cell on one line. `high` holds for the columns `lefts`. */
    private class Held(val head: Boolean, val wide: IntArray) { var high = 0; var lefts: IntArray? = null }
    private var held = IdentityHashMap<PageTableRow, Held>()
    private var heads = Triple(0, false, false)
    private var last: TablePlan? = null
    private var room = 0
    private val pad = with(density) { Pad.roundToPx() }
    val edge = with(density) { maxOf(1, 1.dp.roundToPx()) }

    fun plan(width: Int, spot: TableSpot?, typed: String?): TablePlan {
        val now = Triple(sheet.cols, sheet.headerRow, sheet.headerColumn)
        if (now != heads) { heads = now; held.clear() }
        fun words(row: Int, col: Int) = seenWords(colors, sheet, row, col).let { if (typed != null && spot?.row == row && spot.col == col) dressed(typed, it) else it }
        fun wide(row: Int, col: Int): Int {
            val words = words(row, col)
            // Longer than any column: it breaks in any case.
            return if (words.isEmpty()) 0 else if (words.length >= 200) 1 shl 20 else measurer.measure(words, cellType(colors, sheet, row, col), softWrap = false, maxLines = 100, density = density).size.width + 1
        }
        val all = sheet.rows.mapIndexed { row, it ->
            val head = sheet.headerRow && row == 0
            if (typed != null && spot?.row == row || sheet.typed(row)) Held(head, IntArray(sheet.cols) { col -> wide(row, col) })
            else held[it]?.takeIf { old -> old.head == head } ?: Held(head, IntArray(sheet.cols) { col -> wide(row, col) }).also { made -> held[it] = made }
        }
        // Every answer brings a new row. The old ones need not be kept.
        if (held.size > all.size + 64) held = IdentityHashMap<PageTableRow, Held>().also { now -> for (row in sheet.rows) held[row]?.let { now[row] = it } }
        val natural = IntArray(sheet.cols) { col -> (all.maxOfOrNull { it.wide[col] } ?: 0) + pad * 2 + edge }
        val old = last?.takeIf { typed != null && room == width }?.lefts
        val widths = TablePlan.widths(natural, sheet.fixed, width, density.density, density.fontScale, old?.let { edges -> IntArray(edges.size - 1) { edges[it + 1] - edges[it] } })
        val lefts = TablePlan.edges(widths)
        room = width
        val line = with(density) { Type.sub.lineHeight.roundToPx() }
        val least = with(density) { 48.dp.roundToPx() }
        val heights = IntArray(all.size) { row ->
            val it = all[row]
            if (it.lefts?.contentEquals(lefts) != true) {
                var high = line
                for (col in 0 until sheet.cols) {
                    val inside = maxOf(1, widths[col] - edge - pad * 2)
                    val words = words(row, col)
                    if (it.wide[col] > inside || '\n' in words.text) high = max(high, measurer.measure(words, cellType(colors, sheet, row, col), constraints = Constraints(maxWidth = inside), density = density).size.height)
                }
                it.high = max(least, high + pad * 2) + edge
                it.lefts = lefts
            }
            it.high
        }
        return TablePlan(lefts, TablePlan.edges(heights)).also { last = it }
    }

    /** The letter under a finger. */
    fun letter(row: Int, col: Int, width: Int, at: Offset): Int =
        measurer.measure(seenWords(colors, sheet, row, col), cellType(colors, sheet, row, col), constraints = Constraints(maxWidth = maxOf(1, width - pad * 2)), density = density).getOffsetForPosition(Offset(at.x - pad, at.y - pad))
}

/** A table over its room in the page. It rolls sideways inside itself, out to the edge of the screen, and only has the cells
 *  that can be seen. `screen` is as wide as the page, `seen` says which part of its height is on the screen. */
@Composable
fun PageTableView(tables: PageTables, sheet: TableSheet, place: ThingPlace, field: PageField, screen: Int, seen: () -> IntRange, tall: (Int) -> Unit) {
    val density = LocalDensity.current
    val colors = palette
    val measurer = rememberTextMeasurer(0)
    val measure = remember(sheet, density, colors) { TableMeasure(sheet, measurer, density, colors) }
    val version = sheet.version
    val spot = tables.at?.takeIf { it.id == sheet.id }
    val typed = if (spot != null) tables.value.text else null
    val plan = remember(measure, version, place.width, spot, typed) { measure.plan(place.width, spot, typed) }
    val high by rememberUpdatedState(tall)
    LaunchedEffect(plan.height) { high(plan.height) }
    LaunchedEffect(tables.want) { tables.wanted(sheet.id) }

    val boxed = place.look.boxed
    val wide = if (boxed) place.width else screen
    val start = if (boxed) 0 else place.x
    val roll = rememberScrollState()
    val shown by rememberUpdatedState(seen)
    val window by remember(plan, wide, start) { derivedStateOf {
        val near = with(density) { 160.dp.roundToPx() }
        val now = shown()
        plan.rows(now.first - near, now.last + near) to plan.cols(roll.value - start - near, roll.value - start + wide + near)
    } }
    val shape = RoundedCornerShape(8.dp)
    with(density) {
        Box(Modifier.offset { IntOffset(if (boxed) place.x else 0, place.y) }.width(wide.toDp()).semantics { testTag = "page-table" }.horizontalScroll(roll).padding(start = start.toDp(), end = max(0, wide - start - place.width).toDp())) {
            // Measured by hand: a table of some thousand rows is higher than a size Compose can ask a view for.
            Layout({
                val (rows, cols) = window
                for (row in rows) for (col in cols) {
                    if (!sheet.has(row, col) || spot?.row == row && spot.col == col) continue
                    key(sheet.rows[row].id ?: row, col) { TableCell(tables, sheet, measure, plan, row, col) }
                }
                if (spot != null && sheet.has(spot.row, spot.col) && spot.row + 1 < plan.tops.size && spot.col + 1 < plan.lefts.size) key("field") { CellField(tables, sheet, plan, measure.edge, spot, wide) }
                field.hits.forEachIndexed { index, it ->
                    val (id, row, col) = it.cell ?: return@forEachIndexed
                    if (id == sheet.id && sheet.has(row, col) && row + 1 < plan.tops.size && col + 1 < plan.lefts.size && (index == field.hit || row in rows && col in cols)) key("hit", row, col) { CellHit(plan, row, col, if (index == field.hit) field.leads else null) }
                }
            }, Modifier.clip(shape).background(colors.raised).border(if (place.chosen) 2.dp else 1.dp, if (place.chosen) colors.accent else colors.raised, shape)) { all, _ ->
                val cells = all.map { it.measure(Constraints()) }
                layout(plan.width, plan.height) { cells.forEach { it.placeRelative(0, 0) } }
            }
        }
    }
}

@Composable
private fun TableCell(tables: PageTables, sheet: TableSheet, measure: TableMeasure, plan: TablePlan, row: Int, col: Int) {
    val colors = palette
    val density = LocalDensity.current
    val width = plan.lefts[col + 1] - plan.lefts[col] - measure.edge
    val height = plan.tops[row + 1] - plan.tops[row] - measure.edge
    val words = remember(sheet.version, row, col, colors) { seenWords(colors, sheet, row, col) }
    val head = if (sheet.headerRow && row > 0) sheet.plain(0, col) else ""
    var menu by remember { mutableStateOf<List<Entry>?>(null) }
    var held by remember { mutableStateOf(IntOffset.Zero) }
    val tap by rememberUpdatedState { at: Offset? -> tables.tap(sheet, row, col, at?.let { measure.letter(row, col, width, it) }) }
    val hold by rememberUpdatedState { at: Offset -> held = IntOffset(at.x.toInt(), at.y.toInt() - height); menu = tables.options(colors, sheet, row, col).takeIf { it.isNotEmpty() } }
    Box(Modifier.offset { IntOffset(plan.lefts[col], plan.tops[row]) }.size(with(density) { width.toDp() }, with(density) { height.toDp() }).background(ground(colors, sheet, row, col))
        .pointerInput(Unit) { detectTapGestures(onLongPress = { hold(it) }, onTap = { tap(it) }) }
        .clearAndSetSemantics {
            contentDescription = "Row ${row + 1}, column ${col + 1}" + if (head.isEmpty()) "" else ", $head"
            stateDescription = words.text.ifEmpty { "Empty" }
            text = words
            testTag = "table-cell-$row-$col"
            if (sheet.isHeader(row, col)) heading()
            val leads = tables.reads && sheet.runs(row, col).any { it.link != null }
            if (!tables.reads || leads) onClick(if (leads) "Open link" else "Edit cell") { tap(null); true }
            onLongClick { hold(Offset.Zero); true }
        }) {
        BasicText(words, Modifier.padding(Pad), cellType(colors, sheet, row, col))
        menu?.let { entries -> EntryMenu(true, entries, held) { menu = null } }
    }
}

/** "Find in page" has found it. `leads`: it is the one to look at, and comes into sight each time this changes. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CellHit(plan: TablePlan, row: Int, col: Int, leads: Int?) {
    val density = LocalDensity.current
    val reach = remember { BringIntoViewRequester() }
    val width = plan.lefts[col + 1] - plan.lefts[col]
    val height = plan.tops[row + 1] - plan.tops[row]
    val top = LocalRoom.current.top
    LaunchedEffect(leads) { if (leads != null) reach.bringIntoView(with(density) { Rect(-12.dp.toPx(), -(top + 12.dp).toPx(), width + 12.dp.toPx(), height + 84.dp.toPx()) }) }
    Box(Modifier.offset { IntOffset(plan.lefts[col], plan.tops[row]) }.size(with(density) { width.toDp() }, with(density) { height.toDp() }).bringIntoViewRequester(reach).background(palette.accent.copy(alpha = if (leads != null) 0.5f else 0.2f)))
}

/** The text of one cell while it is written. It goes from cell to cell, so the keyboard stays. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CellField(tables: PageTables, sheet: TableSheet, plan: TablePlan, edge: Int, spot: TableSpot, room: Int) {
    val colors = palette
    val density = LocalDensity.current
    val focus = remember { FocusRequester() }
    val reach = remember { BringIntoViewRequester() }
    var laid by remember { mutableStateOf<TextLayoutResult?>(null) }
    var had by remember { mutableStateOf(false) }
    val width = plan.lefts[spot.col + 1] - plan.lefts[spot.col] - edge
    val height = plan.tops[spot.row + 1] - plan.tops[spot.row] - edge
    val base = remember(sheet.version, spot, colors) { cellWords(colors, sheet, spot.row, spot.col) }
    val value = tables.value
    SideEffect { tables.shown(value.text) }
    val top = LocalRoom.current.top
    LaunchedEffect(Unit) { focus.requestFocus() }
    // Between the bar and the keyboard, and between the edges of the screen. Of a cell higher than that, the line being written.
    LaunchedEffect(spot.row, spot.col, value.selection, width, height, laid) {
        val pad = with(density) { Pad.toPx() }
        val caret = laid?.takeIf { it.layoutInput.text.text == value.text }?.let { it.getCursorRect(value.selection.end.coerceIn(0, it.layoutInput.text.length)) }
        val line = caret?.takeIf { height > with(density) { 160.dp.toPx() } }
        // Of a cell wider than the screen, the place that is being written.
        val side = caret?.takeIf { width + pad * 2 > room }?.let { it.left + pad }
        val above = with(density) { (top + 12.dp).toPx() }
        val under = with(density) { 16.dp.toPx() }
        reach.bringIntoView(Rect(side?.minus(pad * 2) ?: -pad, (line?.top?.plus(pad) ?: 0f) - above, side?.plus(pad * 2) ?: (width + pad), (line?.bottom?.plus(pad) ?: height.toFloat()) + under))
    }
    BasicTextField(value, tables::type,
        Modifier.offset { IntOffset(plan.lefts[spot.col], plan.tops[spot.row]) }.size(with(density) { width.toDp() }, with(density) { height.toDp() }).bringIntoViewRequester(reach)
            .background(ground(colors, sheet, spot.row, spot.col)).border(2.dp, colors.accent).focusRequester(focus)
            .onFocusChanged { if (it.isFocused) had = true else if (had) { had = false; tables.left(sheet.id) } }
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (event.key) {
                    Key.Tab -> tables.use(if (event.isShiftPressed) "previous" else "next")
                    Key.Escape -> tables.use("close")
                    Key.Enter -> if (event.isShiftPressed) tables.breaks() else return@onPreviewKeyEvent false
                    // At its edge an arrow key leads on to the next cell, as in the browser.
                    else -> tables.use(way(event.key, tables.value, laid).takeIf { !event.isShiftPressed && !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed } ?: return@onPreviewKeyEvent false)
                }
                true
            }
            .semantics { contentDescription = "Row ${spot.row + 1}, column ${spot.col + 1}"; testTag = "table-field" }.padding(Pad),
        textStyle = cellType(colors, sheet, spot.row, spot.col), cursorBrush = SolidColor(colors.accent),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Next), keyboardActions = KeyboardActions { tables.use("down") },
        visualTransformation = VisualTransformation { TransformedText(dressed(it.text, base), OffsetMapping.Identity) }, onTextLayout = { laid = it })
}

/** Above the keyboard while a cell is written. */
@Composable
fun TableBar(shell: Shell, tables: PageTables, doc: PageDoc, modifier: Modifier = Modifier) {
    val spot = tables.at ?: return
    val sheet = doc.tables[spot.id] ?: return
    val colors = palette
    var more by remember(spot.id) { mutableStateOf(false) }
    var way by remember(spot.id, spot.row, spot.col, more) { mutableStateOf(emptyList<Pair<Int, String>>()) }
    // On the narrowest screens every button still needs its room.
    val narrow = LocalConfiguration.current.screenWidthDp < 360
    Column(modifier.padding(horizontal = if (narrow) 2.dp else 8.dp)) {
        // A menu would take the keyboard away, and with it the cell from under the eyes.
        if (more) Plate {
            Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState()).padding(6.dp).semantics { testTag = "table-options" }) {
                val entries = remember(sheet.version, spot, colors, tables.value.text.isEmpty()) { tables.options(colors, sheet, spot.row, spot.col) }
                val inside = entries.below(way)
                if (inside?.label != null) PanelLine(inside.label, "chevron.backward", Modifier.fillMaxWidth()) { way = way.dropLast(1) }
                (inside?.choices ?: entries).forEachIndexed { index, entry ->
                    val label = entry.label
                    if (label == null) Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().height(1.dp).background(palette.line))
                    else if (entry.enabled) PanelLine(label, if (entry.on == true) "checkmark" else entry.symbol ?: if (entry.choices != null) "chevron.forward" else null, Modifier.fillMaxWidth(), if (entry.danger) palette.danger else palette.text, entry.on == true, entry.swatch) { if (entry.choices != null) way = way + (index to label) else { more = false; entry.pick() } }
                }
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth().height(48.dp).floats().padding(horizontal = if (narrow) 0.dp else 4.dp).semantics { testTag = "table-bar" }) {
            // Where seven don't fit side by side, they slide, and the way out stays.
            val wide = maxOf(48.dp, maxWidth / 7)
            @Composable fun tool(id: String, symbol: String, label: String, act: () -> Unit = { tables.use(id) }) =
                Box(Modifier.width(wide).height(48.dp).press { shell.haptics.play(Haptics.Kind.Soft); act() }.semantics { contentDescription = label; testTag = "table-$id" }, Alignment.Center) { SignView(symbol, size = 21.dp) }
            Row {
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                    tool("previous", "chevron.backward", "Previous cell")
                    tool("next", "chevron.forward", "Next cell")
                    tool("row", "table.row.below", "Add row")
                    tool("column", "table.column.right", "Add column")
                    tool("undo", "arrow.uturn.backward", "Undo")
                    tool("more", "ellipsis", "Table options") { more = !more }
                }
                tool("close", "keyboard.chevron.compact.down", "Hide keyboard")
            }
        }
    }
}
