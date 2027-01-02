// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** An old web view shows an empty screen. The app says so instead (#619). */
class WebViewVersionTest {
    private fun agent(chromium: String, device: String = "Pixel 7") =
        "Mozilla/5.0 (Linux; Android 12; $device Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/$chromium Mobile Safari/537.36"

    @Test fun missingProviderTakesTheSamePathAsAnOldWebView() {
        assertFalse(Bridge.supported({ throw RuntimeException("No WebView installed") }) { error("No user agent") })
        assertFalse(Bridge.supported({ throw ExceptionInInitializerError("No provider") }) { error("No user agent") })
        assertFalse(Bridge.supported({ true }) { throw IllegalStateException("Provider gone") })
        assertFalse(Bridge.supported({ true }) { null })
        assertFalse(Bridge.supported({ true }) { agent("113.0") })
        assertTrue(Bridge.supported({ true }) { agent("140.0") })
    }

    @Test fun anOldWebViewIsTurnedAway() {
        assertFalse(drawsWorkspace(agent("91.0.4472.114")))
        assertFalse(drawsWorkspace(agent("113.0.5672.136")))
    }

    @Test fun aNewOneShowsTheWorkspace() {
        assertTrue(drawsWorkspace(agent("114.0.5735.196")))
        assertTrue(drawsWorkspace(agent("140.0.7339.51")))
    }

    /** The package of Huawei's web view is 14.0.2.309. What counts is the Chromium in it. */
    @Test fun aWebViewWithACountOfItsOwnIsMeasuredByItsChromium() {
        assertTrue(drawsWorkspace(agent("114.0.5735.196", "HUAWEI P60") + " HuaweiBrowser/14.0.2.309"))
        assertFalse(drawsWorkspace(agent("99.0.4844.88", "HUAWEI P40") + " HuaweiBrowser/14.0.2.309"))
        assertTrue("The version of a package is no Chromium", drawsWorkspace("14.0.2.309"))
    }

    @Test fun oneThatDoesNotSayItGetsToTry() {
        assertTrue(drawsWorkspace(null))
        assertTrue(drawsWorkspace(""))
        assertTrue(drawsWorkspace("Mozilla/5.0 (Linux; Android 12) Chrome/beta"))
    }
}
