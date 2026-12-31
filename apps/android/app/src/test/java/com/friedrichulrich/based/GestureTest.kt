// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.animation.core.Animatable
import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.ui.isWide
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GestureTest {
    private val home = BarsState(
        tabs = listOf("home", "inbox", "tasks", "chat").map { BarsState.Tab(it, it, "circle") },
        tab = "home", title = "Home", showsTitle = false, actions = emptyList(),
        covered = false, look = "light", screen = "home", root = true, room = "one",
    )

    @Test fun changingTabsCannotSkipAnEdgeOrLeaveAnOpenSheet() {
        assertTrue(home.canTurn("home"))
        assertEquals("inbox", home.beside(1))
        assertNull(home.beside(-1))
        assertNull(home.beside(2))
        assertNull(home.copy(tab = "chat").beside(1))
        assertNull(home.copy(tab = "unknown").beside(1))
        assertFalse(home.canTurn("inbox"))
        for (blocked in listOf(
            home.copy(picks = true), home.copy(covered = true), home.copy(settles = true),
            home.copy(root = null), home.copy(plain = true), home.copy(swipes = false),
            home.copy(screen = "search"), home.copy(screen = null),
        )) assertFalse(blocked.canTurn(blocked.screen))
    }

    @Test fun predictiveBackStaysWithTheOriginalPageAndButton() {
        val page = home.copy(root = null, screen = "page:one", back = "previous")
        assertTrue(page.stillHere(page.copy(look = "dark", title = "New name")))
        assertFalse(page.stillHere(null))
        for (changed in listOf(
            page.copy(tab = "inbox"), page.copy(screen = "page:two"), page.copy(back = "different"),
            page.copy(room = "two"), page.copy(covered = true), page.copy(settles = true),
            page.copy(picks = true), page.copy(root = true),
        )) assertFalse(page.stillHere(changed))
    }

    @Test fun reducedMotionFinishesAndCancelsWithoutWaitingForAFrame() = runBlocking {
        val travel = Animatable(0.35f)
        travel.finishAt(1f, 200, animate = false)
        assertEquals(1f, travel.value, 0f)
        travel.finishAt(0f, 180, animate = false)
        assertEquals(0f, travel.value, 0f)
    }

    @Test fun thePhoneAndItsLandscapeWindowKeepTheTouchControls() {
        assertFalse(isWide(320f, 640f))
        assertFalse(isWide(960f, 512f))
        assertTrue(isWide(960f, 513f))
        assertTrue(isWide(961f, 512f))
    }
}
