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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Apart
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.leftOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Android doesn't tell about the delete key in an empty field. So there is always a sign without width in it, and when that
 *  goes, the last address goes. */
private const val MARK = "\u200B"

/** Every word stands somewhere in the name, the address or what is said about the person. */
internal fun Choice.suits(words: String): Boolean {
    val about = listOf(label, detail.orEmpty(), id).joinToString(" ")
    val all = words.split(' ', '\n', '\t').filter { it.isNotEmpty() }
    return all.isNotEmpty() && all.all { about.contains(it, true) }
}

/** Addresses, each a mark that can be taken out, and the field for the next one. The workspace says who fits and whether
 *  something is an address at all (apps/web/src/mail/RecipientField.tsx). `typed` is kept outside: "Send" also takes what was
 *  typed and not finished. It is asked for anew after every wait, the hand may have gone on. `set` answers false when this is no
 *  address; the text stays then. `gate`: one address after the other; whoever sends the sheet waits there as well. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PeopleField(
    shell: Shell, id: String, label: String, people: List<Choice>, typed: () -> String, change: (String) -> Unit, focus: FocusRequester, find: suspend (String) -> List<Choice>,
    set: suspend (String, Boolean) -> Boolean, modifier: Modifier = Modifier, problem: String? = null, enabled: Boolean = true, calm: () -> Unit = {}, focused: (Boolean) -> Unit = {}, gate: Mutex = remember { Mutex() },
) {
    val scope = rememberCoroutineScope()
    var on by remember { mutableStateOf(false) }
    /** Who fits, and to which words. */
    var found by remember { mutableStateOf("" to emptyList<Choice>()) }
    val words = typed()
    /** As the keyboard left it, with the word it is still composing. */
    var field by remember { mutableStateOf(TextFieldValue(MARK + words, TextRange(words.length + 1))) }
    val manager = LocalFocusManager.current
    LaunchedEffect(words) { found = words to if (words.isEmpty()) emptyList() else find(words) }
    fun put(text: String) { field = TextFieldValue(MARK + text, TextRange((field.selection.end - (typed().length - text.length)).coerceIn(1, text.length + 1))); change(text) }
    /** Only what was asked about leaves the field, and only once the answer is there: what is typed meanwhile stays. */
    suspend fun ask(text: String, was: String) {
        if (set(text, true)) { put(leftOf(typed(), was)); shell.haptics.play(Haptics.Kind.Selection) }
        else { if (typed() != was && typed().trim(*Apart) == was) put(was); shell.haptics.play(Haptics.Kind.Error) }
    }
    fun add(person: String) { val was = typed(); scope.launch { gate.withLock { ask(person, was) } } }
    /** One after the other: a comma and the leaving of the field right after it mean the same address. */
    fun finish() { scope.launch { gate.withLock { val text = typed().trim(*Apart); if (text.isEmpty()) put("") else ask(text, text) } } }
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.heightIn(min = 48.dp), Alignment.Center) { Words(label, color = palette.quiet) }
            FlowRow(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Arrangement.Center) {
                people.forEach { person -> key(person.id) {
                    MenuBox({ listOf(Entry(heading = person.id), Entry("Copy address", "doc.on.doc") { copy(shell.context, shell.haptics, person.id) }, Entry("Remove", "xmark", danger = true) { shell.haptics.play(Haptics.Kind.Light); scope.launch { set(person.id, false) } }) }) { open ->
                        Box(Modifier.press(enabled, act = open).heightIn(min = 48.dp), Alignment.Center) { Words(person.label, Modifier.background(palette.raised, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp), Type.sub.medium(), lines = 1) }
                    }
                } }
                BasicTextField(if (field.text == MARK + words) field else TextFieldValue(MARK + words, field.selection), { next ->
                    val text = next.text.replace(MARK, "")
                    val before = typed()
                    if (!next.text.startsWith(MARK) && before.isEmpty() && text.isEmpty()) {
                        field = TextFieldValue(MARK, TextRange(1))
                        people.lastOrNull()?.let { last -> shell.haptics.play(Haptics.Kind.Light); scope.launch { set(last.id, false) } }
                        return@BasicTextField
                    }
                    val shift = if (next.text.startsWith(MARK)) 0 else 1
                    val hand = TextRange((next.selection.start + shift).coerceIn(1, text.length + 1), (next.selection.end + shift).coerceIn(1, text.length + 1))
                    field = if (next.text == MARK + text) next.copy(selection = hand) else TextFieldValue(MARK + text, hand)
                    if (text == before) return@BasicTextField
                    if (problem != null) calm()
                    // A comma ends an address, a space only a complete one: names have spaces too.
                    val end = text.lastOrNull()
                    change(text)
                    if (text.length > before.length && (end == ',' || end == ';' || end == ' ' && '@' in text && '<' !in text)) finish()
                }, Modifier.widthIn(min = 100.dp).heightIn(min = 48.dp).focusRequester(focus).onFocusChanged { if (on && !it.isFocused) finish(); on = it.isFocused; focused(on) }.semantics { contentDescription = label; testTag = "people-$id" },
                    enabled, singleLine = true, textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.accent), keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Email, ImeAction.Next),
                    keyboardActions = KeyboardActions { if (typed().isBlank()) manager.moveFocus(androidx.compose.ui.focus.FocusDirection.Down) else finish() }, decorationBox = { Box(Modifier.heightIn(min = 48.dp), Alignment.CenterStart) { it() } })
            }
        }
        problem?.let { Words(it, Modifier.padding(bottom = 8.dp), Type.foot, palette.danger) }
        // Until the answer for the new words is there, those who fit the ones before stay only if they fit these as well.
        if (on && words.isNotEmpty()) found.second.filter { found.first == words || it.suits(words) }.take(5).forEach { person -> key(person.id) { // The finger takes who it went down on, also when others arrive meanwhile.
            Row(Modifier.fillMaxWidth().press(enabled) { add(person.id) }.heightIn(min = 48.dp).semantics { testTag = "people-suggestion" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                LetterMark(person.label.take(1).uppercase())
                Column(Modifier.weight(1f)) { Words(person.label, lines = 1); person.detail?.let { Words(it, style = Type.foot, color = palette.quiet, lines = 1) } }
            }
        } }
    }
}
