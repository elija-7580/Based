// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.ScanCorners
import com.friedrichulrich.based.ScanPage
import com.friedrichulrich.based.ScanSpot
import com.friedrichulrich.based.ScanWhole
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How far a corner goes with one action of a screen reader. */
private const val NUDGE = 0.02f
private val Names = listOf("Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner")

/** The whole picture of a page, with the corners of the paper on it. They are moved by hand, nothing looks for them by itself. The
 *  page is cut out anew with "Done" and then seen in the scan. The whole picture stays, so it can be done again. */
@Composable
internal fun ScanCornerSheet(page: ScanPage, whole: ScanWhole, close: () -> Unit, done: (ScanCorners) -> Unit) {
    val held = remember(page) { mutableStateOf(page.corners) }
    var corners by held
    val picture by produceState<ImageBitmap?>(null, whole.file) { value = withContext(Dispatchers.IO) { runCatching { whole.file.readBytes() }.getOrNull()?.let { small(it, 1600) } } }
    Choose("Adjust corners", close) {
        Words("Drag the corners onto the corners of the page.", Modifier.padding(horizontal = Margin + 4.dp).padding(top = 4.dp), Type.sub, palette.quiet)
        CornerPicture(picture, whole, held, Modifier.weight(1f, false).fillMaxWidth().padding(horizontal = Margin, vertical = 6.dp))
        Column(Modifier.padding(horizontal = Margin).padding(top = 4.dp, bottom = 16.dp)) {
            Buttons {
                SoftButton("Reset", it.semantics { testTag = "corners-reset" }, corners != ScanCorners.Full) { corners = ScanCorners.Full }
                MainButton("Done", it.semantics { testTag = "corners-done" }, picture != null) { done(corners) }
            }
        }
    }
}

/** The picture as large as it fits, with room for a finger around it. A drag takes the corner next to it, so no finger has to cover it. */
@Composable
private fun CornerPicture(picture: ImageBitmap?, whole: ScanWhole, held: MutableState<ScanCorners>, modifier: Modifier) = BoxWithConstraints(modifier, Alignment.Center) {
    var corners by held
    val line = palette.accent
    val by = minOf((maxWidth - Finger) / whole.width, (maxHeight - Finger) / whole.height).coerceAtLeast(0.dp)
    val wide = by * whole.width
    val high = by * whole.height
    Box(Modifier.size(wide + Finger, high + Finger).pointerInput(whole) {
        var corner = 0
        // Where the finger wants it, also where it can't go.
        var at = ScanSpot(0f, 0f)
        val rim = Finger.toPx()
        detectDragGestures(onDragStart = { start ->
            corner = corners.nearest(start.x - rim / 2, start.y - rim / 2, size.width - rim, size.height - rim)
            at = corners.at[corner]
        }) { change, moved ->
            change.consume()
            at = ScanSpot(at.x + moved.x / (size.width - rim), at.y + moved.y / (size.height - rim))
            corners = corners.move(corner, at.x, at.y)
        }
    }) {
        // What is on it has no words. The corners say where they are.
        if (picture == null) Ring(modifier = Modifier.align(Alignment.Center)) else Image(picture, null, Modifier.align(Alignment.Center).size(wide, high))
        Canvas(Modifier.align(Alignment.Center).size(wide, high)) {
            val page = Path().apply {
                corners.at.forEachIndexed { index, spot -> if (index == 0) moveTo(spot.x * size.width, spot.y * size.height) else lineTo(spot.x * size.width, spot.y * size.height) }
                close()
            }
            val rest = Path().apply { fillType = PathFillType.EvenOdd; addRect(Rect(Offset.Zero, size)); addPath(page) }
            drawPath(rest, Color.Black.copy(alpha = 0.45f))
            drawPath(page, line, style = Stroke(2.dp.toPx()))
        }
        corners.at.forEachIndexed { index, spot ->
            Corner(Names[index], spot, Modifier.offset(wide * spot.x, high * spot.y).semantics { testTag = "corner-$index" }) { x, y -> corners = corners.move(index, spot.x + x, spot.y + y) }
        }
    }
}

@Composable
private fun Corner(name: String, spot: ScanSpot, modifier: Modifier, nudge: (Float, Float) -> Unit) = Box(modifier.size(Finger).semantics {
    contentDescription = name
    stateDescription = "${(spot.x * 100).roundToInt()}% from the left, ${(spot.y * 100).roundToInt()}% from the top"
    customActions = listOf(
        CustomAccessibilityAction("Move left") { nudge(-NUDGE, 0f); true },
        CustomAccessibilityAction("Move right") { nudge(NUDGE, 0f); true },
        CustomAccessibilityAction("Move up") { nudge(0f, -NUDGE); true },
        CustomAccessibilityAction("Move down") { nudge(0f, NUDGE); true },
    )
}, Alignment.Center) {
    // Blue with a white edge is seen on paper and on a dark table alike.
    Box(Modifier.size(22.dp).background(palette.action, CircleShape).border(3.dp, Color.White, CircleShape))
}
