// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.PlacesModel
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log2
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private var land: List<Ring>? = null

/** The pages of a database on a map. The workspace finds the places, puts pins that lie close together into one and says where to
 *  look (packages/database-ui/src/map/pins.ts). Made anew for every view (`key` in ListScreen.kt), so no map begins where another one stood. The land comes from a file of the app (land.mjs): nothing is asked from any server. */
@Composable
internal fun PlaceMap(shell: Shell, model: PlacesModel, seat: String?, modifier: Modifier = Modifier) {
    val store = shell.store
    val colors = palette
    val density = LocalDensity.current.density
    val scope = rememberCoroutineScope()
    val rings by produceState(land.orEmpty()) { if (value.isEmpty()) value = withContext(Dispatchers.IO) { runCatching { shell.context.assets.open("land.txt").use { readLand(it.readBytes().decodeToString()) } }.getOrDefault(emptyList()) }.also { land = it } }
    var size by remember { mutableStateOf(IntSize.Zero) }
    // Back from a page the map stands where the hand left it.
    var view by rememberSaveable(stateSaver = listSaver({ it?.run { listOf(x, y, zoom) }.orEmpty() }, { if (it.size == 3) MapView(it[0], it[1], it[2]) else null })) { mutableStateOf<MapView?>(null) }
    var seen by rememberSaveable { mutableIntStateOf(-1) }
    /** Where a move that is not of the hand ends, until it is there. */
    var aim by remember { mutableStateOf<MapView?>(null) }
    /** Every move that is not of the hand has a number, so the hand ends it. */
    var turn by remember { mutableIntStateOf(0) }
    var lists by remember { mutableStateOf(false) }
    fun wide() = size.width / density.toDouble()
    fun high() = size.height / density.toDouble()
    fun tell() { view?.region(wide(), high())?.let { store.act(Part.list, "region", it[0], it[1], it[2], it[3], wide(), high(), seat = seat) } }
    suspend fun go(to: MapView) {
        val from = view
        val mine = ++turn
        aim = to
        if (from == null) view = to
        else animate(0f, 1f, animationSpec = tween(300)) { part, _ -> if (turn == mine) view = from.toward(to, part.toDouble()) }
        if (turn == mine) { aim = null; tell() }
    }
    fun near(by: Double, at: Offset?) {
        val now = view ?: return
        val x = at?.let { it.x / density.toDouble() } ?: (wide() / 2)
        val y = at?.let { it.y / density.toDouble() } ?: (high() / 2)
        scope.launch { go(now.moved(0.0, 0.0, by, x, y, wide(), high())) }
    }
    val measured = size != IntSize.Zero
    // A new number takes the map there. In between it belongs to the hand.
    LaunchedEffect(model.fit.rev, measured) {
        if (!measured) return@LaunchedEffect
        val held = view
        if (held != null && seen == model.fit.rev) { view = held.kept(wide(), high()); tell() } else { seen = model.fit.rev; go(MapView.of(model.fit, wide(), high())) }
    }
    var last by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(size) { val now = aim ?: view; if (now != null && last != IntSize.Zero) { turn++; aim = null; view = now.kept(wide(), high()); tell() }; last = size }

    Box(modifier.clipToBounds().background(colors.well).onSizeChanged { size = it }) {
        Canvas(Modifier.fillMaxSize().semantics {
            contentDescription = "Map"; testTag = "map-view"
            customActions = listOf(CustomAccessibilityAction("Zoom in") { near(1.0, null); true }, CustomAccessibilityAction("Zoom out") { near(-1.0, null); true })
        }) {
            val now = view ?: return@Canvas
            val width = this.size.width / density.toDouble()
            val height = this.size.height / density.toDouble()
            // A little more than there is to see, so no edge of a cut stands in the picture.
            val (aside, tall) = (width / 2 + 8) / now.world to (height / 2 + 8) / now.world
            fun x(of: Double) = ((width / 2 + (of - now.x) * now.world) * density).toFloat()
            fun y(of: Double) = (now.top(of, height) * density).toFloat()
            val ground = Path()
            // The world lies beside itself, so one can go on around it. A coast beyond its edge belongs to the next one.
            for (copy in floor(now.x - aside).toInt() - 1..ceil(now.x + aside).toInt()) for (ring in rings) {
                val points = ring.cut(now.x - aside - copy, now.x + aside - copy, now.y - tall, now.y + tall)
                if (points.size < 6) continue
                for (at in points.indices step 2) if (at == 0) ground.moveTo(x(points[0] + copy), y(points[1])) else ground.lineTo(x(points[at] + copy), y(points[at + 1]))
                ground.close()
            }
            drawPath(ground, if (colors.dark) colors.raised else colors.card)
            val step = netStep(now.world)
            var lon = floor(((now.x - aside) * 360 - 180) / step) * step
            while (mapX(lon) <= now.x + aside) { drawLine(colors.line, Offset(x(mapX(lon)), 0f), Offset(x(mapX(lon)), this.size.height)); lon += step }
            var lat = floor(mapLat(minOf(1.0, now.y + tall)) / step) * step
            val upper = mapLat(maxOf(0.0, now.y - tall))
            while (lat <= upper) { if (abs(lat) < 85) drawLine(colors.line, Offset(0f, y(mapY(lat))), Offset(this.size.width, y(mapY(lat)))); lat += step }
            drawPath(ground, colors.quiet.copy(alpha = 0.35f), style = Stroke(1.dp.toPx()))
        }
        // Pins lie inside of the area that hears the hand, so one can also push the map with a finger on a pin.
        Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures(onDoubleTap = { near(1.0, it) }) }.pointerInput(density) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                var moves = false
                var way = Offset.Zero
                var grown = 1f
                do {
                    val event = awaitPointerEvent()
                    val by = event.calculatePan()
                    val zoom = event.calculateZoom()
                    if (!moves) {
                        way += by
                        grown *= zoom
                        if (way.getDistance() > viewConfiguration.touchSlop || abs(grown - 1) > 0.04f) { moves = true; turn++; aim = null }
                    }
                    // The step that makes it a move counts too: a quick push may be only one.
                    if (moves) {
                        val at = event.calculateCentroid(useCurrent = true).takeIf { it != Offset.Unspecified } ?: Offset.Zero
                        view = view?.moved(by.x / density.toDouble(), by.y / density.toDouble(), if (zoom > 0f) log2(zoom.toDouble()) else 0.0, at.x / density.toDouble(), at.y / density.toDouble(), wide(), high())
                    }
                    if (moves) event.changes.forEach { if (it.positionChanged()) it.consume() }
                } while (event.changes.any { it.pressed })
                if (moves) tell()
            }
        }) {
            model.pins.distinctBy { it.id }.forEach { pin ->
                key(pin.id) {
                    PinButton(pin, Modifier.zIndex(if (pin.on == true) 1f else 0f).layout { measurable, limits ->
                        val mark = measurable.measure(limits.copy(minWidth = 0, minHeight = 0))
                        layout(mark.width, mark.height) {
                            val now = view ?: return@layout
                            val left = now.left(mapX(pin.lon), wide()) * density
                            val top = now.top(mapY(pin.lat), high()) * density
                            if (left > -mark.width && left < size.width + mark.width && top > -mark.height && top < size.height + mark.height) mark.place(left.roundToInt() - mark.width / 2, top.roundToInt() - mark.height / 2)
                        }
                    }) { store.haptics.play(if (pin.count == null) Haptics.Kind.Soft else Haptics.Kind.Selection); store.act(Part.list, "pin", pin.id, seat = seat) }
                }
            }
        }
        if (model.placed ?: model.pins.isNotEmpty()) Box(Modifier.align(Alignment.TopEnd).padding(12.dp).floats()) {
            SignButton("arrow.up.left.and.arrow.down.right", "Show all pins", Modifier.size(48.dp).semantics { testTag = "map-all" }) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.list, "all", seat = seat) }
        }
        Box(Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp).padding(bottom = LocalRoom.current.bottom + 12.dp)) {
            val picked = model.picked
            if (picked != null) PickedCard(store, picked, seat)
            else if (model.none.count > 0) Row(Modifier.floats().press { store.haptics.play(Haptics.Kind.Soft); lists = true }.semantics { testTag = "map-placeless" }.heightIn(min = 48.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Words("No location", style = Type.sub.semi())
                Words(model.none.count.toString(), style = Type.sub.semi().digits(), color = colors.quiet)
            }
        }
    }
    if (lists) Choose("No location", { lists = false }) { Placeless(store, model.none, seat) { lists = false } }
}

/** A dot for one page, a number where several lie together. */
@Composable
private fun PinButton(pin: PlacesModel.Pin, modifier: Modifier, act: () -> Unit) {
    val on = pin.on == true
    val hint = if (pin.count != null) "show the pages here" else if (on) "open the page" else "show the page"
    Box(modifier.press(label = hint, act = act).semantics { contentDescription = pin.title; selected = on; testTag = "map-pin" }.sizeIn(48.dp, 48.dp), Alignment.Center) {
        if (pin.count != null) Box(Modifier.sizeIn(32.dp, 32.dp).background(if (on) palette.action else palette.card, CircleShape).border(1.dp, palette.raised, CircleShape).padding(horizontal = 10.dp), Alignment.Center) {
            Words(shortCount(pin.count), style = Type.foot.semi().digits(), color = if (on) Color.White else palette.text, lines = 1)
        } else Box(Modifier.size(if (on) 24.dp else 18.dp).background(palette.card, CircleShape).padding(3.dp).background(if (on) palette.action else palette.text, CircleShape))
    }
}

@Composable
private fun PickedCard(store: Store, picked: PlacesModel.Picked, seat: String?) {
    @Composable fun Tool(sign: String, label: String, on: Boolean = true, act: () -> Unit) = SignButton(sign, label, Modifier.size(48.dp), 20.dp, enabled = on) { store.haptics.play(Haptics.Kind.Selection); act() }
    val ends: @Composable RowScope.() -> Unit = {
        Tool("scope", "Center on map") { store.act(Part.list, "center", seat = seat) }
        Tool("xmark", "Close") { store.act(Part.list, "close", seat = seat) }
    }
    Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().background(palette.card, RoundedCornerShape(20.dp)).padding(8.dp), Arrangement.spacedBy(4.dp)) {
        // Only several pages at one place need a line of their own above the page.
        if (picked.count > 1) Row(verticalAlignment = Alignment.CenterVertically) {
            Tool("chevron.backward", "Previous page here", picked.index > 0) { store.act(Part.list, "turn", -1, seat = seat) }
            Words("${picked.index + 1} / ${picked.count}", Modifier.semantics { contentDescription = "${picked.index + 1} of ${picked.count}" }, Type.sub.digits(), palette.quiet, 1)
            Tool("chevron.forward", "Next page here", picked.index + 1 < picked.count) { store.act(Part.list, "turn", 1, seat = seat) }
            Fill()
            ends()
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (picked.row.lead?.check == true) key(picked.row.id) { Box(Modifier.padding(start = 8.dp)) { CheckButton(store, picked.row.title, picked.row.lead.on == true) { store.act(Part.list, "check", picked.row.id, it, seat = seat) } } }
            Row(Modifier.weight(1f).press { store.tap(Part.list, picked.row, seat) }.semantics { testTag = "map-row" }.heightIn(min = 48.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                RowLine(picked.row, Modifier.weight(1f), 2, picked.row.lead?.check != true)
                SignView("chevron.right", size = 16.dp, color = palette.quiet)
            }
            if (picked.count <= 1) ends()
        }
    }
}

/** The rows the map can't show. Each one opens, and its place can be written down. The sheet goes first: what follows may be a sheet too. */
@Composable
private fun ColumnScope.Placeless(store: Store, rest: PlacesModel.Rest, seat: String?, close: () -> Unit) {
    LazyColumn(Modifier.weight(1f, false), contentPadding = PaddingValues(top = 6.dp, bottom = 20.dp)) {
        items(store.rows(rest.rows).distinctBy { it.id }, { it.id }) { row ->
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                RowLine(row, Modifier.weight(1f).press { close(); store.tap(Part.list, row, seat) }.heightIn(min = 52.dp).padding(vertical = 8.dp), lead = row.lead?.check != true)
                row.actions?.firstOrNull()?.let { action -> TextButton(action.label, Modifier.heightIn(min = 48.dp).semantics { contentDescription = action.label + " to " + row.title }, palette.accent, Type.sub.medium()) { close(); store.run(action, row, Part.list, seat = seat) } }
            }
        }
        if (rest.more == true) item(moreKey(rest.rows.size)) { More(store, Part.list, seat) }
    }
}
