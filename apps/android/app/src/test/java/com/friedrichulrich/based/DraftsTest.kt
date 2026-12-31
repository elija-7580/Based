// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.Echoes
import com.friedrichulrich.based.ui.draftNote
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.serialization.json.JsonNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
        doc.drafts.keep("field", "120", "100")
        assertEquals("120", doc.drafts["field"]?.text)
        doc.drafts.keep("field", "100", "100")
        doc.drafts.keep("comment", "  ")
        assertTrue(doc.drafts.isEmpty)
        // To have emptied a field is a change as well (B2-017).
        doc.drafts.keep("field", "", "100")
        assertEquals("", doc.drafts["field"]?.text)
    }

    /** Files whose writing waits until the test says so. */
    private class Disk(val root: File) {
        val waits = ArrayDeque<() -> Unit>()
        fun files() = DraftFiles(root) { _, act -> waits += act }
        fun write() { while (waits.isNotEmpty()) waits.removeFirst()() }
    }
    private fun disk(test: (Disk) -> Unit) { val root = Files.createTempDirectory("drafts").toFile(); try { test(Disk(File(root, "page-drafts"))) } finally { root.deleteRecursively() } }

    @Test fun anotherWorkspaceSeesNoDrafts() = disk { disk ->
        // Written by a version that did not know the workspace yet: it stays.
        PageDrafts("p", disk.files()).keep("comment", "Mine")
        disk.write()
        assertFalse(disk.files().enter("one"))
        assertFalse(disk.files().enter("one"))
        assertEquals("Mine", PageDrafts("p", disk.files())["comment"]?.text)
        assertTrue(disk.files().enter("two"))
        assertNull(PageDrafts("p", disk.files())["comment"])
    }

    @Test fun writingAfterTheDiskRecoversKeepsTheNewestWords() = disk { disk ->
        val files = disk.files()
        val page = PageDrafts("p", files)
        page.keep("comment", "First")
        disk.write()
        // The temporary file cannot be created. The old copy must still be readable after a restart.
        val blocked = File(disk.root, "p.new")
        assertTrue(blocked.mkdir())
        page.keep("comment", "Second")
        disk.waits.removeFirst()()
        assertEquals("First", PageDrafts("p", disk.files())["comment"]?.text)
        assertEquals("Second", PageDrafts("p", files)["comment"]?.text)
        assertEquals(1, disk.waits.size)
        page.keep("comment", "Third")
        assertTrue(blocked.delete())
        disk.write()
        assertEquals("Third", PageDrafts("p", disk.files())["comment"]?.text)
    }

    @Test fun aFailedRenameOrDeleteIsRetried() = disk { disk ->
        val files = disk.files()
        val blocked = File(disk.root, "p.json")
        assertTrue(blocked.mkdirs())
        val child = File(blocked, "occupied")
        assertTrue(child.createNewFile())
        val page = PageDrafts("p", files)
        page.keep("comment", "Waiting")
        disk.waits.removeFirst()()
        assertEquals("Waiting", files.read("p")?.texts?.get("comment")?.text)
        assertFalse(File(disk.root, "p.new").exists())
        assertTrue(child.delete())
        assertTrue(blocked.delete())
        disk.write()
        assertEquals("Waiting", disk.files().read("p")?.texts?.get("comment")?.text)
        assertTrue(blocked.delete())
        assertTrue(blocked.mkdir())
        assertTrue(child.createNewFile())
        page.drop("comment")
        disk.waits.removeFirst()()
        assertEquals(1, disk.waits.size)
        assertTrue(child.delete())
        disk.write()
        assertFalse(blocked.exists())
    }

    @Test fun backgroundingSavesWithoutWaitingForTheTypingDelay() = disk { disk ->
        val jobs = mutableListOf<Pair<Long, () -> Unit>>()
        val files = DraftFiles(disk.root) { after, act -> jobs += after to act }
        files.enter("one")
        val page = PageDrafts("p", files)
        page.keep("comment", "Last words")
        files.flush()
        assertEquals(listOf(200L, 0L), jobs.map { it.first })
        jobs.removeAt(1).second()
        assertEquals("Last words", PageDrafts("p", disk.files())["comment"]?.text)
        page.keep("comment", "More")
        files.flush()
        files.enter("two")
        jobs.forEach { it.second() }
        assertNull(disk.files().read("p"))
    }

    @Test fun draftsOutlastTheApp() = disk { disk ->
        PageDrafts("p", disk.files()).run {
            keep("comment", "Not s"); keep("comment", "Not sent"); keep("field\nf", "120", "100"); keep("edit\nc", "Sent")
            begin("edit\nc")
            hand("subtask", "Paint"); answered(hand("subtask", "Buy"), "Locked.")
        }
        // Typed quickly, it is one file and one writing.
        assertEquals(1, disk.waits.size)
        disk.write()
        val back = PageDrafts("p", disk.files())
        assertEquals(Draft("Not sent"), back["comment"])
        assertEquals(Draft("120", "100"), back["field\nf"])
        // On its way when the app ended: nobody knows whether it arrived.
        assertEquals(true, back["edit\nc"]?.sent)
        assertFalse(back.busy("edit\nc"))
        assertEquals(setOf("Paint" to PageDrafts.UNSURE, "Buy" to "Locked."), back.refused.map { it.text to it.why }.toSet())
        assertEquals(0, back.open)
        // Another page knows nothing of it.
        assertTrue(PageDrafts("q", disk.files()).isEmpty)
        // Confirmed or given up, it goes, and the file with the last.
        back.begin("comment"); back.end("comment", "Not sent", null)
        back.drop("field\nf"); back.drop("edit\nc")
        repeat(2) { back.next("subtask"); back.drop("subtask") }
        disk.write()
        assertTrue(back.isEmpty)
        assertEquals(emptyList<String>(), disk.root.list().orEmpty().toList())
    }

    @Test fun aBrokenFileOrAStrangeNameIsNoDraft() = disk { disk ->
        disk.root.mkdirs()
        File(disk.root, "p.json").writeText("{\"texts\":")
        assertTrue(PageDrafts("p", disk.files()).isEmpty)
        PageDrafts("../p", disk.files()).keep("comment", "a")
        assertTrue(disk.waits.isEmpty())
    }

    @Test fun nothingGoesOutTwice() {
        val drafts = PageDrafts()
        drafts.keep("comment", "Hello")
        assertTrue(drafts.begin("comment"))
        // The sheet was closed and opened again before the answer.
        assertFalse(drafts.begin("comment"))
        // Written on meanwhile: only what was sent goes.
        drafts.keep("comment", "Hello again")
        drafts.end("comment", "Hello", null)
        assertEquals("Hello again", drafts["comment"]?.text)
        assertNull(drafts.answer("comment")?.why)
        assertTrue(drafts.begin("comment"))
        drafts.end("comment", "Hello again", "Locked.")
        assertEquals(Draft("Hello again"), drafts["comment"])
        assertEquals("Locked.", drafts.answer("comment")?.why)
    }

    @Test fun whatIsRefusedLaterIsStillThere() {
        val drafts = PageDrafts()
        val one = drafts.hand("subtask", "Paint")
        // Nobody forgets a page that still waits for an answer.
        assertFalse(drafts.isEmpty)
        val two = drafts.hand("subtask", "Paint")
        drafts.answered(one, null)
        assertEquals(1, drafts.open)
        drafts.answered(two, "Locked.")
        assertEquals("Paint", drafts.next("subtask")?.text)
        assertEquals("Paint", drafts["subtask"]?.text)
        assertNull(drafts.next("subtask"))
    }

    @Test fun anOldDraftSaysWhatChangedMeanwhile() {
        val drafts = PageDrafts()
        drafts.keep("field", "120", "100"); drafts.keep("field", "1200", "150")
        val draft = drafts["field"]
        assertEquals("100", draft?.base)
        assertNull(draftNote(null, "150", false))
        assertTrue(draftNote(draft, "150", false)!!.contains("“150”"))
        assertTrue(draftNote(draft, "", false)!!.startsWith("This was emptied"))
        assertFalse(draftNote(draft, "100", false)!!.contains("elsewhere"))
        assertNull(draftNote(Draft("Hello"), "", true))
        assertTrue(draftNote(Draft("Hello", sent = true), "", true)!!.contains("before you send it again"))
    }

    @Test fun ownDatesAreNoNews() {
        val own = Echoes("1")
        own.said("2"); own.said("3")
        // The answer to the first one comes after the second was chosen.
        assertFalse(own.news("2"))
        assertFalse(own.news("3"))
        assertTrue(own.news("4"))
        assertFalse(own.news("4"))
        own.said("5")
        assertTrue(own.news("6"))
    }

    @Test fun aPartThatEndsIsTakenFromItsPage() {
        val store = Store(CoroutineScope(Job()), Haptics(null)) { _, _, _ -> }
        fun fields() = store.take("fields", Reader.parseToJsonElement("""{"page":"p","fields":[]}"""))
        val talk = """{"page":"p","items":[],"quick":[],"focus":"c1"}"""
        assertTrue(fields())
        assertTrue(store.take("talk", Reader.parseToJsonElement(talk)))
        assertEquals("c1", store.doc("p").talk?.focus)
        // The page slides away and stays as it was.
        assertTrue(store.take("fields", JsonNull))
        assertNotNull(store.doc("p").fields)
        assertTrue(store.take("fields", JsonNull, "q"))
        assertNotNull(store.doc("p").fields)
        assertTrue(store.take("fields", JsonNull, "p"))
        assertNull(store.doc("p").fields)
        assertNotNull(store.doc("p").talk)
    }
}
