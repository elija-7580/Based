// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalMaterial3Api::class)
package com.friedrichulrich.based.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import kotlinx.coroutines.delay

/** "Ask Based", a request of the inbox, a mail being written and a form. They open and close with what the workspace says;
 *  pulled down by hand, they tell it. */
@Composable
fun Sheets(shell: Shell) {
    val store = shell.store
    val ask = store.ask
    val request = store.request.takeIf { ask == null }
    val compose = store.compose.takeIf { ask == null && request == null }
    val form = store.form.takeIf { ask == null && request == null && compose == null }
    // By its task: a question that comes up while another is pulled down stays. The states of one question share the front of its key.
    Sheet(ask, { it.key.substringBefore(':') }, { if (it.asked) 0.94f else 0.72f }, waits = true, gone = { store.act(Part.ask, "close", it.key) }) { AskSheet(shell, it) }
    Sheet(request, { it.key }, { null }, waits = true, gone = { store.act(Part.request, "close", it.key) }) { model ->
        SheetHead("Approval") { store.act(Part.request, "close", model.key) }
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 20.dp)) { ApprovalCard(store, Part.request, model) }
    }
    // What was written isn't pulled away without a question.
    var leaves by remember(compose?.id) { mutableStateOf(false) }
    var loose by remember(compose?.id) { mutableStateOf(false) }
    val begun = remember(store.compose?.id) { Begun() }
    // Both go down together: a sheet on its way out keeps what is written in it.
    Sheet(compose?.let { it to begun }, { it.first.id }, { 0.96f }, { (it) -> loose || it.dirty == true || it.busy == true }, { (it) -> if (it.busy != true) leaves = true }, { (it) -> store.act(Part.compose, "close", false, seat = it.seat) }, waits = true) { (it, begun) -> ComposeSheet(shell, it, begun, leaves, { on -> leaves = on }) { on -> loose = on } }
    // A form that stays open against the wish to close it comes again under a new id. What was written in it is still there.
    var seat by remember { mutableStateOf("") }
    // Something above it, such as "Ask Based", only covers it.
    val next = store.form?.let { seatOf(it.id) } ?: seat.takeIf { it == seatOf("$it:1") }.orEmpty()
    if (next != seat) seat = next
    // The same form once more begins anew, also when it was closed and opened before anything was drawn in between.
    val turn = store.formTurn
    val spots = remember(seat, turn) { Spots(turn) }
    // Whoever has closed the form has given up what was still being said or scanned for it.
    DisposableEffect(spots) { onDispose { spots.drop() } }
    // What is only read is as high as it needs, what is filled in takes the whole one.
    Sheet(form, { it.id }, { if (it.half == true) null else 0.94f }, { it.dirty == true || it.busy == true }, { if (it.busy != true) store.act(Part.form, "close", seat = it.seat) }, { store.act(Part.form, "close", seat = it.seat) }, waits = true, backs = false) { FormSheet(shell, it, spots) }
    store.dating?.let { DaySheet(shell, it) }
}

/** "m12:1" is the dialog "m12" once more (idOf in apps/web/src/mobile/nativeMirror.ts). */
internal fun seatOf(id: String) = if (Regex("m\\d+:\\d+").matches(id)) id.substringBefore(':') else id

/** `backs`: the way back of Android closes it. Without that the content decides what it does. */
@Composable
private fun <T : Any> Sheet(model: T?, id: (T) -> String, height: (T) -> Float?, holds: (T) -> Boolean = { false }, refuse: (T) -> Unit = {}, gone: (T) -> Unit, waits: Boolean = false, backs: Boolean = true, content: @Composable ColumnScope.(T) -> Unit) {
    /** What was shown last stays while it goes down. */
    var last by remember { mutableStateOf<T?>(null) }
    /** Pulled down by hand. Until the workspace has heard of it, it must not come back. */
    var refused by remember { mutableStateOf<String?>(null) }
    val now = model?.let(id)
    LaunchedEffect(now) { if (now != refused) refused = null }
    // If the workspace never closes it, it comes back after a moment: then it still waits there.
    LaunchedEffect(refused) { if (waits && refused != null) { delay(3000); refused = null } }
    val open = model.takeIf { now != refused }
    SideEffect { if (open != null) last = open }
    val shown = open ?: last ?: return
    val closing by rememberUpdatedState(open == null)
    val current by rememberUpdatedState(shown)
    // Always the same rule: with another one Compose makes a new state, and a sheet on its way down comes up again.
    val held by rememberUpdatedState(holds)
    val asked by rememberUpdatedState(refuse)
    val rule = remember { { value: SheetValue -> if (value != SheetValue.Hidden || closing || !held(current)) true else { asked(current); false } } }
    val state = rememberModalBottomSheetState(true, rule)
    // A finger can hold it on its way down. Nothing in it does anything any more, so it goes all the same.
    LaunchedEffect(open == null) { if (open == null) try { state.hide() } finally { if (closing) last = null } }
    ModalBottomSheet({ if (!closing) { refused = id(current); gone(current) }; last = null }, sheetState = state, shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp), containerColor = palette.panel, contentColor = palette.text,
        dragHandle = { Grip() }, contentWindowInsets = { WindowInsets(0, 0, 0, 0) }, properties = ModalBottomSheetProperties(shouldDismissOnBackPress = backs)) {
        SheetBody(height(shown)) { content(shown) }
    }
}

@Composable
private fun Grip() = Box(Modifier.padding(top = 9.dp, bottom = 3.dp).size(36.dp, 5.dp).background(palette.raised, CircleShape))

@Composable
private fun ColumnScope.SheetBody(height: Float?, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.semantics { testTagsAsResourceId = true }.fillMaxWidth().then(if (height == null) Modifier.weight(1f, false) else Modifier.fillMaxHeight(height)).navigationBarsPadding().imePadding(), content = content)

/** A small sheet of our own, for a choice inside a screen. `asks`: it holds something that isn't pulled away without a question. */
@Composable
fun Choose(title: String, close: () -> Unit, asks: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) = Bare(close, asks) { SheetHead(title, close = asks ?: close); content() }

/** The same without a head. */
@Composable
fun Bare(close: () -> Unit, asks: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    // Always the same rule, as above: what it asks may change while the sheet stands.
    val held by rememberUpdatedState(asks)
    val rule = remember { { value: SheetValue -> val ask = held; if (value != SheetValue.Hidden || ask == null) true else { ask(); false } } }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(true, rule), shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp), containerColor = palette.panel, contentColor = palette.text,
        dragHandle = { Grip() }, contentWindowInsets = { WindowInsets(0, 0, 0, 0) }, properties = ModalBottomSheetProperties(shouldDismissOnBackPress = asks == null)) {
        if (asks != null) BackHandler(onBack = asks)
        SheetBody(null, content)
    }
}
