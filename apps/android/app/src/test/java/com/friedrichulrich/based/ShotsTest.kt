// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A photo that was taken and never arrived, with made-up bytes instead of a picture. */
class ShotsTest {
    @get:Rule val root = TemporaryFolder()
    private val start = System.currentTimeMillis()
    private var time = start
    private val folder by lazy { File(root.root, "shots") }
    private val shots by lazy { Shots(folder) { time } }
    /** Based has ended and begins again: nothing is known but what lies in the folder. */
    private fun later() = Shots(folder) { time }

    private fun taken(room: String? = "room", form: String? = "quick-note:a", item: String = "attach") =
        shots.begin(room, form, item).apply { writeBytes(byteArrayOf(1, 2, 3)) }

    @Test fun aPhotoIsStillThereAfterBasedHadToEnd() {
        val photo = taken()
        assertEquals(photo, later().waiting("room", "quick-note:a", "attach"))
        // The note has another session then, and is the same kind of form.
        assertEquals(photo, later().waiting("room", "quick-note:b", "attach")); assertEquals(photo, later().waiting("room", "quick-note", "attach"))
    }

    @Test fun aPhotoIsOfferedNowhereElse() {
        taken()
        assertNull(later().waiting("other", "quick-note:a", "attach")); assertNull(later().waiting(null, "quick-note:a", "attach"))
        assertNull(later().waiting("room", "quick-note-handover:a", "attach")); assertNull(later().waiting("room", "m12", "attach")); assertNull(later().waiting("room", null, "attach"))
        assertNull(later().waiting("room", "quick-note:a", "cover"))
    }

    @Test fun onlyTheQuickNoteKeepsAPhoto() {
        assertEquals(listOf("quick-note", "quick-note", null, null, null, null), listOf("quick-note", "quick-note:a", "quick-note-handover:a", "m12:1", "", null).map { Shots.kind(it) })
        val photos = listOf(taken(form = "m12"), taken(form = null), taken(room = null))
        photos.forEach { assertEquals(listOf("Photo.jpg"), it.parentFile!!.list()!!.toList()) }
    }

    @Test fun whatTheCameraNeverWroteIsNoPhoto() {
        shots.begin("room", "quick-note:a", "attach")
        assertNull(shots.waiting("room", "quick-note:a", "attach"))
    }

    @Test fun theOneTheCameraHasOpenIsNotOfferedYet() {
        val old = taken(); time += 1000
        val open = taken()
        assertEquals(open, shots.waiting("room", "quick-note:a", "attach")); assertEquals(old, shots.waiting("room", "quick-note:a", "attach", open.path))
    }

    @Test fun aPhotoWaitsForADay() {
        val photo = taken()
        time = start + 24 * 3_600_000L
        assertEquals(photo, later().waiting("room", "quick-note:a", "attach"))
        time += 1
        assertNull(later().waiting("room", "quick-note:a", "attach")); assertFalse(photo.exists()); assertEquals(0, folder.list()!!.size)
    }

    @Test fun aClockSetBackDoesNotKeepAPhotoForLonger() {
        val photo = taken()
        time = start - 3_600_000
        later().sweep()
        assertFalse(photo.exists())
    }

    @Test fun whatNobodyCanOfferAgainGoesAfterAnHour() {
        val photo = taken(form = "m12"); val kept = taken()
        time = System.currentTimeMillis() + 30 * 60_000
        later().sweep()
        assertTrue(photo.exists())
        time = System.currentTimeMillis() + 2 * 3_600_000
        later().sweep()
        assertFalse(photo.exists()); assertTrue(kept.exists())
    }

    @Test fun anotherWorkspaceTakesThePhotosOfTheOneBeforeAway() {
        val mine = taken(); val other = taken(room = "other"); val loose = taken(form = "m12")
        shots.only("other")
        assertFalse(mine.exists()); assertTrue(other.exists())
        // It may still be open in the camera, and is never offered anywhere.
        assertTrue(loose.exists())
    }

    @Test fun whatArrivedGoesFromThePhoneAndNothingElseDoes() {
        val photo = taken(); val other = taken(); val stranger = root.newFile("Photo.jpg")
        shots.end(photo); shots.end(stranger); shots.end(File(folder, "Photo.jpg"))
        assertFalse(photo.parentFile!!.exists()); assertTrue(other.exists()); assertTrue(stranger.exists())
        // Twice is no fault.
        shots.end(photo)
    }

    @Test fun aNoteThatCannotBeReadOffersNothing() {
        val photo = taken()
        File(photo.parentFile, "note.json").writeText("{")
        assertNull(later().waiting("room", "quick-note:a", "attach"))
    }

    @Test fun nothingAboutTheNoteIsKeptWithThePhoto() {
        val note = File(taken(form = "quick-note:secret-session").parentFile, "note.json").readText()
        assertFalse("secret-session" in note)
        assertNotNull(later().waiting("room", "quick-note", "attach"))
    }
}
