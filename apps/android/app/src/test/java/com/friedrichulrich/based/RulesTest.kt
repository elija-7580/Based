// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.Tick
import com.friedrichulrich.based.model.read
import java.io.ByteArrayInputStream
import java.io.File
import java.util.UUID
import kotlinx.serialization.json.Json
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class RulesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun onlyAWholePairingLinkIsTaken() {
        val good = "based://pair?token=bdp_abc&url=https%3A%2F%2Fserver.example%3A8447"
        assertEquals(good, Routes.pairingLink(good))
        for (bad in listOf(
            "https://pair?token=bdp_abc&url=https://a.example", "based://open?token=bdp_abc&url=https://a.example", "based://pair/x?token=bdp_abc&url=https://a.example",
            "based://pair?token=abc&url=https://a.example", "based://pair?token=bdp_&url=https://a.example", "based://pair?token=bdp_abc", "based://pair?token=bdp_abc&url=javascript:alert(1)",
            "based://pair?token=bdp_abc&url=https://user:word@a.example", "based://pair?token=bdp_abc&url=https://a.example&more=1", "based://pair?token=bdp_abc&token=bdp_def", "based://pair", "",
            "based://pair?token=bdp_" + "a".repeat(5000) + "&url=https://a.example",
        )) assertNull(bad.take(80), Routes.pairingLink(bad))
    }

    @Test fun aNameNeverBecomesAWay() {
        assertEquals("passwd", Routes.fileName("../../etc/passwd"))
        assertEquals("x.pdf", Routes.fileName("C:\\Files\\x.pdf"))
        assertEquals("hidden", Routes.fileName("..hidden"))
        assertEquals("File", Routes.fileName("/"))
        assertEquals("File", Routes.fileName(".."))
        assertEquals(120, Routes.fileName("a".repeat(500)).length)
    }

    @Test fun readingStopsAtTheLimit() {
        assertEquals(10, readAtMost(ByteArrayInputStream(ByteArray(10)), 10).size)
        assertThrows(Exception::class.java) { readAtMost(ByteArrayInputStream(ByteArray(11)), 10) }
    }

    private fun capture(at: Long) = Capture(UUID.randomUUID().toString(), at, "share", "text/plain", "Note.txt")

    @Test fun whatWasSharedWaitsUntilItIsDone() {
        val queue = CaptureQueue(File(folder.root, "captures"))
        val late = capture(2); val early = capture(1)
        queue.Batch().use { it.append(late, byteArrayOf(2)); it.append(early, byteArrayOf(1)); assertEquals(0, queue.pending().size); it.commit() }
        assertEquals(listOf(early, late), queue.pending())
        assertArrayEquals(byteArrayOf(2), queue.read(late.id))
        queue.done(early.id)
        assertEquals(listOf(late), CaptureQueue(File(folder.root, "captures")).pending())
        queue.done(late.id)
        assertEquals(0, File(folder.root, "captures").list()!!.size)
    }

    @Test fun aBatchThatBreaksLeavesNothing() {
        val queue = CaptureQueue(File(folder.root, "captures"))
        assertThrows(CaptureQueue.TooLarge::class.java) { queue.Batch().use { it.append(capture(1), byteArrayOf(1)); it.append(capture(2), ByteArray(CaptureQueue.MAX + 1)); it.commit() } }
        assertEquals(0, File(folder.root, "captures").list()!!.size)
        assertThrows(IllegalArgumentException::class.java) { queue.read("../x") }
    }

    @Test fun theWorkspaceMaySendMoreThanTheAppKnows() {
        assertEquals(Tick(3, "Wed"), read<Tick>(Json.parseToJsonElement("""[3,"Wed"]""")))
        assertNotNull(read<BarsState>(Json.parseToJsonElement("""{"tabs":[{"id":"home","label":"Home","symbol":"house","later":true}],"tab":"home","title":"Home","showsTitle":true,"actions":[],"covered":false,"look":"system","new":{}}""")))
        assertNull(read<Tick>(Json.parseToJsonElement("""{"day":3}""")))
    }
}
