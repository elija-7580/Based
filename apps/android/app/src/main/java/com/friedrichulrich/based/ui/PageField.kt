// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.Layout
import android.text.Spanned
import android.text.TextPaint
import android.text.TextWatcher
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import com.friedrichulrich.based.Again
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.R
import com.friedrichulrich.based.SOFT
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.Told
import com.friedrichulrich.based.Typed
import com.friedrichulrich.based.apart
import com.friedrichulrich.based.calls
import com.friedrichulrich.based.int
import com.friedrichulrich.based.lineAt
import com.friedrichulrich.based.missing
import com.friedrichulrich.based.model.PageCell
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.PeerModel
import com.friedrichulrich.based.reaches
import com.friedrichulrich.based.text
import com.friedrichulrich.based.touched
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

private const val EDITABLE = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
private const val WORDS = EDITABLE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
private const val CODE = EDITABLE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
private const val BLOCKS = "application/x-based-blocks"
/** So long nobody types before the keyboard is told that other words are written here. */
private const val QUIET = 300L
/** Actions for TalkBack begin here: above everything Android and the resources of the app use. */
private const val DEED = 0x7E000000

/** Where a card or a table belongs: its block, and the room the text keeps for it, in pixels of the field. `chosen`: the selection holds it. */
data class ThingPlace(val id: String, val thing: PageLine.Thing, val look: BlockLook, val x: Int, val y: Int, val width: Int, val chosen: Boolean)

/**
 * The text of a page, all of it in one field of Android. What is typed stands there at once and goes to the workspace as
 * "from–to became this". There it runs through the same commands as in the browser, and what they made of it comes back
 * (apps/web/src/mobile/pageText.ts). The field takes that over once it contains everything it has sent itself. The rules
 * are those of PageScreen.swift; selection, the magnifier, spelling and dictation are those of Android.
 */
@SuppressLint("ViewConstructor")
class PageField(context: Context, private val store: Store, private val doc: PageDoc, private val scope: CoroutineScope, private val ink: PageInk, margin: Int) : EditText(context) {
    /** Backspace before the first letter leads up to the title. */
    var up: () -> Unit = {}
    var follow: (String) -> Unit = {}
    /** The caret has a new place, in the coordinates of this view. */
    var moved: (Rect) -> Unit = {}
    /** Nobody sees Based any more. */
    var hidden: () -> Unit = {}
    /** A block that was just made asks for its file or its address. */
    var begins: (String) -> Unit = {}
    /** A tap on a picture that is there. */
    var enlarge: (String) -> Unit = {}
    /** The text shows what the workspace said last. */
    var caughtUp: () -> Unit = {}

    // For the bar above the keyboard.
    var writing by mutableStateOf(false); private set
    /** The kind of the block at the caret, and the marks of what is typed next. */
    var kind by mutableStateOf("text"); private set
    var marksOn by mutableStateOf(""); private set
    /** Nothing but one empty line: the page says what it is for. */
    var blank by mutableStateOf(false); private set
    /** The words of the page have arrived. Before that nobody would take what is typed here. */
    var fed by mutableStateOf(false); private set
    /** What "Find in page" has found, and which of them is meant. */
    /** A piece of the text, or a cell of the table that stands at `from`. */
    class Hit(val from: Int, val to: Int, val cell: PageCell? = null)
    var hits by mutableStateOf<List<Hit>>(emptyList()); private set
    var hit by mutableStateOf(0); private set
    /** Grows each time one is to be seen. */
    var leads by mutableStateOf(0); private set
    /** The cards and tables of the page. They are drawn over this field. */
    var places by mutableStateOf<List<ThingPlace>>(emptyList()); private set
    /** Where others write in what stands here now. */
    var peers by mutableStateOf<List<PeerSpot>>(emptyList()); private set

    var readOnly = false
        // What was typed goes out first: from a page that is only read nothing does.
        set(next) { if (field != next) { if (next && ready) { flush(); if (hasFocus()) leave() }; field = next; isCursorVisible = !next; showSoftInputOnFocus = !next } }

    /** False while the parent is made: it calls some of the functions below before the fields of this class exist. */
    private var ready = false
    /** Our own change of the text, not one of the keyboard. */
    private var applying = false
    /** The last state of the workspace this field shows. */
    private var shown = 0
    private var pending: Typed? = null
    /** The text as the workspace knows it from us, without `pending`. */
    private var known = ""
    /** The text as the last state of the workspace put it here, and the feed that was from. */
    private var base = Told.none
    private var feed = ""
    /** Everything has to be drawn again, but an answer was still missing. */
    private var redress = false
    /** "/" or "@" was typed: a list may still be on its way. `rest` is where the caret was left then. */
    private var calling = false
    private var rest: Pair<Int, Int>? = null
    /** Bold and the like, switched on without a selection: they hold for what is typed next. */
    private var marks: String? = null
    /** The selection right after the last edit went out. If it has moved since, the answer must not pull it back. */
    private var sent: Pair<Int, Int>? = null
    private var room = 0
    /** How high the text was when it was painted last. */
    private var painted = 0
    private var plain = true
    /** What "Find in page" looks for. */
    private var sought = ""
    private val pictures = HashMap<String, Bitmap>()
    private val loading = HashSet<String>()
    // Marked with the shift key towards the beginning, the start of a selection lies behind its end.
    private val low get() = min(selectionStart, selectionEnd)
    private val high get() = max(selectionStart, selectionEnd)
    private val keyboard get() = context.getSystemService(InputMethodManager::class.java)
    // A keyboard may write the same word once more: then nothing goes out, no answer comes, and what arrived meanwhile would wait for the next one.
    private val send = Runnable { flush(); apply() }
    private val taken: () -> Unit = { apply(); caughtUp() }
    /** The keyboard asks anew what is written here. Everything it has on its way at that moment is lost, so never in the middle of typing. */
    private val renew = Runnable { renews = false; if (hasFocus()) keyboard.restartInput(this) }
    private var renews = false
    /** The own caret as others were told last: its block, from and to. Several changes of one moment go out as one. */
    private var told: Triple<String?, Int, Int>? = null
    private val tellCaret = Runnable {
        if (doc.peers == null) return@Runnable
        val now = caretHere()
        if (now == told || told == null && now.first == null) return@Runnable
        told = now
        store.act(Part.peers, "caret", now.first, now.second, now.third, seat = doc.id)
    }
    private val drawn = ViewTreeObserver.OnPreDrawListener { place(); true }

    init {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        id = R.id.page_text
        // Android would keep the whole page with the state of the app, too much for it, and later write that old text over the new one.
        isSaveEnabled = false
        background = null
        setPadding(margin, 0, margin, 0)
        includeFontPadding = false
        setTextColor(ink.text)
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX, ink.size("text"))
        setLineSpacing(ink.dp(3), 1f)
        highlightColor = ink.palette.accent.copy(alpha = 0.26f).toArgb()
        setRawInputType(WORDS)
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
        if (Build.VERSION.SDK_INT >= 29) {
            textCursorDrawable = Caret()
            listOf(textSelectHandle, textSelectHandleLeft, textSelectHandleRight).forEach { it?.mutate()?.setTint(ink.palette.accent.toArgb()) }
        }
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
                // "## " becomes a heading where the edit ends, and only a "/" or "@" by itself opens a list. Whoever types on
                // faster than it goes out would lose that.
                val held = pending ?: return
                if (!applying && held.end in held.from + 1..s.length && s[held.end - 1] in " -`*~_\n(/@") flush()
            }
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
                if (applying || before == 0 && count == 0) return
                pending = pending?.and(start, before, count) ?: Typed(start, start + before, start + count)
            }
            override fun afterTextChanged(s: Editable) {
                // A keyboard changes a word in several steps. Together they are one edit.
                if (applying) return
                removeCallbacks(send)
                post(send)
                if (renews) later()
            }
        })
        ready = true
        doc.textChanged = taken
        apply(true)
    }

    /** A new field may stand there already, for example in other colours. */
    fun close() { flush(); removeCallbacks(send); removeCallbacks(renew); removeCallbacks(tellCaret); if (doc.textChanged === taken) doc.textChanged = null }

    private fun later() { renews = true; removeCallbacks(renew); postDelayed(renew, QUIET) }

    // From the keyboard to the workspace

    /** What stands here and was never told, whichever way it came: a letter that arrived while the text was changed from here would count as ours. */
    private fun catchUp() {
        if (pending != null) return
        val now = said()
        val (head, tail) = apart(known, now)
        if (head + tail < max(known.length, now.length)) pending = Typed(head, known.length - tail, now.length - tail)
    }

    private fun flush() {
        if (applying) return
        catchUp()
        val held = pending ?: return
        // First the new beginning of the workspace, with this in it.
        if (anew && doc.settled) { apply(); return }
        pending = null
        val now = said()
        val out = held.trim(known, now, selectionStart)
        val words = now.substring(out.from, max(out.from, out.end))
        known = now
        if (out.from == out.to && words.isEmpty()) return
        val edit = mutableMapOf<String, Any?>("op" to "text", "from" to out.from, "to" to out.to, "insert" to words)
        marks?.let { if (words.isNotEmpty()) { edit["marks"] = it; marks = null } }
        tell(edit)
        if (sought.isNotEmpty()) seek()
        if (hasFocus()) reveal()
    }

    /** A piece of the text with its soft breaks as the workspace writes them. */
    private fun said() = plain(0, length())
    private fun plain(from: Int, to: Int): String {
        val piece = StringBuilder(text.subSequence(from, to).toString())
        for (soft in text.getSpans(from, to, SoftMark::class.java)) text.getSpanStart(soft).takeIf { it in from until to && text[it] == '\n' }?.let { piece.setCharAt(it - from, SOFT) }
        return piece.toString()
    }

    /** A command. What was typed before it goes first. */
    fun edit(vararg edit: Pair<String, Any?>) {
        flush()
        tell(mapOf(*edit))
    }

    fun here(op: String, vararg more: Pair<String, Any?>) = edit("op" to op, "from" to low, "to" to high, *more)

    private fun tell(edit: Map<String, Any?>) {
        // The workspace answers no edit of a locked page, and the field would wait for it.
        if (doc.feed.isEmpty() || readOnly) return
        sent = low to high
        rest = sent
        when (edit["op"]) {
            "text" -> if (calls(edit["insert"].toString())) calling = true
            "pick", "close" -> calling = false
        }
        // The last word: what is refused, this field takes back itself.
        store.act(Part.page, "edit", doc.feed, shown, doc.next(), edit, true, seat = doc.id)
        if (edit["op"] == "start") doc.carries(edit["text"].toString())
        blank = false
    }

    // From the workspace into the text

    /** The workspace began anew, or it refused something. What was typed since its last state may never have reached it. */
    private val anew get() = feed.isNotEmpty() && (doc.feed != feed || doc.unheard)

    private fun apply(wanted: Boolean = false) {
        if (applying) return
        val all = wanted || redress
        val anew = anew
        if (!anew && pending == null) { catchUp(); if (pending != null) post(send) }
        val changed = (if (all) 0 until doc.lines.size else doc.changed) ?: return
        if (!doc.settled || pending != null && !anew) { redress = all; return }
        redress = false
        applying = true
        val lost = try { take(changed, anew) } finally { applying = false }
        settle()
        fed = doc.feed.isNotEmpty()
        blank = fed && doc.lines.isEmpty() || doc.lines.size == 1 && doc.lines[0].kind == "text" && doc.lines[0].text.isEmpty()
        invalidate()
        if (lost != null) {
            // Once more, as if it were typed now.
            text.replace(lost.from, lost.to, lost.text.replace(SOFT, '\n'))
            lost.text.forEachIndexed { at, letter -> if (letter == SOFT) text.setSpan(SoftMark(), lost.from + at, lost.from + at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
            setSelection(lost.from + lost.text.length)
            flush()
        }
        doc.begin?.let { id -> doc.begin = null; post { if (doc.lines.any { it.id == id }) begins(id) } }
    }

    /** The text becomes that of the workspace. What comes back is missing in it. */
    private fun take(changed: IntRange, anew: Boolean): Again? {
        val lines = doc.lines
        val starts = IntArray(lines.size + 1)
        val whole = StringBuilder()
        lines.forEachIndexed { at, line -> starts[at] = whole.length; whole.append(line.text).append('\n') }
        starts[lines.size] = whole.length
        val raw = whole.toString()
        val seen = raw.replace(SOFT, '\n')
        val told = Told(raw, lines.map { it.id }, starts)
        val mine = said()
        // Where nobody may write, or something else stands by now, a hand has to say what becomes of it.
        val lost = (if (anew) missing(base, mine, told) else null)?.takeIf { if (it.loose || readOnly || doc.model?.readOnly == true) { if (it.text.isNotBlank()) doc.lose(touched(base.text, mine)); false } else true }
        pending = null
        val (head, tail) = apart(text, seen)
        val outEnd = text.length - tail
        val inEnd = seen.length - tail
        val before = low to high
        // Lines the difference touches, and one more on each side: a ground ends where its neighbour is another.
        var first = changed.first
        var last = changed.last
        val differs = outEnd > head || inEnd > head
        if (differs) { first = min(first, lineAt(head, starts)); last = max(last, lineAt(inEnd, starts)) }
        first = max(0, first - 1)
        last = min(lines.size - 1, last + 1)
        // The word the keyboard is writing moves along with its letters. Only if it changes itself, the keyboard has to begin again.
        val word = differs && hasFocus() && reaches(head, outEnd, BaseInputConnection.getComposingSpanStart(text), BaseInputConnection.getComposingSpanEnd(text))
        beginBatchEdit()
        if (differs) text.replace(head, outEnd, seen, head, inEnd)
        var top = -1
        for (at in first..last) { top = BlockLook.top(lines, at, top); dress(lines, at, top, starts[at], starts[at + 1]) }
        if (pictures.isNotEmpty()) pictures.keys.retainAll(lines.mapNotNullTo(HashSet()) { it.thing?.image })
        val caret = doc.caret
        doc.shown()
        shown = doc.rev
        feed = doc.feed
        known = raw
        base = told
        val next = if (caret != null && (sent == null || sent == before)) caret.from to max(caret.from, caret.to) else {
            fun move(at: Int) = if (at <= head) at else if (at >= outEnd) at + inEnd - outEnd else min(at, inEnd)
            move(before.first) to max(move(before.first), move(before.second))
        }
        val from = next.first.coerceIn(0, text.length)
        val to = next.second.coerceIn(from, text.length)
        if (low != from || high != to) setSelection(from, to)
        endBatchEdit()
        // Otherwise it would write its old word once more.
        if (word) { BaseInputConnection.removeComposingSpans(text); keyboard.restartInput(this) }
        sent = null
        rest = from to to
        if (sought.isNotEmpty() && differs) seek()
        if (hasFocus() && (from to to) != before) reveal()
        return lost
    }

    /** Everything about how a line looks lies in its spans. They are only touched where they differ: a line laid out again costs time. */
    private fun dress(lines: List<PageLine>, at: Int, top: Int, from: Int, to: Int) {
        val line = lines[at]
        val look = BlockLook.of(lines, at, top)
        class Want(val from: Int, val to: Int, val span: Any, val flags: Int)
        val want = ArrayList<Want>()
        want += Want(from, to, BlockSpan(look, ink), Spanned.SPAN_INCLUSIVE_EXCLUSIVE)
        want += Want(from, to, RunSpan(look, "", "", "", false, ink), Spanned.SPAN_INCLUSIVE_EXCLUSIVE)
        line.thing?.let { want += Want(from, from + 1, ThingSpan(it, look, ink, { room }, doc.heights::get, pictures::get), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); it.image?.let(::load) }
        var place = from
        for (run in line.runs.orEmpty()) {
            val end = place + run.t.length
            run.t.forEachIndexed { index, letter -> if (letter == SOFT) want += Want(place + index, place + index + 1, SoftMark(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
            if (end > place && (run.m != null || run.color != null || run.link != null || run.atom == true)) {
                // What is typed behind bold words is bold as well, behind a link it is not part of the link.
                val whole = run.link != null || run.atom == true
                want += Want(place, end, RunSpan(look, run.m.orEmpty(), run.color.orEmpty(), run.link.orEmpty(), run.atom == true, ink), if (whole) Spanned.SPAN_EXCLUSIVE_EXCLUSIVE else Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
            }
            place = end
        }
        val text = text
        val have = text.getSpans(from, to, Any::class.java).filter { it is BlockSpan || it is RunSpan || it is ThingSpan || it is SoftMark }.filter {
            val (a, b) = text.getSpanStart(it) to text.getSpanEnd(it)
            a == b || a < to && b > from
        }
        val same = have.size == want.size && want.all { wish -> have.any { text.getSpanStart(it) == wish.from && text.getSpanEnd(it) == wish.to && alike(it, wish.span) } }
        if (same) return
        have.forEach(text::removeSpan)
        want.forEach { text.setSpan(it.span, it.from, it.to, it.flags) }
    }

    private fun alike(a: Any, b: Any) = when {
        a is BlockSpan && b is BlockSpan -> a.look == b.look
        a is RunSpan && b is RunSpan -> a.same(b)
        a is ThingSpan && b is ThingSpan -> a.thing == b.thing && a.look == b.look
        else -> a is SoftMark && b is SoftMark
    }

    private fun load(source: String) {
        if (source in pictures || !loading.add(source)) return
        scope.launch {
            val image = try { picture(store, Part.page, source)?.asAndroidBitmap() ?: return@launch } finally { loading.remove(source) }
            pictures[source] = image
            // The room was a guess. Now that the picture is there, its line is laid out again.
            relay { it.thing.image == source }
        }
    }

    private fun relay(which: (ThingSpan) -> Boolean) {
        val held = applying
        applying = true
        for (span in text.getSpans(0, text.length, ThingSpan::class.java)) if (which(span)) {
            val (from, to) = text.getSpanStart(span) to text.getSpanEnd(span)
            text.removeSpan(span)
            text.setSpan(ThingSpan(span.thing, span.look, ink, { room }, doc.heights::get, pictures::get), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        applying = held
    }

    // Cards and tables

    /** A card or a table is so high now. */
    fun tall(id: String, height: Int) {
        if (height <= 0 || doc.heights[id] == height) return
        doc.heights[id] = height
        // Compose says this in the middle of its own layout.
        post { relay { it.look.id == id }; if (hasFocus()) reveal() }
    }

    /** Looks where the cards are, before every picture this window draws. */
    private fun place() {
        val layout = layout ?: return
        val now = text.getSpans(0, length(), ThingSpan::class.java).filter { it.thing.card != null || it.thing.table == true }.mapNotNull { span ->
            val at = text.getSpanStart(span)
            if (at < 0 || at >= length()) return@mapNotNull null
            val indent = ink.indent(span.look).roundToInt()
            val side = if (span.look.boxed) ink.dp(BlockLook.PAD - BlockLook.OVER).roundToInt() else 0
            ThingPlace(span.look.id, span.thing, span.look, totalPaddingLeft + indent, totalPaddingTop + layout.getLineBaseline(layout.getLineForOffset(at)) - span.height.roundToInt(), max(ink.dp(40).roundToInt(), room - indent - side), hasFocus() && low <= at && high > at)
        }.distinctBy { it.id }
        if (now != places) places = now
        val others = doc.peers.orEmpty().mapNotNull { spot(it, layout) }
        if (others != peers) peers = others
        // Android keeps a picture of the words. When a card above them grows, it goes on showing them as they were, or cuts them off.
        // Only another colour makes it draw them anew. Every letter has a colour of its own, so nobody sees this one.
        val high = layout.height
        if (high != painted) { painted = high; plain = !plain; setTextColor(if (plain) ink.text else ink.text xor 1) }
    }

    override fun onWindowVisibilityChanged(next: Int) { super.onWindowVisibilityChanged(next); if (ready && next != VISIBLE) hidden() }
    override fun onAttachedToWindow() { super.onAttachedToWindow(); viewTreeObserver.addOnPreDrawListener(drawn) }
    override fun onDetachedFromWindow() { viewTreeObserver.removeOnPreDrawListener(drawn); super.onDetachedFromWindow() }

    // Others on this page (PagePeers.kt)

    /** Others have moved, came or left. Whoever comes has to hear where the caret here stands. */
    fun peersMoved() { if (doc.peers == null) told = null else callOut(); invalidate() }
    private fun callOut() { removeCallbacks(tellCaret); post(tellCaret) }

    /** A selection over several blocks stands where it began. */
    private fun caretHere(): Triple<String?, Int, Int> {
        val nowhere = Triple<String?, Int, Int>(null, 0, 0)
        if (!hasFocus() || readOnly) return nowhere
        val at = low
        val span = text.getSpans(at, min(at + 1, length()), BlockSpan::class.java).firstOrNull { at >= text.getSpanStart(it) && at < text.getSpanEnd(it) } ?: return nowhere
        val start = text.getSpanStart(span)
        return Triple(span.look.id, at - start, max(at, min(high, text.getSpanEnd(span) - 1)) - start)
    }

    private fun spot(peer: PeerModel, layout: Layout): PeerSpot? {
        val span = block(peer.block) ?: return null
        val start = text.getSpanStart(span)
        val stop = text.getSpanEnd(span)
        if (start < 0 || stop > layout.text.length) return null
        val range = peerRange(peer, start, if (stop > start && text[stop - 1] == '\n') stop - 1 else stop)
        // As high as the words, like the caret here.
        fun high(line: Int): Pair<Float, Float> {
            val top = layout.getLineTop(line) + if (line == layout.getLineForOffset(start)) span.before else 0
            val bottom = layout.getLineBottom(line) - if (line == layout.getLineForOffset(max(start, stop - 1))) span.after else 0
            return (top + totalPaddingTop).toFloat() to (bottom + totalPaddingTop).toFloat()
        }
        val chosen = if (range.first == range.last) emptyList() else (layout.getLineForOffset(range.first)..layout.getLineForOffset(range.last)).mapNotNull { line ->
            val from = max(range.first, layout.getLineStart(line))
            val to = min(range.last, layout.getLineVisibleEnd(line))
            if (to <= from) return@mapNotNull null
            val left = layout.getPrimaryHorizontal(from)
            val right = edge(layout, line, to)
            val (top, bottom) = high(line)
            androidx.compose.ui.geometry.Rect(min(left, right) + totalPaddingLeft, top, max(left, right) + totalPaddingLeft, bottom)
        }
        val (top, bottom) = high(layout.getLineForOffset(range.last))
        return PeerSpot(peer, layout.getPrimaryHorizontal(range.last) + totalPaddingLeft, top, bottom, chosen)
    }

    /** Where a stretch ends that reaches to `to` in this line. A line written from right to left ends on the left. */
    private fun edge(layout: Layout, line: Int, to: Int) =
        if (to != layout.getLineVisibleEnd(line)) layout.getPrimaryHorizontal(to) else if (layout.getParagraphDirection(line) == Layout.DIR_RIGHT_TO_LEFT) layout.getLineLeft(line) else layout.getLineRight(line)

    private fun block(id: String) = text.getSpans(0, length(), BlockSpan::class.java).firstOrNull { it.look.id == id }
    /** The end of the line above a block. */
    fun front(id: String): Int? = block(id)?.let { text.getSpanStart(it) - 1 }?.takeIf { it >= 0 }
    /** The first letter behind a block. */
    fun behind(id: String): Int? = block(id)?.let { min(text.getSpanEnd(it), length()) }
    /** Where a block begins and ends in this view. */
    fun height(id: String): IntRange? = block(id)?.let(::words)?.let { (top, bottom) -> top.toInt() + totalPaddingTop..bottom.toInt() + totalPaddingTop }

    // The caret

    override fun onSelectionChanged(start: Int, end: Int) {
        super.onSelectionChanged(start, end)
        if (ready && doc.peers != null) callOut()
        if (!ready || applying || pending != null) return
        // Behind the last break nothing is written yet. If the last line is empty, it is the one that is meant.
        if (start == end && start == length() && start > 0 && text[start - 1] == '\n' && (start == 1 || text[start - 2] == '\n')) { setSelection(start - 1); return }
        marks = null
        val now = low to high
        // Letters that are not told yet moved the caret, not the hand: the list goes on with them.
        if (calling || doc.suggest.isNotEmpty()) { catchUp(); if (pending != null) { removeCallbacks(send); post(send); return } }
        if (doc.suggest.isNotEmpty() && now != sent || calling && now != rest) edit("op" to "close")
        settle()
        if (hasFocus()) reveal()
    }

    /** The block at the caret, and how the text before it looks. */
    private fun style(): Pair<BlockLook, RunSpan?>? {
        val at = low
        val look = text.getSpans(at, min(at + 1, length()), BlockSpan::class.java).firstOrNull { at >= text.getSpanStart(it) && at < text.getSpanEnd(it) }?.look ?: return null
        // With a selection its first letter counts, otherwise the letter before the caret, if it is one of this line.
        val from = if (high > at || at == 0 || text[at - 1] == '\n') at else at - 1
        return look to runs(from).lastOrNull()
    }
    /** The one that says the most comes last. */
    private fun runs(at: Int) = text.getSpans(at, at + 1, RunSpan::class.java).filter { at >= text.getSpanStart(it) && at < text.getSpanEnd(it) }.sortedByDescending { text.getSpanEnd(it) - text.getSpanStart(it) }

    private fun settle() {
        val now = style()
        kind = now?.first?.kind ?: "text"
        marksOn = marks ?: now?.second?.marks.orEmpty()
        val type = if (kind == "code") CODE else WORDS
        if (inputType != type) { setRawInputType(type); if (hasFocus()) later() }
    }

    fun reveal() {
        post {
            val line = layout?.getLineForOffset(selectionEnd) ?: return@post
            moved(Rect(0, layout.getLineTop(line) + totalPaddingTop, width, layout.getLineBottom(line) + totalPaddingTop))
        }
    }

    override fun onFocusChanged(on: Boolean, direction: Int, from: Rect?) {
        super.onFocusChanged(on, direction, from)
        if (!ready) return
        writing = on && !readOnly
        if (doc.peers != null) callOut()
        if (on) settle() else { flush(); if (calling || doc.suggest.isNotEmpty()) edit("op" to "close") }
    }

    /** Into the text, with the keyboard. */
    fun enter() {
        requestFocus()
        post { keyboard.showSoftInput(this, 0) }
    }
    /** Writing goes on elsewhere. Until the answer leads there, the caret stands where it was: `at` says that letters from here belong there. */
    fun go(op: String, vararg more: Pair<String, Any?>) {
        enter()
        // What was selected is not to be replaced by them.
        if (high > low) setSelection(high)
        edit("op" to op, "at" to low, *more)
    }
    fun leave() { keyboard.hideSoftInputFromWindow(windowToken, 0); clearFocus() }

    // Commands

    fun format(mark: String) {
        if (high > low) { here("format", "key" to mark); return }
        flush()
        val now = marks ?: style()?.second?.marks.orEmpty()
        marks = if (mark in now) now.replace(mark, "") else now + mark
        settle()
    }

    fun color(name: String) {
        if (high > low) here("format", "key" to "color", "value" to name.ifEmpty { false })
        else if (name.isEmpty()) here("color") else here("color", "color" to name)
    }

    /** "/" and "@" as if they were typed: what they offer is filtered by typing on. */
    fun sign(sign: String) {
        val at = low
        val free = at == 0 || text[at - 1].let { it.isWhitespace() || it == '(' }
        text.replace(at, high, if (free) "" else " ")
        flush()
        text.insert(selectionStart, sign)
        flush()
        keyboard.showSoftInput(this, 0)
    }

    /** A stretch of the text as it was. While an address is typed or the clipboard is filled, the page goes on changing. */
    class Piece(val from: Int, val to: Int, val whole: String, val things: List<String>, val blocks: List<String>, val link: String)
    private fun piece(from: Int, to: Int) = Piece(from, to, text.toString(), things(from, to), blocks(from, to), linkOn(from))
    /** The blocks it lies in: another one may say the same by now. */
    private fun blocks(from: Int, to: Int) = text.getSpans(from, to, BlockSpan::class.java).filter { text.getSpanStart(it) < to && text.getSpanEnd(it) > from }.sortedBy(text::getSpanStart).map { it.look.id }
    private fun linkOn(at: Int) = runs(at).lastOrNull()?.link.orEmpty()
    /** The cards, pictures and tables in a stretch: in the text all of them are the same character. */
    private fun things(from: Int, to: Int) = text.getSpans(from, to, ThingSpan::class.java).map { text.getSpanStart(it) to it.look.id }.filter { it.first in from until to }.sortedBy { it.first }.map { it.second }
    /** Where it is now. Null when it isn't there any more, or no longer the same. */
    private fun again(old: Piece) = stillAt(old.whole, text, old.from, old.to)?.takeIf { (from, to) -> blocks(from, to) == old.blocks }

    /** What a link would stand on, with the address it has. */
    fun linked(): Piece? = if (high > low) piece(low, high) else null
    /** False when the text or its link is no longer what the address was written for. */
    fun link(on: Piece, address: String): Boolean {
        val (a, b) = again(on)?.takeIf { linkOn(it.first) == on.link } ?: run { store.haptics.play(Haptics.Kind.Warning); return false }
        enter()
        setSelection(a, b)
        edit("op" to "format", "from" to a, "to" to b, "key" to "link", "value" to address.ifEmpty { false })
        return true
    }

    /** Backspace before the first letter: a heading becomes text first, then the caret goes up to the title. */
    private fun backspaceAtStart() {
        // What stands in the field counts, not what the workspace said last: a letter may have been typed since.
        val first = style()?.first?.kind
        if (first != null && first != "text" && first != "thing") { here("turn", "type" to "text"); return }
        if (first == "text" && length() > 1 && plain(0, 1) == "\n") here("delete", "empty" to true)
        up()
    }
    private val atStart get() = !readOnly && selectionStart == 0 && selectionEnd == 0

    override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
        if (readOnly) return null
        val own = super.onCreateInputConnection(info) ?: return null
        return object : InputConnectionWrapper(own, false) {
            override fun deleteSurroundingText(before: Int, after: Int): Boolean {
                if (before > 0 && after == 0 && atStart) { backspaceAtStart(); return true }
                return super.deleteSurroundingText(before, after)
            }
            // Some keyboards count in whole letters.
            override fun deleteSurroundingTextInCodePoints(before: Int, after: Int): Boolean {
                if (before > 0 && after == 0 && atStart) { backspaceAtStart(); return true }
                return super.deleteSurroundingTextInCodePoints(before, after)
            }
        }
    }
    override fun onCheckIsTextEditor() = !readOnly

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (readOnly) return if (code == KeyEvent.KEYCODE_C && event.isCtrlPressed) super.onKeyDown(code, event) else false
        when {
            code == KeyEvent.KEYCODE_DEL && atStart -> backspaceAtStart()
            code == KeyEvent.KEYCODE_TAB -> here(if (event.isShiftPressed) "outdent" else "indent")
            // A new line inside the same block.
            code == KeyEvent.KEYCODE_ENTER && event.isShiftPressed -> soften()
            else -> return super.onKeyDown(code, event)
        }
        return true
    }

    private fun soften() {
        val at = low
        text.replace(at, high, "\n")
        text.setSpan(SoftMark(), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        flush()
    }

    override fun onKeyShortcut(code: Int, event: KeyEvent): Boolean {
        if (!readOnly && event.isCtrlPressed) when (code) {
            KeyEvent.KEYCODE_Z -> { edit("op" to if (event.isShiftPressed) "redo" else "undo"); return true }
            KeyEvent.KEYCODE_Y -> { edit("op" to "redo"); return true }
            KeyEvent.KEYCODE_B -> { format("b"); return true }
            KeyEvent.KEYCODE_I -> { format("i"); return true }
            KeyEvent.KEYCODE_U -> { format("u"); return true }
        }
        return super.onKeyShortcut(code, event)
    }

    // The clipboard. Undo and redo belong to the workspace, which remembers every step, also those of other places.

    override fun onTextContextMenuItem(id: Int): Boolean {
        when (id) {
            android.R.id.undo -> edit("op" to "undo")
            android.R.id.redo -> edit("op" to "redo")
            android.R.id.copy -> copyOut(false)
            android.R.id.cut -> if (readOnly) copyOut(false) else copyOut(true)
            android.R.id.paste -> pasteIn(false)
            android.R.id.pasteAsPlainText -> pasteIn(true)
            else -> return super.onTextContextMenuItem(id)
        }
        return true
    }

    private fun copyOut(cut: Boolean) {
        val (from, to) = low to high
        if (from == to) return
        flush()
        val held = piece(from, to)
        val said = plain(from, to)
        val plain = said.replace(SOFT, '\n').replace("\uFFFC", "")
        setSelection(to)
        val (state, origin) = shown to feed
        val mine = ++copies
        val board = context.getSystemService(ClipboardManager::class.java)
        val stamp = board.primaryClipDescription?.timestamp
        scope.launch {
            val copy = store.ask(Part.page, "copy", from, to, state, origin, seat = doc.id) as? JsonObject
            // Something else was copied in the meantime.
            if (mine != copies || board.primaryClipDescription?.timestamp != stamp) return@launch
            val words = copy?.get("text").text ?: plain
            // Nothing but pictures or cards, and nobody said what they are: the clipboard keeps what it has.
            if (copy == null && words.isEmpty()) { store.haptics.play(Haptics.Kind.Warning); return@launch }
            val clip = ClipData("Based", arrayOf("text/plain", BLOCKS), ClipData.Item(words))
            copy?.get("based").text?.let { clip.addItem(ClipData.Item(android.content.Intent().putExtra(BLOCKS, it))) }
            // Android takes about a megabyte. A page longer than that goes without its blocks, and nothing is cut that isn't kept:
            // without them a picture or a table would not come back.
            val kept = runCatching { board.setPrimaryClip(clip) }.isSuccess || runCatching { board.setPrimaryClip(ClipData.newPlainText("Based", words)) }.isSuccess && held.things.isEmpty()
            if (!cut || readOnly) return@launch
            // Only what was copied goes, wherever it stands by now. `only`: the workspace looks once more whether exactly this still stands there.
            val now = if (kept && copy != null) again(held) else null
            // `stamp`: and whether the tables and cards in it are still as they were copied.
            if (now != null) edit("op" to "text", "from" to now.first, "to" to now.second, "insert" to "", "only" to said, *listOfNotNull(copy?.get("stamp")?.int?.let { "stamp" to it }).toTypedArray()) else store.haptics.play(Haptics.Kind.Warning)
        }
    }

    private fun pasteIn(plain: Boolean) {
        val clip = context.getSystemService(ClipboardManager::class.java).primaryClip ?: return
        val item = clip.getItemAt(0)
        val words = (item.text ?: item.uri?.takeIf { it.scheme == "http" || it.scheme == "https" })?.toString().orEmpty()
        val more = ArrayList<Pair<String, Any?>>()
        if (!plain) {
            item.htmlText?.let { more += "html" to it }
            if (clip.itemCount > 1) clip.getItemAt(1).intent?.getStringExtra(BLOCKS)?.let { more += "based" to it }
        }
        // A picture alone has no words, but its block.
        if (words.isEmpty() && more.isEmpty()) { store.haptics.play(Haptics.Kind.Warning); return }
        if (plain) more += "plain" to true
        here("paste", "text" to words, *more.toTypedArray())
    }

    // Find in page

    fun look(words: String) {
        sought = if (words.isBlank()) "" else words
        seek()
        go(0)
    }
    /** The text may change while the search is open. What was meant stays meant, as far as there is still so much. */
    private fun seek() {
        val all = ArrayList<Hit>()
        if (sought.isNotEmpty()) {
            var at = text.indexOf(sought, 0, true)
            while (at >= 0) { all += Hit(at, at + sought.length); at = text.indexOf(sought, at + sought.length, true) }
            // What stands in a table isn't in the text: there it is one letter.
            for (span in text.getSpans(0, length(), ThingSpan::class.java)) doc.tables[span.look.id]?.let { sheet ->
                val place = text.getSpanStart(span)
                for (row in sheet.rows.indices) for (col in 0 until sheet.cols) if (sheet.plain(row, col).contains(sought, true)) all += Hit(place, place, PageCell(span.look.id, row, col))
            }
            all.sortBy { it.from }
        }
        hits = all
        hit = hit.coerceIn(0, max(0, all.size - 1))
        invalidate()
    }
    fun go(to: Int) {
        if (hits.isEmpty()) { invalidate(); return }
        hit = Math.floorMod(to, hits.size)
        leads++
        invalidate()
        // A cell brings itself into sight.
        if (hits[hit].cell != null) return
        val line = layout?.getLineForOffset(hits[hit].from) ?: return
        moved(Rect(0, layout.getLineTop(line), width, layout.getLineBottom(line)))
    }

    // Taps on what is not text

    private sealed interface Target {
        class Check(val id: String, val on: Boolean) : Target
        class Fold(val id: String, val on: Boolean) : Target
        class Open(val link: String) : Target
        class Picture(val id: String, val source: String) : Target
    }
    private var target: Target? = null
    private var downAt = 0f to 0f

    private fun target(px: Float, py: Float): Target? {
        val layout = layout ?: return null
        val x = px - totalPaddingLeft
        val y = py - totalPaddingTop
        if (y < 0 || y > layout.height) return null
        val line = layout.getLineForVertical(y.toInt())
        val from = layout.getLineStart(line)
        val span = text.getSpans(from, min(from + 1, length()), BlockSpan::class.java).firstOrNull { from >= text.getSpanStart(it) && from < text.getSpanEnd(it) } ?: return null
        val look = span.look
        val (top, bottom) = words(span) ?: return null
        if (y < top - ink.dp(8) || y > bottom + ink.dp(8)) return null
        val indent = ink.indent(look)
        if (x < indent && x > indent - max(ink.dp(48), ink.lead(look) + ink.dp(16))) {
            if (look.kind == "todo") return Target.Check(look.id, look.on)
            if (look.kind == "toggle" || look.folds) return Target.Fold(look.id, look.on)
        }
        look.thing?.let {
            // While somebody writes, a tap on a picture that is there places the caret, as with a link.
            if (it.image != null) return if (writing && it.image in pictures) null else Target.Picture(look.id, it.image)
            return if (it.card != null || it.table == true) null else it.link?.let(Target::Open)
        }
        val near = layout.getOffsetForHorizontal(line, x)
        for (at in listOf(near, near - 1)) {
            if (at < 0 || at >= length()) continue
            val run = runs(at).firstOrNull { it.link.isNotEmpty() } ?: continue
            // A mention always leads there. A link in the text does while nobody writes, otherwise the tap places the caret.
            if (!run.atom && writing) continue
            val (a, b) = layout.getPrimaryHorizontal(at) to layout.getPrimaryHorizontal(at + 1)
            if (layout.getLineForOffset(at) == line && x >= min(a, b) - ink.dp(4) && (x <= max(a, b) + ink.dp(4) || b < a)) return Target.Open(run.link)
        }
        return null
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) { downAt = event.x to event.y; target = target(event.x, event.y) }
        val meant = target ?: return super.onTouchEvent(event)
        val slop = ViewConfiguration.get(context).scaledTouchSlop
        if (event.actionMasked == MotionEvent.ACTION_CANCEL || abs(event.x - downAt.first) > slop || abs(event.y - downAt.second) > slop) target = null
        else if (event.actionMasked == MotionEvent.ACTION_UP) { target = null; meet(meant) }
        return true
    }

    private fun meet(it: Target) {
        when (it) {
            is Target.Check -> if (!readOnly) { store.haptics.play(if (it.on) Haptics.Kind.Light else Haptics.Kind.Medium); edit("op" to "check", "id" to it.id, "on" to !it.on) }
            // Folding changes nothing in the page: who may only read it still looks inside.
            is Target.Fold -> { store.haptics.play(Haptics.Kind.Soft); if (readOnly) store.act(Part.page, "fold", it.id, seat = doc.id) else edit("op" to "fold", "id" to it.id, "on" to !it.on) }
            is Target.Open -> { store.haptics.play(Haptics.Kind.Soft); if (writing) leave(); follow(it.link) }
            // One that did not arrive is asked for once more.
            is Target.Picture -> if (it.source in pictures) enlarge(it.id) else { store.haptics.play(Haptics.Kind.Soft); load(it.source) }
        }
    }

    /** The text is one element for TalkBack, so what is drawn beside it is offered by name: what a tap on it would do now. */
    private var deeds = emptyList<Target>()
    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        val layout = layout
        val seen = Rect()
        if (!ready || layout == null || !getLocalVisibleRect(seen)) return
        val from = layout.getLineStart(layout.getLineForVertical(seen.top - totalPaddingTop))
        val to = layout.getLineEnd(layout.getLineForVertical(seen.bottom - totalPaddingTop))
        val found = ArrayList<Pair<Target, String>>()
        for (span in text.getSpans(from, to, BlockSpan::class.java).sortedBy(text::getSpanStart)) {
            val look = span.look
            val (first, last) = text.getSpanStart(span) to text.getSpanEnd(span)
            val words = text.subSequence(first, last).trim().take(60)
            if (look.kind == "todo" && !readOnly) found += Target.Check(look.id, look.on) to (if (look.on) "Mark as not done: " else "Mark as done: ") + words
            else if (look.kind == "toggle" || look.folds) found += Target.Fold(look.id, look.on) to (if (look.on) "Close: " else "Open: ") + words
            look.thing?.let { thing ->
                if (thing.image != null) found += Target.Picture(look.id, thing.image) to "Open image: " + thing.title
                else if (thing.card == null && thing.table != true && thing.link != null) found += Target.Open(thing.link) to "Open: " + thing.title
            }
            // A link with a bold word in it is still one link.
            var link = ""
            var begin = 0
            var end = first
            fun close() { if (link.isNotEmpty()) found += Target.Open(link) to "Open link: " + text.subSequence(begin, end).trim().take(60) }
            for (run in text.getSpans(first, last, RunSpan::class.java).filter { it.link.isNotEmpty() }.sortedBy(text::getSpanStart)) {
                val at = text.getSpanStart(run)
                if (run.link != link || at != end) { close(); link = run.link; begin = at }
                end = text.getSpanEnd(run)
            }
            close()
        }
        deeds = found.mapIndexed { at, (target, name) -> info.addAction(AccessibilityNodeInfo.AccessibilityAction(DEED + at, name)); target }
    }
    override fun performAccessibilityAction(action: Int, arguments: android.os.Bundle?): Boolean {
        deeds.getOrNull(action - DEED)?.let { meet(it); return true }
        return super.performAccessibilityAction(action, arguments)
    }

    // Drawing

    override fun onMeasure(wide: Int, high: Int) {
        room = MeasureSpec.getSize(wide) - totalPaddingLeft - totalPaddingRight
        super.onMeasure(wide, high)
    }

    /** From the top of the first to the bottom of the last line of a block, without the air around it. */
    private fun words(span: BlockSpan): Pair<Float, Float>? {
        val layout = layout ?: return null
        val (from, to) = text.getSpanStart(span) to text.getSpanEnd(span)
        if (from < 0 || to <= from) return null
        val bottom = layout.getLineBottom(layout.getLineForOffset(to - 1)) - span.after - ink.dp(3)
        return (layout.getLineTop(layout.getLineForOffset(from)) + span.before).toFloat() to bottom
    }

    private val brush = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun onDraw(canvas: Canvas) {
        val layout = layout
        if (!ready || layout == null) { super.onDraw(canvas); return }
        val blocks = text.getSpans(0, length(), BlockSpan::class.java)
        canvas.save()
        canvas.translate(totalPaddingLeft.toFloat(), totalPaddingTop.toFloat())
        blocks.forEach { ground(canvas, it) }
        for (run in text.getSpans(0, length(), RunSpan::class.java)) run.ground?.let { behind(canvas, text.getSpanStart(run), text.getSpanEnd(run), it) }
        hits.forEachIndexed { index, it -> if (it.cell == null) behind(canvas, it.from, min(it.to, length()), ink.palette.accent.copy(alpha = if (index == hit) 0.5f else 0.2f).toArgb()) }
        canvas.restore()
        super.onDraw(canvas)
        canvas.save()
        canvas.translate(totalPaddingLeft.toFloat(), totalPaddingTop.toFloat())
        blocks.forEach { mark(canvas, it) }
        canvas.restore()
    }

    private fun ground(canvas: Canvas, span: BlockSpan) {
        val look = span.look
        val (top, bottom) = words(span) ?: return
        val over = ink.dp(BlockLook.OVER)
        if (look.boxed) {
            val pad = ink.dp(BlockLook.PAD)
            val round = ink.dp(14)
            brush.color = ink.ground(look.boxColor) ?: ink.well
            val area = RectF(ink.dp(look.boxDepth * BlockLook.STEP) - over, if (look.top) top - pad else top - span.before, room + over, if (look.bottom) bottom + pad else bottom + span.after + ink.dp(3))
            canvas.save()
            canvas.clipRect(area)
            // A corner that isn't round lies outside of what is seen.
            canvas.drawRoundRect(RectF(area.left, if (look.top) area.top else area.top - round, area.right, if (look.bottom) area.bottom else area.bottom + round), round, round, brush)
            canvas.restore()
        }
        ink.ground(look.color)?.let { color ->
            brush.color = color
            canvas.drawRoundRect(RectF(ink.indent(look) - ink.lead(look) - over, top - ink.dp(3), room + over, bottom + ink.dp(3)), over, over, brush)
        }
    }

    private fun behind(canvas: Canvas, from: Int, to: Int, color: Int) {
        val layout = layout ?: return
        if (from < 0 || to <= from) return
        brush.color = color
        for (line in layout.getLineForOffset(from)..layout.getLineForOffset(to)) {
            val a = max(from, layout.getLineStart(line))
            val b = min(to, layout.getLineVisibleEnd(line))
            if (b <= a) continue
            val base = layout.getLineBaseline(line)
            val size = ink.size(text.getSpans(a, a + 1, BlockSpan::class.java).firstOrNull()?.look?.kind ?: "text")
            val left = layout.getPrimaryHorizontal(a)
            val right = edge(layout, line, b)
            canvas.drawRoundRect(RectF(min(left, right) - ink.dp(1.5f), base - size, max(left, right) + ink.dp(1.5f), base + size * 0.28f), ink.dp(4), ink.dp(4), brush)
        }
    }

    private fun mark(canvas: Canvas, span: BlockSpan) {
        val look = span.look
        if (look.lead == 0) return
        val layout = layout ?: return
        val from = text.getSpanStart(span)
        if (from < 0 || from >= length()) return
        val base = layout.getLineBaseline(layout.getLineForOffset(from)).toFloat()
        val x = ink.indent(look) - ink.lead(look)
        // Capitals are about seven tenths as high as the size of their font.
        val middle = base - ink.size(look.kind) * 0.355f
        when (look.kind) {
            "quote" -> words(span)?.let { (top, bottom) -> brush.color = ink.text; canvas.drawRoundRect(RectF(x, top, x + ink.dp(3), bottom), ink.dp(1.5f), ink.dp(1.5f), brush) }
            "todo" -> circle(canvas, x + ink.dp(11), middle, look.on)
            "toggle" -> drawSign(canvas, if (look.on) "chevron.down" else "chevron.right", x + ink.dp(9), middle, ink.sp(17f), ink.quiet)
            "bullet", "number", "callout" -> look.mark?.let {
                val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = ink.size("text"); color = ink.ink(look.color) ?: ink.text; if (look.kind == "number") fontFeatureSettings = "tnum" }
                canvas.drawText(it, x + if (look.kind == "bullet") ink.dp(5) else 0f, base, paint)
            }
            else -> drawSign(canvas, if (look.on) "chevron.down" else "chevron.right", x + ink.dp(9), middle, ink.sp(18f), ink.quiet)
        }
    }

    /** The same circle as everywhere: empty, or full with its tick (StateDisc in Pieces.kt). */
    private fun circle(canvas: Canvas, x: Float, y: Float, on: Boolean) {
        val unit = ink.sp(20f) / 20
        val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = unit * 1.8f; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND; color = ink.quiet }
        if (!on) { canvas.drawCircle(x, y, unit * 8.6f, line); return }
        brush.color = ink.quiet
        canvas.drawCircle(x, y, unit * 9.2f, brush)
        line.color = ink.palette.card.toArgb()
        canvas.drawPath(android.graphics.Path().apply { moveTo(x - 3.8f * unit, y + 0.4f * unit); lineTo(x - 1.1f * unit, y + 3f * unit); lineTo(x + 3.8f * unit, y - 2.4f * unit) }, line)
    }

    /** As high as the words, not as the line with its air. */
    private inner class Caret : Drawable() {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink.palette.accent.toArgb() }
        override fun draw(canvas: Canvas) {
            val area = RectF(bounds)
            val at = selectionStart.coerceAtLeast(0)
            val span = text.getSpans(at, min(at + 1, length()), BlockSpan::class.java).firstOrNull { at >= text.getSpanStart(it) && at < text.getSpanEnd(it) }
            // In front of a card there is nothing to write, only its corners would let the caret through.
            if (span?.look?.thing?.let { it.card != null || it.table == true } == true) return
            val layout = layout
            if (span != null && layout != null) {
                val line = layout.getLineForOffset(at)
                if (line == layout.getLineForOffset(text.getSpanStart(span))) area.top += span.before
                if (line == layout.getLineForOffset(text.getSpanEnd(span) - 1)) area.bottom -= span.after
            }
            canvas.drawRoundRect(area, area.width() / 2, area.width() / 2, paint)
        }
        override fun setAlpha(alpha: Int) { paint.alpha = alpha }
        override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
        @Deprecated("Deprecated in Java") override fun getOpacity() = PixelFormat.TRANSLUCENT
        override fun getIntrinsicWidth() = ink.dp(2).roundToInt()
    }

    /** Counts what was copied. An answer that comes late must not replace something newer. */
    private companion object { var copies = 0 }
}

/** Where a stretch of `old` lies in `now`: untouched in front of or behind what changed. Null when the change reaches into it. */
internal fun stillAt(old: CharSequence, now: CharSequence, from: Int, to: Int): Pair<Int, Int>? {
    val (head, tail) = apart(old, now)
    val moved = now.length - old.length
    return if (to <= head) from to to else if (from >= old.length - tail) from + moved to to + moved else null
}

/** Stands on a break inside a block. The page writes it as U+2028, at which Android would not begin a new line. */
private class SoftMark
