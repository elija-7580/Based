// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemDialogsTest {
    @Test fun cancellingTheCameraCannotGrantTheNextRequest() {
        val permissions = SystemDialog<Any>()
        val camera = Any()
        val microphone = Any()
        assertTrue(permissions.begin(camera))
        assertFalse(permissions.begin(microphone))
        permissions.cancel(camera)
        assertFalse(permissions.begin(microphone))
        assertNull(permissions.finish())
        assertTrue(permissions.begin(microphone))
        permissions.cancel(camera)
        assertSame(microphone, permissions.finish())
        assertNull(permissions.finish())
    }

    @Test fun aFileBelongsOnlyToThePageThatAsked() {
        val chooser = SystemDialog<Any>()
        val first = Any()
        val second = Any()
        assertTrue(chooser.begin(first))
        assertFalse(chooser.begin(second))
        assertSame(first, chooser.finish())
        assertTrue(chooser.begin(first))
        chooser.cancel() // the renderer restarted
        assertFalse(chooser.begin(second))
        assertNull(chooser.finish())
        assertTrue(chooser.begin(second))
        assertSame(second, chooser.finish())
        // Android may return the result to a freshly created activity.
        assertNull(SystemDialog<Any>().finish())
    }

    @Test fun onlyChosenDocumentsInTheRequestedQuantityAreReturned() {
        val app = "com.example.based"
        val choices = listOf(null, "com.example.based.files", "documents.a", "documents.a", "documents.b")
        fun take(multiple: Boolean) = selectedFiles(choices, multiple) { externalFile("content", it, app) }
        assertEquals(listOf("documents.a"), take(false))
        assertEquals(listOf("documents.a", "documents.b"), take(true))
        assertFalse(externalFile("file", "documents", app))
        assertFalse(externalFile("content", "10@com.example.based.files", app))
        assertFalse(externalFile("content", "", app))
        assertTrue(selectedFiles(emptyList<String>(), true) { true }.isEmpty())
    }
}
