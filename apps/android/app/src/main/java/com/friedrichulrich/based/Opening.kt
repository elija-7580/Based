// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.ui.seatOf
import kotlin.random.Random

/** Which opening of a form this is. The note has the same id each time, so its id alone doesn't say whether a photo, a scan or a
 *  word still on its way belongs to the note that stands there now or to the one before it. */
@Stable
class Opening {
    /** Begins anywhere. After a restart Android hands over what the camera brought for an earlier opening, and that must not fit a new one. */
    var turn by mutableIntStateOf(Random.nextInt())
        private set
    private var seat = ""

    /** What stands there now. With `null` a form with a name of its own is over; a dialog like "m12" may only be covered and comes back. */
    fun see(id: String?) {
        val next = if (id != null) seatOf(id) else seat.takeIf { it == seatOf("$it:1") }.orEmpty()
        if (next == seat) return
        seat = next
        if (next.isNotEmpty()) turn++
    }

    fun forget() { seat = "" }
}
