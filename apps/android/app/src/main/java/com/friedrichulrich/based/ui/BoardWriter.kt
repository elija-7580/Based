// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.Layout
import android.text.StaticLayout
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import com.friedrichulrich.based.R
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardSight
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The text of one object while it is written, exactly where it stands. It is laid out for one zoom and only scaled after
 * that, so the lines don't break anew while the board moves.
 */
@SuppressLint("ViewConstructor", "AppCompatCustomView")
class BoardWriter(context: Context, val edit: BoardModel.Edit, private val k: Double, private val density: Float, ink: Int, accent: Int) : EditText(context) {
    var typed: () -> Unit = {}
    /** True: the next note right away. */
    var done: (Boolean) -> Unit = {}
    var handed = false
    private var closed = false
    /** Android puts the room between lines below each one, the picture half of it above. */
    private val lead: Float

    init {
        id = R.id.board_writer
        background = null
        includeFontPadding = false
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
        minHeight = 0
        minWidth = 0
        val size = (edit.size * k * density).toFloat()
        typeface = Typeface.create(Typeface.DEFAULT, if (edit.weight >= 600) 600 else if (edit.weight >= 500) 500 else 400, false)
        setTextSize(TypedValue.COMPLEX_UNIT_PX, size)
        setTextColor(ink)
        paint.isSubpixelText = true
        lead = max(0f, (edit.size * edit.leading * k * density).toFloat() - (paint.descent() - paint.ascent()))
        setLineSpacing(lead, 1f)
        breakStrategy = Layout.BREAK_STRATEGY_SIMPLE
        hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
        gravity = Gravity.TOP or if (edit.center == true) Gravity.CENTER_HORIZONTAL else Gravity.START
        // A name may take two lines, but Return ends it: then the keyboard shows "Done".
        setRawInputType(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT or if (edit.single == true) 0 else InputType.TYPE_TEXT_FLAG_MULTI_LINE)
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or if (edit.single == true) EditorInfo.IME_ACTION_DONE else EditorInfo.IME_ACTION_NONE
        setHorizontallyScrolling(false)
        if (Build.VERSION.SDK_INT >= 29) textCursorDrawable = GradientDrawable().apply { setColor(accent); setSize(max(1, (2 * density).roundToInt()), 0) }
        pivotX = 0f
        pivotY = 0f
        setText(edit.text)
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable) {
                if (closed) return
                // Return of a keyboard that knows no "Done", or a text with many of them. All at once: each change leads here once more.
                if (edit.single == true && '\n' in s) { s.replace(0, s.length, s.toString().replace("\n", "")); done(false); return }
                fit()
                typed()
            }
        })
        // Handed over, it waits for the answer. A letter typed now would be seen and then lost.
        filters = arrayOf(InputFilter { _, _, _, old, from, to -> if (handed) old.subSequence(from, to) else null })
        setOnEditorActionListener { _, action, _ -> if (edit.single == true && action == EditorInfo.IME_ACTION_DONE) { done(false); true } else false }
    }

    private val side: Float get() = (edit.pad * k * density).toFloat()
    private val wide: Int get() = max(20f * density, (edit.frame.w * k * density).toFloat()).roundToInt()

    /** Height of the words alone. */
    private val words: Int get() {
        val room = max(1, wide - side.roundToInt() * 2)
        return StaticLayout.Builder.obtain(text, 0, text.length, paint, room).setIncludePad(false).setLineSpacing(lead, 1f)
            .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE).setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE).build().height
    }

    /** Its height on the board, with the space around the words. */
    val high: Double get() = words / density / k + edit.pad * 2

    fun fit() {
        val tall = (edit.frame.h * k * density).toFloat()
        val high = words
        val top = if (edit.center == true) max(side, (tall - high) / 2) else side + lead / 2
        setPadding(side.roundToInt(), top.roundToInt(), side.roundToInt(), side.roundToInt())
        layoutParams = FrameLayout.LayoutParams(wide, max(tall, high + top + side).roundToInt())
    }

    fun place(now: BoardSight) {
        val by = (now.k / k).toFloat()
        scaleX = by
        scaleY = by
        val at = now.place(BoardPoint(edit.frame.x, edit.frame.y))
        translationX = (at.x * density).toFloat()
        translationY = (at.y * density).toFloat()
    }

    /** Nothing it says counts any more. */
    fun close() { closed = true; handed = true }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (edit.single == true && (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)) { done(false); return true }
        return super.onKeyDown(keyCode, event)
    }

    override fun onFocusChanged(focused: Boolean, direction: Int, previous: Rect?) {
        super.onFocusChanged(focused, direction, previous)
        // Another field took the keyboard: the text is done.
        if (!focused && !closed) done(false)
    }
}
