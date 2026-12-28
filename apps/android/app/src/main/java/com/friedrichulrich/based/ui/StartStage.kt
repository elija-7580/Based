// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.StartModel
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Which table lay here last, so that the first frame of the app shows it again. */
object StartMemory {
    private fun kept(context: Context) = context.getSharedPreferences("start", Context.MODE_PRIVATE)
    /** The table of the open step. Null when the first start is not on the screen. */
    fun keep(context: Context, tone: String?) { kept(context).edit().apply { if (tone == null) remove("tone") else putString("tone", tone) }.apply() }

    /** The web view keeps its files here. Without them the workspace was never opened on this phone, and the first question comes. */
    fun launch(context: Context): Launch? {
        if (context.resources.configuration.smallestScreenWidthDp < 600) {
            kept(context).getString("tone", null)?.let { return Launch(it, null) }
            if (!File(context.dataDir, "app_webview").exists()) return Launch("sun", "run")
        }
        return null
    }
    class Launch(val tone: String, val figure: String?)
}

/** The steps lie one above the other, and one slides over the next like the screens of a place. */
@Stable
private class Stage(val store: Store, val scope: CoroutineScope) {
    class Slide(val from: String, val to: String, val by: Int)

    var at by mutableStateOf<String?>(null); private set
    var slide by mutableStateOf<Slide?>(null); private set
    /** How far the slide is: 0 shows the old step, 1 the next one. */
    val travel = Animatable(0f)
    /** The steps as they were told last. It says which way one slides. */
    private var order: List<String> = emptyList()
    /** The step the finger has left already, until the workspace has followed. */
    private var ahead: String? = null
    /** Counts these ways, so the end of an older wait doesn't end a newer one. */
    private var trips = 0
    private var pulling = false
    /** The finger is gone, the steps are on their way to where they stay. */
    private var landing = false
    private var way = 0f
    private var moving: Job? = null

    fun show(model: StartModel) {
        val ids = model.steps.map { it.id }
        // A finger that is just pulling decides first.
        // Still the step the finger came from: that was said before the workspace heard of it. Busy it won't follow, and any other
        // step is its answer.
        if (ahead == null || model.at != ahead || store.startSteps[model.at]?.busy == true) { ahead = null; if (!pulling) go(model.at, ids) }
        order = ids
        if (slide == null) forget()
    }

    /** Nothing moves, and the workspace is where we are. */
    val rests: Boolean get() = slide == null && !pulling && ahead == null

    /** The step beside the open one, while one may go there: the workspace is at the open one too, and it isn't busy. */
    fun beside(by: Int): String? {
        val step = at?.takeIf { store.start?.at == it }?.let { store.startSteps[it] }?.takeIf { it.busy != true } ?: return null
        return if (by < 0) step.back else step.next
    }

    /** What is told no longer and seen no longer goes. While the start is fading, all of it is still needed. */
    private fun forget() {
        val told = store.start?.steps?.map { it.id } ?: return
        store.startSteps.keys.filter { it != at && it !in told }.forEach { store.startSteps.remove(it) }
    }

    private fun go(next: String, ids: List<String>) {
        val old = at
        if (next == old) return
        moving?.cancel()
        at = next
        slide = if (old == null) null else Slide(old, next, StartModel.way(old, next, ids, order))
        if (old != null) moving = scope.launch { travel.snapTo(0f); travel.animateTo(1f, tween(380)); slide = null; forget() }
    }

    /** To where the workspace is, in case it went on while the finger was busy. */
    private fun follow() { store.start?.let { model -> go(model.at, model.steps.map { it.id }) } }

    fun clear() { moving?.cancel(); at = null; slide = null; ahead = null; pulling = false; landing = false }
    /** Something else came over a finger that was pulling. The workspace may have gone on under it. */
    fun drop() { if (pulling && !landing) { pulling = false; slide = null; follow() } }

    // The finger

    fun pull(by: Float, width: Float) {
        if (landing) return
        if (!pulling) {
            val from = at ?: return
            if (!rests || by == 0f) return
            val to = beside(if (by > 0) -1 else 1)?.takeIf { it in store.startSteps } ?: return
            pulling = true
            way = 0f
            slide = Slide(from, to, if (by > 0) -1 else 1)
        }
        val now = slide ?: return
        way += by
        val part = (way * -now.by / width).coerceIn(0f, 1f)
        scope.launch { travel.snapTo(part) }
    }

    /** Let go. `speed` in dp a second. */
    fun release(speed: Float, goes: () -> Unit) {
        val now = slide
        if (!pulling || landing || now == null) return
        landing = true
        val part = travel.value
        // Meanwhile the workspace may have gone on, or be busy with this step.
        val on = StartModel.goes(part, speed * -now.by) && beside(now.by) == now.to
        if (on) goes()
        moving = scope.launch {
            travel.animateTo(if (on) 1f else 0f, tween((380 * if (on) 1 - part else part).toInt().coerceAtLeast(150)))
            pulling = false
            landing = false
            // While the step slid home the workspace may have gone on, to this very step or another, or become busy.
            val goes = on && beside(now.by) == now.to
            if (goes || on && store.start?.at == now.to) at = now.to
            slide = null
            if (!goes) { follow(); if (slide == null) forget(); return@launch }
            ahead = now.from
            val trip = ++trips
            store.act(Part.start, "go", now.to, seat = now.from)
            // The workspace may have stayed. Then its step comes back.
            scope.launch { delay(800); if (ahead != null && trips == trip) { ahead = null; follow() } }
        }
    }
}

/** The first start, above the bars and the workspace, because the first question comes before there are any. */
@Composable
fun StartLayer(shell: Shell) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val stage = remember { Stage(store, scope) }
    val model = store.start
    val manager = LocalFocusManager.current
    val look = remember { Animatable(0f) }
    LaunchedEffect(model) { if (model != null) { if (stage.at != null && stage.at != model.at) manager.clearFocus(); stage.show(model) } }
    LaunchedEffect(model == null) {
        if (model != null) { look.animateTo(1f, tween(200)); return@LaunchedEffect }
        // What lies below is being drawn for the first time. A moment later it stands there complete.
        delay(250)
        look.animateTo(0f, tween(250))
        stage.clear()
        store.forgetStart()
    }
    val tone = model?.open?.tone
    val begins = shell.ready && model == null && shell.bars != null
    LaunchedEffect(tone, begins) { if (tone != null || begins) StartMemory.keep(shell.context, tone) }
    // The table goes when something else has covered it: the first step, a place with its bars, or the workspace itself.
    LaunchedEffect(shell.ready, model != null || shell.bars != null) { if (shell.ready) { delay(if (model != null) 250 else if (shell.bars != null) 0 else 3000); shell.launch = null } }
    shell.launch?.let { if (shell.failed == null && shell.bars == null) StartLaunch(it) }

    val open = stage.at?.let { store.startSteps[it] } ?: return
    BackHandler(model != null && shell.scanning) { shell.scan(false) }
    val aside = shell.bars?.covered == true || shell.scanning
    LaunchedEffect(aside) { if (aside) stage.drop() }
    if (aside) return
    BackHandler(model != null && (open.back != null || open.busy == true)) {
        if (stage.rests) stage.beside(-1)?.let { shell.haptics.play(Haptics.Kind.Soft); manager.clearFocus(); store.act(Part.start, "go", it, seat = open.id) }
    }
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxSize().graphicsLayer { alpha = look.value }.clipToBounds().semantics { testTag = "start" }
        // Nothing below hears of a finger here, and once the start is going nothing in it either.
        .pointerInput(model == null) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { if (model == null) it.consume() } } }) {
        val width = with(density) { maxWidth.toPx() }.coerceAtLeast(1f)
        val room = StartRoom(maxWidth, maxHeight, WindowInsets.statusBars.asPaddingValues().calculateTopPadding(), WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(), WindowInsets.ime.asPaddingValues().calculateBottomPadding())
        val slide = stage.slide
        // In the tour, where nothing else moves sideways, the finger leads back and on from anywhere.
        Box(Modifier.fillMaxSize().draggable(rememberDraggableState { stage.pull(it, width) }, Orientation.Horizontal, model != null && open.place != null && open.busy != true,
            onDragStopped = { speed -> stage.release(speed / density.density) { shell.haptics.play(Haptics.Kind.Soft); manager.clearFocus() } })) {
            for (id in if (slide != null) listOf(slide.from, slide.to) else listOf(open.id)) key(id) {
                // The step further on always lies above. The one below moves a little.
                val above = slide == null || (id == slide.to) == (slide.by > 0)
                Box(Modifier.zIndex(if (above) 1f else 0f).fillMaxSize().graphicsLayer {
                    if (slide == null) return@graphicsLayer
                    val part = if (slide.by > 0) stage.travel.value else 1 - stage.travel.value
                    translationX = size.width * if (above) 1 - part else -0.3f * part
                }) { store.startSteps[id]?.let {
                    // One that is only pulled in from the side takes no keyboard and says nothing.
                    val here = id == stage.at
                    Box(if (here) Modifier else Modifier.clearAndSetSemantics {}) { StartScreen(shell, it, room, here) }
                } }
            }
        }
    }
}

/** From the first frame of a new phone until the first question can be read: its table and its figure, nothing else. */
@Composable
private fun StartLaunch(launch: StartMemory.Launch) = BasedTheme(false) {
    var long by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(2500); long = true }
    BoxWithConstraints(Modifier.fillMaxSize().background(palette.desk(launch.tone))) {
        val room = StartRoom(maxWidth, maxHeight, 0.dp, 0.dp, 0.dp)
        launch.figure?.let { StartFigure(it, runnerUnit(room), Modifier.align(Alignment.BottomEnd).padding(end = StartRoom.Side), room.inside) }
        // On a slow phone it says what it is doing.
        if (long) Column(Modifier.align(Alignment.Center), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) { Ring(); Words("Opening Based…", color = palette.ink) }
    }
}
