// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphNaming
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphTag
import com.friedrichulrich.based.model.GraphView
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Colours and letters, already chosen for light or dark. `letter` is the size of a name in dp, `density` turns dp into pixels. */
internal class GraphInk(val ground: Int, val ink: Int, val quiet: Int, val letter: Float, val density: Float) {
    /** A new one each time: a paint must not be used by two threads. */
    fun font(strong: Boolean) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        // A TextPaint has a density of its own, which is always 1.
        textSize = letter * this@GraphInk.density
        typeface = Typeface.create(Typeface.DEFAULT, if (strong) 600 else 500, false)
        textAlign = Paint.Align.CENTER
    }

    companion object {
        /** `part` of one colour on another, without transparency: lines painted over each other then stay as light as one. */
        fun mix(over: Int, under: Int, part: Float): Int {
            fun of(shift: Int) = ((over shr shift and 0xFF) * part + (under shr shift and 0xFF) * (1 - part)).roundToInt().coerceIn(0, 255) shl shift
            return (0xFF shl 24) or of(16) or of(8) or of(0)
        }
    }
}

/** Everything one picture needs, by value. Places and lengths are in dp of the field. */
internal class GraphShot(
    val net: GraphNet, val view: GraphView,
    /** Larger than the field: what the finger pulls in is there already. */
    val area: GraphBox,
    val still: GraphBox?,
    /** Pixels for each dp. */
    val scale: Float,
    /** Counts what is chosen, marked or coloured another way. */
    val look: Int,
    val picked: Int?, val marks: List<Int>?, val ink: GraphInk,
)

/** `bitmap` can take the next picture once this one is gone. */
internal class GraphPicture(val shot: GraphShot, val bitmap: Bitmap, val tags: List<GraphTag>) { val image: ImageBitmap = bitmap.asImageBitmap() }

/** Paints circles and lines into a picture beside the main thread. The finger moves that picture, which costs the main thread
 *  nothing however many pages there are, and the next one follows as soon as it is ready. One picture at a time. */
internal class GraphPainter {
    private val widths = HashMap<String, Float>()
    private var measured: GraphInk? = null
    private var plain = TextPaint()
    private var strong = TextPaint()
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ends = FloatArray(800)
    private var end = 0

    fun paint(shot: GraphShot, spare: Bitmap?): GraphPicture {
        val net = shot.net
        val area = shot.area
        val xs = FloatArray(net.ids.size) { shot.view.placeX(net.x[it]) }
        val ys = FloatArray(net.ids.size) { shot.view.placeY(net.y[it]) }
        val around = area.inset(-24f)
        val seen = net.ids.indices.filter { around.contains(xs[it], ys[it]) }.toIntArray()
        val lit = lights(shot)
        val wide = max(1, ceil(area.width * shot.scale).toInt())
        val high = max(1, ceil(area.height * shot.scale).toInt())
        val bitmap = spare?.takeIf { it.width == wide && it.height == high } ?: Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(shot.ink.ground)
        val canvas = Canvas(bitmap)
        canvas.scale(shot.scale, shot.scale)
        canvas.translate(-area.left, -area.top)
        lines(shot, xs, ys, lit != null, canvas)
        dots(shot, xs, ys, seen, lit, canvas)
        val tags = names(shot, xs, ys, seen, lit)
        // On its way to the screen already, so the frame that shows it needn't wait for it.
        bitmap.prepareToDraw()
        return GraphPicture(shot, bitmap, tags)
    }

    /** The chosen page and those beside it, or what the search found. Null: nothing steps back. */
    private fun lights(shot: GraphShot): BooleanArray? {
        if (shot.picked == null && shot.marks == null) return null
        val lit = BooleanArray(shot.net.ids.size)
        if (shot.picked != null) {
            lit[shot.picked] = true
            for (other in shot.net.near[shot.picked]) lit[other] = true
        } else shot.marks?.forEach { if (it in lit.indices) lit[it] = true }
        return lit
    }

    private fun flush(canvas: Canvas) {
        if (end > 0) canvas.drawLines(ends, 0, end, pen)
        end = 0
    }
    private fun line(ax: Float, ay: Float, bx: Float, by: Float, canvas: Canvas) {
        ends[end] = ax; ends[end + 1] = ay; ends[end + 2] = bx; ends[end + 3] = by
        end += 4
        if (end == ends.size) flush(canvas)
    }

    private fun lines(shot: GraphShot, xs: FloatArray, ys: FloatArray, dim: Boolean, canvas: Canvas) {
        val net = shot.net
        val area = shot.area
        // Many lines are lighter each, but one never vanishes.
        val full = if (dim) 0.14f else 0.55f
        val least = if (dim) 0.08f else 0.2f
        val many = 40 / max(1f, sqrt(net.lines.size / 2f))
        end = 0
        pen.style = Paint.Style.STROKE
        pen.alpha = 255
        pen.strokeWidth = 1f
        pen.color = GraphInk.mix(shot.ink.quiet, shot.ink.ground, max(least, full * minOf(1f, shot.view.dots * 1.5f, many)))
        for (index in net.lines.indices step 2) {
            val a = net.lines[index]
            val b = net.lines[index + 1]
            if (a == shot.picked || b == shot.picked) continue
            if (max(xs[a], xs[b]) < area.left || min(xs[a], xs[b]) > area.right || max(ys[a], ys[b]) < area.top || min(ys[a], ys[b]) > area.bottom) continue
            line(xs[a], ys[a], xs[b], ys[b], canvas)
        }
        flush(canvas)
        val picked = shot.picked ?: return
        val near = net.near[picked]
        if (near.isEmpty()) return
        pen.strokeWidth = 1.5f
        pen.color = GraphInk.mix(shot.ink.ink, shot.ink.ground, 0.8f * min(1f, 12 / sqrt(near.size.toFloat())))
        for (other in near) line(xs[picked], ys[picked], xs[other], ys[other], canvas)
        flush(canvas)
    }

    /** Rows are small and grey, pages are rings, those at the top are filled with ink. */
    private fun dots(shot: GraphShot, xs: FloatArray, ys: FloatArray, seen: IntArray, lit: BooleanArray?, canvas: Canvas) {
        val net = shot.net
        val ink = shot.ink
        val grow = shot.view.dots
        val fills = intArrayOf(GraphInk.mix(ink.quiet, ink.ground, if (lit == null) 0.8f else 1f), ink.ground, ink.ink)
        pen.strokeWidth = min(1.4f, grow * 2)
        // What steps back lies below what stays.
        for (on in if (lit == null) listOf(true) else listOf(false, true)) for (kind in 0..2) for (node in seen) {
            if (net.kinds[node] != kind || lit != null && lit[node] != on) continue
            val radius = max(0.6f, net.sizes[node] * grow)
            pen.style = Paint.Style.FILL
            pen.color = fills[kind]
            pen.alpha = if (on) 255 else 56
            canvas.drawCircle(xs[node], ys[node], radius, pen)
            if (kind != 1) continue
            pen.style = Paint.Style.STROKE
            pen.color = ink.quiet
            pen.alpha = if (on) 255 else 56
            canvas.drawCircle(xs[node], ys[node], radius, pen)
        }
        val picked = shot.picked ?: return
        pen.style = Paint.Style.STROKE
        pen.color = ink.ink
        pen.alpha = 255
        pen.strokeWidth = 2f
        canvas.drawCircle(xs[picked], ys[picked], max(0.6f, net.sizes[picked] * grow) + 3, pen)
    }

    private fun names(shot: GraphShot, xs: FloatArray, ys: FloatArray, seen: IntArray, lit: BooleanArray?): List<GraphTag> {
        val ink = shot.ink
        if (measured !== ink) { measured = ink; widths.clear(); plain = ink.font(false); strong = ink.font(true) }
        if (widths.size > 6000) widths.clear()
        val line = (plain.fontMetrics.descent - plain.fontMetrics.ascent) / ink.density
        val tags = GraphNaming(shot.net, shot.view, xs, ys, seen, shot.area, shot.still, shot.picked, lit, ink.letter, line) { text, heavy ->
            widths.getOrPut((if (heavy) "1" else "0") + text) { (if (heavy) strong else plain).measureText(text) / ink.density }
        }.tags()
        return tags.map { tag ->
            val room = (tag.width - 10) * ink.density + 1
            tag.copy(text = TextUtils.ellipsize(tag.text, if (tag.strong) strong else plain, room, TextUtils.TruncateAt.END).toString())
        }
    }
}
