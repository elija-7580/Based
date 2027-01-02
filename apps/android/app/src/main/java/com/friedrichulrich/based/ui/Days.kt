// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.CalendarModel
import com.friedrichulrich.based.model.Month
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.delay

/** Names of days. They are counted from 1970, as the workspace counts them: a day is no moment, no time zone may move it. */
object Day {
    private fun text(day: Int, look: String) = LocalDate.ofEpochDay(day.toLong()).format(DateTimeFormatter.ofPattern(look, Locale.UK))
    fun long(day: Int, today: Int) = (if (day == today) "Today · " else if (day == today + 1) "Tomorrow · " else if (day == today - 1) "Yesterday · " else "") + text(day, "EEE, d MMM")
    fun spoken(day: Int): String = text(day, "EEEE, d MMMM")
    fun name(day: Int): String = text(day, "EEE")
    fun number(day: Int): String = text(day, "d")
    fun month(day: Int): String = text(day, "MMMM yyyy")
    fun short(day: Int): String = text(day, "EEE, d MMM")
    fun clock(minute: Int): String = "%02d:%02d".format(Locale.ROOT, minute / 60, minute % 60)
    val now: Int get() = LocalDate.now().toEpochDay().toInt()
    fun of(text: String?): Int? = runCatching { LocalDate.parse(text).toEpochDay().toInt() }.getOrNull()
    fun iso(day: Int): String = LocalDate.ofEpochDay(day.toLong()).toString()
    /** The first of the month `by` months after the one of `day`. */
    fun first(day: Int, by: Int = 0): Int = LocalDate.ofEpochDay(day.toLong()).withDayOfMonth(1).plusMonths(by.toLong()).toEpochDay().toInt()
    /** Days until the next Monday, a week when today is one. */
    fun toMonday(today: Int): Int = (8 - CalendarModel.weekday(today)) % 7 + if (CalendarModel.weekday(today) == 1) 7 else 0
}

/** Left and right of a month in a sheet. On a phone 360 dp wide each of its days is then as wide as a finger. */
val MonthEdge = 8.dp

/** A month with a dot for each row of a day, three at most. Choosing a day shows its rows below. `turn`: another month is in sight. `knows`: whether a day without
 *  a mark is a free one. Without it a day is only chosen here, and nobody is told what is on it. */
@Composable
fun MonthView(shell: Shell, model: Month, modifier: Modifier = Modifier, turn: (Int) -> Unit = {}, from: Int = Int.MIN_VALUE, knows: ((Int) -> Boolean)? = { true }, choose: (Int) -> Unit) {
    var seen by remember(model.day) { mutableIntStateOf(Day.first(model.day)) }
    val go by rememberUpdatedState { by: Int -> shell.haptics.play(Haptics.Kind.Selection); seen = Day.first(seen, by); turn(seen) }
    val lead = Math.floorMod(CalendarModel.weekday(seen) - model.weekStart, 7)
    val length = Day.first(seen, 1) - seen
    Column(modifier.padding(horizontal = 4.dp, vertical = 6.dp).semantics { testTag = "list-month" }.pointerInput(Unit) {
        var way = 0f
        detectHorizontalDragGestures({ way = 0f }, { if (abs(way) > 48.dp.toPx()) go(if (way < 0) 1 else -1) }) { change, by -> change.consume(); way += by }
    }) {
        Row(Modifier.padding(start = 14.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Words(Day.month(seen), Modifier.weight(1f), Type.body.semi())
            SignButton("chevron.backward", "Previous month", size = 20.dp) { go(-1) }
            SignButton("chevron.right", "Next month", size = 20.dp) { go(1) }
        }
        Row { repeat(7) { Words(Day.name(3 + model.weekStart + it).take(2), Modifier.weight(1f).padding(vertical = 4.dp), Type.tiny.semi(), palette.quiet, align = TextAlign.Center) } }
        repeat((lead + length + 6) / 7) { week ->
            Row {
                repeat(7) { at ->
                    val day = seen + week * 7 + at - lead
                    if (day < seen || day >= seen + length) Box(Modifier.weight(1f)) else {
                        val (chosen, today) = (day == model.day) to (day == model.today)
                        val count = model.marks[day.toString()] ?: 0
                        Column(Modifier.weight(1f).height(48.dp).alpha(if (day < from) 0.35f else 1f).press(day >= from) { shell.haptics.play(Haptics.Kind.Selection); choose(day) }.semantics(true) { contentDescription = Day.spoken(day) + spokenDay(count, knows?.invoke(day)); selected = chosen }, horizontalAlignment = Alignment.CenterHorizontally) {
                            DayNumber(Day.number(day), chosen, today, false)
                            Row(Modifier.padding(top = 2.dp).height(5.dp), Arrangement.spacedBy(3.dp)) { repeat(minOf(count, 3)) { Box(Modifier.size(5.dp).background(palette.quiet, CircleShape)) } }
                        }
                    }
                }
            }
        }
    }
}

/** What is said after the name of a day. `known` null: the month only serves to choose one. */
fun spokenDay(count: Int, known: Boolean?) = if (known == null) "" else if (count > 0 || known) spokenCount(count) else ", not loaded yet"
fun spokenCount(count: Int) = if (count == 0) ", nothing planned" else if (count == 1) ", 1 item" else ", $count items"

@Composable
fun DayNumber(text: String, chosen: Boolean, today: Boolean, weekend: Boolean) {
    Box(Modifier.size(38.dp).background(if (!chosen) Color.Transparent else if (today) palette.action else palette.text, CircleShape), Alignment.Center) {
        Words(text, lines = 1, style = (if (chosen || today) Type.body.semi() else Type.body).digits(), color = if (chosen) (if (today) Color.White else palette.ground) else if (today) palette.accent else if (weekend) palette.quiet else palette.text)
    }
}

/** A month only to choose a day from. The week begins where the calendar begins it. */
fun chooser(shell: Shell, day: Int, today: Int) = Month(day, today, firstWeekday(shell.bars), emptyMap())
fun firstWeekday(bars: BarsState?) = bars?.weekStart?.takeIf { it in 0..6 } ?: 1

/** The day of a row: three days close by, no day, or one from the calendar. One tap decides and closes. */
@Composable
fun DaySheet(shell: Shell, asked: Store.Dating) {
    val store = shell.store
    fun choose(day: String) {
        store.haptics.play(Haptics.Kind.Selection)
        store.act(Part.list, "action", asked.row.id, asked.action.id, day, seat = asked.seat)
        store.dating = null
    }
    Choose(asked.action.label, { store.dating = null }) {
        DayChoice(shell, asked.action.day) { choose(it) }
    }
}

/** Hands back "2026-12-25", or "" for no day. */
@Composable
fun DayChoice(shell: Shell, now: String?, none: Boolean = true, from: Int = Int.MIN_VALUE, choose: (String) -> Unit) {
    // Moves on at midnight, for the days beside the names. A sheet may stay open past it, so what counts is the day of the tap.
    val today by produceState(Day.now) { while (true) { delay(60_000L - System.currentTimeMillis() % 60_000); value = Day.now } }
    val days = listOf<Triple<String, String, (Int) -> Int>>(Triple("Today", "star") { it }, Triple("Tomorrow", "sunrise") { it + 1 }, Triple("Next week", "calendar.badge.clock") { it + Day.toMonday(it) })
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = MonthEdge).padding(bottom = 16.dp)) {
        days.filter { it.third(today) >= from }.forEach { (label, symbol, on) ->
            Row(Modifier.fillMaxWidth().height(48.dp).press { choose(Day.iso(on(Day.now))) }.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                SignView(symbol, color = palette.quiet); Words(label, Modifier.weight(1f)); Words(Day.short(on(today)), style = Type.sub, color = palette.quiet)
            }
        }
        if (none && !now.isNullOrEmpty()) Row(Modifier.fillMaxWidth().height(48.dp).press { choose("") }.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { SignView("xmark.circle", color = palette.quiet); Words("No date") }
        MonthView(shell, chooser(shell, Day.of(now) ?: today, today), Modifier.padding(top = 8.dp).background(palette.well, CardShape), from = from, knows = null) { choose(Day.iso(it)) }
    }
}
