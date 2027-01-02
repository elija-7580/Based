// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Choice
import kotlinx.coroutines.delay

@Composable
fun ControlRow(content: @Composable RowScope.() -> Unit) =
    Row(Modifier.fillMaxWidth().padding(start = Margin, end = Margin - 6.dp, bottom = 10.dp).heightIn(min = Finger), verticalAlignment = Alignment.CenterVertically, content = content)

/** The one line of controls: what is shown on the left, search and what changes the view on the right. No screen has a second
 *  one; tabs lie in the same menu as the views. */
@Composable
fun ScreenControls(
    shell: Shell, part: Part, views: List<Choice>, tools: List<Choice>, name: String? = null, note: String? = null, tabs: List<Choice> = emptyList(), tab: String? = null,
    find: String? = null, searches: Boolean = false, search: () -> Unit = {}, seat: String? = shell.store.seat(part), extra: @Composable RowScope.() -> Unit = {},
) = ControlRow {
    when {
        name != null -> Words(name, Modifier.weight(1f).padding(start = 4.dp).semantics { heading() }, Type.title, lines = 1)
        note != null -> Words(note, Modifier.weight(1f).padding(start = 4.dp), Type.sub, palette.quiet, 1)
        else -> Box(Modifier.weight(1f)) { ShowMenu(shell, part, tabs, tab, views, seat = seat) }
    }
    extra()
    if (name != null) ShowMenu(shell, part, tabs, tab, views, small = true, seat = seat)
    if (find != null) SignButton(if (searches) "xmark" else "text.magnifyingglass", if (searches) "Close search" else find, Modifier.semantics { testTag = part.name + "-search" }) { shell.haptics.play(Haptics.Kind.Soft); search() }
    if (tools.isNotEmpty()) ToolMenu(shell, part, tools, "line.3.horizontal.decrease", "View options", tools.any { it.on == true }, seat)
}

@Composable
fun ToolMenu(shell: Shell, part: Part, tools: List<Choice>, symbol: String, label: String, on: Boolean = false, seat: String? = shell.store.seat(part)) =
    MenuBox({ tools.map { it.tool { id, choice -> if (choice == null) { shell.haptics.play(Haptics.Kind.Soft); shell.store.act(part, "tool", id, seat = seat) } else { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, "tool", id, choice, seat = seat) } } } }) {
        SignButton(symbol, label, Modifier.semantics { testTag = part.name + "-options" }, on = on, act = it)
    }

/** A tool in the menu: it acts at once, asks for one of a few answers, or keeps several of them on. */
fun Choice.tool(pick: (String, String?) -> Unit): Entry = Entry(label, symbol, enabled = disabled != true, detail = choices?.takeIf { many != true }?.firstOrNull { it.on == true }?.label ?: detail, on = if (choices == null) on else null,
    choices = choices?.map { choice -> Entry(choice.label, choice.symbol, on = choice.on, enabled = choice.disabled != true, stays = many == true) { pick(id, choice.id) } }) { pick(id, null) }

/** What the screen shows: its tabs and its views in one menu. The name on it is the more special one of the two. */
@Composable
fun ShowMenu(shell: Shell, part: Part, tabs: List<Choice> = emptyList(), tab: String? = null, views: List<Choice>, small: Boolean = false, modifier: Modifier = Modifier, seat: String? = shell.store.seat(part)) {
    val view = views.firstOrNull { it.on == true }
    val open = tabs.firstOrNull { it.id == tab } ?: tabs.firstOrNull()
    val label = if (open == null || tabs.size < 2) view?.label ?: open?.label ?: "View" else if (open.id == tabs[0].id) view?.label ?: open.label else open.label
    if (tabs.size < 2 && views.size < 2) {
        if (!small) (view ?: open)?.let { Words(it.label, modifier.padding(start = 4.dp).semantics { heading() }, Type.title, lines = 1) }
        return
    }
    fun entries(all: List<Choice>, name: String, on: String?) = all.map { choice -> Entry(choice.label, choice.symbol, on = choice.id == on, enabled = choice.disabled != true) { shell.haptics.play(Haptics.Kind.Selection); shell.store.act(part, name, choice.id, seat = seat) } }
    MenuBox({ (if (tabs.size > 1) entries(tabs, "tab", open?.id) + Entry() else emptyList()) + entries(views, "view", view?.id) }, modifier.semantics { testTag = part.name + "-view" }) {
        val act = { shell.haptics.play(Haptics.Kind.Soft); it() }
        if (small) SignButton(view?.symbol ?: "list.bullet", "View", act = act)
        else Pill(label, Modifier.semantics { contentDescription = "View: " + label }, view?.symbol ?: open?.symbol, act = act)
    }
}

/** What a search field has told the workspace, and what comes back from there: an answer to a letter of the hand, or news. */
class Echo {
    private val told = ArrayList<String>()
    /** False when the workspace has it already. */
    fun tells(words: String, value: String?): Boolean {
        if (value == null) return true
        if (words == (told.lastOrNull() ?: value)) return false
        told += words
        return true
    }
    /** What the field shows now: its own words, or others, if the list was filtered or cleared elsewhere. */
    fun hears(value: String, words: String): String {
        val at = told.indexOf(value)
        if (at >= 0) { repeat(at + 1) { told.removeAt(0) }; return words }
        told.clear()
        return value
    }
    /** Answers may come together as one. Whoever has paused has heard them all. */
    fun rest(value: String?, words: String) { if (value == words) told.clear() }
}

/** The field that opens under the controls. `field` names it where the workspace has several, `value` is what it searches for right now:
 *  without that the field begins empty and hears nothing back. */
@Composable
fun ScreenSearch(shell: Shell, part: Part, prompt: String, modifier: Modifier = Modifier, starts: Boolean = true, field: String? = null, value: String? = null, seat: String? = null, typed: (String) -> Unit = {}, go: () -> Unit = {}) {
    var words by rememberSaveable { mutableStateOf(value.orEmpty()) }
    val echo = remember { Echo() }
    LaunchedEffect(value) { if (value != null && value != words) words = echo.hears(value, words) else if (value != null) echo.hears(value, words) }
    LaunchedEffect(words, value) { delay(4000); echo.rest(value, words) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (starts) focus.requestFocus() }
    SearchLine(words, prompt, modifier.semantics { testTag = part.name + "-words" }, focus, go) {
        words = it
        if (!echo.tells(it, value)) return@SearchLine
        typed(it)
        val more = listOfNotNull(field).toTypedArray()
        if (seat != null) shell.store.act(part, "search", it, *more, seat = seat) else shell.store.act(part, "search", it, *more)
    }
}
