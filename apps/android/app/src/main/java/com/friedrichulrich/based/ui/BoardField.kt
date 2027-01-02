// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.SystemClock
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.friedrichulrich.based.BoardDoc
import com.friedrichulrich.based.BoardItem
import com.friedrichulrich.based.BoardStroke
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.BoardPoint
import com.friedrichulrich.based.model.BoardRect
import com.friedrichulrich.based.model.BoardSight
import com.friedrichulrich.based.model.boardHandles
import com.friedrichulrich.based.model.boardNear
import com.friedrichulrich.based.model.boardSeek
import com.friedrichulrich.based.model.boardShort
import com.friedrichulrich.based.model.heard
import com.friedrichulrich.based.model.reach
import com.friedrichulrich.based.reals
import com.friedrichulrich.based.text
import java.util.UUID
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** An object for TalkBack: where it is on the screen, in points of the field. */
data class BoardSpot(val item: BoardItem, val place: BoardRect)

/**
 * The surface of a whiteboard. Below lies the last picture (BoardPainter), larger than the screen, and moves with the
 * finger. A stroke appears at once as a line of its own; what becomes of it, and of every other touch, the workspace decides
 * (apps/web/src/mobile/boardFeed.ts). The rules are those of BoardField.swift. All places are counted in dp, which are the
 * pixels of the web; only a canvas and a finger count in those of the screen.
 */
@SuppressLint("ViewConstructor")
class BoardField(context: Context, private val store: Store, private val doc: BoardDoc, private val scope: CoroutineScope, private val density: Float, ground: Int) : FrameLayout(context) {
    private class Flight(val from: BoardSight, val to: BoardSight, val begin: Long)
    /** Rolls on after the finger, in points a second. */
    private class Roll(var dx: Double, var dy: Double, var last: Long)
    private class Tap(val at: BoardPoint, val time: Long, val sight: BoardSight, var did: String? = null, var twice: Boolean = false)
    /** `dx` and `dy` lie between the finger and the handle it has taken. */
    private class Drag(val start: BoardPoint, val dx: Double, val dy: Double, val grab: Boolean, var begun: Boolean)
    private class Word(val phase: String, val points: MutableList<Double>, val sight: BoardSight, val grab: Boolean)
    /** What lies behind the last point never changes any more, so a long line costs no more with every new one: `body` ends in
     *  the middle before it. The same way as `smooth`. */
    private class Line(val stroke: BoardStroke) {
        private val body = Path()
        private var path = Path()
        private var read = 0
        private var x = 0f
        private var y = 0f
        private var at: BoardSight? = null
        private var placed = Path()

        /** As it lies on the screen. One that has ended is only laid out again when the board has moved. */
        fun on(sight: BoardSight, moved: (Path) -> Path): Path {
            val points = stroke.points
            if (read < points.size) {
                while (read < points.size) {
                    val toX = points[read].toFloat()
                    val toY = points[read + 1].toFloat()
                    if (read == 0) body.moveTo(toX, toY) else if (read > 3) body.quadTo(x, y, (x + toX) / 2, (y + toY) / 2)
                    x = toX
                    y = toY
                    read += 3
                }
                // One point alone is a dot: a line of no length has round ends.
                path = Path(body).apply { lineTo(x, y) }
                at = null
            }
            if (at != sight) { placed = moved(path); at = sight }
            return placed
        }
    }

    private var model: BoardModel? = null
    /** What lies over the lower edge: tools and the bottom row. */
    private var covered = 0.0
    /** The last place the workspace sent this screen to. 0: it hasn't said where the board begins. */
    private var looked = 0
    private var blind = false
    /** Counts the greetings: only the last one waits for its answer. */
    private var greeting = 0
    private var closed = false
    /** Light or dark may change while someone writes: the field stays. */
    var ground = ground
        set(value) { if (field != value) { field = value; if (doc.whole) redrawn(BoardDoc.Change.All) else invalidate() } }

    private var sight = BoardSight(0.0, 0.0, 1.0)
    private val wide: Double get() = (width / density).toDouble()
    private val high: Double get() = (height / density).toDouble()
    private val whole: BoardRect get() = BoardRect(0.0, 0.0, wide, high)

    /** Changes with everything that needs another picture at the same place. */
    private var look = 0
    private var spoilt: BoardDoc.Change? = null
    private var shown: BoardPicture? = null
    private var stale: Bitmap? = null
    private var painting = false
    /** As fine as there was memory for the last time. Asked for more again and again, it would never come to rest. */
    private var afford = 3.0
    private var pictures: Map<String, Bitmap> = emptyMap()
    private var sources: Set<String> = emptySet()
    private val loading = HashMap<String, Long>()

    private var moves = false
    private var flight: Flight? = null
    private var roll: Roll? = null
    private val ticker = Runnable { tick() }

    private var last: Tap? = null
    /** A stylus was seen: from then on it draws, and the finger pushes the board. */
    private var pencils = false
    private var stroke: BoardStroke? = null
    /** When the finger began to draw or to erase. */
    private var strokeBegan = 0L
    /** Where the finger last stood still while drawing, and the shape its line would become. */
    private var anchor = BoardPoint(0.0, 0.0)
    private var hint: Path? = null
    private val holds = Runnable { recognize() }
    /** Strokes the picture doesn't have yet. */
    private val lines = LinkedHashMap<String, Line>()
    /** Strokes the workspace has taken over. Their line goes with the first picture that has them. */
    private val leaving = HashMap<String, Int>()
    private var drag: Drag? = null
    private var trail: List<BoardPoint> = emptyList()
    private var lastPoint: BoardPoint? = null
    private val words = ArrayDeque<Word>()
    private var speaking = false
    private var spoken = 0

    // The fingers on the screen
    /** The one that draws or drags. */
    private var works = -1
    private var styled = false
    /** The first one came down at an edge where Android waits for its own gestures. */
    private var edged = false
    private var mayTap = false
    private var mayPush = false
    private var pushing = false
    private var stopped = false
    private var begin = BoardPoint(0.0, 0.0)
    private var middle = BoardPoint(0.0, 0.0)
    private var spread = 0.0
    private var beginSpread = 0.0
    private var zoomed = 0L
    private var paired = 0L
    private var speed: VelocityTracker? = null

    private var writer: BoardWriter? = null
    /** So much of the lower edge lies under the keyboard and the bar on it. */
    private var keys = 0.0
    private val keyboard get() = context.getSystemService(InputMethodManager::class.java)

    /** What TalkBack finds: the objects on the screen from top to bottom, then the others. */
    var spots by mutableStateOf<List<BoardSpot>>(emptyList()); private set
    private val naming = Runnable { spots = spotsNow() }

    private val taken: (BoardDoc.Change?) -> Unit = { redrawn(it) }
    private val greeted: () -> Unit = { greet() }

    init {
        setWillNotDraw(false)
        isMotionEventSplittingEnabled = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        doc.changed = taken
        doc.began = greeted
        if (doc.whole) redrawn(BoardDoc.Change.All)
    }

    /** A new field may stand there already, for example at another size of the screen. */
    fun close() {
        letGo()
        hand(false)
        closed = true
        halt()
        removeCallbacks(naming)
        removeCallbacks(holds)
        if (doc.changed === taken) doc.changed = null
        if (doc.began === greeted) doc.began = null
    }

    // What the workspace says

    fun show(next: BoardModel, covers: Double) {
        val old = model
        val uncovers = covers != covered
        model = next
        covered = covers
        if (old?.tool != next.tool || old.hand != next.hand || old.present != next.present || old.readOnly != next.readOnly) last = null
        // Nothing can be changed from here on: what the finger has begun ends.
        if (next.readOnly == true && old?.readOnly != true || next.present != null && old?.present == null) letGo()
        // What lies beside the frame goes or comes back, also where the board stays in its place.
        if (old?.present != next.present) { invalidate(); name() }
        // The field closes first, or the place to go to would still wait for it.
        if (next.edit == null && writer != null) write(null)
        val look = next.look
        if (look != null) { if (look.rev != looked) go(look) else if (uncovers) report() }
        else if (looked != 0 || old == null) { looked = 0; greet() }
        if (next.edit?.key != writer?.edit?.key) write(next.edit)
    }

    /** The first word of this screen: how much room there is. The workspace answers with the place to show. */
    private fun greet() {
        send()
        val now = model ?: return
        if (width == 0 || now.look != null) return
        blind = false
        askPlace()
    }

    /** Asks where the board begins, until the workspace has said it: before that no finger does anything here. */
    private fun askPlace() {
        // `true`: from the beginning, even if the workspace has said it before. Then that never arrived.
        if (!blind || isSeen) tell("camera", camera(sight), true)
        val turn = ++greeting
        // Without an answer the board is still shown, from its corner.
        postDelayed({
            if (looked != 0 || closed || greeting != turn) return@postDelayed
            if (!blind) { blind = true; sync() }
            if (isAttachedToWindow) askPlace()
        }, 1500)
    }

    /** Behind another app nobody would answer. */
    private val isSeen: Boolean get() = isAttachedToWindow && isShown && windowVisibility == View.VISIBLE

    private fun report() { if (looked != 0 && width > 0) tell("camera", camera(sight)) }

    /** Only to this board: if another one lies there by now, nothing happens, and the answer is null. */
    private fun tell(name: String, vararg values: Any?, done: ((JsonElement?) -> Unit)? = null) {
        if (done == null) store.act(Part.board, name, *values, seat = doc.id)
        // At once: what a finger says must arrive in its order.
        else scope.launch(start = CoroutineStart.UNDISPATCHED) { done(store.ask(Part.board, name, *values, seat = doc.id)) }
    }

    private fun camera(sight: BoardSight): List<Double> = listOf(sight.x, sight.y, sight.k, wide, max(120.0, high - covered))

    private fun go(look: BoardModel.Look) {
        // Before the first layout there is no place to go to: `onSizeChanged` asks again.
        if (width == 0) return
        val first = looked == 0
        val next = BoardSight(look.x, look.y, look.zoom)
        looked = look.rev
        when {
            first -> { halt(); jump(next); arrive() }
            // The hand that moves the board knows better.
            pushing || works >= 0 || writer != null -> report()
            else -> move(next)
        }
    }

    private fun redrawn(change: BoardDoc.Change?) {
        if (change != null) {
            look++
            spoil(change)
            if (change == BoardDoc.Change.All) writer?.let { it.setTextColor(ink(it.edit.ink)) }
            name()
        }
        val waiting = doc.strokes.mapTo(HashSet()) { it.id }
        for (id in lines.keys) if (id !in waiting && id !in leaving && id != stroke?.id) leaving[id] = look
        sync()
    }

    private fun spoil(change: BoardDoc.Change) {
        val old = spoilt
        spoilt = if (old == null) change else if (old is BoardDoc.Change.Part && change is BoardDoc.Change.Part) BoardDoc.Change.Part(old.rect.with(change.rect)) else BoardDoc.Change.All
    }

    // Place

    private fun jump(next: BoardSight) {
        val k = next.k.coerceIn(BoardSight.FARTHEST, BoardSight.CLOSEST)
        // A board has an end, far away: a canvas can't count further.
        sight = BoardSight(next.x.coerceIn(-HALF, HALF), next.y.coerceIn(-HALF, HALF), k)
        sync()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w == 0 || h == 0) return
        halt()
        afford = 3.0
        if (oldw == 0 || oldh == 0) {
            jump(sight)
            val look = model?.look
            if (look != null && look.rev != looked) go(look) else if (looked == 0) greet() else report()
            // A text was open before there was room for it.
            if (writer == null) model?.edit?.let(::write)
        } else {
            // The middle stays the middle.
            val before = sight.source(BoardPoint(oldw / density / 2.0, oldh / density / 2.0))
            jump(BoardSight.at(sight.k, before, whole.middle))
            report()
        }
        name()
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); sync(); if (looked == 0 && model != null && width > 0) greet() }
    override fun onDetachedFromWindow() { halt(); super.onDetachedFromWindow() }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        // The app goes to the background while the finger still lies there, or in the middle of a word.
        if (visibility == View.VISIBLE) send() else { letGo(); hand(false) }
    }

    // On its way

    private fun move(next: BoardSight) {
        halt()
        if (shown == null || !isAttachedToWindow || !ValueAnimator.areAnimatorsEnabled()) { jump(next); arrive(); seek(); return }
        moves = true
        flight = Flight(sight, BoardSight(next.x, next.y, next.k.coerceIn(BoardSight.FARTHEST, BoardSight.CLOSEST)), SystemClock.uptimeMillis())
        postOnAnimation(ticker)
    }

    private fun tick() {
        val now = SystemClock.uptimeMillis()
        val flight = flight
        val roll = roll
        if (flight != null) {
            val time = ((now - flight.begin) / 380.0).coerceIn(0.0, 1.0)
            if (time >= 1) { halt(); jump(flight.to); arrive(); seek(); return }
            val ease = 1 - (1 - time).pow(3)
            val from = flight.from
            val to = flight.to
            val centre = whole.middle
            val k = from.k * (to.k / from.k).pow(ease)
            // With 1/k the point in the middle moves evenly while the board comes closer.
            val part = if (abs(to.k / from.k - 1) < 0.001) ease else (1 / from.k - 1 / k) / (1 / from.k - 1 / to.k)
            val a = from.source(centre)
            val b = to.source(centre)
            jump(BoardSight.at(k, BoardPoint(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part), centre))
        } else if (roll != null) {
            val time = (now - roll.last).coerceIn(0, 64).toDouble()
            roll.last = now
            val left = exp(SLOWS * time)
            // The way until now, not the speed now times the time: the same at 60 and at 120 pictures a second.
            val way = (left - 1) / SLOWS / 1000
            jump(BoardSight(sight.x - roll.dx * way / sight.k, sight.y - roll.dy * way / sight.k, sight.k))
            roll.dx *= left
            roll.dy *= left
            if (BoardPoint(roll.dx, roll.dy).far(BoardPoint(0.0, 0.0)) < 12) { settle(); return }
        } else return
        postOnAnimation(ticker)
    }

    private fun arrive() {
        name()
        report()
    }

    private fun halt() {
        removeCallbacks(ticker)
        flight = null
        roll = null
        moves = false
    }

    /** The hand is gone: the fine picture. */
    private fun settle() {
        halt()
        sync()
        arrive()
    }

    // Picture

    /** Pixels for one point. On a large screen fewer: a picture of its whole size would be more than Android draws. */
    private val finest: Double get() {
        val w = wide * (1 + ASIDE * 2)
        val h = high * (1 + ABOVE * 2)
        return min(afford, minOf(density.toDouble().coerceIn(1.0, 3.0), sqrt(14_000_000 / max(1.0, w * h)), 4000 / max(1.0, max(w, h))))
    }

    /** Moves what is there, and asks for the next picture when this one no longer fits. */
    private fun sync() {
        if (width == 0 || height == 0) return
        for (one in doc.strokes) lines.getOrPut(one.id) { Line(one) }
        stroke?.let { one -> lines.getOrPut(one.id) { Line(one) } }
        writer?.place(sight)
        invalidate()
        if (needs()) paint()
    }

    private fun placeOf(shot: BoardShot) = sight.place(shot.sight.source(shot.area))
    private fun near(shot: BoardShot) = abs(sight.k / shot.sight.k - 1) < 0.001
    /** With a little to spare, but on a low field never more than half of what a new picture has around it. */
    private fun fits(shot: BoardShot): Boolean {
        val x = min(24.0, wide * ASIDE / 2)
        val y = min(24.0, high * ABOVE / 2)
        return near(shot) && placeOf(shot).holds(BoardRect(-x, -y, wide + x * 2, high + y * 2))
    }

    private fun needs(): Boolean {
        if (!doc.whole || looked == 0 && !blind) return false
        val shot = shown?.shot ?: return true
        return shot.look != look || !fits(shot) || !moves && shot.scale < finest * 0.999
    }

    private fun paint() {
        if (painting || closed || !isAttachedToWindow) return
        painting = true
        // On the way a little coarser: that is not seen, and the next picture comes twice as fast.
        val scale = if (moves) min(2.0, finest) else finest
        fun even(value: Double) = ceil(value * scale) / scale
        val old = shown
        val change = spoilt
        spoilt = null
        var shot = shotOf(sight, BoardRect(-even(wide * ASIDE), -even(high * ABOVE), even(wide * (1 + ASIDE * 2)), even(high * (1 + ABOVE * 2))), scale)
        var part: BoardRect? = null
        // One object has changed: the rest of the picture stays.
        if (old != null && change is BoardDoc.Change.Part && fits(old.shot) && old.shot.scale >= scale * 0.999) {
            shot = shotOf(old.shot.sight, old.shot.area, old.shot.scale)
            part = wholePixels(shot.sight.place(change.rect), shot.area, shot.scale)
        }
        scope.launch {
            val made = withContext(Dispatchers.Default) {
                // Too little memory for a fine one: rather a coarse picture than none.
                try { BoardPainter(shot).paint(if (part == null) null else old?.image, part) }
                catch (_: OutOfMemoryError) { runCatching { BoardPainter(BoardShot(shot.items, shot.sight, shot.area, shot.scale / 2, shot.look, shot.inks, shot.dark, shot.background, shot.ground, shot.pictures)).paint(null, null) }.getOrNull() }
            }
            painting = false
            if (made != null && made.shot.scale < shot.scale) afford = made.shot.scale
            if (made != null && !closed) take(made, part != null)
        }
    }

    private fun shotOf(sight: BoardSight, area: BoardRect, scale: Double) =
        BoardShot(doc.list, sight, area, scale, look, doc.inks, doc.dark, doc.background, doc.inks["bg"] ?: ground, pictures)

    /** On whole pixels of the picture, or its edge would show. */
    private fun wholePixels(rect: BoardRect, area: BoardRect, scale: Double): BoardRect {
        val left = floor((rect.x - area.x - 2) * scale) / scale
        val right = ceil((rect.right - area.x + 2) * scale) / scale
        val top = floor((rect.y - area.y - 2) * scale) / scale
        val bottom = ceil((rect.bottom - area.y + 2) * scale) / scale
        return BoardRect(area.x + left, area.y + top, right - left, bottom - top)
    }

    private fun take(picture: BoardPicture, added: Boolean) {
        // The one before may still be on its way to the screen, the one before that is not. Together they are large.
        stale?.recycle()
        stale = shown?.image
        shown = picture
        sources = if (added) sources + picture.sources else picture.sources
        pictures = pictures.filterKeys { it in sources }
        for (source in picture.sources) if (source !in pictures) load(source)
        for ((id, due) in leaving.toMap()) if (picture.shot.look >= due) { leaving.remove(id); lines.remove(id) }
        sync()
    }

    private fun load(source: String) {
        val now = SystemClock.uptimeMillis()
        // One that isn't there must not be asked for with every picture, but later the network may be back.
        loading[source]?.let { if (now - it < 31_000) return }
        loading[source] = now
        // While the board lies still nothing else would ask for a picture that didn't come.
        later(32_000) { if (!closed && isAttachedToWindow && source in sources && source !in pictures) load(source) }
        scope.launch {
            val image = picture(store, Part.board, source)?.asAndroidBitmap() ?: return@launch
            loading.remove(source)
            if (closed || source !in sources) return@launch
            pictures = pictures + (source to image)
            redrawn(BoardDoc.Change.All)
        }
    }

    // Over the board

    private val sheet = Paint(Paint.FILTER_BITMAP_FLAG)
    private val area = Paint(Paint.ANTI_ALIAS_FLAG)
    private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
    private val loop = DashPathEffect(floatArrayOf(5f, 5f), 0f)
    private val shape = DashPathEffect(floatArrayOf(6f, 5f), 0f)
    private val onto = Matrix()

    private fun ink(name: String): Int = doc.inks[name] ?: INK
    private fun box(rect: BoardRect) = RectF(rect.x.toFloat(), rect.y.toFloat(), rect.right.toFloat(), rect.bottom.toFloat())
    private fun pen(color: Int, width: Double, dash: DashPathEffect? = null): Paint = edge.apply { this.color = color; strokeWidth = width.toFloat(); pathEffect = dash }

    override fun onDraw(canvas: Canvas) {
        canvas.drawColor(doc.inks["bg"] ?: ground)
        shown?.let { picture ->
            val place = placeOf(picture.shot)
            var left = (place.x * density).toFloat()
            var top = (place.y * density).toFloat()
            // Pixel on pixel where that is possible, or the letters would be blurred.
            if (near(picture.shot) && abs(picture.shot.scale - density) < 0.001) {
                left = left.roundToInt().toFloat()
                top = top.roundToInt().toFloat()
                canvas.drawBitmap(picture.image, null, RectF(left, top, left + picture.image.width, top + picture.image.height), sheet)
            } else canvas.drawBitmap(picture.image, null, RectF(left, top, left + (place.w * density).toFloat(), top + (place.h * density).toFloat()), sheet)
        }
        canvas.save()
        canvas.scale(density, density)
        for (line in lines.values) drawLine(canvas, line)
        drawOver(canvas)
        veil(canvas)
        canvas.restore()
    }

    /** While frames are shown, only the frame is there: what lies beside it on the board would distract. */
    private fun veil(canvas: Canvas) {
        val hole = sight.place(model?.present?.frame ?: return)
        val round = min(12.0, min(hole.w, hole.h) / 2).toFloat()
        val way = Path().apply {
            fillType = Path.FillType.EVEN_ODD
            addRect(0f, 0f, wide.toFloat(), high.toFloat(), Path.Direction.CW)
            addRoundRect(box(hole), round, round, Path.Direction.CW)
        }
        canvas.drawPath(way, area.apply { color = ground })
    }

    private fun drawLine(canvas: Canvas, line: Line) {
        val stroke = line.stroke
        val part = if (hint != null && stroke === this.stroke) 0.3 else if (stroke.tool == "highlighter") 0.8 else 1.0
        canvas.drawPath(line.on(sight, ::moved), pen(BoardPainter.faded(ink(stroke.ink), part), max(1.0, stroke.size * sight.k)))
    }

    /** A way on the board as it lies on the screen. */
    private fun moved(path: Path): Path {
        onto.setScale(sight.k.toFloat(), sight.k.toFloat())
        onto.postTranslate((-sight.x * sight.k).toFloat(), (-sight.y * sight.k).toFloat())
        return Path().also { path.transform(onto, it) }
    }

    private fun drawOver(canvas: Canvas) {
        val over = doc.over
        val select = ink("select")
        over.marquee?.let { marquee ->
            val place = box(sight.place(marquee))
            canvas.drawRect(place, area.apply { color = ink("selectFill") })
            canvas.drawRect(place, pen(select, 1.0))
        }
        over.link?.let { link ->
            val from = sight.place(link.from)
            val to = link.target?.let(sight::place)
            val end = to?.middle ?: sight.place(link.to)
            canvas.drawLine(from.middle.x.toFloat(), from.middle.y.toFloat(), end.x.toFloat(), end.y.toFloat(), pen(ink("border"), 1.8))
            for (one in listOfNotNull(from, to)) canvas.drawRoundRect(box(one.grown(3.0)), 8f, 8f, pen(select, 1.5))
        }
        if (trail.size > 1) {
            val way = Path().apply { trail.forEachIndexed { at, point -> if (at == 0) moveTo(point.x.toFloat(), point.y.toFloat()) else lineTo(point.x.toFloat(), point.y.toFloat()) } }
            canvas.drawPath(way, area.apply { color = (ink("selectFill") and 0xFFFFFF) or (0x59 shl 24) })
            canvas.drawPath(way, pen(ink("muted"), 1.8, loop))
        }
        hint?.let { canvas.drawPath(moved(it), pen(select, 2.0, shape)) }
        over.selection?.let { selection ->
            val outer = sight.place(selection).grown(2.0)
            canvas.drawRoundRect(box(outer), 6f, 6f, pen(select, 1.5))
            if (over.handles) for (point in boardHandles(outer)) {
                val grip = box(BoardRect(point.x - 5.5, point.y - 5.5, 11.0, 11.0))
                canvas.drawRoundRect(grip, 3f, 3f, area.apply { color = doc.inks["bg"] ?: ground })
                canvas.drawRoundRect(grip, 3f, 3f, pen(select, 1.5))
            }
        }
    }

    // Finger

    private val busy: Boolean get() = model?.hand.let { it == BoardModel.Hand.Draw || it == BoardModel.Hand.Drag }
    /** With a stylus at hand the finger pushes the board while drawing. New objects are still drawn out with it. */
    private val pushes: Boolean get() = pencils && (model?.hand == BoardModel.Hand.Draw || model?.tool == "eraser" || model?.tool == "lasso")

    private fun point(event: MotionEvent, at: Int) = BoardPoint((event.getX(at) / density).toDouble(), (event.getY(at) / density).toDouble())
    private fun past(event: MotionEvent, at: Int, then: Int) = BoardPoint((event.getHistoricalX(at, then) / density).toDouble(), (event.getHistoricalY(at, then) / density).toDouble())
    private fun isPencil(event: MotionEvent, at: Int) = event.getToolType(at).let { it == MotionEvent.TOOL_TYPE_STYLUS || it == MotionEvent.TOOL_TYPE_ERASER }

    /** The middle of all fingers but `without`, and how far they are from it. */
    private fun measure(event: MotionEvent, without: Int = -1): Pair<BoardPoint, Double> {
        val all = (0 until event.pointerCount).filter { it != without }.map { point(event, it) }
        if (all.isEmpty()) return middle to 0.0
        val mid = BoardPoint(all.sumOf { it.x } / all.size, all.sumOf { it.y } / all.size)
        return mid to all.sumOf { it.far(mid) } / all.size
    }

    private fun count(event: MotionEvent, without: Int = -1) {
        val (mid, far) = measure(event, without)
        middle = mid
        spread = far
        if (!pushing) { begin = mid; beginSpread = far }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) { speed?.recycle(); speed = VelocityTracker.obtain() }
        speed?.addMovement(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> down(event)
            MotionEvent.ACTION_POINTER_DOWN -> {
                // The hand beside a stylus lies on the screen.
                if (works >= 0 && styled) return true
                if (works >= 0) { works = -1; breakOff(false) }
                mayTap = false
                mayPush = model?.present == null
                count(event)
            }
            MotionEvent.ACTION_MOVE -> {
                val at = if (works >= 0) event.findPointerIndex(works) else -1
                if (at >= 0) follow(event, at) else if (works < 0) push(event)
            }
            MotionEvent.ACTION_POINTER_UP -> {
                if (works >= 0) { if (event.getPointerId(event.actionIndex) == works) lift(event, event.actionIndex) }
                else count(event, event.actionIndex)
                if (event.pointerCount == 2) paired = event.eventTime
            }
            MotionEvent.ACTION_UP -> {
                if (works >= 0) lift(event, event.actionIndex)
                val taps = mayTap
                if (!roll(event) && (pushing || stopped)) settle()
                rest()
                if (taps) tapped(point(event, event.actionIndex))
            }
            MotionEvent.ACTION_CANCEL -> {
                // Android has taken the touch. At an edge it was its own gesture, for example the way back.
                if (works >= 0) { works = -1; breakOff(!edged) }
                if (pushing || stopped) settle()
                rest()
            }
        }
        return true
    }

    private fun down(event: MotionEvent) {
        parent?.requestDisallowInterceptTouchEvent(true)
        // Every place on its way arrives alone and none is left out, also where the finger ends where it began.
        requestUnbufferedDispatch(event)
        val at = point(event, 0)
        styled = isPencil(event, 0)
        edged = isAtEdge(event)
        val rolls = roll != null
        stopped = rolls || flight != null
        if (stopped) halt()
        pushing = false
        // A tap on a board that rolls only stops it.
        mayTap = (!busy || writer != null) && !rolls
        mayPush = model?.present == null && !(busy && styled)
        count(event)
        if (takes(event, at)) works = event.getPointerId(0)
    }

    /** No finger is left. */
    private fun rest() {
        works = -1
        pushing = false
        mayTap = false
        mayPush = false
        stopped = false
        speed?.recycle()
        speed = null
    }

    private fun isAtEdge(event: MotionEvent): Boolean {
        val edges = ViewCompat.getRootWindowInsets(this)?.getInsets(WindowInsetsCompat.Type.systemGestures()) ?: return false
        val place = IntArray(2)
        getLocationInWindow(place)
        val x = place[0] + event.x
        val y = place[1] + event.y
        return x < edges.left || x > rootView.width - edges.right || y > rootView.height - edges.bottom
    }

    private fun push(event: MotionEvent) {
        val alone = !busy || pushes
        if (mayTap && point(event, 0).far(begin) > SLOP) mayTap = false
        if (!mayPush || event.pointerCount < (if (alone) 1 else 2)) return
        val (mid, far) = measure(event)
        if (!pushing) {
            val slop = if (event.pointerCount > 1) SLOP / 2 else SLOP
            if (mid.far(begin) < slop && abs(far - beginSpread) < slop) return
            pushing = true
            mayTap = false
            // Moved in between, two taps are no double tap: the same point is another place on the board now.
            last = null
            halt()
            moves = true
            middle = mid
            spread = far
            return
        }
        val by = if (event.pointerCount > 1 && far > 8 && spread > 8) far / spread else 1.0
        if (abs(by - 1) > 0.002) zoomed = event.eventTime
        val k = (sight.k * by).coerceIn(BoardSight.FARTHEST, BoardSight.CLOSEST)
        val old = middle
        middle = mid
        spread = far
        jump(BoardSight.at(k, sight.source(old), mid))
    }

    /** True when the board goes on by itself. */
    private fun roll(event: MotionEvent): Boolean {
        val tracker = speed ?: return false
        if (!pushing || event.eventTime - zoomed < 150 || busy && !pushes && event.eventTime - paired > 100 || !ValueAnimator.areAnimatorsEnabled()) return false
        tracker.computeCurrentVelocity(1000)
        val dx = (tracker.xVelocity / density).toDouble().coerceIn(-8000.0, 8000.0)
        val dy = (tracker.yVelocity / density).toDouble().coerceIn(-8000.0, 8000.0)
        if (BoardPoint(dx, dy).far(BoardPoint(0.0, 0.0)) < 50) return false
        halt()
        moves = true
        roll = Roll(dx, dy, SystemClock.uptimeMillis())
        postOnAnimation(ticker)
        return true
    }

    private fun takes(event: MotionEvent, point: BoardPoint): Boolean {
        val now = model ?: return false
        // Nor before all of it is there: the finger would change what nobody sees yet.
        if (now.present != null || now.readOnly == true || now.edit != null || looked == 0 || !doc.whole || doc.renews) return false
        if (styled) pencils = true
        when (now.hand) {
            BoardModel.Hand.Move -> return false
            BoardModel.Hand.Draw -> {
                val pen = now.pen
                if (!styled && pushes || pen == null) return false
                stroke = BoardStroke(UUID.randomUUID().toString().lowercase(), now.tool, pen.color, pen.ink, pen.width, pen.widths.firstOrNull { it.id == pen.width }?.size ?: 2.6, sight.k, styled)
                strokeBegan = SystemClock.uptimeMillis()
                anchor = point
                hint = null
                waits()
                add(point, event.getPressure(0))
                sync()
                return true
            }
            BoardModel.Hand.Drag -> {
                if (!styled && pushes) return false
                strokeBegan = SystemClock.uptimeMillis()
                drag = Drag(point, 0.0, 0.0, grab = false, begun = true)
                trail = if (now.tool == "lasso") listOf(point) else emptyList()
                say("down", listOf(point))
                return true
            }
            BoardModel.Hand.Tap -> {
                val frame = doc.over.selection?.let(sight::place)
                if (now.tool != "select" || !doc.over.handles || frame == null) return false
                val inside = frame.holds(point)
                val room = if (inside) min(22.0, min(frame.w, frame.h) / 5) else 24.0
                // Those that are drawn, and they are drawn around it with a distance of 2.
                val near = boardHandles(frame, min(frame.w, frame.h) >= 32).minBy { it.far(point) }
                drag = if (near.far(point) <= room) Drag(near, near.x - point.x, near.y - point.y, grab = false, begun = false)
                else if (inside) Drag(point, 0.0, 0.0, grab = true, begun = false) else return false
                return true
            }
        }
    }

    private fun follow(event: MotionEvent, at: Int) {
        if (stroke != null) {
            // What came since the last picture lies in the event as its history. Every point of it belongs to the line.
            for (then in 0 until event.historySize) add(past(event, at, then), event.getHistoricalPressure(at, then))
            add(point(event, at), event.getPressure(at))
            sync()
            return
        }
        val drag = drag ?: return
        fun place(point: BoardPoint) = BoardPoint(point.x + drag.dx, point.y + drag.dy)
        val points = (0 until event.historySize).map { place(past(event, at, it)) } + place(point(event, at))
        if (!drag.begun) {
            if (points.last().far(drag.start) <= SLOP) return
            drag.begun = true
            // It is no tap any more, however short it stays.
            mayTap = false
            last = null
            store.haptics.play(Haptics.Kind.Soft)
            say("down", listOf(drag.start), drag.grab)
        }
        if (trail.isNotEmpty()) { trail = trail + points; invalidate() }
        say("move", points, drag.grab)
    }

    private fun lift(event: MotionEvent, at: Int) {
        works = -1
        if (stroke != null) {
            add(point(event, at), event.getPressure(at))
            finish()
            return
        }
        val drag = drag ?: return
        if (drag.begun) point(event, at).let { say("up", listOf(BoardPoint(it.x + drag.dx, it.y + drag.dy)), drag.grab) }
        putDown()
    }

    /** A second finger came, or Android took the touch. What was drawn for more than a moment was meant. */
    private fun breakOff(taken: Boolean) {
        val long = SystemClock.uptimeMillis() - strokeBegan > 250
        stroke?.let { if (taken || long || it.length > 24 / sight.k) finish() else discard(); return }
        val drag = drag ?: return
        val last = lastPoint
        // What the eraser has touched by then is gone, unless the finger was the first of two.
        if (drag.begun) { if (model?.tool == "eraser" && long && last != null) say("up", listOf(last)) else say("cancel", emptyList()) }
        putDown()
    }

    /** The app goes away while the finger still lies there. */
    private fun letGo() {
        if (works < 0) return
        works = -1
        breakOff(true)
    }

    private fun putDown() {
        drag = null
        trail = emptyList()
        lastPoint = null
        sync()
    }

    // Stroke

    private fun add(point: BoardPoint, press: Float) {
        val now = stroke ?: return
        val at = sight.source(point)
        val weight = if (now.pen) press.toDouble().coerceIn(0.02, 1.0) else 0.5
        if (!now.add(boardShort(at.x), boardShort(at.y), weight) || point.far(anchor) <= 4) return
        anchor = point
        hint = null
        waits()
    }

    /** Held still at the end, a line becomes straight and a loop a shape. Which one, the workspace says. */
    private fun waits() {
        removeCallbacks(holds)
        if (model?.pen?.snap == true) postDelayed(holds, 450)
    }

    private fun recognize() {
        val now = stroke ?: return
        val place = anchor
        if (now.points.size <= 9) return
        tell("shape", now.points.toList()) { value ->
            val found = value as? JsonObject
            val at = found?.get("at").reals
            if (stroke !== now || anchor !== place || at == null || at.size != 4) return@tell
            hint = shapeOf(found?.get("kind").text ?: "", at.map { it.toFloat() })
            store.haptics.play(Haptics.Kind.Soft)
            invalidate()
        }
    }

    /** For a line `at` holds its two ends. */
    private fun shapeOf(kind: String, at: List<Float>): Path = Path().apply {
        when (kind) {
            "line" -> { moveTo(at[0], at[1]); lineTo(at[2], at[3]) }
            "oval" -> addOval(at[0], at[1], at[0] + at[2], at[1] + at[3], Path.Direction.CW)
            else -> addRoundRect(at[0], at[1], at[0] + at[2], at[1] + at[3], 10f, 10f, Path.Direction.CW)
        }
    }

    private fun finish() {
        removeCallbacks(holds)
        val done = stroke ?: return
        done.held = hint != null
        stroke = null
        hint = null
        doc.keep(done)
        sync()
        send(done)
    }

    private fun discard() {
        removeCallbacks(holds)
        hint = null
        stroke?.let { lines.remove(it.id) }
        stroke = null
        sync()
    }

    /** Everything not yet answered once more. The workspace knows each stroke by its id and lays none down twice. */
    private fun send() { for (one in doc.strokes) send(one) }

    private fun send(stroke: BoardStroke) {
        val id = stroke.id
        val count = doc.ask(id)
        tell("stroke", stroke.word(doc.id)) { answer ->
            if (!doc.isAsked(id, count) || doc.strokes.none { it.id == id }) return@tell
            val laid = (answer as? JsonPrimitive)?.booleanOrNull
            // It lies there and comes as an object, which then takes its place. Until then the line stays.
            if (laid == true) { send(id, count, 2000); return@tell }
            if (laid == null && answer.text != "undone") { send(id, count, 3000); return@tell }
            doc.drop(id, refused = true)
            if (laid == false) store.haptics.play(Haptics.Kind.Warning)
            redrawn(null)
            clear()
        }
        // No answer at all: neither a yes nor a no.
        send(id, count, 12_000)
    }

    /** Asks again, unless that has happened in the meantime. */
    private fun send(id: String, count: Int, time: Long): Unit = later(time) {
        if (closed || !isAttachedToWindow || !doc.isAsked(id, count)) return@later
        val still = doc.strokes.firstOrNull { it.id == id } ?: return@later
        if (isSeen) send(still) else send(id, count, time)
    }

    /** Not `postDelayed`: that one is lost with the view, and a stroke must not wait for ever. */
    private fun later(time: Long, act: () -> Unit) { scope.launch { delay(time); act() } }

    /** Lines nobody waits for any more, when no new picture will come. */
    private fun clear() {
        if (painting || shown?.shot?.look != look) return
        for (id in leaving.keys) lines.remove(id)
        leaving.clear()
        invalidate()
    }

    // Drag

    /** One word at a time: while the workspace moves an object, the places that come meanwhile are gathered. */
    private fun say(phase: String, points: List<BoardPoint>, grab: Boolean = false) {
        points.lastOrNull()?.let { lastPoint = it }
        val flat = points.flatMap { listOf(boardShort(it.x), boardShort(it.y)) }
        if (phase == "cancel") {
            // Only what belongs to this drag: the end of the one before may still wait for its turn.
            while (words.lastOrNull()?.phase == "move") words.removeLast()
            if (words.lastOrNull()?.phase == "down") { words.removeLast(); return }
        }
        val end = words.lastOrNull()
        if (phase == "move" && end?.phase == "move") end.points += flat else words.addLast(Word(phase, flat.toMutableList(), sight, grab))
        speak()
    }

    private fun speak() {
        if (speaking) return
        val word = words.removeFirstOrNull() ?: return
        speaking = true
        val turn = ++spoken
        tell("touch", word.phase, word.points.toList(), camera(word.sight), word.grab) { heard(turn, (it as? JsonPrimitive)?.booleanOrNull == true) }
        // The next drag must not wait for ever for an answer that got lost.
        later(8000) { heard(turn, true) }
    }

    private fun heard(turn: Int, arrived: Boolean) {
        if (!speaking || spoken != turn) return
        speaking = false
        // The board is no longer there. What is left of this drag has nowhere to go.
        if (!arrived) while (words.firstOrNull()?.let { it.phase != "down" } == true) words.removeFirst()
        speak()
    }

    // Tap

    private fun tapped(point: BoardPoint) {
        // Beside the text it is done.
        if (writer != null) { hand(false); return }
        if (looked == 0 || !doc.whole || doc.renews) return
        val now = SystemClock.uptimeMillis()
        val first = last
        if (first != null && now - first.time < 350 && first.sight == sight && first.at.far(point) < 24 && model?.present == null) {
            // The answer to the first tap may still be on its way.
            if (first.did == null) first.twice = true else { last = null; again(first) }
            return
        }
        val tap = Tap(point, now, sight)
        last = tap
        choose(point) { did ->
            if (last !== tap) return@choose
            tap.did = did
            if (tap.twice) { last = null; again(tap) }
        }
    }

    private fun choose(point: BoardPoint, twice: Boolean = false, done: (String) -> Unit = {}) {
        tell("tap", point.x, point.y, camera(sight), twice) { value ->
            val did = value.text ?: ""
            if (did == "chosen" || did == "open") store.haptics.play(Haptics.Kind.Selection) else if (did == "done") store.haptics.play(Haptics.Kind.Light)
            done(did)
        }
    }

    /** Twice on an object writes in it, twice beside one comes closer, or shows all of the board. */
    private fun again(first: Tap) {
        // The answer took a while: by now something else may lie under that place.
        if (first.sight != sight) return
        if (first.did == "chosen") { choose(first.at, twice = true); return }
        if (first.did != "empty") return
        if (abs(sight.k - 1) < 0.05) tell("fit") else move(BoardSight.at(1.0, sight.source(first.at), first.at))
    }

    // Writing

    private fun write(edit: BoardModel.Edit?) {
        val old = writer
        if (old != null) {
            writer = null
            old.typed = {}
            old.handed = true
            rest(old)
            if (edit == null) keyboard.hideSoftInputFromWindow(windowToken, 0)
            // The picture with the new text follows in a moment. Until then the words stay, and so does what the keyboard still brings.
            postDelayed({ rest(old); old.close(); if (edit == null) old.clearFocus(); removeView(old) }, if (closed) 0 else 120)
        }
        name()
        if (edit == null || width == 0 || closed) { sync(); return }
        halt()
        val k = near(edit)
        val made = BoardWriter(context, edit, k, density, ink(edit.ink), ink("select"))
        made.typed = { tell("draft", edit.key, made.text.toString(), made.high) }
        made.done = { next -> if (writer === made) hand(next) }
        // Once the letters have found their lines.
        made.moved = { made.post { if (writer === made) seek() } }
        writer = made
        addView(made)
        made.fit()
        sync()
        made.requestFocus()
        made.setSelection(made.text.length)
        made.post { if (writer === made) keyboard.showSoftInput(made, 0) }
        // Above the keyboard, and large enough to be read.
        val frame = edit.frame
        val half = high * 0.42
        if (abs(sight.k - k) < 0.001 && BoardRect(0.0, 8.0, wide, half).holds(sight.place(frame))) return
        val free = (wide - frame.w * k) / 2
        // One wider than the screen begins at its edge, where the first words stand.
        move(BoardSight.at(k, BoardPoint(frame.x, frame.y), BoardPoint(if (edit.center == true) free else max(16.0, free), max(24.0, (half - frame.h * k) / 2))))
    }

    /** It closes without anybody having heard of these words, or they came after the text was handed over. */
    private fun rest(old: BoardWriter) {
        val text = old.text.toString()
        if (text != old.known) { old.known = text; tell("rest", old.edit.key, text, old.high) }
    }

    /** `covers`: from the lower edge up to where the text may stand. */
    fun typing(covers: Double) { keys = covers; seek() }

    /** A long text grows down below the keyboard: the board moves just as far as brings the place to write back into sight. */
    private fun seek() {
        val caret = writer?.caret ?: return
        if (flight != null || roll != null || pushing) return
        val way = boardSeek(caret.first, caret.second, high - keys - 12)
        if (abs(way) <= 0.5) return
        jump(BoardSight(sight.x, sight.y + way / sight.k, sight.k))
        arrive()
    }

    private fun near(edit: BoardModel.Edit) = boardNear(sight.k, edit.size, edit.frame.w, wide)

    /** Hands the text over. The field stays until the workspace says that nobody writes any more. `next`: another note right away. */
    fun hand(next: Boolean) {
        val now = writer ?: return
        if (now.handed) return
        now.handed = true
        val text = now.text.toString()
        tell("write", now.edit.key, text, now.high, next) { answer ->
            if (writer !== now) return@tell
            // Nobody answered: what was written stays in the field.
            when ((answer as? JsonPrimitive)?.booleanOrNull) { null -> now.handed = false; false -> write(null); true -> now.known = text }
        }
        // Without an answer it can be handed over once more.
        later(8000) { if (writer === now) now.handed = false }
    }

    // TalkBack

    /** A moment later: while an object follows the finger, nobody listens to its name. */
    private fun name() {
        removeCallbacks(naming)
        if (!closed) postDelayed(naming, 120)
    }

    private fun spotsNow(): List<BoardSpot> {
        if (writer != null || width == 0) return emptyList()
        val seen = sight.source(whole)
        val order = compareBy<BoardItem>({ it.frame.y }, { it.frame.x })
        val (here, there) = doc.list.partition { it.frame.grown(0.01).meets(seen) }
        // While frames are presented only the one on the screen is there to be read.
        val shown = model?.present?.frame
        val near = if (shown == null) here else here.filter { it.frame.meets(shown) }
        val listens = context.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
        return heard(near.sortedWith(order), if (shown == null) there.sortedWith(order) else emptyList(), SPOKEN, listens).mapIndexed { at, item -> BoardSpot(item, spotOf(item, at)) }
    }

    /** Where an object is on the screen. One outside stands at the edge, so that it can be reached. No two are of the same size
     *  there: of those in one place each looks out from under the one before. */
    private fun spotOf(item: BoardItem, at: Int): BoardRect {
        val box = sight.place(item.frame)
        val seen = box.cut(whole)
        if (seen != null && seen.w >= 24 && seen.h >= 24) {
            // Never smaller than a finger.
            val w = max(48.0, seen.w)
            val h = max(48.0, seen.h)
            return BoardRect((seen.middle.x - w / 2).coerceIn(0.0, max(0.0, wide - w)), (seen.middle.y - h / 2).coerceIn(0.0, max(0.0, high - h)), w, h)
        }
        val x = min(max(box.middle.x, 24.0), max(24.0, wide - 24))
        val y = min(max(box.middle.y, 24.0), max(24.0, high - 24))
        val stands = BoardRect(x - 24, y - 24, 48.0, 48.0).grown(at.toDouble())
        return stands.cut(whole) ?: stands
    }

    /** Chosen by TalkBack. One that lies outside comes to the middle first, but a frame that is presented stays where it is. */
    fun press(item: BoardItem) {
        if (width == 0 || looked == 0 || doc.renews) return
        val free = BoardRect(0.0, 0.0, wide, max(1.0, high - covered))
        val shown = model?.present
        if (shown != null) {
            val seen = shown.frame?.let { sight.place(it).cut(free) } ?: free
            choose(reach(sight.place(item.frame), seen) ?: return)
            return
        }
        if (!free.holds(sight.place(item.frame.middle))) {
            halt()
            jump(BoardSight.at(sight.k, item.frame.middle, free.middle))
            arrive()
        }
        val now = model
        // The object itself: at its middle another one may lie above it.
        if (now != null && (now.readOnly == true || now.tool == "select"))
            tell("pick", item.id) { if (it.text == "chosen") store.haptics.play(Haptics.Kind.Selection) }
        else choose(sight.place(item.frame.middle))
    }

    private companion object {
        const val HALF = 100_000.0
        /** So much larger than the field is the picture, on each side. */
        const val ASIDE = 0.3
        const val ABOVE = 0.22
        const val SLOP = 8.0
        const val SPOKEN = 80
        const val INK = 0xFF808080.toInt()
        /** How a board that rolls becomes slower in a millisecond, as on the iPhone. */
        val SLOWS = ln(0.998)
    }
}
