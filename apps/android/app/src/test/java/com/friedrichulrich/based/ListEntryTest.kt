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
    private fun list(view: String, vararg groups: String, create: Boolean = true, shut: String = "", scope: String = "", store: Store = this.store) {
        val sections = groups.joinToString(",") { """{"id":"$it","title":"$it","rows":[],"open":${it != shut}}""" }
        assertTrue(store.take("list", Reader.parseToJsonElement("""{"page":"p","title":"","views":[],"tools":[],"sections":[$sections],"scope":"$scope","seat":"p\n$view"${if (create) ""","create":{"label":"New","rev":1}""" else ""}}""")))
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

    /** B5-007: whether it arrived is not known, so only a hand sends it once more. */
    @Test fun whatCameBackIsNotSentByItself() {
        list("a", "x", "y")
        entry.write("y"); entry.words = "Milk"; entry.add(); answers.last()(JsonPrimitive(false))
        entry.close(); assertEquals("Milk", entry.words)
        entry.write("x"); entry.close(); entry.leave()
        assertEquals(1, told.size); assertEquals(listOf("Milk"), waiting())
    }

    /** B5-001: changed, it still belongs where it was written. */
    @Test fun aChangedTitleStaysWithItsView() {
        list("a", "x"); entry.write("x"); entry.words = "Milk"
        list("b", "x"); entry.moved(); entry.words = "Oat milk"; entry.close()
        assertTrue(told.isEmpty()); assertNull(entry.at)
        list("a", "x"); entry.moved()
        assertEquals("x", entry.at); assertEquals("Oat milk", entry.words)
        entry.add(); assertEquals(listOf<Any?>("list", "p\na", "add", "Oat milk", "x", false), told.single())
    }

    /** B5-002: the same view, but another project, or another group at its top. */
    @Test fun wordsKeepTheirProjectAndTheirGroup() {
        list("a", "x", scope = "one"); entry.write(TOP); entry.words = "Milk"
        list("a", "x", scope = "two"); entry.moved(); entry.close()
        assertTrue(told.isEmpty()); assertEquals(listOf("Milk"), waiting())
        list("a", "x", scope = "one"); entry.moved(); entry.add(); answers.last()(JsonPrimitive(true)); entry.close()
        entry.write(TOP); entry.words = "Tea"
        list("a", "z", "x", scope = "one"); entry.moved(); entry.close()
        assertEquals(listOf<Any?>("Tea", "x", true), told.last().drop(3)); answers.last()(JsonPrimitive(true))
        entry.write(TOP); entry.words = "Bread"
        list("a", "x", scope = "one"); entry.moved(); entry.close()
        assertEquals(2, told.size); assertEquals(listOf("Bread"), waiting())
    }

    /** B5-016, B5-017. */
    @Test fun theOneOfThisViewComesFirstAndTheOthersAreNamed() {
        store.keepRow("p", UnsentRow("Old", "x", "p\na", 1, "\nnull")); list("b", "x")
        store.keepRow("p", UnsentRow("Here", "x", "p\nb", 2, entry.spot))
        entry.offer(); assertEquals("Here", entry.words); assertTrue(entry.said.last().contains("Old"))
        entry.add(); answers.last()(JsonPrimitive(true)); entry.close()
        assertEquals("Old", entry.words); assertEquals(TOP, entry.at)
        entry.close(); entry.offer(); assertNull(entry.at); assertEquals(listOf("Old"), waiting())
        // While the next one is written, the refused one is named.
        entry.write("x"); entry.words = "Milk"; entry.add(); entry.words = "Tea"; answers.last()(JsonPrimitive(false))
        assertEquals("Tea", entry.words); assertTrue(entry.said.single().contains("1 more"))
    }

    /** B5-018. */
    @Test fun aGroupWithoutANameKeepsItsField() {
        list("a", "x"); entry.write("x"); entry.words = "Milk"
        assertTrue(store.take("list", Reader.parseToJsonElement("""{"page":"p","title":"","views":[],"tools":[],"sections":[{"id":"x","rows":[]}],"seat":"p\na","scope":"","create":{"label":"New","rev":1}}""")))
        entry.moved(); assertTrue(entry.stands); assertEquals("x", entry.at); assertEquals("Milk", entry.words)
    }

    /** B5-005, B5-006: the app ends with one refused, one on its way and one in the field. */
    @Test fun rowsOutlastTheApp() {
        val root = java.nio.file.Files.createTempDirectory("rows").toFile()
        val late = ArrayList<() -> Unit>()
        fun files() = DraftFiles(root) { _, act -> late += act }
        fun flush() { while (late.isNotEmpty()) late.removeAt(0)() }
        val told = ArrayList<List<Any?>>()
        val replies = ArrayList<(JsonElement?) -> Unit>()
        fun open() = Store(CoroutineScope(Job()), Haptics(null), files()) { _, values, done -> told += values; done?.let(replies::add) }
        val one = open(); list("a", "x", store = one)
        val field = RowEntry(one, "p")
        field.write("x"); field.words = "Eins"; field.add(); replies.last()(JsonPrimitive(false))
        field.words = "Zwei"; field.add(); field.words = "Drei"; flush()
        val two = open(); list("a", "x", store = two)
        val next = RowEntry(two, "p")
        assertEquals(setOf("Eins", "Zwei", "Drei"), two.unsent["p"]!!.map { it.title }.toSet()); assertEquals(3, two.unsent["p"]!!.size)
        assertEquals(listOf("Zwei"), two.unsent["p"]!!.filter { it.unsure }.map { it.title })
        next.offer(); next.leave(); assertEquals(2, told.size)
        // Changed in the field, the old words are not kept beside the new ones.
        val again = RowEntry(two, "p"); again.offer(); val was = again.words; again.words = "Neu"; flush()
        val three = open(); RowEntry(three, "p")
        assertEquals(3, three.unsent["p"]!!.size); assertTrue(three.unsent["p"]!!.none { it.title == was })
        // Another list knows nothing of them, and what arrived leaves nothing behind.
        RowEntry(three, "q/w"); assertNull(three.unsent["q/w"])
        list("a", "x", store = two); again.add(); replies.last()(JsonPrimitive(true))
        repeat(2) { again.close(); again.offer(); again.add(); replies.last()(JsonPrimitive(true)) }
        flush(); assertEquals(0, root.listFiles()!!.size)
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
