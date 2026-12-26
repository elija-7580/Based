// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.ui.landing
import com.friedrichulrich.based.ui.seatOf
import org.junit.Assert.assertEquals
import org.junit.Test

class SheetsTest {
    @Test fun anEventMovesByQuartersFromWhereItWas() {
        // Only pushed to another day: 10:07 stays 10:07, also with a finger that trembles.
        assertEquals(607, landing(607, 607)); assertEquals(607, landing(612, 607)); assertEquals(622, landing(616, 607))
        // A new one stands on the quarter.
        assertEquals(600, landing(607, null)); assertEquals(615, landing(608, null))
        assertEquals(0, landing(-40, 607)); assertEquals(24 * 60 - 15, landing(24 * 60, 607))
    }

    @Test fun aDialogThatStaysIsTheSameOne() {
        assertEquals("m12", seatOf("m12")); assertEquals("m12", seatOf("m12:1")); assertEquals("m12", seatOf("m12:27"))
        // Other forms name what they are about behind the colon.
        assertEquals("event:5", seatOf("event:5")); assertEquals("m12:a", seatOf("m12:a"))
    }
}
