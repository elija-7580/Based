// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** An old web view shows an empty screen. The app says so instead (#619). */
class WebViewVersionTest {
    @Test fun anOldWebViewIsTurnedAway() {
        assertFalse(drawsWorkspace("91.0.4472.114"))
        assertFalse(drawsWorkspace("113.0.5672.136"))
    }

    @Test fun aNewOneShowsTheWorkspace() {
        assertTrue(drawsWorkspace("114.0.5735.196"))
        assertTrue(drawsWorkspace("140.0.7339.51"))
    }

    @Test fun anUnknownCountGetsToTry() {
        assertTrue(drawsWorkspace(null))
        assertTrue(drawsWorkspace("beta"))
    }
}
