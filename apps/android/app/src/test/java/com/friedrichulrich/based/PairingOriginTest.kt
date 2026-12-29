// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingOriginTest {
    @Test fun pairingAndLocalOriginHaveDistinctRoles() {
        assertEquals("http://127.0.0.1:54781", Routes.ORIGIN)
        val pair = "based://pair?url=https%3A%2F%2Fmy-mac.local&token=bdp_example"
        assertEquals(pair, Routes.pairingLink(pair))
        assertNull(Routes.pairingLink(pair.replace("bdp_", "bdo_")))
        assertNull(Routes.pairingLink(pair.replace("my-mac.local", "user%40my-mac.local")))
        assertNull(Routes.pairingLink(pair + "&token=bdp_duplicate"))
    }
}
