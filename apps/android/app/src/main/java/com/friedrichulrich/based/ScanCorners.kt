// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import kotlin.math.hypot
import kotlin.math.roundToInt

/** A place in a picture: 0 is its left or upper edge, 1 the right or lower one. */
data class ScanSpot(val x: Float, val y: Float)

/** Where the corners of the paper are in its picture: clockwise, beginning at the upper left. They are set by hand. */
data class ScanCorners(val at: List<ScanSpot>) {
    /** One corner goes somewhere else. It stays in the picture, and where the four would be no page any more, it stays where it was. */
    fun move(corner: Int, x: Float, y: Float): ScanCorners {
        if (corner !in at.indices || !x.isFinite() || !y.isFinite()) return this
        val spot = ScanSpot(x.coerceIn(0f, 1f), y.coerceIn(0f, 1f))
        val next = ScanCorners(at.mapIndexed { index, one -> if (index == corner) spot else one })
        return if (next.isPage) next else this
    }

    /** Every corner turns the same way and by enough, so no side crosses another one and none is a mere line. */
    private val isPage: Boolean get() = at.size == 4 && at.indices.all { index ->
        val before = at[(index + 3) % 4]
        val here = at[index]
        val after = at[(index + 1) % 4]
        (here.x - before.x) * (after.y - here.y) - (here.y - before.y) * (after.x - here.x) > FLAT
    }

    /** The corner closest to a place in a picture of this size. */
    fun nearest(x: Float, y: Float, width: Float, height: Float): Int = at.indices.minBy { hypot(at[it].x * width - x, at[it].y * height - y) }

    /** In points of the picture, x and y in turn. */
    fun points(width: Int, height: Int): FloatArray = at.flatMap { listOf(it.x * width, it.y * height) }.toFloatArray()

    /** How large the page becomes: of two sides that face each other the longer one, and no more than goes into the PDF. */
    fun size(width: Int, height: Int): Pair<Int, Int> {
        fun side(from: Int, to: Int) = hypot((at[to].x - at[from].x) * width, (at[to].y - at[from].y) * height)
        val wide = maxOf(side(0, 1), side(3, 2)).roundToInt()
        val high = maxOf(side(0, 3), side(1, 2)).roundToInt()
        return ScanPdf.fit(maxOf(1, wide), maxOf(1, high))
    }

    companion object {
        /** Less than this is as good as a line. */
        private const val FLAT = 0.02f
        /** The whole picture. */
        val Full = ScanCorners(listOf(ScanSpot(0f, 0f), ScanSpot(1f, 0f), ScanSpot(1f, 1f), ScanSpot(0f, 1f)))
    }
}
