// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.Told
import com.friedrichulrich.based.model.leftOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the hand types while the workspace has not answered yet. */
class TypedTest {
    @Test fun anAddressThatIsTakenLeavesTheNextOneAlone() {
        assertEquals("", leftOf("a@x.de", "a@x.de"))
        assertEquals("", leftOf("a@x.de, ", "a@x.de"))
        assertEquals("b@y", leftOf("a@x.de,b@y", "a@x.de"))
        assertEquals("b@y", leftOf(" a@x.de; b@y", "a@x.de"))
        assertEquals("Lee", leftOf("Ann Lee", "Ann"))
        // A suggestion is taken for all that was typed, a space in front of it too.
        assertEquals("", leftOf(" ann", " ann"))
        assertEquals("b@y", leftOf(" ann, b@y", " ann"))
    }

    @Test fun whoGoesOnWritingTheSameAddressKeepsIt() {
        assertEquals("a@x.dev", leftOf("a@x.dev", "a@x.de"))
        assertEquals("a@x.d", leftOf("a@x.d", "a@x.de"))
        assertEquals("c@z.de", leftOf("c@z.de", "a@x.de"))
        assertEquals("", leftOf("", "a@x.de"))
    }

    @Test fun lateEchoesDoNotOverwriteWhatWasTypedSince() {
        val told = Told()
        listOf("A", "AB", "A", "AC").forEach(told::add)
        assertFalse(told.isNews("A", "AC"))
        assertFalse(told.isNews("AB", "AC"))
        assertFalse(told.isNews("A", "AC"))
        assertFalse(told.isNews("AC", "AC"))
        // Nothing is open any more: now the same value is the workspace's own.
        assertTrue(told.isNews("AB", "AC"))
    }

    @Test fun whatTheWorkspacePutsInIsShown() {
        val told = Told()
        assertFalse(told.isNews("", ""))
        told.add("based:pair")
        assertTrue(told.isNews("https://home.example", "based:pair"))
        assertFalse(told.isNews("https://home.example", "https://home.example"))
    }
}
