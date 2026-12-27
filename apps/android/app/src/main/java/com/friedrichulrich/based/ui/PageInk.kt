// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.Spanned
import android.text.TextPaint
import android.text.TextUtils
import android.text.style.LeadingMarginSpan
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.text.style.ReplacementSpan
import android.text.style.UpdateLayout
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.toArgb
import com.friedrichulrich.based.model.PageLine
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** What one line of the page needs besides its words. Compared by value: a line is drawn anew only if something differs. */
data class BlockLook(
    val id: String = "", val kind: String = "text", val depth: Int = 0, val mark: String? = null, val on: Boolean = false, val folds: Boolean = false, val color: String? = null,
    /** The ground this line shares with its neighbours, and whether it is the first or the last one on it. */
    val boxed: Boolean = false, val boxColor: String? = null, val boxDepth: Int = 0, val top: Boolean = false, val bottom: Boolean = false, val thing: PageLine.Thing? = null,
) {
    /** The room for bullet, number, circle or chevron. A long number needs more (PageInk.lead). */
    val lead: Int get() = when (kind) { "bullet", "number", "toggle" -> 24; "todo", "callout" -> 32; "quote" -> 16; else -> if (folds) 28 else 0 }
    /** Where the mark begins. A ground reaches a little into the margin, so what stands on it moves in less. */
    val edge: Int get() = depth * STEP + if (boxed) PAD - OVER else 0
    val before: Int get() = if (top) PAD + 5 else when (kind) { "h1" -> 18; "h2" -> 14; "h3", "h4" -> 10; "bullet", "number", "toggle" -> 2; "todo", "thing" -> 4; else -> 3 }
    val after: Int get() = if (bottom) PAD + 5 else when (kind) { "h1", "text", "quote", "callout", "code", "thing" -> 4; "h2", "bullet", "number", "toggle" -> 3; "h3", "h4" -> 2; "todo" -> 5; else -> 4 }

    companion object {
        const val STEP = 24
        const val PAD = 14
        /** How far a ground reaches into the margin of the page. Android knows no margin at the right end of one paragraph. */
        const val OVER = 8

        /** Where the ground of this line begins. `before`: the same of the line above, or -1. A long ground is looked through only once. */
        fun top(lines: List<PageLine>, at: Int, before: Int = -1): Int {
            val box = lines[at].box ?: return at
            if (at == 0 || lines[at - 1].box != box) return at
            if (before in 0 until at) return before
            var first = at - 1
            while (first > 0 && lines[first - 1].box == box) first--
            return first
        }

        fun of(lines: List<PageLine>, at: Int, first: Int = top(lines, at)): BlockLook {
            val line = lines[at]
            val box = line.box
            return BlockLook(line.id, line.kind, line.depth, line.mark, line.on == true, line.folds == true, line.color, box != null, line.boxColor, lines[first].depth.takeIf { box != null } ?: 0,
                box != null && first == at, box != null && lines.getOrNull(at + 1)?.box != box, line.thing)
        }
    }
}

/** Sizes and colours of a page on this screen. */
class PageInk(val palette: Palette, private val density: Float, private val fontScale: Float) {
    fun dp(value: Float): Float = value * density
    fun dp(value: Int): Float = value * density
    fun sp(value: Float): Float = value * density * fontScale

    /** How a number in front of a line is written. */
    val digits = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = sp(16f); fontFeatureSettings = "tnum" }
    private val numbers = HashMap<String, Float>()
    /** The room in front of the words. "100." needs more than "1.", and all of them more with large text. */
    fun lead(look: BlockLook): Float = if (look.kind != "number" || look.mark == null) dp(look.lead) else max(dp(look.lead), numbers.getOrPut(look.mark) { digits.measureText(look.mark) + dp(6) })
    /** Where the words begin. */
    fun indent(look: BlockLook): Float = dp(look.edge) + lead(look)

    fun size(kind: String): Float = sp(when (kind) { "h1" -> 28f; "h2" -> 22f; "h3" -> 19f; "h4" -> 17f; "code" -> 14f; else -> 16f })
    fun face(kind: String, marks: String): Typeface {
        val code = kind == "code" || 'c' in marks
        val weight = when { 'b' in marks || kind == "h1" || kind == "h2" -> 700; kind == "h3" || kind == "h4" -> 600; else -> 400 }
        return Typeface.create(if (code) Typeface.MONOSPACE else Typeface.DEFAULT, weight, 'i' in marks)
    }
    fun ink(name: String?): Int? = name?.takeUnless { it.endsWith(GROUND) }?.let { palette.inks[it] }?.toArgb()
    fun ground(name: String?): Int? = name?.takeIf { it.endsWith(GROUND) }?.let { palette.grounds[it.removeSuffix(GROUND)] }?.toArgb()

    val text = palette.text.toArgb()
    val quiet = palette.quiet.toArgb()
    val well = palette.well.toArgb()
    val faint = palette.quiet.copy(alpha = 0.6f).toArgb()

    companion object { const val GROUND = "Background" }
}

/** The block a line belongs to: how far it moves in and how much air it has. The field draws its marks and grounds from it. */
class BlockSpan(val look: BlockLook, private val ink: PageInk) : LeadingMarginSpan, LineHeightSpan, UpdateLayout {
    val before = ink.dp(look.before).roundToInt()
    val after = ink.dp(look.after).roundToInt()
    private val margin = ink.indent(look).roundToInt()
    override fun getLeadingMargin(first: Boolean): Int = margin
    override fun drawLeadingMargin(c: Canvas, p: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, first: Boolean, layout: Layout) = Unit
    override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
        val whole = text as? Spanned ?: return
        if (start <= whole.getSpanStart(this)) { fm.ascent -= before; fm.top -= before }
        if (end >= whole.getSpanEnd(this)) { fm.descent += after; fm.bottom += after }
    }
}

/** How a stretch of text looks: its block, and the marks, the colour and the link of its own. */
class RunSpan(val look: BlockLook, val marks: String, val color: String, val link: String, val atom: Boolean, private val ink: PageInk) : MetricAffectingSpan() {
    private val face = ink.face(look.kind, marks)
    private val size = ink.size(look.kind) * if ('c' in marks && look.kind != "code") 0.88f else 1f
    private val done = look.kind == "todo" && look.on
    private val front = if (done) ink.quiet else ink.ink(color) ?: ink.ink(look.color) ?: ink.ink(look.boxColor) ?: ink.text
    /** Behind the words, as high as they are. The field draws it: a line is higher than its words. */
    val ground: Int? = ink.ground(color) ?: if ('c' in marks) ink.well else null

    fun same(other: RunSpan) = look == other.look && marks == other.marks && color == other.color && link == other.link && atom == other.atom
    override fun updateMeasureState(paint: TextPaint) { paint.typeface = face; paint.textSize = size }
    override fun updateDrawState(paint: TextPaint) {
        updateMeasureState(paint)
        paint.color = front
        paint.isStrikeThruText = done || 's' in marks
        paint.isUnderlineText = 'u' in marks || link.isNotEmpty()
    }
}

/** Keeps the room for a block without words and draws it. A card or a table lies over its room as a view of its own (PageThings.kt), `high` says how much that needs. */
class ThingSpan(val thing: PageLine.Thing, val look: BlockLook, private val ink: PageInk, private val room: () -> Int, private val high: (String) -> Int?, private val picture: (String) -> Bitmap?) : ReplacementSpan() {
    private val over = thing.card != null || thing.table == true
    init { if (Build.VERSION.SDK_INT >= 30 && !over) contentDescription = listOfNotNull(thing.title, thing.detail.takeIf { it != thing.title }).joinToString(", ") }
    private val width: Float get() = max(ink.dp(40), room() - ink.indent(look) - 1)

    /** A picture in a column of this width. Small ones stay small, as in the browser. */
    private fun size(image: Bitmap?): Pair<Float, Float> {
        if (image == null) return width to min(ink.dp(180), width * 0.56f)
        val by = minOf(ink.dp(1), width / image.width, ink.dp(520) / image.height)
        return image.width * by to image.height * by
    }
    val height: Float get() = when {
        over -> high(look.id)?.toFloat() ?: ink.dp(64)
        thing.divider == true -> ink.dp(20)
        thing.image != null -> size(picture(thing.image)).second + if (thing.detail == null) 0f else ink.sp(26f)
        thing.lead != null && thing.detail == null -> max(ink.dp(40), ink.sp(30f))
        else -> max(ink.dp(64), ink.sp(56f))
    }

    override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
        fm?.run { ascent = -height.roundToInt(); top = ascent; descent = 0; bottom = 0; leading = 0 }
        return width.toInt()
    }

    override fun draw(canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int, paint: Paint) {
        if (over) return
        val area = RectF(x, y - height, x + width, y.toFloat())
        val brush = Paint(Paint.ANTI_ALIAS_FLAG)
        when {
            thing.divider == true -> { brush.color = ink.palette.line.toArgb(); canvas.drawRect(area.left, area.centerY() - ink.dp(0.5f), area.right, area.centerY() + ink.dp(0.5f), brush) }
            thing.image != null -> picture(canvas, area, brush, thing.image)
            thing.detail == null -> {
                thing.lead?.let { sign(canvas, it.symbol, it.emoji, area.left + ink.dp(12), area.centerY()) }
                write(canvas, thing.title, 16f, 500, ink.text, area.left + ink.dp(32), area.centerY(), area.width() - ink.dp(32), true)
            }
            else -> {
                brush.color = ink.well
                canvas.drawRoundRect(area, ink.dp(12), ink.dp(12), brush)
                thing.lead?.let { sign(canvas, it.symbol, it.emoji, area.left + ink.dp(24), area.centerY()) }
                val wide = area.width() - ink.dp(60)
                write(canvas, thing.title, 14f, 600, ink.text, area.left + ink.dp(48), area.centerY() - ink.sp(10f), wide)
                write(canvas, thing.detail, 13f, 400, ink.quiet, area.left + ink.dp(48), area.centerY() + ink.sp(11f), wide)
            }
        }
    }

    private fun picture(canvas: Canvas, area: RectF, brush: Paint, source: String) {
        val image = picture(source)
        val (wide, high) = size(image)
        val place = RectF(area.left, area.top, area.left + wide, area.top + high)
        val edge = Path().apply { addRoundRect(place, ink.dp(12), ink.dp(12), Path.Direction.CW) }
        if (image != null) {
            canvas.save()
            canvas.clipPath(edge)
            canvas.drawBitmap(image, null, place, Paint(Paint.FILTER_BITMAP_FLAG))
            canvas.restore()
        } else {
            brush.color = ink.well
            canvas.drawPath(edge, brush)
            drawSign(canvas, "photo", place.centerX(), place.centerY(), ink.dp(26), ink.quiet)
        }
        thing.detail?.let { write(canvas, it, 13f, 400, ink.quiet, area.left, place.bottom + ink.sp(14f), area.width()) }
    }

    private fun sign(canvas: Canvas, symbol: String?, emoji: String?, x: Float, y: Float) {
        if (symbol != null) drawSign(canvas, symbol, x, y, ink.dp(20), ink.quiet)
        else if (emoji != null) {
            val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = ink.sp(19f); textAlign = Paint.Align.CENTER }
            canvas.drawText(emoji, x, y - (paint.ascent() + paint.descent()) / 2, paint)
        }
    }

    /** One line, cut at the end if it doesn't fit, its middle at `y`. */
    private fun write(canvas: Canvas, text: String, size: Float, weight: Int, color: Int, x: Float, y: Float, wide: Float, underlined: Boolean = false) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = ink.sp(size); typeface = Typeface.create(Typeface.DEFAULT, weight, false); this.color = color; isUnderlineText = underlined }
        val shown = TextUtils.ellipsize(text, paint, wide, TextUtils.TruncateAt.END)
        canvas.drawText(shown, 0, shown.length, x, y - (paint.ascent() + paint.descent()) / 2, paint)
    }
}

/** A sign of Based on a canvas of Android, its middle at `x`, `y`. */
fun drawSign(canvas: Canvas, name: String, x: Float, y: Float, size: Float, color: Int, width: Float = 2f) {
    val sign = Sign.of(name) ?: return
    val by = size / 24
    val way = Path(sign.line.asAndroidPath()).apply { transform(Matrix().apply { setScale(by, by); postTranslate(x - size / 2, y - size / 2) }) }
    canvas.drawPath(way, Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = if (sign.filled) Paint.Style.FILL_AND_STROKE else Paint.Style.STROKE
        strokeWidth = width * by
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        this.color = color
    })
}
