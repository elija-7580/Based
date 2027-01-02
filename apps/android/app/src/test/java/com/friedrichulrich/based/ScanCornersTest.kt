// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** The corners of a page that are set by hand. */
class ScanCornersTest {
    private val full = ScanCorners.Full
    private fun corners(vararg at: Pair<Float, Float>) = ScanCorners(at.map { ScanSpot(it.first, it.second) })

    @Test fun oneCornerMovesAndTheOthersStay() {
        val next = full.move(0, 0.1f, 0.2f)
        assertEquals(listOf(ScanSpot(0.1f, 0.2f)) + full.at.drop(1), next.at)
        assertEquals(ScanSpot(0f, 0f), full.at[0])
    }

    @Test fun aCornerStaysInThePicture() {
        assertEquals(full, full.move(1, 3f, -2f))
        assertEquals(ScanSpot(1f, 0.9f), full.move(2, 7f, 0.9f).at[2])
    }

    @Test fun whatWouldBeNoPageIsNotTaken() {
        // Over the opposite side, onto the line between its neighbours, and almost there.
        assertSame(full, full.move(0, 0.9f, 0.9f)); assertSame(full, full.move(0, 0.5f, 0.5f)); assertSame(full, full.move(0, 0.495f, 0.495f))
        assertEquals(ScanSpot(0.4f, 0.4f), full.move(0, 0.4f, 0.4f).at[0])
        // Onto another corner.
        assertSame(full, full.move(0, 1f, 0f))
    }

    @Test fun whatIsNoPlaceIsNotTaken() {
        assertSame(full, full.move(0, Float.NaN, 0.1f)); assertSame(full, full.move(0, 0.1f, Float.POSITIVE_INFINITY))
        assertSame(full, full.move(4, 0.1f, 0.1f)); assertSame(full, full.move(-1, 0.1f, 0.1f))
    }

    @Test fun theFingerTakesTheClosestCorner() {
        assertEquals(listOf(0, 1, 2, 3), listOf(10f to 10f, 90f to 10f, 90f to 190f, 10f to 190f).map { (x, y) -> full.nearest(x, y, 100f, 200f) })
        // Counted in the picture as it is shown, not in shares of its sides.
        assertEquals(1, full.nearest(60f, 90f, 100f, 200f))
    }

    @Test fun theCornersAreKnownInPoints() {
        assertArrayEquals(floatArrayOf(0f, 0f, 100f, 0f, 100f, 200f, 0f, 200f), full.points(100, 200), 0f)
    }

    @Test fun thePageHasItsLongerSides() {
        assertEquals(1200 to 1600, full.size(1200, 1600))
        assertEquals(600 to 1600, corners(0.25f to 0f, 0.75f to 0f, 0.75f to 1f, 0.25f to 1f).size(1200, 1600))
        assertEquals(1200 to 1628, corners(0.25f to 0f, 0.75f to 0f, 1f to 1f, 0f to 1f).size(1200, 1600))
        // Never more than goes into the PDF.
        assertEquals(ScanPdf.fit(6000, 8000), full.size(6000, 8000))
    }

    @Test fun theWholePictureKeepsItsSidesInProportion() {
        assertEquals(1600 to 1200, ScanWhole.fit(1600, 1200)); assertEquals(3200 to 2400, ScanWhole.fit(6400, 4800)); assertEquals(2400 to 3200, ScanWhole.fit(4800, 6400))
    }
}
