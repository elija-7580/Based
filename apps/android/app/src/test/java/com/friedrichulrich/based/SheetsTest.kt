// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.CalendarModel
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.Wishes
import com.friedrichulrich.based.ui.isWide
import com.friedrichulrich.based.ui.landing
import com.friedrichulrich.based.ui.seatOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetsTest {
    @Test fun anEventMovesByQuartersFromWhereItWas() {
        // Only pushed to another day: 10:07 stays 10:07, also with a finger that trembles.
        assertEquals(607, landing(607, 607)); assertEquals(607, landing(612, 607)); assertEquals(622, landing(616, 607))
        // A new one stands on the quarter.
        assertEquals(600, landing(607, null)); assertEquals(615, landing(608, null))
        // At the edges as well: 10:07 ends at 00:07 and at 23:52.
        assertEquals(7, landing(-40, 607)); assertEquals(1432, landing(1432, 607)); assertEquals(1432, landing(24 * 60, 607))
        assertEquals(0, landing(-40, null)); assertEquals(24 * 60 - 15, landing(24 * 60, null))
    }

    @Test fun theLastDayWishedForCounts() {
        val wishes = Wishes()
        assertEquals(10, wishes.day(10))
        // To the next day and back before the first answer.
        wishes.add(11); wishes.add(10)
        assertEquals(10, wishes.day(10)); wishes.hears(11); assertEquals(10, wishes.day(11)); wishes.hears(10); assertTrue(wishes.none)
        // Two weeks on, one after the other.
        wishes.add(wishes.day(10) + 7); wishes.add(wishes.day(10) + 7); assertEquals(24, wishes.day(10))
        // Chosen elsewhere is newer.
        wishes.hears(3); assertEquals(3, wishes.day(3))
        // The clock of an earlier wish ends only that one, not a later one for the same day.
        val first = wishes.add(11); wishes.hears(11); wishes.add(11); wishes.drop(first)
        assertEquals(11, wishes.day(3))
    }

    @Test fun whatIsNotLoadedIsNotFree() {
        val model = Reader.decodeFromString<CalendarModel>("""{"title":"","layout":"day","views":[],"tools":[],"day":5,"today":5,"weekStart":1,"columns":3,"zoom":1,"open":480,"days":[],"marks":{},"range":[1,9]}""")
        assertEquals(listOf(false, true, true, false), listOf(0, 1, 8, 9).map(model::knows))
        // An older workspace doesn't say.
        assertTrue(model.copy(range = null).knows(400)); assertFalse(model.copy(range = listOf(5, 5)).knows(5))
    }

    @Test fun aDialogThatStaysIsTheSameOne() {
        assertEquals("m12", seatOf("m12")); assertEquals("m12", seatOf("m12:1")); assertEquals("m12", seatOf("m12:27"))
        // Other forms name what they are about behind the colon.
        assertEquals("event:5", seatOf("event:5")); assertEquals("m12:a", seatOf("m12:a"))
    }

    @Test fun onlyATabletIsWide() {
        // A phone, the same lying down, a small one in a split window; then a folding phone opened, a tablet both ways.
        assertFalse(isWide(412f, 915f)); assertFalse(isWide(915f, 412f)); assertFalse(isWide(640f, 1000f))
        assertTrue(isWide(838f, 914f)); assertTrue(isWide(1280f, 800f)); assertTrue(isWide(800f, 1280f)); assertTrue(isWide(1000f, 450f))
    }
}
