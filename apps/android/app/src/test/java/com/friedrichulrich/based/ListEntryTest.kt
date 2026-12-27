// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.ChartModel
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.RowEntry
import com.friedrichulrich.based.ui.TOP
import com.friedrichulrich.based.ui.chartNames
import com.friedrichulrich.based.ui.chartSummary
import com.friedrichulrich.based.ui.endWords
import com.friedrichulrich.based.ui.landing
import com.friedrichulrich.based.ui.shortCount
import com.friedrichulrich.based.ui.sliceAt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The field for a new row, and the small rules of the views. */
class ListEntryTest {
    private val told = ArrayList<List<Any?>>()
    private val answers = ArrayList<(JsonElement?) -> Unit>()
    private val store = Store(CoroutineScope(Job()), Haptics(null)) { _, values, done -> told += values; done?.let(answers::add) }
    private val entry = RowEntry(store, "p")
    private fun list(view: String, vararg groups: String, create: Boolean = true, shut: String = "") {
        val sections = groups.joinToString(",") { """{"id":"$it","title":"$it","rows":[],"open":${it != shut}}""" }
        assertTrue(store.take("list", Reader.parseToJsonElement("""{"page":"p","title":"","views":[],"tools":[],"sections":[$sections],"seat":"p\n$view"${if (create) ""","create":{"label":"New","rev":1}""" else ""}}""")))
    }
    private fun waiting() = store.unsent["p"].orEmpty().map { it.title }

    @Test fun returnKeepsTheFieldOpenAndNamesThePlace() {
        list("a", "x", "y")
        entry.write("y"); entry.words = " Milk "; entry.add()
        assertEquals(listOf<Any?>("list", "p\na", "add", "Milk", "y", false), told.last())
        assertEquals("y", entry.at); assertEquals("", entry.words)
        answers.last()(JsonPrimitive(true)); assertEquals(emptyList<String>(), waiting())
        // Empty, it closes.
        entry.add(); assertNull(entry.at)
        // Above all groups the row goes to the first.
        entry.write(TOP); entry.words = "Tea"; entry.close()
        assertEquals(listOf<Any?>("Tea", "x", true), told.last().drop(3))
    }

    @Test fun whatDidNotArriveComesBack() {
        list("a", "x", "y")
        entry.write("y"); entry.words = "Milk"; entry.close(); assertNull(entry.at)
        answers.last()(null)
        assertEquals("y", entry.at); assertEquals("Milk", entry.words); assertNotNull(entry.returned); assertEquals(listOf("Milk"), waiting())
        // Sent once more, it no longer waits.
        entry.add(); assertEquals(emptyList<String>(), waiting()); assertEquals("Milk", told.last()[3])
        answers.last()(JsonPrimitive(false)); assertEquals(listOf("Milk"), waiting())
        // The field is still open for the next one, so it waits its turn.
        assertEquals("", entry.words); entry.close(); assertEquals("Milk", entry.words)
    }

    @Test fun wordsNeverLandInAnotherView() {
        list("a", "x")
        entry.write("x"); entry.words = "Milk"
        list("b", "x"); entry.moved()
        assertTrue(told.isEmpty()); assertEquals(TOP, entry.at); assertEquals("Milk", entry.words)
        // Left alone it goes on waiting, back in its own view it stands in its own group.
        entry.close(); assertTrue(told.isEmpty()); assertEquals(listOf("Milk"), waiting())
        entry.leave(); list("a", "x")
        val next = RowEntry(store, "p"); next.offer(); assertEquals("x", next.at)
        // Only a hand sends it into another view.
        list("b", "z"); next.moved(); next.add()
        assertEquals(listOf<Any?>("list", "p\nb", "add", "Milk", "z", true), told.last())
    }

    @Test fun aFieldGoesWithItsGroup() {
        list("a", "x", "y"); entry.write("y"); entry.words = "Milk"; assertTrue(entry.stands)
        list("a", "x", "y", shut = "y"); assertEquals(false, entry.stands)
        entry.close(); assertEquals("y", told.last()[4]); answers.last()(JsonPrimitive(true))
        list("a", "x"); entry.write("x"); entry.words = "Tea"
        list("a", "x", create = false); assertEquals(false, entry.stands)
        entry.close(); assertNull(entry.at); assertEquals(listOf("Tea"), waiting())
    }

    @Test fun theViewsHaveTheirSmallRules() {
        fun mark(id: String, label: String, value: Double) = ChartModel.Mark(id, label, value, value.toInt().toString(), "blue")
        val marks = listOf(mark("1", "A", 1.0), mark("2", "A", 3.0), mark("3", "A (2)", 2.0), mark("4", "A", 0.0))
        assertEquals(listOf("A", "A (3)", "A (2)", "A (4)"), chartNames(marks)); assertEquals("4 values. Highest: A (3), 3.", chartSummary(marks))
        // A hair left of the top is the last slice that is there.
        assertEquals(2, sliceAt(-1e-12, -5.0, 10.0, listOf(0.1, 0.2, 0.7, 0.0)))
        assertEquals("1K", shortCount(1000)); assertEquals("12K", shortCount(12_345)); assertEquals("1M", shortCount(999_600)); assertEquals("1.5M", shortCount(1_500_000))
        assertEquals("24:00", endWords(1440)); assertEquals("00:30 next day", endWords(1470))
        assertEquals(1435, landing(1435, 1435))
    }
}
