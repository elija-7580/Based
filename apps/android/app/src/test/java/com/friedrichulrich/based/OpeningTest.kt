// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.Reader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A photo, a scan or a spoken word may only reach the opening of a form it was meant for. */
class OpeningTest {
    private val store = Store(CoroutineScope(Job()), Haptics(null)) { _, _, _ -> }

    /** The number of the opening after the workspace has sent this form. */
    private fun opened(id: String, title: String = "Note"): Int {
        assertTrue(store.take("form", Reader.parseToJsonElement("""{"id":"$id","title":"$title","sections":[]}""")))
        return store.formTurn
    }
    private fun closed() = assertTrue(store.take("form", null))

    @Test fun theSameNoteOpenedAgainIsANewOne() {
        val first = opened("quick-note")
        closed()
        assertNotEquals(first, opened("quick-note"))
    }

    @Test fun aNoteThatIsOnlyDrawnAgainStaysTheSame() {
        val first = opened("quick-note")
        assertEquals(first, opened("quick-note", "New note"))
        // What can't be read changes nothing, and the note stands there as before.
        assertFalse(store.take("form", Reader.parseToJsonElement("""{"id":1}""")))
        assertEquals(first, store.formTurn)
    }

    @Test fun anotherFormIsAnotherOpening() {
        val note = opened("quick-note")
        val handover = opened("quick-note-handover")
        assertNotEquals(note, handover)
        assertNotEquals(note, opened("quick-note"))
    }

    /** With a session behind its name, a note is the same one for as long as that lasts, and no longer. */
    @Test fun aNoteIsBoundToItsSession() {
        val first = opened("quick-note:a")
        assertEquals(first, opened("quick-note:a", "New note"))
        val second = opened("quick-note:b")
        assertNotEquals(first, second)
        val handover = opened("quick-note-handover:b")
        assertNotEquals(second, handover)
        // Back in the note: what was on its way before doesn't count there any more.
        assertNotEquals(second, opened("quick-note:b"))
    }

    @Test fun aDialogStaysItselfOnItsNextPageAndUnderACover() {
        val first = opened("m12")
        assertEquals(first, opened("m12:1"))
        closed()
        assertEquals(first, opened("m12"))
        assertNotEquals(first, opened("m13"))
    }

    @Test fun afterANewStartOfTheWorkspaceNothingIsOpen() {
        val first = opened("m12")
        store.reset()
        assertNotEquals(first, opened("m12"))
    }
}
