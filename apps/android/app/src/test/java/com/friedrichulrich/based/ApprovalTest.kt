// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.ApprovalModel
import com.friedrichulrich.based.model.read
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The request that cannot be taken back (#619). */
class ApprovalTest {
    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject

    @Test fun aRequestSaysWhenItIsForever() {
        val asked = """{"key":"k","who":"Based","action":"Delete forever","title":"Old plan","fields":[],"details":[],"busy":false,"checked":true,"decide":true%s}"""
        assertTrue(read<ApprovalModel>(json(asked.format(""","forever":true""")))!!.forever!!)
        assertNull(read<ApprovalModel>(json(asked.format("")))!!.forever)
    }
}
