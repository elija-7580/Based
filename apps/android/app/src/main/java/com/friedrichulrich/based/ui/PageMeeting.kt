// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalLayoutApi::class)
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.MeetingModel
import com.friedrichulrich.based.model.PageLine
import com.friedrichulrich.based.model.ThingCard
import kotlinx.coroutines.delay

/** What was tapped, and on which entry. */
private typealias Say = (what: String, value: String?) -> Unit

/** The head of a meeting, the end of its notes or its summary, or a stretch of its transcript. */
@Composable
fun MeetingCard(shell: Shell, thing: PageLine.Thing, card: ThingCard, act: (String, String?) -> Unit) {
    val rows = card.rows.orEmpty().distinctBy { it.id }
    when (card.look) {
        "transcript" -> Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) { rows.forEach { row -> key(row.id) { Said(row, card.taps == true, act) } } }
        "meetingFoot" -> MeetingFoot(rows, card.meeting, card.taps == true, act)
        else -> card.meeting?.let { MeetingHead(shell, thing, it, card.taps == true, act) }
    }
}

// Head

@Composable
private fun MeetingHead(shell: Shell, thing: PageLine.Thing, model: MeetingModel, renames: Boolean, act: Say) {
    val inside = Modifier.fillMaxWidth().padding(horizontal = ThingPad)
    Column(Modifier.fillMaxWidth().background(palette.well, ThingShape).padding(vertical = ThingPad), Arrangement.spacedBy(10.dp)) {
        Column(inside.then(if (renames) Modifier.press(label = "Rename") { act("tap", null) } else Modifier).heightIn(min = 48.dp).semantics(true) { testTag = "meeting-title" }, Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
            Words(thing.title, style = Type.strong)
            thing.detail?.let { Words(it, style = Type.foot, color = palette.quiet) }
        }
        model.status?.let { status ->
            val more = listOfNotNull(model.beside, status.detail).filter { it != status.label }
            Column(inside.semantics(true) { testTag = "meeting-status" }, Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(9.dp).background(if (status.state == "live" || status.state == "recording") palette.danger else palette.quiet, CircleShape))
                    Words(status.label, Modifier.weight(1f, false), Type.sub.semi(), lines = 1)
                    model.clock?.let { MeetingClock(it, "Recording time", Type.sub.digits()) }
                }
                if (more.isNotEmpty()) Words(more.joinToString(" · "), style = Type.foot, color = palette.quiet)
            }
        }
        model.playing?.let { playing ->
            if (playing.problem != null) Words(playing.problem, inside, Type.foot, palette.danger)
            else Row(inside.semantics(true) { testTag = "meeting-playing" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Words(playing.label, Modifier.weight(1f, false), Type.sub.semi(), lines = 1)
                playing.clock?.let { MeetingClock(it, null, Type.sub.digits(), palette.quiet) }
            }
        }
        if (!model.buttons.isNullOrEmpty()) MeetingButtons(model.buttons, inside, act)
        MeetingNotes(model.notes.orEmpty(), inside, act)
        if (model.chips != null || model.add != null) FlowRow(inside, Arrangement.spacedBy(6.dp)) {
            model.chips.orEmpty().distinctBy { it.id }.forEach { chip -> key(chip.id) { MeetingChip(chip, "chip", act) } }
            model.add?.let { add ->
                MenuBox({ add.actions.map { action -> Entry(action.label, action.symbol ?: "plus", danger = action.danger == true) { act(action.id, null) } } }) { open ->
                    Row(Modifier.press(act = open).heightIn(min = 48.dp).padding(end = 8.dp).semantics { testTag = "meeting-add" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        SignView("plus", size = 17.dp, color = palette.quiet); Words(add.label, style = Type.sub, color = palette.quiet)
                    }
                }
            }
        }
        val tabs = model.tabs.orEmpty()
        // The line of tabs has a margin of its own.
        if (tabs.size > 1) TabLine(shell, tabs.map { it.copy(on = it.id == model.tab) }, wraps = true) { act("tab", it) }
        if (!model.voices.isNullOrEmpty()) FlowRow(inside, Arrangement.spacedBy(6.dp)) { model.voices.distinctBy { it.id }.forEach { chip -> key(chip.id) { MeetingChip(chip, "voice", act) } } }
        MeetingNotes(model.under.orEmpty(), inside, act)
    }
}

/** Counts by itself, so that not every second needs an answer from the workspace. */
@Composable
private fun MeetingClock(clock: MeetingModel.Clock, label: String?, style: TextStyle, color: Color = palette.text) {
    val since = clock.since?.toLong()
    var now by remember(since) { mutableLongStateOf(System.currentTimeMillis()) }
    // Without a screen there are no frames: then it waits, and is right again with the first one.
    LaunchedEffect(since) { while (since != null) { delay(1000 - Math.floorMod(System.currentTimeMillis() - since, 1000L)); withFrameMillis { now = System.currentTimeMillis() } } }
    val words = clockWords(if (since != null) (now - since) / 1000.0 else clock.at ?: 0.0)
    Words(words, if (label == null) Modifier else Modifier.semantics { contentDescription = "$label $words" }, style, color, 1)
}

/** 75 seconds are "1:15", an hour more is "1:01:15". */
internal fun clockWords(seconds: Double): String {
    // A little more than it is: the tick may come a moment before the full second.
    val all = maxOf(0.0, seconds + 0.05).toLong()
    val rest = (all % 60).toString().padStart(2, '0')
    return if (all >= 3600) "${all / 3600}:${(all / 60 % 60).toString().padStart(2, '0')}:$rest" else "${all / 60}:$rest"
}

@Composable
private fun MeetingButtons(buttons: List<MeetingModel.Press>, modifier: Modifier, act: Say) = FlowRow(modifier, Arrangement.spacedBy(8.dp)) {
    buttons.distinctBy { it.id }.forEach { button ->
        key(button.id) {
            val main = button.primary == true
            val color = if (main) Color.White else palette.text
            Box(Modifier.press(button.disabled != true) { act(button.id, null) }.heightIn(min = 48.dp).alpha(if (button.disabled == true) 0.4f else 1f).semantics { testTag = "meeting-" + button.id }, Alignment.Center) {
                Row(Modifier.background(if (main) palette.action else palette.raised, CircleShape).heightIn(min = 38.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    if (button.busy == true) Ring(16.dp) else button.symbol?.let { SignView(it, size = 18.dp, color = color) }
                    Words(button.label, style = Type.sub.semi(), color = color)
                }
            }
        }
    }
}

/** What there is to know, and what can be done about it. */
@Composable
private fun MeetingNotes(notes: List<MeetingModel.Note>, modifier: Modifier, act: Say) = notes.forEach { note ->
    Column(modifier) {
        if (note.tone == "banner") Words(note.text, Modifier.fillMaxWidth().background(palette.raised, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 10.dp), Type.sub)
        else if (note.text.isNotEmpty()) Words(note.text, style = Type.foot, color = if (note.tone == "danger") palette.danger else palette.quiet)
        note.action?.let { action ->
            // The empty place of the notes looks like the text that will stand there.
            val writes = action.id == "write"
            Box(Modifier.then(if (writes) Modifier.fillMaxWidth() else Modifier).press { act(action.id, null) }.heightIn(min = 48.dp).semantics { testTag = "meeting-" + action.id }, Alignment.CenterStart) {
                Words(action.label, style = if (writes) Type.body else Type.sub.medium(), color = if (writes) palette.quiet else palette.accent)
            }
        }
    }
}

/** A page of the context, a speaker or a moment. */
@Composable
private fun MeetingChip(chip: MeetingModel.Chip, what: String, act: Say) {
    val face = @Composable { modifier: Modifier ->
        Box(modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp), Alignment.Center) {
            Box(Modifier.background(palette.raised, CircleShape).heightIn(min = 34.dp).padding(horizontal = 12.dp), Alignment.Center) { Words(chip.label, style = Type.sub.digits(), color = palette.inks[chip.color] ?: palette.text, lines = 1) }
        }
    }
    if (!chip.actions.isNullOrEmpty()) MenuBox({ listOfNotNull(if (chip.taps == true) Entry("Open", "arrow.up.forward") { act(what, chip.id) } else null) + chip.actions.map { action -> Entry(action.label, action.symbol ?: "ellipsis", danger = action.danger == true) { act(action.id, chip.id) } } }) { open -> face(Modifier.press(act = open)) }
    else face(if (chip.taps == true) Modifier.press { act(what, chip.id) } else Modifier)
}

// Below the notes and the summary

@Composable
private fun MeetingFoot(rows: List<ThingCard.Row>, model: MeetingModel?, plays: Boolean, act: Say) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
    MeetingNotes(model?.notes.orEmpty(), Modifier.fillMaxWidth(), act)
    model?.title?.let { Words(it, Modifier.padding(top = 8.dp).semantics { heading() }, Type.foot.semi(), palette.quiet) }
    if (!model?.marks.isNullOrEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { model?.marks.orEmpty().distinctBy { it.id }.forEach { chip -> key(chip.id) { MeetingChip(chip, "play", act) } } }
    rows.forEach { row ->
        key(row.id) {
            Row(Modifier.fillMaxWidth().then(if (plays) Modifier.press(label = "Play from here") { act("play", row.id) } else Modifier).heightIn(min = 48.dp).semantics(true) {}, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                row.end?.let { Words(it, style = Type.foot.digits(), color = if (plays) palette.accent else palette.quiet, lines = 1) }
                Words(row.title, Modifier.weight(1f), Type.sub, lines = 2)
            }
        }
    }
    if (!model?.buttons.isNullOrEmpty()) MeetingButtons(model?.buttons.orEmpty(), Modifier.fillMaxWidth(), act)
}

/** Who said what, and when. A tap plays from there. */
@Composable
private fun Said(row: ThingCard.Row, plays: Boolean, act: Say) =
    Column(Modifier.fillMaxWidth().then(if (plays) Modifier.press(label = "Play from here") { act("play", row.id) } else Modifier).background(if (row.on == true) palette.well else Color.Transparent, RoundedCornerShape(10.dp)).heightIn(min = 48.dp)
        .padding(vertical = 6.dp, horizontal = if (row.on == true) 8.dp else 0.dp).semantics(true) { testTag = "transcript-row" }, Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            row.detail?.let { Words(it, Modifier.weight(1f, false), Type.foot.semi(), palette.inks[row.color] ?: palette.text, 1) }
            row.end?.let { Words(it, style = Type.foot.digits(), color = palette.quiet, lines = 1) }
        }
        Words(row.title, color = if (row.soft == true) palette.quiet else palette.text)
    }
