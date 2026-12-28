// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.DictatedText
import org.junit.Assert.assertEquals
import org.junit.Test

class DictatedTextTest {
    @Test fun wordsStandWhereTheHandWas() {
        val said = DictatedText("Call Anna today", 9)
        listOf("and", "and her", "and her brother").forEach(said::hear)
        assertEquals("Call Anna and her brother today", said.text)
        assertEquals("Call Anna and her brother".length, said.hand)
        said.keep()
        said.hear("Wait")
        assertEquals("Call Anna and her brother Wait today", said.text)
    }

    @Test fun nothingIsLostWhenItBeginsAnewAfterAPause() {
        val said = DictatedText("")
        listOf("one two three four", "Then", "Then five").forEach(said::hear)
        assertEquals("one two three four Then five", said.text)
    }

    @Test fun withoutAWordNothingChanges() {
        val said = DictatedText("Kept", 0)
        said.hear("  ")
        said.keep()
        assertEquals("Kept", said.text)
        assertEquals(0, said.hand)
    }

    @Test fun aSignOfTwoHalvesStaysWhole() {
        val said = DictatedText("👋", 1)
        said.hear("Hi")
        assertEquals("👋 Hi", said.text)
    }
}
