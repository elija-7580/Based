// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlinx.serialization.Serializable

/** What a field has told the workspace and not heard back yet. */
class Told {
    private val open = ArrayList<String>()
    fun add(text: String) { open.add(text) }
    /** Words the workspace took two at a time get no answer of their own. Once both sides agree for a while, nothing is on its way. */
    fun rest() { open.clear() }
    /** Whether the workspace put in something of its own, which the field has to show. Answers come in order: each one settles the
     *  oldest that says the same, so what was typed after it still waits for its own. */
    fun isNews(value: String, shown: String): Boolean {
        val at = open.indexOf(value)
        if (at >= 0) { open.subList(0, at + 1).clear(); return false }
        if (value == shown) return false
        open.clear()
        return true
    }
}

/** The first start and the tour as the workspace describes them (apps/web/src/mobile/nativeStart.ts). */
@Serializable data class StartModel(val at: String, val steps: List<Step>, val seat: String? = null) {
    @Serializable data class Fix(val before: String, val wrong: String, val pen: String)
    @Serializable data class Point(val title: String, val text: String, val symbol: String? = null, val clause: String? = null)
    @Serializable data class Pen(val name: String, val label: String)
    @Serializable data class Way(val id: String, val title: String, val detail: String)
    @Serializable data class Desk(val id: String, val title: String, val tone: String, val figure: String)
    @Serializable data class Desks(val title: String, val choices: List<Desk>)
    @Serializable data class Card(val id: String, val title: String, val text: String, val button: Press)
    @Serializable data class Code(val value: String, val text: String)
    /** `keys`: url, email, secret or code, for the keyboard. `fill`: what Android may put in. `focus`: it came later because it is
     *  needed now, so it takes the keyboard. */
    @Serializable data class Field(
        val id: String, val label: String, val value: String, val placeholder: String? = null, val hint: String? = null, val disabled: Boolean? = null,
        val keys: String? = null, val fill: String? = null, val focus: Boolean? = null,
    )
    /** `whole`: the first question stands on the table as a whole, without paper below. `place`: which one of how many. `back` and
     *  `next`: the steps beside this one, for the finger. */
    @Serializable data class Step(
        val id: String, val tone: String, val figure: String, val title: String, val lead: String, val logo: Boolean? = null, val whole: Boolean? = null,
        val fix: Fix? = null, val place: List<Int>? = null, val back: String? = null, val next: String? = null, val points: List<Point>? = null,
        val pen: Pen? = null, val ways: List<Way>? = null, val desks: Desks? = null, val cards: List<Card>? = null, val fields: List<Field>? = null,
        val code: Code? = null, val tools: List<Press>? = null, val link: Boolean? = null, val status: String? = null, val error: String? = null,
        val foot: String? = null, val buttons: List<Press>, val busy: Boolean? = null,
        /** Counts the errors: the same words once more are a new one. */
        val tries: Int? = null,
    ) {
        /** Without paper the table is all there is, and it stays light in the dark. */
        val isAllDesk: Boolean get() = whole == true || fields != null
        /** The choice at the end has no way on but its own rows. */
        val leads: Boolean get() = buttons.any { it.primary == true }
    }

    val open: Step? get() = steps.firstOrNull { it.id == at }

    companion object {
        /** Which way one slides: forward (1) unless the step stood before the open one, now or a moment ago. */
        fun way(from: String?, to: String, now: List<String>, before: List<String>): Int {
            for (order in listOf(now, before)) {
                val a = order.indexOf(from)
                val b = order.indexOf(to)
                if (a >= 0 && b >= 0) return if (b < a) -1 else 1
            }
            return 1
        }

        /** Let go after a part of the way: does the step go on? `speed` in dp a second, counted in the direction of the way. */
        fun goes(part: Float, speed: Float): Boolean = part > 0.4f && speed > -100 || speed > 500
    }
}
