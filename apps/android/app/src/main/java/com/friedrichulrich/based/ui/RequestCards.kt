// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.AskedModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Under an answer: what is decided already in one line each, then what waits (RequestCards.swift). */
@Composable
fun RequestCards(store: Store, model: AskedModel) {
    Column(Modifier.fillMaxWidth().semantics { testTag = "chat-requests" }, Arrangement.spacedBy(12.dp)) {
        model.outcomes.forEach { Outcome(it) }
        model.line?.let { Words(it, style = Type.sub, color = palette.quiet) }
        model.pages?.let { Box(Modifier.fillMaxWidth().card().padding(16.dp)) { PagesCard(store, model.id, it) } }
        model.asks.forEach { ask -> key(ask.key) { Box(Modifier.fillMaxWidth().card().padding(16.dp)) { ApprovalCard(store, Part.asked, ask) } } }
        model.more?.let { TextButton(it, color = palette.quiet, style = Type.sub.medium()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.asked, "more", model.id) } }
        model.error?.let { Trouble(it) }
    }
}

@Composable
private fun Outcome(item: AskedModel.Outcome) {
    Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(10.dp)) {
        Box(Modifier.width(24.dp), Alignment.Center) { StateMark(item.state) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            val quiet = palette.quiet
            Text(buildAnnotatedString { append(item.label); withStyle(SpanStyle(quiet)) { append(" " + item.text) } }, style = Type.sub)
            item.reason?.let { Words(it, style = Type.sub, color = quiet) }
        }
    }
}

/** Several pages for the Trash, decided together. What has no tick stays open. */
@Composable
private fun PagesCard(store: Store, turn: String, model: AskedModel.Pages) {
    // As in ApprovalCard: a list that changes under a finger already on its way is not approved by it.
    // What stood here for half a second, word for word: only that can be decided.
    val stand = listOf(model.key, model.all, model.off, model.rows)
    var armed by remember(stand) { mutableStateOf(false) }
    LaunchedEffect(stand) { delay(500); armed = true }
    /** Decided, and the workspace has not finished yet. A second tap comes too late. */
    var sent by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val may = armed && !sent && model.off != true && model.busy != true
    // The answer comes when every page has been decided, or at once if the workspace did not accept the tap.
    fun decide(allow: Boolean) {
        if (!may || sent) return
        sent = true
        scope.launch { try { store.ask(Part.asked, "decide", turn, model.key, allow) } finally { sent = false } }
    }
    Column(Modifier.semantics { testTag = "chat-requests-pages" }, Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { StateMark("needs"); Words(model.title, Modifier.weight(1f).semantics { heading() }, Type.strong) }
        Words(model.text, style = Type.sub, color = palette.quiet)
        Column {
            model.rows.forEachIndexed { index, row ->
                if (index > 0) Box(Modifier.padding(start = 40.dp).fillMaxWidth().height(0.7.dp).background(palette.line))
                PageTick(store, turn, row, model.busy != true && !sent)
            }
        }
        model.missed?.let { Trouble(it) }
        model.status?.let { Words(it, style = Type.sub.digits(), color = palette.quiet) }
        val all = model.all
        if (all != null) SoftButton(all, Modifier.fillMaxWidth()) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.asked, "all", turn) }
        else {
            val deny = @Composable { modifier: Modifier -> SoftButton(model.deny, modifier, may) { decide(false) } }
            val allow = @Composable { modifier: Modifier -> MainButton(model.allow, modifier, may, model.busy == true) { decide(true) } }
            // Side by side while both names fit, else one above the other: neither may lose its number.
            if (maxOf(model.deny.length, model.allow.length) * LocalDensity.current.fontScale <= 12) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { deny(Modifier.weight(1f)); allow(Modifier.weight(1f)) }
            else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { allow(Modifier.fillMaxWidth()); deny(Modifier.fillMaxWidth()) }
        }
    }
}

@Composable
private fun PageTick(store: Store, turn: String, row: AskedModel.Page, enabled: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).press(enabled, role = Role.Checkbox) { store.haptics.play(Haptics.Kind.Selection); store.act(Part.asked, "tick", turn, row.id, !row.on) }.semantics { selected = row.on }.heightIn(min = 48.dp).padding(vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            PickSign(row.on)
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                // Whole: two long names may differ only at their end, and one of them goes to the Trash.
                Words(row.title); row.detail?.let { Words(it, style = Type.sub, color = palette.quiet) }
            }
        }
        SignButton("chevron.forward", "Open ${row.title}", size = 16.dp, color = palette.quiet) { store.haptics.play(Haptics.Kind.Soft); store.act(Part.asked, "page", row.page) }
    }
}
