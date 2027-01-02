// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.animation.ValueAnimator
import android.content.Context
import android.widget.Toast
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.Confirm
import com.friedrichulrich.based.model.MenuItem
import com.friedrichulrich.based.ui.StartMemory
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** A gesture belongs to the screen on which it began, even if a different tab, sheet or workspace
 *  has the same page. A badge, a new title or a change of theme need not interrupt it. */
internal fun BarsState.stillHere(now: BarsState?): Boolean =
    now != null && room == now.room && tab == now.tab && screen == now.screen && root == now.root &&
        back == now.back && covered == now.covered && plain == now.plain && picks == now.picks &&
        settles != true && now.settles != true

internal fun BarsState.canTurn(screenShown: String?) =
    gives && root == true && plain != true && settles != true && swipes != false && picks != true && screen == screenShown && screen != "search"

internal fun BarsState.beside(way: Int): String? {
    val at = tabs.indexOfFirst { it.id == tab }
    return if (at < 0 || way != -1 && way != 1) null else tabs.getOrNull(at + way)?.id
}

/** The shell runs outside the composition, so its clock does not inherit Compose's motion scale. */
internal suspend fun Animatable<Float, AnimationVector1D>.finishAt(to: Float, milliseconds: Int, animate: Boolean = ValueAnimator.areAnimatorsEnabled()) {
    if (animate) animateTo(to, tween(milliseconds)) else snapTo(to)
}

/**
 * Which screen is seen, what the bars say, and what lies above. The workspace decides where it goes, this only follows
 * (NativeBars.swift and ScreenStage.swift do the same on the iPhone).
 */
@Stable
class Shell(val context: Context, val scope: CoroutineScope, val haptics: Haptics, private val bridge: Bridge, lend: (id: String, file: File?) -> Unit) {
    /** A menu or a question the workspace asked the app to show. */
    class MenuAsk(val items: List<MenuItem>, val at: BarsState.Rect, val done: (Int) -> Unit)
    class ConfirmAsk(val ask: Confirm, val done: (Boolean) -> Unit)
    /** Two screens on their way past each other. `step`: 1 deeper, -1 back. `whole`: places side by side move the whole way. */
    class Slide(val from: String, val to: String, val step: Int, val whole: Boolean)

    val store = Store(scope, haptics, DraftFiles.of(context)) { target, values, done -> bridge.call(target, "", values, done) }
    /** Photos just taken, until they are in the form they were taken for. */
    val shots = Shots(File(context.cacheDir, "shots"))
    /** Reads the text of scanned pages, on the phone. */
    val reader = ScanReader(lend) { at, done -> bridge.call("read", "", listOf(at), done) }

    var bars by mutableStateOf<BarsState?>(null); private set
    /** The window is as wide as a tablet: the workspace shows everything itself, and nothing of ours may lie behind it. */
    var wide by mutableStateOf(false)
    /** The first page has been drawn. */
    var ready by mutableStateOf(false)
    var failed by mutableStateOf<String?>(null)
    /** A tab just tapped. Until the workspace has gone there, an older state must not lead back. */
    var heading by mutableStateOf<String?>(null); private set
    /** The screen drawn last. It stays while the workspace shows a page of its own above. */
    var screen by mutableStateOf<String?>(null); private set
    var slide by mutableStateOf<Slide?>(null); private set
    val travel = Animatable(1f)
    /** True once the large title has gone under the bar. */
    var scrolled by mutableStateOf(false)
    /** Grows when the open screen shall go to its top. */
    var tops by mutableIntStateOf(0); private set
    /** What stands in the search field. */
    var searched by mutableStateOf("")
    var menu by mutableStateOf<MenuAsk?>(null)
    var confirm by mutableStateOf<ConfirmAsk?>(null)
    /** The table a new phone shows until the first question can be read. */
    var launch by mutableStateOf(StartMemory.launch(context))
    /** The first start stands aside: the workspace reads the code of the other device with its own camera, on its own page. */
    var scanning by mutableStateOf(false); private set
    /** The first start lies over the workspace and is seen. */
    val starts: Boolean get() = store.start != null && !scanning && bars?.covered != true
    /** Called when the start came, went or stood aside. */
    var changed: () -> Unit = {}
    /** Dark or light, as chosen in Settings; null leaves it to Android. */
    val look: Boolean? get() = when (bars?.look) { "dark" -> true; "light" -> false; else -> null }

    private var base: String? = null
    /** The screen a list was opened from: it lies below while the finger pulls. */
    private val from = HashMap<String, String>()
    /** The screen each tab began with last: it comes along when the finger pushes sideways. */
    private val firsts = HashMap<String, String>()
    /** The lists seen last, the newest at the end. */
    private val deep = ArrayList<String>()
    /** Screens whose place in the list must be let go, because they are made anew. */
    var forgotten: (String) -> Unit = {}
    private var seat: String? = null
    private var left: Triple<String, String, Long>? = null
    /** The finger has already moved the screens, the workspace only follows. */
    private var pulled = false
    /** Where the finger began to pull. */
    private var held: String? = null
    /** A finger pushes from one tab to the next. */
    var pushes by mutableStateOf(false); private set
    private var moving: Job? = null

    fun send(name: String, vararg values: Any?) { bridge.call("bars", name, values.toList()) }
    fun ask(name: String, vararg values: Any?, done: (JsonElement?) -> Unit) { bridge.call("bars", name, values.toList(), done) }

    fun show(next: BarsState?) {
        val old = bars
        bars = next
        if (next == null) {
            moving?.cancel()
            slide = null; held = null; pushes = false; pulled = false; heading = null
            searched = ""; store.reset()
            return
        }
        haptics.enabled = next.still != true
        if (next.screen != "search" && !next.covered) searched = ""
        next.room?.let { if (old?.room != it) { store.enter(it); shots.only(it) } }
        if (heading == next.tab) heading = null
        next.screen?.let { store.mark(it, next.root == true); if (next.root == true && it != "search") firsts[next.tab] = it }
        val now = System.currentTimeMillis()
        // Between two screens the workspace may have none for a moment, while it reads what the next one shows.
        if (old?.screen != null && next.screen == null) left = Triple(old.screen, old.tab, now)
        val before = old?.screen ?: left?.takeIf { it.second == next.tab && now - it.third < 350 }?.first
        val moves = next.screen != "search" && before != "search"
        val step = when {
            before == null || old?.tab != next.tab || !moves -> 0
            isDeep(next.screen) && next.root != true -> 1
            isDeep(before) -> -1
            else -> 0
        }
        var beside = 0
        if (next.screen != null && next.screen != "search") {
            val a = next.tabs.indexOfFirst { it.id == seat }
            val b = next.tabs.indexOfFirst { it.id == next.tab }
            if (moves && next.root == true && seat != next.tab && a >= 0 && b >= 0) beside = if (b > a) 1 else -1
            seat = next.tab
        }
        go(next.screen, step, beside)
    }

    private fun go(wanted: String?, given: Int, beside: Int) {
        val name = wanted ?: (if (screen == "search") base else null) ?: return
        val old = screen
        if (name == old) return
        // Closing the search uncovers what was there: it keeps the way it came.
        val uncovers = old == "search" && base == name
        // From one list back to the one it was opened from.
        val step = if (given > 0 && old != null && from[old] == name) -1 else given
        // The next conversation takes the place of the last one: back leads to the same list.
        val next = isThread(old) && isThread(name)
        if (next) { val below = from[old]; if (below != null) from[name] = below else from.remove(name) }
        else if (step > 0 && old != null) from[name] = old
        else if (step == 0 && !uncovers) from.remove(name)
        if (name != "search") base = name
        screen = name
        scrolled = false
        moving?.cancel()
        val way = if (beside != 0) beside else step
        if (way != 0 && !next && !pulled && old != null && ValueAnimator.areAnimatorsEnabled()) {
            slide = Slide(old, name, way, beside != 0)
            moving = scope.launch { travel.snapTo(0f); travel.animateTo(1f, tween(340)); slide = null }
        } else slide = null
        pulled = false
        if (isDeep(name)) {
            deep.remove(name); deep.add(name)
            while (deep.size > KEPT) { val gone = deep.removeAt(0); from.remove(gone); store.forget(gone); forgotten(gone) }
        }
    }

    // The first start

    fun scan(on: Boolean) {
        if (on == scanning) return
        scanning = on
        changed()
        bridge.call("scan", "", listOf(on)) { answer ->
            if (!on || !scanning) return@call
            scanning = false
            changed()
            answer.text?.takeIf { it.isNotEmpty() }?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
        }
    }

    /** The page loads anew. */
    fun endStart() { scanning = false; menu = null; confirm = null; store.restart(); store.endStart() }

    // Places

    /** A second tap on the open capsule leads to its top. */
    fun choose(id: String) {
        val now = bars ?: return
        haptics.play(Haptics.Kind.Selection)
        if (id == now.tab && now.screen != null) tops++
        heading = id
        scope.launch { delay(1500); if (heading == id) heading = null }
        send("tab", id)
    }

    fun press(id: String) { haptics.play(Haptics.Kind.Soft); send("press", id) }
    fun goHome() { haptics.play(Haptics.Kind.Soft); send("tab", "home") }

    // The way back of Android

    /** What the gesture would uncover, when Compose draws that one too. */
    val below: String? get() = bars?.takeIf { it.gives && it.settles != true && it.back != null && it.root != true }?.let { from[screen] }

    suspend fun pull(progress: Float) {
        val over = screen ?: return
        val under = below ?: return
        if (held == null) held = over
        if (held != over) return
        if (slide?.let { it.from == over && it.to == under } != true) { moving?.cancel(); slide = Slide(over, under, -1, false) }
        travel.snapTo(progress)
    }

    suspend fun release(start: BarsState, goes: Boolean) {
        val began = held
        held = null
        // Another screen has come under the finger. The way back was not meant for that one.
        if (began != null && began != screen) return
        // The button of Android, and its gesture before version 14, tell nothing on the way: no screen has moved yet.
        val now = slide?.takeIf { it.from == screen && it.step < 0 }
        if (now == null) { if (goes && start.stillHere(bars)) back(); return }
        val under = now.to
        if (!goes) { travel.finishAt(0f, 180); if (slide === now) slide = null; return }
        travel.finishAt(1f, 200)
        // Another screen has come meanwhile: "back" would now be its own.
        if (slide !== now || screen != now.from || !start.stillHere(bars)) { if (slide === now) slide = null; return }
        pulled = true
        back()
        // The workspace may have stayed ("Save or discard?"): the screen comes back.
        scope.launch { delay(800); if (pulled) { pulled = false; if (slide === now && screen != under) slide = null } }
    }

    // Sideways from one tab to the next

    /** Only from the first screen of a tab, and not while something is chosen there. */
    val turns: Boolean get() = bars?.canTurn(screen) == true && !starts

    private fun target(start: BarsState, way: Int): String? =
        if (turns && start.stillHere(bars)) start.beside(way)?.takeIf { it == bars?.beside(way) } else null

    /** `part`: how far the finger has pushed, of the whole width. A tab nobody has opened yet comes only once the finger lets go. */
    suspend fun push(start: BarsState, way: Int, part: Float) {
        val over = screen ?: return
        if (!turns || slide?.whole == false) return
        val next = target(start, way)?.let { firsts[it] }?.takeIf { it != over }
        if (next == null) { if (pushes && slide != null) { slide = null }; return }
        if (slide?.let { it.from == over && it.to == next } != true || !pushes) { moving?.cancel(); pushes = true; slide = Slide(over, next, way, true) }
        travel.snapTo(part.coerceIn(0f, 1f))
    }

    suspend fun drop(start: BarsState, way: Int, goes: Boolean) {
        val now = slide?.takeIf { pushes && it.whole && it.from == screen }
        pushes = false
        val id = if (goes) target(start, way) else null
        if (now == null) { if (id != null) choose(id); return }
        if (id == null || firsts[id] != now.to) { travel.finishAt(0f, 180); if (slide === now) slide = null; return }
        // The capsule goes along at once, the workspace follows when the screen stands.
        heading = id
        travel.finishAt(1f, 200)
        if (slide !== now || screen != now.from || target(start, way) != id) {
            if (slide === now) slide = null
            if (heading == id) heading = null
            return
        }
        pulled = true
        choose(id)
        scope.launch { delay(1500); if (pulled) { pulled = false; if (slide === now && screen != now.to) slide = null } }
    }

    /** The search lies above the screen it was opened from. Its way back closes it, and leads nowhere else. */
    fun back() { if (bars?.screen == "search") store.act(Part.search, "close") else bars?.back?.let { press(it) } }

    companion object {
        private const val KEPT = 6
        private val DEEP = listOf("list:", "page:", "thread:", "chat:", "panel:", "board:")
        fun isDeep(screen: String?) = screen != null && (screen == "calendar" || screen == "graph" || DEEP.any(screen::startsWith))
        fun isThread(screen: String?) = screen?.startsWith("thread:") == true
        fun isBoard(screen: String?) = screen?.startsWith("board:") == true
        fun isChat(screen: String?) = screen?.startsWith("chat:") == true
        /** What this shell can draw. Anything else the workspace shows itself. */
        fun draws(screen: String?) = screen != null && (screen == "home" || screen == "inbox" || screen == "search" || isDeep(screen))
    }
}

/** A menu closes after a choice: only the first of the two answers counts. */
internal fun <T> once(done: (T) -> Unit): (T) -> Unit { var open = true; return { if (open) { open = false; done(it) } } }
