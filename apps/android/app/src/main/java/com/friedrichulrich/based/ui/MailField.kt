// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect as Pixels
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.Spanned
import android.text.TextPaint
import android.text.TextWatcher
import android.text.style.MetricAffectingSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.apart
import com.friedrichulrich.based.model.MailBody
import com.friedrichulrich.based.model.MailLine
import com.friedrichulrich.based.model.MailLook
import com.friedrichulrich.based.model.MailText
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Writes in a `MailField`. The text belongs to it, not to the view, which may be made anew when a list scrolls or the look
 * changes. After every change its lines go to the workspace. Bars and buttons read from here what the text at the caret is.
 */
@Stable
class MailPen {
    /** What a question for an address is about: a stretch of the text, its words, and the link they have. */
    class Asking internal constructor(val from: Int, val to: Int, val words: String, val old: String, internal val edition: Int, internal val changes: Int)
    /** Text and caret at one moment. What was asked about them may only be put in while they are still the same. */
    data class Stand(val edition: Int, val changes: Int, val from: Int, val to: Int)

    /** Letters out of "bius" that hold for the whole selection. */
    var marks by mutableStateOf(""); private set
    /** The kind of all lines touched, or nothing if they differ. */
    var kind by mutableStateOf("text"); private set
    var linked by mutableStateOf(false); private set
    var writes by mutableStateOf(false); private set
    var empty by mutableStateOf(true); private set
    var asking by mutableStateOf<Asking?>(null)
    /** What was taken over last from the workspace. */
    var rev: Int? = null; private set
    var lines: List<MailLine> = emptyList(); private set

    var changed: (List<Map<String, Any>>) -> Unit = {}
    /** As `changed`, with an answer: the `rev` of the workspace that the lines went into, or nothing if it did not take them. */
    private var told: (suspend (List<Map<String, Any>>) -> Int?)? = null
    private var scope: CoroutineScope? = null
    fun tells(scope: CoroutineScope, told: suspend (List<Map<String, Any>>) -> Int?) { this.scope = scope; this.told = told }
    /** The line up to the caret, whenever an "@" stands in it. The workspace knows whether that is a question. */
    var asked: (String) -> Unit = {}
    /** Makes an address out of what was typed, or nothing. */
    var address: suspend (String) -> String? = { null }

    internal val text = MailText()
    internal var typing = MailLook.Plain; private set
    internal var from = 0; private set
    internal var to = 0; private set
    /** The hand chose from the end to the start. `from` is always the smaller one, only the view keeps the direction. */
    internal var turned = false; private set
    internal var view: MailEdit? = null
    /** The line up to the caret, as the workspace was last told. */
    internal var question = ""; private set
    /** Counts the texts put in from outside. What was asked about an earlier one no longer has a place here. */
    private var edition = 0
    /** Counts what changed in the text by hand. */
    private var changes = 0
    internal val stand get() = Stand(edition, changes, from, to)
    /** How often the lines went to the workspace, and how many of these it has answered. */
    private var sent = 0
    private var heard = 0
    /** The workspace did not take the lines it was sent last. */
    private var due = false
    private var tries = 0
    /** Whoever has to know first whether the workspace has everything. */
    private var eager = ArrayList<CompletableDeferred<Boolean>>()
    /** Lines of the workspace that came while an answer was still missing. */
    private var waiting: MailBody? = null

    fun load(next: List<MailLine>, rev: Int) {
        this.rev = rev
        edition++
        heard = sent
        due = false
        tries = 0
        waiting = null
        val left = eager
        eager = ArrayList()
        left.forEach { it.complete(false) }
        text.load(next)
        // As the field says it, so that leaving it untouched is no change.
        lines = text.read()
        empty = text.blank
        question = ""
        // The words it was about are gone.
        asking = null
        // Whoever opens a text that was begun goes on writing behind it.
        from = (text.length - 1).coerceAtLeast(0)
        to = from
        turned = false
        view?.show(true)
        settle()
    }

    /** The workspace has written the lines of this text anew. What the hand wrote is on its way there and counts more. */
    fun renew(next: List<MailLine>, rev: Int) {
        // Only the newest counts, also when it says again what stands here already.
        if (MailText().apply { load(next) }.read() == lines) { waiting = null; this.rev = rev; return }
        if (sent != heard || due) { waiting = MailBody(next, rev); return }
        val place = from
        load(next, rev)
        if (!writes) return
        from = place.coerceAtMost(text.length - 1)
        // Never between the two halves of one sign.
        if (text.text[from].isLowSurrogate() && from > 0) from--
        to = from
        settle()
        view?.show(true)
    }

    private fun answered(mine: Int, about: Int, rev: Int?) {
        if (about != edition) return
        heard = maxOf(heard, mine)
        // Every message holds all lines, so only the last one counts.
        if (sent != heard) return
        due = rev == null
        val done = eager
        eager = ArrayList()
        if (rev != null) {
            tries = 0
            // A newer text of the workspace came before this answer. An older one has just been replaced by what the hand wrote.
            waiting?.let { held -> waiting = null; if (held.rev > rev) renew(held.lines, held.rev) else this.rev = maxOf(held.rev, this.rev ?: 0) }
        } else if (tries < 5) {
            tries++
            scope?.launch { delay(1000); if (about == edition && due) tell() }
        }
        done.forEach { it.complete(rev != null) }
    }

    /** Waits until the workspace has answered to the last lines: true if it has them all. An answer that never comes is a no. */
    suspend fun settled(most: Long = 10_000): Boolean {
        tell()
        if (sent == heard) return !due
        val wait = CompletableDeferred<Boolean>().also { eager.add(it) }
        return withTimeoutOrNull(most) { wait.await() } ?: false
    }

    fun focus() { view?.enter() }
    fun blur() { view?.leave() }

    internal fun writes(on: Boolean) {
        writes = on
        if (on) settle() else if (question.isNotEmpty()) { question = ""; asked("") }
    }

    /** The caret has another place. */
    internal fun move(start: Int, end: Int) {
        turned = start > end
        val (from, to) = min(start, end) to max(start, end)
        if (from == this.from && to == this.to) return
        this.from = from
        this.to = to
        settle()
    }

    /** What the keyboard did. The view shows the same already, except where a rule makes something else of it. */
    internal fun type(from: Int, to: Int, given: String, caret: Int) {
        // A word that the keyboard corrects keeps its look.
        val look = if (to > from && from < text.length && text.text[from] != '\n') text.look(from) else typing
        land(text.type(from, to, given, look, caret), given.contains('\n'))
    }

    private fun land(at: Int, broke: Boolean = false) {
        from = at
        to = at
        val look = typing
        settle()
        // Behind a break what was switched on stays on.
        if (broke && text.start(at) == at) { typing = look.copy(link = ""); marks = typing.marks }
        tell()
    }

    private fun tell() {
        val now = text.read()
        val new = now != lines
        if (!new && !due) return
        if (new) { changes++; waiting = null }
        lines = now
        empty = text.blank
        val plain = now.map { it.plain }
        if (new) changed(plain)
        val (told, scope) = (told ?: return) to (scope ?: return)
        sent++
        due = false
        val (mine, about) = sent to edition
        scope.launch { answered(mine, about, told(plain)) }
    }

    private fun settle() {
        typing = text.near(from, to)
        marks = if (to > from) text.marks(from, to) else typing.marks
        kind = text.kinds(from, to)
        linked = (if (to > from) text.look(from).link else typing.link).isNotEmpty()
        val before = if (to == from) text.text.subSequence(text.start(from), from.coerceIn(text.start(from), text.length)).toString() else ""
        val next = if ('@' in before) before else ""
        if (next != question) { question = next; asked(next) }
    }

    /** A change that the keyboard did not make: the view has to show it. */
    private fun change(work: () -> Unit) { work(); settle(); tell(); view?.show(true) }

    fun insert(given: String) { land(text.insert(from, to, given, typing), given.contains('\n')); view?.show(true) }
    /** Puts words in the place of the last ones before the caret, for what was chosen from a list. Only while the line up to the
     *  caret (`question`) is still the one that was asked about, in the same place: another line may read the same. */
    fun insert(given: String, over: Int, of: String, at: Stand) { if (at != stand || of != question || over !in 1..of.length) return; land(text.insert((from - over).coerceAtLeast(0), from, given, typing.copy(link = ""))); view?.show(true) }

    fun toggle(mark: Char) {
        val on = mark !in marks
        if (to > from) change { text.paint(from, to) { it.with(mark, on) } } else { typing = typing.with(mark, on); marks = typing.marks }
    }
    fun turn(next: String) = change { text.turn(from, to, if (kind == next) "text" else next) }
    /** Before the very first letter: a point becomes text. */
    internal fun backspaceAtStart() { if (text.kind(0) != "text") change { text.turn(0, 0, "text") } }
    fun undo(again: Boolean = false) {
        val place = text.undo(from, to, again) ?: return
        change { from = place.first; to = place.second }
    }

    /** With words chosen they become the link, in a link that one is changed, otherwise the address itself is written. */
    fun link() { val (a, b, old) = text.link(from, to); asking = Asking(a, b, text.text.substring(a, b), old, edition, changes) }

    /** Only where the words still stand: the text may have changed in the meantime. Then the keyboard stays where it is, too. */
    internal fun connect(ask: Asking, href: String, typed: String): Boolean {
        if (ask.edition != edition || ask.changes != changes || ask.to > text.length || text.text.substring(ask.from, ask.to) != ask.words) return false
        focus()
        if (ask.from < ask.to) change { text.paint(ask.from, ask.to) { it.copy(link = href) }; from = ask.from; to = ask.to }
        else { land(text.insert(ask.from, ask.from, typed, typing.copy(link = href))); view?.show(true) }
        return true
    }
}

/** How a stretch of a mail looks. Its fonts are those of a page, so both read alike. */
private class MailSpan(val look: MailLook, private val ink: PageInk) : MetricAffectingSpan() {
    private val face = ink.face("text", look.marks)
    private val size = ink.size("text") * when (look.size) { "2" -> 0.85f; "4" -> 1.15f; "6" -> 1.8f; else -> 1f }
    private val front = ink.ink(look.color) ?: ink.text
    override fun updateMeasureState(paint: TextPaint) { paint.typeface = face; paint.textSize = size }
    override fun updateDrawState(paint: TextPaint) {
        updateMeasureState(paint)
        paint.color = front
        paint.isStrikeThruText = 's' in look.marks
        paint.isUnderlineText = 'u' in look.marks || look.link.isNotEmpty()
    }
}

/** The view of a mail that is being written. Selection, the magnifier, spelling and dictation are those of Android; the
 *  clipboard brings words only, how they look is said by the pen. */
@SuppressLint("ViewConstructor")
class MailEdit(context: Context, private val pen: MailPen, private val ink: PageInk, private val label: String, least: Int) : EditText(context) {
    /** The caret has a new place, in the coordinates of this view. */
    var moved: (Pixels) -> Unit = {}
    /** False while the parent is made: it calls some of the functions below before the fields of this class exist. */
    private var ready = false
    /** Our own change of the text, not one of the keyboard. */
    private var applying = false
    /** Where the caret stood before the keyboard changed something, or -1 with a selection. */
    private var caret = -1
    private var typed = false
    private val keyboard: InputMethodManager? get() = context.getSystemService(InputMethodManager::class.java)
    private val words: Editable get() = editableText

    init {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        background = null
        setPadding(0, 0, 0, 0)
        minHeight = least
        gravity = Gravity.TOP or Gravity.START
        includeFontPadding = false
        setTextColor(ink.text)
        setTextSize(TypedValue.COMPLEX_UNIT_PX, ink.size("text"))
        setLineSpacing(ink.dp(3), 1f)
        highlightColor = ink.palette.accent.copy(alpha = 0.26f).toArgb()
        setRawInputType(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT)
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
        if (Build.VERSION.SDK_INT >= 29) {
            textCursorDrawable = Caret()
            listOf(textSelectHandle, textSelectHandleLeft, textSelectHandleRight).forEach { it?.mutate()?.setTint(ink.palette.accent.toArgb()) }
        }
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) { if (!applying) caret = if (selectionStart == selectionEnd) selectionStart else -1 }
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
                if (applying || before == 0 && count == 0) return
                // Keyboards replace the whole word with every letter. Only what really differs counts, or a word in bold would lose its look.
                val old = pen.text.text
                val gone = old.subSequence(start.coerceAtMost(old.length), (start + before).coerceAtMost(old.length))
                val come = s.subSequence(start, start + count)
                val (head, tail) = apart(gone, come)
                if (gone.length == come.length && head == gone.length) return
                typed = true
                pen.type(start + head, start + before - tail, come.subSequence(head, come.length - tail).toString(), caret)
            }
            override fun afterTextChanged(s: Editable) { if (!applying && typed) { typed = false; show(false); pen.move(selectionStart, selectionEnd); reveal() } }
        })
        ready = true
        show(true)
    }

    /** Brings the view to what the pen holds. `place`: the caret goes to where the pen says, also when the letters are the same. */
    fun show(place: Boolean) {
        val text = words
        val wanted = pen.text.text
        applying = true
        beginBatchEdit()
        val (head, tail) = apart(text, wanted)
        val differs = text.length > head + tail || wanted.length > head + tail
        if (differs) text.replace(head, text.length - tail, wanted, head, wanted.length - tail)
        dress(text)
        if (place || differs) {
            val from = pen.from.coerceIn(0, text.length)
            val to = pen.to.coerceIn(from, text.length)
            val (start, end) = if (pen.turned) to to from else from to to
            if (selectionStart != start || selectionEnd != end) setSelection(start, end)
        }
        endBatchEdit()
        applying = false
        if (differs && hasFocus()) {
            // The keyboard still holds the word it was writing. It has to look at the text again.
            BaseInputConnection.removeComposingSpans(text)
            keyboard?.restartInput(this)
        }
        if (place && hasFocus()) reveal()
        invalidate()
    }

    /** Everything about how a line looks lies in its spans. They are only touched where they differ: a line laid out again costs time. */
    private fun dress(text: Editable) {
        class Want(val from: Int, val to: Int, val span: Any)
        var at = 0
        for ((index, line) in pen.text.read().withIndex()) {
            val row = pen.text.rows[index]
            val from = at
            val want = ArrayList<Want>()
            for (run in line.runs) {
                val look = MailLook(run)
                if (look != MailLook.Plain) want += Want(at, at + run.t.length, MailSpan(look, ink))
                at += run.t.length
            }
            at++
            want.add(0, Want(from, at, BlockSpan(BlockLook(kind = row.kind, mark = when (row.kind) { "bullet" -> "•"; "number" -> "${row.number}."; else -> null }), ink)))
            val have = text.getSpans(from, at, Any::class.java).filter { it is BlockSpan || it is MailSpan }.filter {
                val a = text.getSpanStart(it)
                val b = text.getSpanEnd(it)
                a == b || a < at && b > from
            }
            if (have.size == want.size && want.all { wish -> have.any { text.getSpanStart(it) == wish.from && text.getSpanEnd(it) == wish.to && alike(it, wish.span) } }) continue
            have.forEach(text::removeSpan)
            want.forEach { text.setSpan(it.span, it.from, it.to, if (it.span is BlockSpan) Spanned.SPAN_INCLUSIVE_EXCLUSIVE else Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
        }
    }
    private fun alike(a: Any, b: Any) = a is BlockSpan && b is BlockSpan && a.look == b.look || a is MailSpan && b is MailSpan && a.look == b.look

    // The caret

    override fun onSelectionChanged(start: Int, end: Int) {
        super.onSelectionChanged(start, end)
        if (!ready || applying) return
        // Behind the last break nothing is written.
        if (start == end && start == length() && start > 0) { setSelection(start - 1); return }
        pen.move(start, end)
        if (hasFocus()) reveal()
    }

    fun reveal() {
        post {
            val layout = layout ?: return@post
            val line = layout.getLineForOffset(selectionEnd.coerceAtLeast(0))
            moved(Pixels(0, layout.getLineTop(line), width, layout.getLineBottom(line)))
        }
    }

    override fun onFocusChanged(on: Boolean, direction: Int, from: Pixels?) {
        super.onFocusChanged(on, direction, from)
        if (!ready) return
        pen.writes(on)
        // The keyboard takes its room first.
        if (on) postDelayed({ if (hasFocus()) reveal() }, 400)
    }

    /** Into the text, with the keyboard. */
    fun enter() {
        requestFocus()
        wants = true
        post(::open)
    }
    /** A question may still hold the window. Then the keyboard comes once it is gone. */
    private var wants = false
    private fun open() { if (wants && hasWindowFocus()) { wants = false; keyboard?.showSoftInput(this, 0) } }
    override fun onWindowFocusChanged(on: Boolean) { super.onWindowFocusChanged(on); if (on && ready && wants) post(::open) }
    fun leave() { wants = false; if (hasFocus()) { keyboard?.hideSoftInputFromWindow(windowToken, 0); clearFocus() } }

    // Keys

    private val atStart get() = isEnabled && selectionStart == 0 && selectionEnd == 0

    override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
        val own = super.onCreateInputConnection(info) ?: return null
        return object : InputConnectionWrapper(own, false) {
            private fun first(before: Int, after: Int): Boolean { if (before <= 0 || after != 0 || !atStart) return false; pen.backspaceAtStart(); return true }
            override fun deleteSurroundingText(before: Int, after: Int) = first(before, after) || super.deleteSurroundingText(before, after)
            override fun deleteSurroundingTextInCodePoints(before: Int, after: Int) = first(before, after) || super.deleteSurroundingTextInCodePoints(before, after)
        }
    }

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (code == KeyEvent.KEYCODE_DEL && atStart) { pen.backspaceAtStart(); return true }
        return super.onKeyDown(code, event)
    }

    override fun onKeyShortcut(code: Int, event: KeyEvent): Boolean {
        if (isEnabled && event.isCtrlPressed) when (code) {
            KeyEvent.KEYCODE_Z -> { pen.undo(event.isShiftPressed); return true }
            KeyEvent.KEYCODE_Y -> { pen.undo(true); return true }
            KeyEvent.KEYCODE_B -> { pen.toggle('b'); return true }
            KeyEvent.KEYCODE_I -> { pen.toggle('i'); return true }
            KeyEvent.KEYCODE_U -> { pen.toggle('u'); return true }
        }
        return super.onKeyShortcut(code, event)
    }

    override fun onTextContextMenuItem(id: Int): Boolean {
        if (isEnabled) when (id) {
            android.R.id.undo -> { pen.undo(); return true }
            android.R.id.redo -> { pen.undo(true); return true }
            android.R.id.paste, android.R.id.pasteAsPlainText -> {
                val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
                if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(context)?.toString()?.takeIf { it.isNotEmpty() }?.let(pen::insert)
                return true
            }
        }
        return super.onTextContextMenuItem(id)
    }

    /** The break at the end belongs to the field, nobody has written it: TalkBack does not hear of it. */
    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        if (!ready) return
        info.hintText = label
        if (pen.empty) { info.text = label; info.isShowingHintText = true }
    }

    // Drawing

    private val brush = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val layout = layout
        if (!ready || layout == null) return
        canvas.save()
        canvas.translate(totalPaddingLeft.toFloat(), totalPaddingTop.toFloat())
        for (span in words.getSpans(0, length(), BlockSpan::class.java)) {
            val from = words.getSpanStart(span)
            val to = words.getSpanEnd(span)
            if (span.look.lead == 0 || from < 0 || to <= from) continue
            val first = layout.getLineForOffset(from)
            if (span.look.kind == "quote") {
                brush.color = ink.text
                canvas.drawRoundRect(RectF(0f, (layout.getLineTop(first) + span.before).toFloat(), ink.dp(3), layout.getLineBottom(layout.getLineForOffset(to - 1)) - span.after - ink.dp(3)), ink.dp(1.5f), ink.dp(1.5f), brush)
            } else span.look.mark?.let {
                val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = ink.size("text"); color = ink.text; if (span.look.kind == "number") fontFeatureSettings = "tnum" }
                canvas.drawText(it, if (span.look.kind == "bullet") ink.dp(5) else 0f, layout.getLineBaseline(first).toFloat(), paint)
            }
        }
        canvas.restore()
    }

    /** As high as the words, not as the line with its air. */
    private inner class Caret : Drawable() {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink.palette.accent.toArgb() }
        override fun draw(canvas: Canvas) {
            val area = RectF(bounds)
            val at = selectionStart.coerceAtLeast(0)
            val span = words.getSpans(at, min(at + 1, length()), BlockSpan::class.java).firstOrNull { at >= words.getSpanStart(it) && at < words.getSpanEnd(it) }
            val layout = layout
            if (span != null && layout != null) {
                val line = layout.getLineForOffset(at)
                if (line == layout.getLineForOffset(words.getSpanStart(span))) area.top += span.before
                if (line == layout.getLineForOffset(words.getSpanEnd(span) - 1)) area.bottom -= span.after
            }
            canvas.drawRoundRect(area, area.width() / 2, area.width() / 2, paint)
        }
        override fun setAlpha(alpha: Int) { paint.alpha = alpha }
        override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
        @Deprecated("Deprecated in Java") override fun getOpacity() = PixelFormat.TRANSLUCENT
        override fun getIntrinsicWidth() = ink.dp(2).roundToInt()
    }
}

/** The field for a formatted text. It is as tall as its text; what lies around it scrolls. */
@Composable
fun MailField(shell: Shell, pen: MailPen, label: String, tag: String, modifier: Modifier = Modifier, enabled: Boolean = true, least: Dp = 132.dp, hint: String? = null) {
    val colors = palette
    val density = LocalDensity.current
    val ink = remember(colors, density) { PageInk(colors, density.density, density.fontScale) }
    val field = remember(pen, ink) { MailEdit(shell.context, pen, ink, label, with(density) { least.roundToPx() }) }
    val reach = remember(pen) { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    val air = with(density) { 24.dp.toPx() }
    DisposableEffect(field) { pen.view = field; onDispose { if (pen.view === field) pen.view = null; if (field.hasFocus()) field.leave() } }
    SideEffect {
        if (field.isEnabled != enabled) field.isEnabled = enabled
        field.moved = { place -> scope.launch { reach.bringIntoView(Rect(0f, place.top - air, 1f, place.bottom + air)) } }
    }
    Box(modifier.fillMaxWidth().semantics { testTag = tag }) {
        key(field) { AndroidView({ field }, Modifier.fillMaxWidth().bringIntoViewRequester(reach)) }
        if (pen.empty && hint != null) Words(hint, Modifier.padding(top = 3.dp).clearAndSetSemantics {}, color = colors.quiet)
    }
    pen.asking?.let { ask -> MailLinkAsk(shell, pen, ask) }
}

/** What can be done with the words, in the look of the bar of a page. */
@Composable
fun MailTools(shell: Shell, pen: MailPen, modifier: Modifier = Modifier, enabled: Boolean = true) {
    @Composable fun tool(symbol: String, label: String, on: Boolean, act: () -> Unit) =
        Box(Modifier.size(48.dp).clickable(enabled, role = Role.Button) { shell.haptics.play(Haptics.Kind.Selection); act() }.semantics { contentDescription = label; testTag = "mail-format-" + label.lowercase().replace(' ', '-'); selected = on }, Alignment.Center) {
            Box(Modifier.size(40.dp, 36.dp).background(if (on) palette.raised else Color.Transparent, RoundedCornerShape(10.dp)), Alignment.Center) { SignView(symbol, size = 21.dp) }
        }
    Row(modifier.horizontalScroll(rememberScrollState())) {
        tool("bold", "Bold", 'b' in pen.marks) { pen.toggle('b') }
        tool("italic", "Italic", 'i' in pen.marks) { pen.toggle('i') }
        tool("underline", "Underline", 'u' in pen.marks) { pen.toggle('u') }
        tool("strikethrough", "Strikethrough", 's' in pen.marks) { pen.toggle('s') }
        tool("list.bullet", "Bulleted list", pen.kind == "bullet") { pen.turn("bullet") }
        tool("list.number", "Numbered list", pen.kind == "number") { pen.turn("number") }
        tool("text.quote", "Quote", pen.kind == "quote") { pen.turn("quote") }
        tool("link", "Link", pen.linked) { pen.link() }
    }
}

@Composable
private fun MailLinkAsk(shell: Shell, pen: MailPen, ask: MailPen.Asking) {
    var typed by remember(ask) { mutableStateOf(TextFieldValue(ask.old, TextRange(0, ask.old.length))) }
    var refused by remember(ask) { mutableStateOf(false) }
    var checks by remember(ask) { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    LaunchedEffect(refused) { if (!refused) runCatching { focus.requestFocus() } }
    fun close() { pen.asking = null; pen.focus() }
    if (refused) {
        AlertDialog(::close, { TextButton("OK", color = palette.accent, style = Type.body.semi()) { close() } }, title = { Words("Use a web address or an email address.", style = Type.strong) }, containerColor = palette.panel)
        return
    }
    fun connect(href: String, words: String) { pen.asking = null; if (!pen.connect(ask, href, words)) shell.haptics.play(Haptics.Kind.Error) }
    fun done() {
        val words = typed.text.trim()
        if (words.isEmpty()) { if (ask.old.isEmpty()) close() else connect("", ""); return }
        if (checks) return
        checks = true
        scope.launch {
            val href = pen.address(words)
            checks = false
            // Cancelled meanwhile, the text is another one, or the address was written on: then this answer is about none that stands here.
            if (pen.asking !== ask || typed.text.trim() != words) return@launch
            if (href == null) { shell.haptics.play(Haptics.Kind.Error); refused = true } else connect(href, words)
        }
    }
    val quiet = palette.quiet
    AlertDialog(::close, { TextButton("Done", color = palette.accent, style = Type.body.semi()) { done() } }, title = { Words("Link", style = Type.strong) }, modifier = Modifier.semantics { testTagsAsResourceId = true }, containerColor = palette.panel,
        dismissButton = { Row { if (ask.old.isNotEmpty()) TextButton("Remove link", color = palette.danger) { connect("", "") }; TextButton("Cancel") { close() } } },
        text = {
            BasicTextField(typed, { typed = it }, Modifier.fillMaxWidth().background(palette.well, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 13.dp).focusRequester(focus).semantics { contentDescription = "Link"; testTag = "mail-link" }, singleLine = true, textStyle = Type.body.copy(color = palette.text),
                cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Uri, ImeAction.Done), keyboardActions = KeyboardActions { done() },
                decorationBox = { inner -> Box { if (typed.text.isEmpty()) Words("https://… or name@example.com", color = quiet, lines = 1); inner() } })
        })
}
