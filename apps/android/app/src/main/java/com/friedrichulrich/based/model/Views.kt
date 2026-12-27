// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlinx.serialization.Serializable

// The views of a database beyond the plain list (apps/web/src/mobile/nativeViews.ts, packages/database-ui/src/layouts).
// All of them arrive inside of ListModel.

/** A lane of a board. Each of its columns carries the id of its cell, and "add", "move" and "more" take that for a group. */
@Serializable data class LaneModel(val id: String, val title: String, val state: String? = null, val count: Int, val open: Boolean, val sections: List<Section>)

/** A column of a table. `width` is for text of the usual size, `end`: numbers stand on the right. */
@Serializable data class ColumnModel(val id: String, val label: String, val type: String, val width: Double, val end: Boolean? = null, val foot: Foot? = null) {
    @Serializable data class Foot(val label: String, val text: String)
}
/** `on`: a box; with `check` it can be ticked here. */
@Serializable data class CellModel(val text: String? = null, val pills: List<PropertyModel.Pill>? = null, val state: String? = null, val on: Boolean? = null, val check: Boolean? = null)

/** The chart of a database. Its values, their order, their words and which tone each one has come from the workspace. */
@Serializable data class ChartModel(
    val kind: String, val height: Double, val values: Boolean, val legend: Boolean, val soft: Boolean? = null, val marks: List<Mark>, val total: String? = null,
    val number: Number? = null, val caption: String? = null, val note: String? = null, val picked: Picked? = null,
) {
    @Serializable data class Mark(val id: String, val label: String, val value: Double, val text: String, val tone: String)
    @Serializable data class Number(val text: String, val label: String)
    @Serializable data class Picked(val id: String, val title: String, val rows: List<RowModel>)
}

/** The pages of a database on a map. Only coordinates come here, and none of them is looked up anywhere. */
@Serializable data class PlacesModel(
    val fit: Fit, val pins: List<Pin>, val picked: Picked? = null, val none: Rest,
    /** There are pins, though none may be in sight. */
    val placed: Boolean? = null,
) {
    /** A new `rev` takes the map there. In between it belongs to the hand. */
    @Serializable data class Fit(val lat: Double, val lon: Double, val latSpan: Double, val lonSpan: Double, val rev: Int)
    @Serializable data class Pin(val id: String, val lat: Double, val lon: Double, val title: String, val count: Int? = null, val on: Boolean? = null)
    @Serializable data class Picked(val index: Int, val count: Int, val row: RowModel)
    /** Rows without coordinates. */
    @Serializable data class Rest(val count: Int, val rows: List<RowModel>, val more: Boolean? = null)
}

/** A form of a database, to be filled in. Without `submit` nothing can be sent: the database is locked. */
@Serializable data class QuestionsModel(
    val title: String, val description: String? = null, val error: String? = null, val questions: List<Question>, val submit: String? = null,
    val responses: String, val done: Done? = null,
    /** How often sending was refused. The errors here belong to that try. */
    val tries: Int? = null,
) {
    @Serializable data class Options(val choices: List<Choice>, val many: Boolean? = null)
    /** `options`: answers as rows with a tick, in place of `items`. */
    @Serializable data class Question(
        val id: String, val title: String, val required: Boolean? = null, val help: String? = null, val error: String? = null, val options: Options? = null, val items: List<FormModel.Item>,
    )
    @Serializable data class Done(val title: String, val text: String, val button: String)
}

/** A dashboard: its widgets one below the other, each a card with a chart, a number or the first rows. */
@Serializable data class DashboardModel(val widgets: List<Widget>) {
    /** `note` stands in place of what it would show. `open`: it has a whole view, and `more` says how many rows that has ("Show all 120"). */
    @Serializable data class Widget(
        val id: String, val title: String, val symbol: String? = null, val detail: String? = null, val note: String? = null, val chart: ChartModel? = null,
        val rows: List<RowModel>? = null, val open: Boolean? = null, val more: String? = null,
    )
}

/** Every row a list shows, wherever its layout keeps it. */
val ListModel.shown: List<RowModel> get() =
    sections.flatMap { it.rows } + lanes.orEmpty().flatMap { lane -> lane.sections.flatMap { it.rows } } + chart?.picked?.rows.orEmpty() +
        dashboard?.widgets.orEmpty().flatMap { it.rows.orEmpty() } + listOfNotNull(map?.picked?.row) + map?.none?.rows.orEmpty()
