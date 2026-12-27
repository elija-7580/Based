// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.Reader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DraftsTest {
    private fun list(more: String) = Reader.decodeFromString<ListModel>("""{"page":"tasks","title":"Tasks","views":[],"tools":[],"sections":[{"id":"a","title":"A","rows":[]}]$more}""")

    @Test fun aRowOnlyGoesWhereItsGroupStillIs() {
        val open = list(""","create":{"label":"New task","rev":1}""")
        assertTrue(open.takes("a"))
        assertTrue(open.takes(null))
        // The group went while somebody wrote in it.
        assertFalse(open.takes("b"))
        // Locked in the meantime.
        assertFalse(list("").takes("a"))
        assertFalse(list("").takes(null))
        // On a board with lanes a cell is the group.
        val lanes = list(""","create":{"label":"New task","rev":1},"lanes":[{"id":"l","title":"L","count":0,"open":true,"sections":[{"id":"l/a","title":"A","rows":[]}]}]""")
        assertTrue(lanes.takes("l/a"))
        assertFalse(lanes.takes("l/b"))
    }

    @Test fun onlyWhatWasChangedIsKept() {
        val doc = PageDoc("p")
        doc.keep("field", "120", "100")
        assertEquals("120", doc.drafts["field"])
        doc.keep("field", "100", "100")
        doc.keep("comment", "  ")
        assertTrue(doc.drafts.isEmpty())
    }
}
