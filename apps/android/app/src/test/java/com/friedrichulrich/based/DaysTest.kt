// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.ui.firstWeekday
import com.friedrichulrich.based.ui.spokenDay
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The month one chooses a day from and where its week begins (#682). */
class DaysTest {
    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject
    private fun bars(more: String) = read<BarsState>(json("""{"tabs":[],"tab":"home","title":"","showsTitle":false,"actions":[],"covered":false,"look":"light"$more}"""))

    @Test fun aDayToChooseSaysNothingAboutWhatIsLoaded() {
        assertEquals("", spokenDay(0, null))
        assertEquals("", spokenDay(2, null))
        // The calendar still says so: there an empty day could look free.
        assertEquals(", not loaded yet", spokenDay(0, false))
        assertEquals(", nothing planned", spokenDay(0, true))
        assertEquals(", 2 items", spokenDay(2, false))
    }

    @Test fun everyMonthBeginsWhereTheCalendarDoes() {
        assertEquals(6, firstWeekday(bars(""","weekStart":6""")))
        assertEquals(0, firstWeekday(bars(""","weekStart":0""")))
        // An older workspace doesn't say it, and no number may shift the whole month.
        assertEquals(1, firstWeekday(bars("")))
        assertEquals(1, firstWeekday(bars(""","weekStart":9""")))
        assertEquals(1, firstWeekday(null))
    }
}
