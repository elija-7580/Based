// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.content.ClipboardManager
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.StartModel
import kotlinx.coroutines.delay

private val Side = StartRoom.Side

/** One step of the first start: a table in one colour, one figure, one dry sentence (docs/design/README.md, "Einstieg"). What it
 *  says and what a tap does decides the workspace. The table stays light in the dark: paper needs light. */
@Composable
fun StartScreen(shell: Shell, step: StartModel.Step, room: StartRoom, here: Boolean = true) {
    val dark = palette.dark && !step.isAllDesk
    BasedTheme(dark) { CompositionLocalProvider(LocalStep provides step.id) {
        Column(Modifier.fillMaxSize().background(if (step.isAllDesk) palette.desk(step.tone) else palette.ground).semantics { testTag = "start-step-" + step.id }) {
            // What rolls up goes under the colour of the table, so the clock stays readable.
            Spacer(Modifier.fillMaxWidth().height(room.top).background(palette.desk(step.tone)))
            when {
                step.whole == true -> StartQuestion(shell, step, room)
                step.fields != null -> StartForm(shell, step, step.fields, room, here)
                else -> StartTour(shell, step, room)
            }
        }
    } }
}

/** Where the figure of the first question runs. The picture before it (StartLaunch) shows it at the same place. */
fun runnerUnit(room: StartRoom): Float = if (room.isTall) 1.12f else 0.8f

// The first question

/** All table, and the figure runs along the lower edge of the screen. */
@Composable
private fun ColumnScope.StartQuestion(shell: Shell, step: StartModel.Step, room: StartRoom) {
    val big = bigText
    // The buttons stay below while large words roll. Lying on its side a phone is too low for that: there they roll along.
    val stays = big && room.height > room.width
    val buttons = @Composable { modifier: Modifier -> Column(modifier, Arrangement.spacedBy(8.dp)) { step.buttons.forEach { StartButton(shell, it, busy = step.busy == true) } } }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
        Column(Modifier.fillMaxWidth().heightIn(min = if (big) 0.dp else room.height - room.top).padding(horizontal = Side), Arrangement.SpaceBetween) {
            Column(Modifier.padding(top = if (room.isTall) 24.dp else 8.dp)) {
                StartWords(step)
                if (!stays) buttons(Modifier.padding(top = 24.dp))
                step.foot?.let { Words(it, Modifier.padding(top = 16.dp, bottom = if (big) 16.dp else 0.dp), Type.sub, StartInk.soft) }
                if (big && !stays) Spacer(Modifier.height(16.dp + room.bottom))
            }
            if (!big) StartFigure(step.figure, runnerUnit(room), Modifier.align(Alignment.End).padding(top = 16.dp), room.inside)
        }
    }
    if (stays) buttons(Modifier.padding(horizontal = 16.dp).padding(top = 12.dp, bottom = 12.dp + room.bottom))
}

/** Logo, title and the sentence below it. */
@Composable
private fun StartWords(step: StartModel.Step) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    if (step.logo == true) StartLogo(Modifier.offset(x = (-8).dp))
    StartTitle(step)
    Words(step.lead, color = StartInk.soft)
}

// Open a workspace

/** The fields for an address, a token or an account. The main button rides above the keyboard. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.StartForm(shell: Shell, step: StartModel.Step, given: List<StartModel.Field>, room: StartRoom, here: Boolean) {
    val store = shell.store
    val manager = LocalFocusManager.current
    val fields = given.distinctBy { it.id }
    val spots = remember { HashMap<String, FocusRequester>() }
    var focus by remember { mutableStateOf<String?>(null) }
    /** Fields that got the keyboard by themselves, as long as they are there. */
    val asked = remember { HashSet<String>() }
    val (reach, numbers) = remember { BringIntoViewRequester() to BringIntoViewRequester() }
    /** A link that can't be read opens this step with its error. Then the step slides in first. */
    val opens = remember { step.error to step.tries }
    val number = remember { step.code?.value }
    val busy = step.busy == true
    fun go(id: String) { runCatching { spots[id]?.requestFocus() } }
    val wanting = fields.filter { it.focus == true }.map { it.id }
    LaunchedEffect(wanting, here) {
        if (!here) return@LaunchedEffect
        val next = wanting.lastOrNull { it !in asked }
        asked.retainAll(wanting.toSet())
        if (next == null) return@LaunchedEffect
        val before = focus
        delay(80)
        asked.addAll(wanting)
        // Somebody has tapped a field meanwhile. The hand knows better.
        if (focus == null || focus == before) go(next)
    }
    LaunchedEffect(busy) { if (busy) manager.clearFocus() }
    LaunchedEffect(step.error, step.tries) { if (step.error != null) { shell.haptics.play(Haptics.Kind.Error); delay(if (opens == step.error to step.tries) 600 else 80); reach.bringIntoView() } }
    // Larger letters push it out of sight again.
    val type = LocalDensity.current.fontScale
    val typed = remember { floatArrayOf(type) }
    LaunchedEffect(type) { if (typed[0] != type) { typed[0] = type; delay(80); if (step.error != null) reach.bringIntoView() else if (step.code != null) numbers.bringIntoView() } }
    LaunchedEffect(step.code?.value) { if (step.code != null) { delay(if (number == step.code.value) 600 else 80); numbers.bringIntoView() } }

    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Side).padding(bottom = 16.dp), Arrangement.spacedBy(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            // It keeps its place, or the whole page would jump while the server answers.
            Box(Modifier.offset(x = (-12).dp).size(48.dp)) {
                step.back?.let { back ->
                    Box(Modifier.press { shell.haptics.play(Haptics.Kind.Soft); manager.clearFocus(); store.act(Part.start, "go", back, seat = step.id) }.size(48.dp).semantics { contentDescription = "Back"; testTag = "start-back" }, Alignment.Center) { SignView("chevron.backward", size = 24.dp, color = palette.ink) }
                }
            }
            StartWords(step)
        }
        step.status?.let { Words(it, color = palette.ink) }
        fields.forEachIndexed { at, field ->
            key(field.id) {
                StartField(shell, field, spots.getOrPut(field.id) { FocusRequester() }, fields.drop(at + 1).none { it.disabled != true }, { on -> if (on) focus = field.id else if (focus == field.id) focus = null }) {
                    // Return leads to the next field, in the last one it sends.
                    val next = fields.drop(at + 1).firstOrNull { it.disabled != true }
                    if (next != null) go(next.id) else if (step.buttons.none { it.primary == true && it.disabled == true }) { shell.haptics.play(Haptics.Kind.Medium); store.act(Part.start, "submit", seat = step.id) }
                }
            }
        }
        if (step.link == true || !step.tools.isNullOrEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (step.link == true) {
                if (shell.context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) StartPill(shell, "Scan QR code", "scan") { manager.clearFocus(); shell.scan(true) }
                StartPill(shell, "Paste pairing link", "paste") {
                    // Something may lie there that Android does not give us. That is something else than nothing.
                    val board = shell.context.getSystemService(ClipboardManager::class.java)
                    val text = if (board?.hasPrimaryClip() != true) "" else board.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(shell.context)?.toString()
                    store.act(Part.start, "link", text, seat = step.id)
                }
            }
            step.tools.orEmpty().forEach { tool -> StartPill(shell, tool.label, tool.id, tool.disabled != true) { store.act(Part.start, "press", tool.id, seat = step.id) } }
        }
        // The number to choose on the other device.
        step.code?.let { code ->
            Column(Modifier.fillMaxWidth().background(palette.card, RoundedCornerShape(14.dp)).bringIntoViewRequester(numbers).padding(16.dp).semantics(true) { testTag = "start-code"; liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp)) {
                Words(code.value, Modifier.semantics { contentDescription = code.value.toList().joinToString(" ") }, Type.huge.digits().copy(letterSpacing = 4.sp), palette.ink)
                Words(code.text, style = Type.sub, color = StartInk.soft)
            }
        }
        step.error?.let { Words(it, Modifier.bringIntoViewRequester(reach).semantics { testTag = "start-error"; liveRegion = LiveRegionMode.Assertive }, Type.sub.medium(), palette.danger) }
        step.foot?.let { Words(it, style = Type.foot, color = StartInk.soft) }
    }
    // The figure stands on the edge of the screen, and leaves when the keyboard needs the height.
    val stands = focus == null && room.keys <= room.bottom && room.isTall && !bigText
    Column(Modifier.padding(bottom = if (stands) 0.dp else maxOf(room.keys, room.bottom))) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp)) { step.buttons.forEach { StartButton(shell, it, busy = busy && it.primary == true) } }
        if (stands) StartFigure(step.figure, 0.62f, Modifier.align(Alignment.End).padding(end = Side, top = 12.dp), room.inside)
    }
}

// The tour and the choice at its end

/** The table with title and figure, and on paper below what there is to know or to choose. */
@Composable
private fun ColumnScope.StartTour(shell: Shell, step: StartModel.Step, room: StartRoom) {
    val leads = step.leads
    val big = bigText
    var foot by remember { mutableIntStateOf(0) }
    Box(Modifier.weight(1f)) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = if (leads) with(LocalDensity.current) { foot.toDp() } else room.bottom)) {
            BasedTheme(false) {
                Column(Modifier.fillMaxWidth().background(palette.desk(step.tone)).padding(horizontal = Side).padding(top = if (room.isTall) 20.dp else 12.dp)) {
                    step.place?.takeIf { it.size == 2 }?.let { StartDots(it[0], it[1], Modifier.padding(bottom = 16.dp)) }
                    StartWords(step)
                    StartFigure(step.figure, if (!room.isTall || big) 0.48f else if (leads) 0.8f else 0.62f, Modifier.align(Alignment.End).padding(top = 16.dp), room.inside)
                }
            }
            Paper(shell, step, Modifier.padding(horizontal = Side).padding(top = 8.dp, bottom = 16.dp))
        }
        if (leads) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { foot = it.height }.background(Brush.verticalGradient(0f to palette.ground.copy(alpha = 0f), 0.14f to palette.ground)).padding(horizontal = 16.dp).padding(top = 16.dp, bottom = room.bottom + 4.dp), Arrangement.spacedBy(4.dp)) {
            val (main, others) = step.buttons.partition { it.primary == true }
            main.forEach { StartButton(shell, it, busy = step.busy == true) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { others.forEach { StartButton(shell, it, Modifier.weight(1f), step.busy == true) } }
        }
    }
}

@Composable
private fun Paper(shell: Shell, step: StartModel.Step, modifier: Modifier) {
    val busy = step.busy == true
    val big = bigText
    fun choose(id: String) { shell.haptics.play(Haptics.Kind.Medium); shell.store.act(Part.start, "press", id, seat = step.id) }
    val faint = Modifier.alpha(if (busy) 0.6f else 1f)
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        step.points?.takeIf { it.isNotEmpty() }?.let { points -> Column { points.forEachIndexed { at, point -> if (at > 0) Line(); Point(point) } } }
        step.pen?.let { pen -> PenWords(pen.name, 30.dp, Modifier.semantics { contentDescription = pen.label }) }
        step.ways?.takeIf { it.isNotEmpty() }?.let { ways ->
            Column(faint) {
                ways.forEachIndexed { at, way ->
                    if (at > 0) Line()
                    Row(Modifier.press(!busy) { choose(way.id) }.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 12.dp).semantics { testTag = "start-" + way.id }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) { Words(way.title, style = Type.body.semi()); Words(way.detail, style = Type.sub, color = palette.quiet) }
                        SignView("chevron.right", size = 20.dp, color = palette.quiet)
                    }
                }
            }
        }
        // Two beside each other. Very large text gets the whole width for its name.
        step.desks?.let { desks ->
            Column(faint, Arrangement.spacedBy(8.dp)) {
                Words(desks.title, Modifier.semantics { heading() }, Type.foot, palette.quiet)
                desks.choices.chunked(if (big) 1 else 2).forEach { pair ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        pair.forEach { desk -> Table(desk, big, Modifier.weight(1f).press(!busy) { choose(desk.id) }.semantics { testTag = "start-" + desk.id }) }
                        if (!big && pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }
        step.cards?.forEach { card ->
            Column(Modifier.fillMaxWidth().background(palette.card, RoundedCornerShape(14.dp)).padding(16.dp), Arrangement.spacedBy(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { Words(card.title, style = Type.body.semi()); Words(card.text, style = Type.sub, color = palette.quiet) }
                SoftButton(card.button.label, Modifier.fillMaxWidth().semantics { testTag = "start-" + card.button.id }, !busy && card.button.disabled != true) { choose(card.button.id) }
            }
        }
        step.foot?.let { Words(it, Modifier.fillMaxWidth(), Type.foot, palette.quiet, align = TextAlign.Center) }
        if (!step.leads) step.buttons.forEach { StartButton(shell, it, busy = busy) }
    }
}

/** What a step has to say. In the contract the clause stands where the sign would be. */
@Composable
private fun Point(point: StartModel.Point) = Row(Modifier.fillMaxWidth().padding(vertical = 12.dp).semantics(true) {}, Arrangement.spacedBy(12.dp)) {
    if (point.clause != null) Words(point.clause, Modifier.widthIn(min = 36.dp), Type.body.semi().digits()) else point.symbol?.let { SignView(it, color = palette.quiet) }
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) { Words(point.title, style = Type.body.semi()); Words(point.text, style = Type.sub, color = palette.quiet) }
}

@Composable
private fun Line() = Box(Modifier.fillMaxWidth().height(0.7.dp).background(palette.line))

/** A template on its own small table. Who stands on it shows what one gets. */
@Composable
private fun Table(desk: StartModel.Desk, big: Boolean, modifier: Modifier) {
    val ground = modifier.clip(RoundedCornerShape(14.dp)).background(palette.desk(desk.tone))
    if (big) Column(ground.padding(start = 12.dp, end = 12.dp, top = 12.dp)) { Words(desk.title, style = Type.body.semi(), color = palette.ink); StartFigure(desk.figure, 0.36f, Modifier.align(Alignment.End)) }
    // The figure may reach up beside a short name.
    else Box(ground.height(112.dp).padding(start = 12.dp, end = 12.dp, top = 12.dp)) { StartFigure(desk.figure, 0.36f, Modifier.align(Alignment.BottomEnd)); Words(desk.title, style = Type.body.semi(), color = palette.ink) }
}
