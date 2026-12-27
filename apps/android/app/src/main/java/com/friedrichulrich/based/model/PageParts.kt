// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlinx.serialization.Serializable

/** How a block without words looks when it is more than a line (apps/web/src/mobile/pageThings.ts). */
@Serializable data class ThingCard(
    val look: String, val quiet: Boolean? = null, val taps: Boolean? = null, val image: String? = null, val size: List<Double>? = null,
    val rows: List<Row>? = null, val more: String? = null, val menu: List<RowAction>? = null, val meeting: MeetingModel? = null,
    /** A sound: which file stands here now. */
    val source: String? = null,
    /** A button: what a tap runs. It goes back with the tap. */
    val plan: String? = null,
) {
    @Serializable data class Row(
        val id: String, val title: String, val detail: String? = null, val depth: Int? = null, val lead: Lead? = null, val end: String? = null,
        val color: String? = null, val on: Boolean? = null, val soft: Boolean? = null,
    )
}

/** What the workspace wants done after a tap. */
@Serializable data class ThingErrand(
    val say: String? = null, val open: String? = null, val show: String? = null, val name: String? = null, val url: String? = null,
    /** Which file that is. */
    val source: String? = null,
    val html: String? = null, val image: String? = null, val pick: String? = null, val to: String? = null,
)

/**
 * What stands on a meeting besides its rows (apps/web/src/mobile/pageMeeting.ts). The workspace records, plays and
 * transcribes; here it is only shown, and every tap goes back.
 */
@Serializable data class MeetingModel(
    val status: Status? = null, val clock: Clock? = null, val buttons: List<Press>? = null, val beside: String? = null, val playing: Playing? = null,
    val notes: List<Note>? = null, val chips: List<Chip>? = null, val add: Add? = null, val tabs: List<Choice>? = null, val tab: String? = null,
    val voices: List<Chip>? = null, val under: List<Note>? = null, val title: String? = null, val marks: List<Chip>? = null,
) {
    /** Runs since `since` (milliseconds since 1970), or stands at `at` seconds. */
    @Serializable data class Clock(val since: Double? = null, val at: Double? = null)
    @Serializable data class Status(val state: String, val label: String, val detail: String? = null)
    @Serializable data class Press(val id: String, val label: String, val symbol: String? = null, val primary: Boolean? = null, val disabled: Boolean? = null, val busy: Boolean? = null)
    @Serializable data class Playing(val label: String, val clock: Clock? = null, val problem: String? = null)
    @Serializable data class Act(val id: String, val label: String)
    @Serializable data class Note(val text: String, val tone: String? = null, val action: Act? = null)
    @Serializable data class Chip(val id: String, val label: String, val color: String? = null, val taps: Boolean? = null, val actions: List<RowAction>? = null)
    @Serializable data class Add(val label: String, val actions: List<RowAction>)
}

/** One row of a table. Cells missing at its end are empty (apps/web/src/mobile/pageTable.ts). */
@Serializable data class PageTableRow(val id: String? = null, val cells: List<List<PageLine.Run>>, val colors: List<String?>? = null)

/** From row `at` on, `gone` rows go and `rows` come. Everything else is said for the whole table. */
@Serializable data class PageTablePatch(
    val id: String, val first: Boolean? = null, val cols: Int, val headerRow: Boolean? = null, val headerColumn: Boolean? = null,
    val widths: List<Double>? = null, val colors: List<String?>? = null, val at: Int, val gone: Int, val rows: List<PageTableRow>,
)

/** The cell where writing goes on. */
@Serializable data class PageCell(val id: String, val row: Int, val col: Int)

/** Where somebody else is writing on this page. Places count in UTF-16 within the text of the block. */
@Serializable data class PeerModel(val id: String, val name: String, val tone: String, val block: String, val from: Int, val to: Int)
@Serializable data class PeersModel(val page: String, val peers: List<PeerModel>)

/** The issue on GitHub a row stands for, with its pull requests (apps/web/src/tasks/TaskGithub.tsx). `hints` are quiet
 *  sentences, `note` says what has just happened. */
@Serializable data class GithubModel(
    val page: String, val rows: List<RowModel>, val labels: List<String>? = null, val hints: List<String>? = null, val note: String? = null, val tools: List<Choice>,
)
