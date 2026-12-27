// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.friedrichulrich.based.PageDoc
import com.friedrichulrich.based.model.PeerModel
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** Somebody else's caret in the pixels of the field: its line, and what is selected in front of it. */
data class PeerSpot(val peer: PeerModel, val x: Float, val top: Float, val bottom: Float, val chosen: List<Rect>)

/** The stretch of the whole text a peer stands in. `start` until `end` is its block without the break behind it. The workspace may
 *  say a place this text no longer has. */
fun peerRange(peer: PeerModel, start: Int, end: Int): IntRange {
    val from = (start + peer.from.coerceAtLeast(0)).coerceIn(start, end)
    return from..(start + peer.to.coerceAtLeast(0)).coerceIn(from, end)
}

/** Where the name begins, so that it stays inside the screen. */
fun peerLeft(x: Float, name: Int, room: Int, edge: Float): Float = maxOf(edge, minOf(x, room - edge - name))

/** How far up each name moves, so that those in the same place stand above one another. `near`: closer than that they would meet. */
fun peerSteps(spots: List<PeerSpot>, near: Float): List<Int> {
    val steps = ArrayList<Int>()
    for ((at, spot) in spots.withIndex()) {
        val taken = (0 until at).filter { abs(spots[it].x - spot.x) < near && abs(spots[it].top - spot.top) < (spot.bottom - spot.top) / 2 }.map { steps[it] }
        steps += generateSequence(0) { it + 1 }.first { it !in taken }
    }
    return steps
}

/**
 * Where others are writing on this page: a line in ink, a tinted selection, and for three seconds after every move the name
 * (docs/design/elements.md, "Schreibmarken der anderen"). It lies over the text and takes no tap. All of it is live only,
 * nothing is stored.
 */
@Composable
fun BoxScope.PeersLayer(field: PageField, doc: PageDoc) {
    val peers = doc.peers
    LaunchedEffect(field, peers) { field.peersMoved() }
    val spots = field.peers
    if (spots.isEmpty()) return
    val colors = palette
    Canvas(Modifier.matchParentSize()) {
        for (spot in spots) {
            val tone = colors.desk(spot.peer.tone)
            for (area in spot.chosen) drawRoundRect(tone, area.topLeft, area.size, CornerRadius(2.dp.toPx()), alpha = 0.35f)
            drawRoundRect(colors.text, Offset(spot.x - 1.dp.toPx(), spot.top), Size(2.dp.toPx(), spot.bottom - spot.top), CornerRadius(1.dp.toPx()))
        }
    }
    val steps = peerSteps(spots, with(LocalDensity.current) { 160.dp.toPx() })
    spots.forEachIndexed { at, spot -> key(spot.peer.id) { PeerName(spot, steps[at]) } }
}

/** The name, until nothing has moved for three seconds. Longer it would cover the line above. Then a dot says that somebody is here. */
@Composable
private fun BoxScope.PeerName(spot: PeerSpot, step: Int) {
    val peer = spot.peer
    var fresh by remember { mutableStateOf(true) }
    LaunchedEffect(peer.block, peer.from, peer.to) { fresh = true; delay(3000); fresh = false }
    val shown by animateFloatAsState(if (fresh) 1f else 0f, tween(120), label = "peer")
    val tone = palette.desk(peer.tone)
    val density = LocalDensity.current
    val letters = with(density) { minOf(12.sp.toPx(), 20.dp.toPx()).toSp() }
    val dot = with(density) { (4 - 10 * step).dp.toPx() to 6.dp.toPx() }
    // Whoever doesn't see the dot hears whose it is.
    if (shown < 1f) Box(Modifier.offset { IntOffset((spot.x - dot.first).roundToInt(), (spot.top - dot.second).roundToInt()) }.alpha(1 - shown).then(if (shown > 0f) Modifier else Modifier.clearAndSetSemantics { contentDescription = "${peer.name} is here"; testTag = "page-peer" }).size(8.dp).background(tone, CircleShape).border(1.dp, palette.ink, CircleShape))
    if (shown > 0f) Box(Modifier.matchParentSize()) {
        Box(Modifier.layout { measurable, room ->
            val edge = 8.dp.toPx()
            val made = measurable.measure(room.copy(minWidth = 0, minHeight = 0, maxWidth = (room.maxWidth - 2 * edge).roundToInt().coerceAtLeast(0)))
            layout(made.width, made.height) { made.place(peerLeft(spot.x - 1.dp.toPx(), made.width, room.maxWidth, edge).roundToInt(), (spot.top - made.height * (step + 1) + 2.dp.toPx()).roundToInt()) }
        }.alpha(shown).clearAndSetSemantics { contentDescription = "${peer.name} is here"; testTag = "page-peer" }.background(tone, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 1.dp)) {
            Words(peer.name, style = Type.foot.copy(fontSize = letters, lineHeight = letters * 1.35f, fontWeight = FontWeight.SemiBold), color = palette.ink, lines = 1)
        }
    }
}
