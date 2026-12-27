// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.Empty
import com.friedrichulrich.based.model.QuestionsModel
import com.friedrichulrich.based.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** The last try was refused, and what is wrong has yet to come into sight. `after`: how often sending had been refused before it. */
private class Refused(val after: Int)

private const val MISSED = "This was not sent. Your answers are still here, try again."

/** A form of a database, to be filled in. Questions, what is required and what is wrong come from the workspace
 *  (packages/database-ui/src/logic/form.ts), the fields are those of every sheet (FormSheet.kt). */
@Composable
internal fun QuestionScreen(shell: Shell, name: String, page: String, form: QuestionsModel, seat: String?, head: @Composable () -> Unit) {
    val store = shell.store
    val scope = rememberCoroutineScope()
    val manager = LocalFocusManager.current
    val spots = remember { Spots() }
    val state = rememberLazyListState()
    /** On its way: a second tap would send another, empty answer, and what is changed now would not be in it. */
    var sending by remember { mutableStateOf(false) }
    /** Counts them: an earlier one that ends late must not free the button of the next. */
    var turn by remember { mutableIntStateOf(0) }
    /** The last try never reached the workspace. Everything written is still there. */
    var lost by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<Refused?>(null) }
    val sent = form.done != null
    var was by remember { mutableStateOf(sent) }
    LaunchedEffect(sent) { if (sent == was) return@LaunchedEffect; was = sent; sending = false; if (sent) { manager.clearFocus(); store.haptics.play(Haptics.Kind.Success) }; state.scrollToItem(0) }
    // Until then the errors of the try before may still stand here. The answer may arrive before the words that say what is wrong.
    LaunchedEffect(refused) {
        val after = refused?.after ?: return@LaunchedEffect
        val now = withTimeoutOrNull(10_000) { snapshotFlow { store.lists[page]?.form }.first { it != null && (it.tries ?: 0) > after && (it.error != null || it.questions.any { question -> question.error != null }) } } ?: return@LaunchedEffect
        withFrameNanos {}
        val first = now.questions.distinctBy { it.id }.indexOfFirst { it.error != null }
        state.animateScrollToItem(if (first < 0) 2 else (if (now.error != null) 3 else 2) + first)
        refused = null
    }

    /** What is wrong is said by the workspace. Without an answer it never got there. */
    fun submit() {
        if (sending || sent) return
        sending = true
        val mine = ++turn
        lost = false
        refused = null
        store.haptics.play(Haptics.Kind.Light)
        manager.clearFocus()
        val before = form.tries ?: 0
        scope.launch {
            val answer = store.ask(Part.list, "press", "submit", seat = seat).text
            // Sent, the thanks take its place and let go of it. Unless they were lost with a workspace that was loaded anew: then the
            // form must not stay locked. It takes no second answer while the first one still has its thanks.
            if (answer == "true") { delay(5000); if (mine == turn) sending = false; return@launch }
            sending = false
            store.haptics.play(Haptics.Kind.Error)
            if (answer == "false") refused = Refused(before) else lost = true
        }
    }

    ScreenList(shell, name, Part.list, state) {
        item("top") { head() }
        val done = form.done
        if (done != null) { item("done") { EmptyScreen(shell, Empty(done.title, done.text, "checkmark.circle", done.button), "checkmark.circle") { store.act(Part.list, "press", "again", seat = seat) } }; return@ScreenList }
        // `submit` counts these two and the error when it looks for a question.
        item("intro") {
            Column(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 18.dp), Arrangement.spacedBy(4.dp)) {
                Words(form.title, Modifier.semantics { heading() }, Type.head)
                form.description?.let { Words(it, style = Type.sub, color = palette.quiet) }
            }
        }
        form.error?.let { error -> item("error") { Box(Modifier.padding(bottom = 18.dp)) { GroupPiece(true, true) { Wrong(error) } } } }
        // Nothing that can't be sent should be written, nor changed while it is on its way.
        form.questions.distinctBy { it.id }.forEach { question -> item("question/" + question.id) { QuestionCard(shell, question, spots, form.submit != null && !sending) { manager.clearFocus() } } }
        if (lost) item("lost") { Box(Modifier.padding(bottom = 18.dp)) { GroupPiece(true, true) { Wrong(MISSED) } } }
        item("send") {
            Column(Modifier.padding(horizontal = Margin).fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                MainButton(form.submit ?: "Submit", Modifier.fillMaxWidth().semantics { testTag = "form-submit" }, form.submit != null && !sending) { submit() }
                Words(form.responses, Modifier.fillMaxWidth(), Type.foot.digits(), palette.quiet, align = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun Wrong(text: String) = Trouble(text, Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.padding(horizontal = 16.dp, vertical = 14.dp))

@Composable
private fun QuestionCard(shell: Shell, question: QuestionsModel.Question, spots: Spots, enabled: Boolean, leave: () -> Unit) {
    val store = shell.store
    val choices = question.options?.choices.orEmpty()
    val many = question.options?.many == true
    val count = choices.size + question.items.size + if (question.error != null) 1 else 0
    Column(Modifier.padding(bottom = 18.dp)) {
        Row(Modifier.padding(horizontal = Margin + 4.dp).padding(bottom = 8.dp).semantics(mergeDescendants = true) { heading() }, Arrangement.spacedBy(8.dp)) {
            Words(question.title, Modifier.weight(1f).alignByBaseline(), Type.body.semi())
            if (question.required == true) Words("Required", Modifier.alignByBaseline(), Type.foot, palette.quiet)
        }
        @Composable fun Line(at: Int, choice: Choice, on: Boolean, press: () -> Unit) = GroupPiece(at == 0, at == count - 1) {
            Row(Modifier.fillMaxWidth().selectable(on, enabled, role = if (many) Role.Checkbox else Role.RadioButton) { leave(); store.haptics.play(Haptics.Kind.Selection); press() }.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Words(choice.label, Modifier.weight(1f))
                if (on) SignView("checkmark", color = palette.accent)
            }
        }
        if (many) choices.forEachIndexed { at, choice -> key(choice.id) { Answer(choice.on == true, { store.act(Part.list, "set", question.id, choice.id, it) }) { on, say -> Line(at, choice, on) { say(!on) } } } }
        // One answer for all rows, so two of them never have a tick. Chosen once more, it goes away again, as in the browser.
        else Answer(choices.firstOrNull { it.on == true }?.id ?: "", { store.act(Part.list, "set", question.id, it) }) { chosen, say ->
            Column { choices.forEachIndexed { at, choice -> key(choice.id) { Line(at, choice, chosen == choice.id) { say(if (chosen == choice.id) "" else choice.id) } } } }
        }
        question.items.forEachIndexed { index, item -> val at = choices.size + index; key(item.id) { GroupPiece(at == 0, at == count - 1) { FormRow(shell, Part.list, item, spots, enabled && item.disabled != true, false) {} } } }
        question.error?.let { error -> GroupPiece(count == 1, true) { Wrong(error) } }
        question.help?.let { Words(it, Modifier.padding(horizontal = Margin + 4.dp).padding(top = 8.dp), Type.foot, palette.quiet) }
    }
}
