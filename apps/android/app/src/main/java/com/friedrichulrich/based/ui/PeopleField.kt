// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Choice
import kotlinx.coroutines.launch

/** Every word stands somewhere in the name, the address or what is said about the person. */
internal fun Choice.suits(words: String): Boolean {
    val about = listOf(label, detail.orEmpty(), id).joinToString(" ")
    val all = words.split(' ', '\n', '\t').filter { it.isNotEmpty() }
    return all.isNotEmpty() && all.all { about.contains(it, true) }
}

private class Calls(val typed: () -> String, val change: (String) -> Unit, val people: List<Choice>, val wrong: Boolean, val calm: () -> Unit, val set: suspend (String, Boolean) -> Boolean)

/** Addresses, each a mark that can be taken out, and the field for the next one. The workspace says who fits and whether
 *  something is an address at all (apps/web/src/mail/RecipientField.tsx). `typed` is kept outside: "Send" also takes what was
 *  typed and not finished. How the text gives its addresses away while the hand goes on is in PeopleLine.kt. `set` answers false when this is no
 *  address; the text stays then. `gate`: one address after the other; whoever sends the sheet waits there as well. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PeopleField(
    shell: Shell, id: String, label: String, people: List<Choice>, typed: () -> String, change: (String) -> Unit, focus: FocusRequester, find: suspend (String) -> List<Choice>,
    set: suspend (String, Boolean) -> Boolean, modifier: Modifier = Modifier, problem: String? = null, enabled: Boolean = true, calm: () -> Unit = {}, focused: (Boolean) -> Unit = {}, gate: PeopleGate = remember { PeopleGate() },
    marks: (() -> Set<String>)? = null,
) {
    val scope = rememberCoroutineScope()
    var on by remember { mutableStateOf(false) }
    /** Who fits, and to which words. */
    var found by remember { mutableStateOf("" to emptyList<Choice>()) }
    val words = typed()
    // The line outlives this picture of the sheet, what it calls is always the newest.
    val calls by rememberUpdatedState(Calls(typed, change, people, problem != null, calm, set))
    val line = remember { PeopleLine({ calls.typed() }, { calls.change(it) }) }
    DisposableEffect(line, gate) { gate.line = line; onDispose { line.sync(); if (gate.line === line) gate.line = null } }
    // Undo and redo of a keyboard write into the field without asking `hears`.
    LaunchedEffect(line) { snapshotFlow { line.state.text.toString() }.collect { line.sync() } }
    val manager = LocalFocusManager.current
    LaunchedEffect(words) { line.sync(); found = words to if (words.isEmpty()) emptyList() else find(words) }
    /** One after the other: a comma and the leaving of the field right after it mean the same address. */
    fun ask(due: PeopleLine.Due, person: String? = null) { scope.launch { gate.withLock {
        val fits = gate.check(line, due, person, { on }, marks ?: { calls.people.map { it.id }.toSet() }, calls.set) ?: return@withLock
        shell.haptics.play(if (fits) Haptics.Kind.Selection else Haptics.Kind.Error)
    } } }
    fun finish() = ask(line.due())
    val hears = remember { InputTransformation {
        val before = calls.typed()
        line.wrote(this, { calls.people.lastOrNull { gate.visible(it.id) }?.let { last -> shell.haptics.play(Haptics.Kind.Light); scope.launch { calls.set(last.id, false) } } }) { ask(it) }
        if (calls.wrong && calls.typed() != before) calls.calm()
    } }
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.heightIn(min = 48.dp), Alignment.Center) { Words(label, color = palette.quiet) }
            FlowRow(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Arrangement.Center) {
                people.filter { gate.visible(it.id) }.forEach { person -> key(person.id) {
                    MenuBox({ listOf(Entry(heading = person.id), Entry("Copy address", "doc.on.doc") { copy(shell.context, shell.haptics, person.id) }, Entry("Remove", "xmark", danger = true) { shell.haptics.play(Haptics.Kind.Light); scope.launch { set(person.id, false) } }) }) { open ->
                        Box(Modifier.press(enabled, act = open).heightIn(min = 48.dp), Alignment.Center) { Words(person.label, Modifier.background(palette.raised, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp), Type.sub.medium(), lines = 1) }
                    }
                } }
                BasicTextField(line.state, Modifier.widthIn(min = 100.dp).heightIn(min = 48.dp).focusRequester(focus).onFocusChanged { if (on && !it.isFocused) finish(); on = it.isFocused; focused(on) }.semantics { contentDescription = label; testTag = "people-$id" },
                    enabled, inputTransformation = hears, textStyle = Type.body.copy(color = palette.text), keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Email, ImeAction.Next),
                    onKeyboardAction = { if (calls.typed().isBlank()) manager.moveFocus(FocusDirection.Down) else finish() }, lineLimits = TextFieldLineLimits.SingleLine, cursorBrush = SolidColor(palette.accent),
                    decorator = { inner -> Box(Modifier.heightIn(min = 48.dp), Alignment.CenterStart) { inner() } })
            }
        }
        problem?.let { Words(it, Modifier.padding(bottom = 8.dp), Type.foot, palette.danger) }
        // Until the answer for the new words is there, those who fit the ones before stay only if they fit these as well.
        if (on && words.isNotEmpty()) found.second.filter { found.first == words || it.suits(words) }.take(5).forEach { person -> key(person.id) { // The finger takes who it went down on, also when others arrive meanwhile.
            Row(Modifier.fillMaxWidth().press(enabled) { ask(line.due(), person.id) }.heightIn(min = 48.dp).semantics { testTag = "people-suggestion" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                LetterMark(firstLetter(person.label))
                Column(Modifier.weight(1f)) { Words(person.label, lines = 1); person.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) } }
            }
        } }
    }
}
