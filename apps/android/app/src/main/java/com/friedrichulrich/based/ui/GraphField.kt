// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.graphics.Bitmap
import android.text.TextPaint
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.DecayAnimationSpec
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateCentroidSize
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.model.GraphBox
import com.friedrichulrich.based.model.GraphModel
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.GraphTag
import com.friedrichulrich.based.model.GraphView
import com.friedrichulrich.based.model.graphHit
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The surface of the graph. Below the finger lies the last picture (GraphPainter), larger than the screen: while it moves, only
 * that picture and the names on it are moved, and a new one is painted beside the main thread. So a graph of thousands of pages
 * stays as smooth as a small one, and nothing runs while nothing moves. Places and lengths are in dp, as in GraphField.swift.
 */
@Stable
internal class GraphField(
    private val scope: CoroutineScope, private val density: Float, private val rolling: DecayAnimationSpec<Float>,
    private val feel: (Haptics.Kind) -> Unit, private val act: (name: String, id: String) -> Unit,
) {
    private class Name(val id: String, val tag: GraphTag) { var alpha by mutableFloatStateOf(0f) }
    private class Tap(val id: String, val at: Offset, val time: Long, val view: GraphView)
    private class Moved(val fromX: Float, val fromY: Float, val toX: Float, val toY: Float)
    /** A page under a finger that stays. Its menu opens there. */
    class Held(val id: String, val title: String, val at: Offset)

    private val painter = GraphPainter()
    private var width = 0f
    private var height = 0f
    private var view by mutableStateOf(GraphView(1f, 0f, 0f))
    /** The graph and its place when it last came to rest, for the screen reader. */
    var rested by mutableStateOf(GraphView(1f, 0f, 0f)); private set
    var settled by mutableStateOf<GraphNet?>(null); private set
    var held by mutableStateOf<Held?>(null)

    /** As the workspace sent it, and with the pages a finger has put elsewhere. */
    private var base: GraphNet? = null
    private var net: GraphNet? = null
    private val moved = HashMap<String, Moved>()
    /** A new net does not take the place of the one under the finger. */
    private var waiting: GraphNet? = null
    private var world = GraphBox(0f, 0f, 1f, 1f)
    private var least = 0.4f
    private var pickedID: String? = null
    private var marks: GraphModel.Marks? = null
    private var ink: GraphInk? = null
    private var plain = TextPaint()
    private var strong = TextPaint()
    /** Changes with everything that needs another picture at the same place. */
    private var look = 0
    private var shown by mutableStateOf<GraphPicture?>(null)
    /** What was there before a tap or a search, while the next picture fades in. */
    private var before by mutableStateOf<GraphPicture?>(null)
    private var fade by mutableFloatStateOf(1f)
    private var fading: Job? = null
    /** The last two pictures on the way. The screen may still read the later one, the memory of the other takes the next picture. */
    private var used: Bitmap? = null
    private var spare: Bitmap? = null
    private var names by mutableStateOf<List<Name>>(emptyList())
    private var leaving by mutableStateOf<List<Name>>(emptyList())
    private var painting = false

    /** Nobody has moved the graph yet: whatever comes, all of it is shown. */
    private var fits = true
    private var fitted = 0
    private var asked = 0
    private var beat = 0
    /** Goes to the middle as soon as the net holds it. */
    private var goal: String? = null
    /** What lies over the lower edge: the bottom row and the card. */
    private var covered = 0f
    private var moves = false
    private var touched = false
    private var way: Job? = null
    private var flies = false
    /** The page it flies to, and how close. */
    private var aim: Pair<String, Float>? = null
    private var rolls = false
    /** The card came while the graph was on its way: look again at the end. */
    private var looksAgain = false
    private var last: Tap? = null
    private var pulled = -1

    // What the workspace says

    /** `asked` counts the taps on "Fit". */
    fun show(next: GraphNet, model: GraphModel, covered: Float, asked: Int, ink: GraphInk) {
        var changed = false
        if (model.selected?.id != pickedID) { pickedID = model.selected?.id; changed = true }
        if (model.search?.marks != marks) { marks = model.search?.marks; changed = true }
        if (changed) look++
        if (ink !== this.ink) { this.ink = ink; plain = ink.font(false); strong = ink.font(true); look++ }
        val uncovers = covered != this.covered
        this.covered = covered
        // Less room for all of it: then it has to become smaller than before.
        if (uncovers && net != null && width > 0) least = min(least, all().k * 0.7f)
        // Arranged anew, nothing lies where a finger put it.
        val again = model.fit > fitted && moved.isNotEmpty()
        if (again) moved.clear()
        if (again || next !== base && next !== waiting) { if (touched || rolls) waiting = next else take(next) } else if (next === base) waiting = null
        if (model.fit > fitted) { fitted = model.fit; whole() }
        if (asked != this.asked) { this.asked = asked; whole() }
        model.focus?.let { if (it.rev > beat) { beat = it.rev; goal = it.id } }
        if (!reach() && (changed || uncovers)) keep()
        sync()
    }

    private fun take(next: GraphNet) {
        waiting = null
        val first = net == null
        base = next
        net = laid(next)
        look++
        measure()
        if (width <= 0) return
        if (fits || first) { move(all()); return }
        // On its way to a page that lies somewhere else now.
        val to = aim?.takeIf { flies } ?: return
        center(to.first, to.second)
    }

    /** True when the net holds the page. It goes to the middle of what the card leaves free. */
    private fun center(id: String, k: Float): Boolean {
        val net = net ?: return false
        val node = net.places[id] ?: return false
        move(GraphView.at(k, net.x[node], net.y[node], width / 2, max(60f, (height - covered) / 2)), id)
        return true
    }

    /** What a finger moved stays there, as long as the workspace has its page where it was. */
    private fun laid(next: GraphNet): GraphNet {
        var made = next
        val gone = moved.filter { (id, to) ->
            val node = next.places[id]
            if (node == null || next.x[node] != to.fromX || next.y[node] != to.fromY) true else { made = made.with(node, to.toX, to.toY); false }
        }
        moved.keys.removeAll(gone.keys)
        return made
    }

    private fun whole() {
        fits = true
        goal = null
        if (net != null && width > 0) move(all())
    }

    /** True when a page moves to the middle. */
    private fun reach(): Boolean {
        val to = goal ?: return false
        if (width <= 0 || net?.places?.containsKey(to) != true) return false
        goal = null
        fits = false
        return center(to, max(view.k, 1.1f))
    }

    /** The card must not lie on the page it speaks about. */
    private fun keep() {
        val net = net ?: return
        val node = net.places[pickedID ?: return] ?: return
        if (width <= 0 || touched) return
        if (flies) { looksAgain = true; return }
        val atX = view.placeX(net.x[node])
        val atY = view.placeY(net.y[node])
        val x = min(max(atX, 36f), 36 + max(1f, width - 72))
        val y = min(max(atY, 36f), 36 + max(1f, height - covered - 100))
        if (abs(x - atX) > 1 || abs(y - atY) > 1) move(GraphView(view.k, view.x + x - atX, view.y + y - atY))
    }

    // Place

    private fun all(): GraphView = net?.let { GraphView.whole(it.bounds, width, height, covered) } ?: view

    private fun measure() {
        val net = net ?: return
        world = net.bounds.inset(-160f)
        if (width > 0) least = min(0.4f, all().k * 0.7f)
    }

    private fun jump(to: GraphView) { view = to; sync() }

    fun resize(wide: Float, high: Float) {
        if (wide == width && high == height || wide <= 0 || high <= 0) return
        val old = Size(width, height)
        width = wide
        height = high
        if (net == null) return
        halt()
        moves = false
        measure()
        // The middle stays the middle.
        if (fits || old.width <= 0) view = all() else view = GraphView(view.k, view.x + (wide - old.width) / 2, view.y + (high - old.height) / 2)
        reach()
        // It may have been rolling: a net that waited for the end of that would wait for ever.
        if (touched) sync() else rest()
    }

    private fun halt() {
        way?.cancel()
        way = null
        flies = false
        aim = null
        rolls = false
    }

    // On its way

    private fun move(to: GraphView, page: String? = null) {
        halt()
        looksAgain = false
        if (shown == null) { jump(to); return }
        val from = view
        moves = true
        flies = true
        aim = page?.let { it to to.k }
        way = scope.launch {
            animate(0f, 1f, animationSpec = tween(380, easing = Slows)) { part, _ -> jump(from.toward(to, part, width / 2, height / 2)) }
            flies = false
            aim = null
            moves = false
            jump(to)
            if (looksAgain) { looksAgain = false; keep() }
            if (!touched) rest()
        }
    }

    // Finger. Its places come in pixels.

    /** True when the graph was still rolling: this touch only stops it. */
    fun touch(): Boolean {
        touched = true
        val stops = rolls
        if (stops) halt()
        return stops
    }

    fun grab() {
        halt()
        fits = false
        goal = null
        last = null
        looksAgain = false
        moves = true
    }

    /** Moves by `by` and grows around `at`. Every page can be pushed to the middle, no further. */
    fun push(at: Offset, by: Offset, zoom: Float) {
        val k = (view.k * zoom).coerceIn(min(least, view.k), 5f)
        val x = at.x / density
        val y = at.y / density
        val next = GraphView.at(k, view.sourceX(x), view.sourceY(y), x + by.x / density, y + by.y / density)
        jump(GraphView(k, limit(next.x, width / 2 - world.right * k, width / 2 - world.left * k, view.x), limit(next.y, height / 2 - world.bottom * k, height / 2 - world.top * k, view.y)))
    }
    private fun limit(at: Float, low: Float, high: Float, now: Float) = at.coerceIn(min(low, now), max(high, now))

    /** The hand is gone, with this speed. */
    fun roll(speed: Offset) {
        touched = false
        val fast = speed.getDistance()
        if (!fast.isFinite() || fast < 50 * density) { rest(); return }
        val along = speed / fast
        halt()
        rolls = true
        way = scope.launch {
            var gone = 0f
            AnimationState(0f, fast).animateDecay(rolling) {
                val by = value - gone
                gone = value
                val was = view
                push(Offset.Zero, along * by, 1f)
                if (by != 0f && view == was) cancelAnimation()
            }
            rolls = false
            rest()
        }
    }

    /** The fine picture, and a net that came in the meantime. */
    fun rest() {
        touched = false
        pulled = -1
        if (flies || rolls) return
        moves = false
        // It may hold the page that was asked for or chosen in the meantime.
        waiting?.let { take(it); if (!reach()) keep() }
        sync()
    }

    /** The page at a point, or nothing. It is looked for in the picture: a new net counts only once it can be seen.
     *  `seen`: how the graph stood when the finger aimed. */
    fun hit(at: Offset, seen: GraphView = view): String {
        val net = shown?.shot?.net ?: net ?: return ""
        val tags = if (shown == null) emptyList() else names.map { it.tag.node to box(it, net, seen) }
        return net.ids.getOrNull(graphHit(net, seen, tags, at.x / density, at.y / density)) ?: ""
    }

    fun tap(id: String, at: Offset, time: Long) {
        val old = last
        last = null
        val near = old != null && (old.at - at).getDistance() < 30 * density
        // The first tap may have moved the page out from under the finger, so the second one counts where the page stood then. If
        // another one stood there, that one is meant.
        if (old != null && near && old.id.isNotEmpty() && time - old.time < 450) {
            val meant = hit(at, old.view).ifEmpty { old.id }
            if (meant != old.id) last = Tap(meant, at, time, view)
            choose(meant)
            return
        }
        // Twice on a page opens it, twice beside one comes closer.
        if (id.isEmpty() && old != null && near && time - old.time < 300) { zoom(2.2f, at); return }
        last = Tap(id, at, time, view)
        if (id.isNotEmpty()) choose(id) else if (pickedID != null) { feel(Haptics.Kind.Selection); act("tap", "") }
    }

    /** The first tap chooses, the second one opens: which it is, the workspace knows. */
    fun choose(id: String) {
        feel(if (id == pickedID) Haptics.Kind.Soft else Haptics.Kind.Selection)
        act("tap", id)
    }

    fun zoom(by: Float, at: Offset) {
        if (net == null) return
        fits = false
        goal = null
        last = null
        val x = at.x / density
        val y = at.y / density
        move(GraphView.at((view.k * by).coerceIn(min(least, view.k), 5f), view.sourceX(x), view.sourceY(y), x, y))
    }

    /** A page held: its menu opens. True when there is one. */
    fun lift(at: Offset): Boolean {
        val net = net ?: return false
        pulled = net.places[hit(at)] ?: -1
        if (pulled < 0) return false
        halt()
        feel(Haptics.Kind.Medium)
        held = Held(net.ids[pulled], net.titles[pulled], Offset(view.placeX(net.x[pulled]), view.placeY(net.y[pulled])) * density)
        return true
    }

    /** Held and moved, the page goes along with its lines. */
    fun pull(by: Offset) {
        val net = net ?: return
        if (pulled !in net.ids.indices) return
        held = null
        moves = true
        fits = false
        goal = null
        this.net = net.with(pulled, net.x[pulled] + by.x / density / view.k, net.y[pulled] + by.y / density / view.k)
        sync()
    }

    fun drop() {
        val net = net
        val from = base
        if (net != null && from != null && pulled in net.ids.indices) {
            moved[net.ids[pulled]] = Moved(from.x[pulled], from.y[pulled], net.x[pulled], net.y[pulled])
            measure()
            feel(Haptics.Kind.Light)
        }
        rest()
    }

    // Picture

    private fun fine(area: GraphBox) = min(min(3f, max(1f, density)), 4096 / max(area.width, area.height))

    /** What a picture covers: more than the screen, on whole pixels, or it would blur. A page being pulled needs no more than that. */
    private fun area(): GraphBox {
        if (pulled >= 0 && moves) return GraphBox(0f, 0f, width, height)
        val x = (width * 0.3f * density).roundToInt() / density
        val y = (height * 0.22f * density).roundToInt() / density
        return GraphBox(-x, -y, width + x, height + y)
    }

    /** Asks for the next picture when this one no longer fits. */
    private fun sync() {
        if (!moves) { rested = view; settled = net }
        val net = net ?: return
        val ink = ink ?: return
        if (width <= 0 || painting || !needs(net)) return
        painting = true
        val area = area()
        // On the way a little coarser: that is not seen, and the next picture comes sooner. What was found in another net says
        // nothing about this one: nothing steps back until both fit.
        val shot = GraphShot(net, view, area, if (moves) null else GraphBox(0f, 0f, width, height), if (moves) min(2f, fine(area)) else fine(area), look,
            pickedID?.let { net.places[it] }, marks?.takeIf { it.rev == net.rev }?.at, ink)
        val free = spare
        spare = null
        scope.launch {
            val picture = withContext(Dispatchers.Default) { painter.paint(shot, free) }
            painting = false
            take(picture)
        }
    }

    private fun needs(net: GraphNet): Boolean {
        val shot = shown?.shot ?: return true
        if (shot.look != look || shot.net !== net || abs(view.k / shot.view.k - 1) > 0.001f) return true
        // The names were set for another place, and may stand across the edge now.
        if (!moves && (shot.scale < fine(shot.area) || shot.still != GraphBox(0f, 0f, width, height) || abs(view.x - shot.view.x) > 0.5f || abs(view.y - shot.view.y) > 0.5f)) return true
        val by = view.k / shot.view.k
        val left = (shot.area.left - shot.view.x) * by + view.x
        val top = (shot.area.top - shot.view.y) * by + view.y
        val seen = GraphBox(left, top, left + shot.area.width * by, top + shot.area.height * by)
        // On a low field a new picture has less than that around it.
        return pulled < 0 && !seen.inset(min(24f, width * 0.15f), min(24f, height * 0.11f)).contains(GraphBox(0f, 0f, width, height))
    }

    private fun take(picture: GraphPicture) {
        val old = shown
        // A page that is only pulled doesn't fade.
        if (old == null || old.shot.look != picture.shot.look) {
            fading?.cancel()
            before = old
            fade = 0f
            fading = scope.launch { animate(0f, 1f, animationSpec = tween(180, easing = LinearEasing)) { part, _ -> fade = part }; before = null }
        }
        shown = picture
        spare = used
        used = old?.bitmap?.takeIf { old !== before }
        if (!moves) { spare = null; used = null }
        name(picture)
        sync()
    }

    private fun name(picture: GraphPicture) {
        val there = names.associateBy { it.id }
        val next = picture.tags.map { tag -> Name(picture.shot.net.ids[tag.node], tag) }.distinctBy { it.id }
        for (name in next) name.alpha = there[name.id]?.alpha ?: 0f
        val new = next.filter { it.alpha < 1f }
        val stays = next.mapTo(HashSet()) { it.id }
        val old = names.filter { it.id !in stays }
        names = next
        if (new.isEmpty() && old.isEmpty()) return
        leaving = leaving.filter { it.id !in stays } + old
        scope.launch {
            val from = new.map { it.alpha }
            val left = old.map { it.alpha }
            animate(0f, 1f, animationSpec = tween(120, easing = LinearEasing)) { part, _ ->
                new.forEachIndexed { at, name -> name.alpha = from[at] + (1 - from[at]) * part }
                old.forEachIndexed { at, name -> name.alpha = left[at] * (1 - part) }
            }
            if (old.isNotEmpty()) leaving = leaving.filter { it !in old }
        }
    }

    private fun box(name: Name, net: GraphNet, view: GraphView = this.view): GraphBox {
        val tag = name.tag
        // On whole pixels, or the letters blur.
        val left = ((view.placeX(net.x[tag.node]) + tag.dx - tag.width / 2) * density).roundToInt() / density
        val top = ((view.placeY(net.y[tag.node]) + tag.dy - tag.height / 2) * density).roundToInt() / density
        return GraphBox(left, top, left + tag.width, top + tag.height)
    }

    fun draw(into: DrawScope) = with(into) {
        val now = shown ?: return@with
        before?.let { put(it, 1f) }
        put(now, if (before == null) 1f else fade)
        val ink = ink ?: return@with
        val net = now.shot.net
        // Names of an older net have no place in this one.
        for (name in leaving) if (net.ids.getOrNull(name.tag.node) == name.id) letter(name, net, ink)
        for (name in names) letter(name, net, ink)
    }

    private fun DrawScope.put(picture: GraphPicture, alpha: Float) {
        val shot = picture.shot
        val by = view.k / shot.view.k
        val each = by * density / shot.scale
        translate(((shot.area.left - shot.view.x) * by + view.x) * density, ((shot.area.top - shot.view.y) * by + view.y) * density) {
            scale(each, each, Offset.Zero) { drawImage(picture.image, alpha = alpha) }
        }
    }

    private fun DrawScope.letter(name: Name, net: GraphNet, ink: GraphInk) {
        val at = box(name, net)
        if (at.right < 0 || at.left > width || at.bottom < 0 || at.top > height) return
        val paint = if (name.tag.strong) strong else plain
        drawRoundRect(Color(ink.ground), Offset(at.left, at.top) * density, Size(at.width, at.height) * density, CornerRadius(5 * density), alpha = 0.88f * name.alpha)
        paint.color = ink.ink
        paint.alpha = ((if (name.tag.strong) 255 else 204) * name.alpha).roundToInt()
        drawIntoCanvas { it.nativeCanvas.drawText(name.tag.text, at.midX * density, at.midY * density - (paint.ascent() + paint.descent()) / 2, paint) }
    }

    private companion object { val Slows = Easing { part -> 1 - (1 - part) * (1 - part) * (1 - part) } }
}

/** One finger pushes, two bring closer, a tap chooses. Held, a page shows its menu; held and moved, it goes along. */
internal suspend fun PointerInputScope.graphFinger(field: GraphField) = awaitEachGesture { follow(field) }

private suspend fun AwaitPointerEventScope.follow(field: GraphField) {
    val first = awaitFirstDown(requireUnconsumed = false)
    val start = first.position
    val stops = field.touch()
    val speed = VelocityTracker()
    speed.addPosition(first.uptimeMillis, start)
    var ended = false
    var time = first.uptimeMillis
    var waits = true
    var lifted = false
    var pulls = false
    var moved = false
    var count = 1
    var most = 1
    var middle = start
    var way = Offset.Zero
    var stretch = 1f
    try {
        while (true) {
            val left = first.uptimeMillis + viewConfiguration.longPressTimeoutMillis - time
            val event = if (waits) withTimeoutOrNull(max(1L, left)) { awaitPointerEvent() } else awaitPointerEvent()
            if (event == null) { waits = false; way = Offset.Zero; lifted = field.lift(start); continue }
            time = event.changes.first().uptimeMillis
            val down = event.changes.filter { it.pressed }
            if (down.isEmpty()) {
                ended = true
                val cancelled = event.changes.any { it.isConsumed }
                when {
                    pulls -> field.drop()
                    moved && !cancelled -> { val fast = speed.calculateVelocity(); field.roll(if (count == 1) Offset(fast.x, fast.y) else Offset.Zero) }
                    else -> {
                        val hit = field.hit(start)
                        field.rest()
                        if (cancelled || lifted || moved || stops) return
                        if (most == 1) field.tap(hit, start, time) else if (most == 2) field.zoom(1 / 2.2f, middle)
                    }
                }
                return
            }
            if (down.size != count) { count = down.size; most = max(most, count); speed.resetTracking() }
            speed.addPosition(time, down.first().position)
            if (count > 1 && !lifted) waits = false
            val by = event.calculatePan()
            if (lifted) {
                way += by
                if (!pulls && way.getDistance() > viewConfiguration.touchSlop) { pulls = true; field.pull(way) } else if (pulls) field.pull(by)
            } else {
                val zoom = event.calculateZoom()
                val at = event.calculateCentroid(useCurrent = false)
                if (count > 1 && at.isSpecified) middle = at
                if (!moved) {
                    way += by
                    stretch *= zoom
                    val wide = if (count > 1) abs(1 - stretch) * event.calculateCentroidSize(useCurrent = false) else 0f
                    if (way.getDistance() > viewConfiguration.touchSlop || wide > viewConfiguration.touchSlop) { moved = true; waits = false; field.grab() }
                }
                if (moved && at.isSpecified) field.push(at, by, zoom)
            }
            event.changes.forEach { if (it.positionChanged()) it.consume() }
        }
    } finally {
        // The surface went away under the finger.
        if (!ended) { if (pulls) field.drop() else field.rest() }
    }
}
