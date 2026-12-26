// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.model.ApprovalModel
import com.friedrichulrich.based.model.AskModel
import com.friedrichulrich.based.model.AskedModel
import com.friedrichulrich.based.model.AskedPart
import com.friedrichulrich.based.model.BoardModel
import com.friedrichulrich.based.model.CalendarModel
import com.friedrichulrich.based.model.ChatModel
import com.friedrichulrich.based.model.ComposeModel
import com.friedrichulrich.based.model.ConnectedModel
import com.friedrichulrich.based.model.FieldsModel
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.model.FrameModel
import com.friedrichulrich.based.model.GithubModel
import com.friedrichulrich.based.model.GraphModel
import com.friedrichulrich.based.model.GraphNet
import com.friedrichulrich.based.model.HomeModel
import com.friedrichulrich.based.model.InboxModel
import com.friedrichulrich.based.model.ListModel
import com.friedrichulrich.based.model.PageModel
import com.friedrichulrich.based.model.PagePatch
import com.friedrichulrich.based.model.PanelModel
import com.friedrichulrich.based.model.RowAction
import com.friedrichulrich.based.model.RowModel
import com.friedrichulrich.based.model.RunLinkModel
import com.friedrichulrich.based.model.SearchModel
import com.friedrichulrich.based.model.Section
import com.friedrichulrich.based.model.StartModel
import com.friedrichulrich.based.model.SubtasksModel
import com.friedrichulrich.based.model.TalkModel
import com.friedrichulrich.based.model.ThreadModel
import com.friedrichulrich.based.model.TurnModel
import com.friedrichulrich.based.model.TurnsPatch
import com.friedrichulrich.based.model.WaitingModel
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.model.shown
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/** A part of the workspace that Compose draws. The names are those of NativeParts (apps/web/src/mobile/nativeScreens.ts). */
@Suppress("EnumEntryName")
enum class Part { home, approval, waiting, inbox, request, ask, search, list, connected, calendar, form, thread, compose, chat, turns, asked, panel, page, text, fields, run, subtasks, github, talk, graph, net, board, objects, frame, start }

/** One message, observed alone: while an answer grows, only its own view is drawn again. */
@Stable
class Turn(model: TurnModel) {
    val id = model.id
    var model by mutableStateOf(model)
}

/** What was said, in its order. */
@Stable
class Turns {
    var chat by mutableStateOf("")
        private set
    var all by mutableStateOf<List<Turn>>(emptyList())
        private set
    /** Grows with every change, so the view can follow the newest words. */
    var beat by mutableIntStateOf(0)
        private set
    private var held = HashMap<String, Turn>()

    /** False when a message is missing that was never sent. */
    fun take(patch: TurnsPatch): Boolean {
        for (next in patch.set) held[next.id]?.let { it.model = next } ?: run { held[next.id] = Turn(next) }
        val order = patch.order.mapNotNull { held[it] }
        held.keys.retainAll(patch.order.toSet())
        if (all.map { it.id } != patch.order) all = order
        chat = patch.chat
        beat++
        return order.size == patch.order.size
    }

    /** Something in it became taller without new words: a picture arrived. */
    fun grew() { beat++ }

    fun clear() { held.clear(); all = emptyList(); chat = "" }
}

/** Ticks the hand has just set. Each is seen for a moment before the workspace hears of it and its row goes. Whatever the hand
 *  does next waits behind it: the screen that takes the tick may be gone by then. */
class Ticks(private val scope: CoroutineScope, private val seen: Long = 350) {
    private class Tick(val tell: () -> Unit)
    private val waiting = ArrayList<Tick>()
    /** What a tick says itself must not hurry the ones behind it. */
    private var telling = false

    fun add(tell: () -> Unit) { val tick = Tick(tell); waiting += tick; scope.launch { delay(seen); if (waiting.remove(tick)) say(tick) } }
    fun flush() { while (!telling && waiting.isNotEmpty()) say(waiting.removeAt(0)) }
    private fun say(tick: Tick) { telling = true; try { tick.tell() } finally { telling = false } }
}

/** The screens Compose draws, always as the workspace last described them. The same rules as ScreenStore.swift. */
@Stable
class Store(private val scope: CoroutineScope, val haptics: Haptics, private val send: (values: List<Any?>, done: ((JsonElement?) -> Unit)?) -> Unit) {
    val ticks = Ticks(scope)
    private fun call(values: List<Any?>, done: ((JsonElement?) -> Unit)?) { ticks.flush(); send(values, done) }

    /** A row waiting for its day. */
    class Dating(val row: RowModel, val action: RowAction)

    var home by mutableStateOf<HomeModel?>(null); private set
    var approval by mutableStateOf<ApprovalModel?>(null); private set
    var waiting by mutableStateOf<WaitingModel?>(null); private set
    var inbox by mutableStateOf<InboxModel?>(null); private set
    var request by mutableStateOf<ApprovalModel?>(null); private set
    var ask by mutableStateOf<AskModel?>(null); private set
    var search by mutableStateOf<SearchModel?>(null); private set
    var calendar by mutableStateOf<CalendarModel?>(null); private set
    var form by mutableStateOf<FormModel?>(null); private set
    var compose by mutableStateOf<ComposeModel?>(null); private set
    var chat by mutableStateOf<ChatModel?>(null); private set
    /** The graph, and apart from it its pages with their places: those only come when they change. */
    var graph by mutableStateOf<GraphModel?>(null); private set
    var net by mutableStateOf<GraphNet?>(null); private set
    val turns = Turns()
    /** Where the page of an open artifact lies. */
    var frame: FrameModel? = null; private set
    /** What agents asked for in their answers, by answer. */
    var asked by mutableStateOf<Map<String, AskedModel>>(emptyMap()); private set
    /** Conversations by id, and what they are linked to by the id under which that arrives. */
    val threads = mutableStateMapOf<String, ThreadModel>()
    val links = mutableStateMapOf<String, ConnectedModel>()
    /** The first start and its tour, above everything else. The steps stay readable while one slides away. */
    var start by mutableStateOf<StartModel?>(null); private set
    val startSteps = mutableStateMapOf<String, StartModel.Step>()
    /** By page. The screens of the lists seen last stay as they were. */
    val lists = mutableStateMapOf<String, ListModel>()
    /** The list the workspace shows right now: only this one can take a new row. */
    var listAt by mutableStateOf<String?>(null); private set
    /** New rows no list could take, by page. They wait there for a hand to send them. */
    val unsent = mutableStateMapOf<String, List<String>>()
    fun keepRow(page: String, title: String) { unsent[page] = unsent[page].orEmpty() + title }
    fun nextRow(page: String): String {
        val all = unsent[page] ?: return ""
        if (all.size > 1) unsent[page] = all.drop(1) else unsent.remove(page)
        return all[0]
    }
    /** A new row for a group, or with `top` above all of them. It is never lost, and never lands where it wasn't meant. */
    fun addRow(page: String, title: String, group: String, top: Boolean) {
        val now = lists[page]
        if (now == null || listAt != page || !now.takes(group.takeIf { !top })) { keepRow(page, title); return }
        haptics.play(Haptics.Kind.Light)
        call(listOf(Part.list.name, "add", title, if (top) now.sections.firstOrNull { it.title != null }?.id ?: "" else group, top)) {
            // Answers come behind what the workspace sent before them: a list that is gone by now was gone before it could take the row.
            if (it.text == "false" || it.text == null && listAt != page) keepRow(page, title)
        }
    }
    /** Areas without a screen of their own, by address. */
    val panels = mutableStateMapOf<String, PanelModel>()
    /** Pages with text, also before their first words have arrived. */
    private val docs = HashMap<String, PageDoc>()
    fun doc(page: String): PageDoc = docs.getOrPut(page) { PageDoc(page) }
    /** Whiteboards, by page. Their surface asks them itself, only the bars belong to Compose. */
    private val boards = HashMap<String, BoardDoc>()
    fun board(page: String): BoardDoc = boards.getOrPut(page) { BoardDoc(page) }
    var dating by mutableStateOf<Dating?>(null)
    /** Screens at the start of a place. Its capsule says the name already, so they begin with their content. */
    var roots by mutableStateOf(setOf("home", "inbox")); private set
    /** A row on its way out of a part. Each time is one of its own, so the clock of an earlier one can't end a later one. */
    private class Away(val part: Part)
    /** Rows swiped or ticked away, by id. The workspace takes a moment to agree, and until then they must not come back. */
    private var gone by mutableStateOf(emptyMap<String, Away>())

    /** False when the message can't be read, so the workspace learns that this shell is older than it is. */
    fun take(name: String, value: JsonElement?): Boolean {
        val part = Part.entries.firstOrNull { it.name == name } ?: return false
        val empty = value == null || value is JsonNull
        when (part) {
            // A page that slides away uncovers the screen it came from, so these keep their last state.
            Part.home -> home = (read<HomeModel>(value) ?: return empty).also { settle(part, it.sections) }
            Part.inbox -> inbox = (read<InboxModel>(value) ?: return empty).also { settle(part, it.sections) }
            Part.search -> search = read(value) ?: return empty
            Part.list -> (read<ListModel>(value) ?: run { if (empty) listAt = null; return empty }).let { listAt = it.page; lists[it.page] = it; settleRows(part, it.shown) }
            Part.calendar -> calendar = (read<CalendarModel>(value) ?: return empty).also { next -> settleRows(part, next.days.flatMap { it.whole + it.rows }) }
            Part.thread -> (read<ThreadModel>(value) ?: return empty).let { threads[it.page] = it }
            Part.connected -> (read<ConnectedModel>(value) ?: return empty).let { links[it.page] = it }
            Part.chat -> chat = read(value) ?: return empty
            Part.turns -> return turns.take(read(value) ?: return empty)
            Part.asked -> { val next = read<AskedPart>(value); asked = next?.turns.orEmpty().associateBy { it.id }; return empty || next != null }
            Part.panel -> (read<PanelModel>(value) ?: return empty).let { panels[it.page] = it }
            Part.page -> (read<PageModel>(value) ?: return empty).let { doc(it.page).model = it }
            Part.text -> return (read<PagePatch>(value) ?: return empty).let { doc(it.page).take(it) }
            Part.fields -> (read<FieldsModel>(value) ?: return empty).let { doc(it.page).fields = it }
            Part.run -> (read<RunLinkModel>(value) ?: return empty).let { doc(it.page).run = it }
            Part.subtasks -> (read<SubtasksModel>(value) ?: return empty).let { doc(it.page).subtasks = it }
            Part.github -> (read<GithubModel>(value) ?: return empty).let { doc(it.page).github = it }
            Part.talk -> (read<TalkModel>(value) ?: return empty).let { doc(it.page).talk = it }
            Part.graph -> graph = read(value) ?: return empty
            Part.net -> net = GraphNet.read(value) ?: return empty
            Part.board -> (read<BoardModel>(value) ?: return empty).let { board(it.page).model = it }
            // By hand: a stroke has thousands of numbers, and none of them needs a type of its own.
            Part.objects -> return (value as? JsonObject)?.let { patch -> patch["page"].text?.let { board(it).take(patch) } } ?: empty
            Part.form -> { form = read(value); return empty || form != null }
            Part.compose -> { compose = read(value); return empty || compose != null }
            Part.approval -> { approval = read(value); return empty || approval != null }
            Part.waiting -> { waiting = read(value); return empty || waiting != null }
            Part.request -> { request = read(value); return empty || request != null }
            Part.ask -> { ask = read(value); return empty || ask != null }
            Part.frame -> { frame = read(value); return empty || frame != null }
            Part.start -> {
                val next = read<StartModel>(value)?.takeIf { model -> model.steps.any { it.id == model.at } }
                next?.steps?.forEach { startSteps[it.id] = it }
                start = next
                return empty || next != null
            }
        }
        return true
    }

    /** A page that loads again starts from nothing: no sheet may stay that nobody answers. */
    fun reset() { approval = null; waiting = null; request = null; ask = null; form = null; compose = null; frame = null; dating = null; asked = emptyMap(); gone = emptyMap(); listAt = null; unsent.clear() }

    /** The first start needs no bars and outlives them. Only a page that loads anew ends it. */
    fun endStart() { start = null }
    /** Once it is out of sight. */
    fun forgetStart() { if (start == null) startSteps.clear() }

    /** `screen` is a list, a page or a conversation: "list:…", "page:…", "thread:…", "chat:…", "panel:…". */
    fun forget(screen: String) {
        val id = screen.substringAfter(':')
        when (screen.substringBefore(':')) {
            "thread" -> threads.remove(id)?.links?.let(links::remove)
            // There is one conversation at a time: another one may already stand in its place.
            "chat" -> if (chat?.page == id) { chat = null; turns.clear(); asked = emptyMap() }
            "panel" -> panels.remove(id)
            "list" -> lists.remove(id)
            // A stroke nobody has answered yet waits here for its board.
            "board" -> if (boards[id]?.strokes?.isEmpty() == true) boards.remove(id)
            // Nor is anything lost that was written and not sent.
            "page" -> { if (docs[id]?.let { it.drafts.isEmpty() && it.refused.isEmpty() } != false) docs.remove(id); links.remove(id) }
        }
    }

    fun mark(screen: String, root: Boolean) { if (screen != "search" && (screen in roots) != root) roots = if (root) roots + screen else roots - screen }

    /** What stands large on the screen, for the bar once that has gone under it. Mail names itself "Mail" everywhere. */
    fun heading(screen: String?): String? = when {
        screen == "list:mail" -> lists["mail"]?.title
        screen?.startsWith("thread:") == true -> threads[screen.substring(7)]?.title
        else -> null
    }

    fun act(part: Part, name: String, vararg values: Any?) = call(listOf(part.name, name, *values), null)
    /** The same, with an answer. */
    suspend fun ask(part: Part, name: String, vararg values: Any?): JsonElement? =
        suspendCancellableCoroutine { wait -> call(listOf(part.name, name, *values)) { if (wait.isActive) wait.resume(it) } }

    fun tap(part: Part, row: RowModel) {
        haptics.play(Haptics.Kind.Soft)
        act(part, "tap", row.id)
    }

    fun run(action: RowAction, row: RowModel, part: Part, choice: String? = null) {
        if (action.day != null) {
            haptics.play(Haptics.Kind.Soft)
            dating = Dating(row, action)
            return
        }
        // A tick may still wait to be told. If it took the row, nothing else may happen to it: ticked and swiped at once is one of the two.
        ticks.flush()
        if (row.id in gone) return
        haptics.play(if (action.leaves == true) Haptics.Kind.Medium else Haptics.Kind.Soft)
        if (action.leaves == true) {
            val away = Away(part)
            gone = gone + (row.id to away)
            scope.launch { delay(3000); if (gone[row.id] === away) gone = gone - row.id }
        }
        if (choice != null) act(part, "action", row.id, action.id, choice) else act(part, "action", row.id, action.id)
    }

    /** Takes the last change of a list back. What was swiped away may return at once. */
    fun undo() {
        haptics.play(Haptics.Kind.Light)
        gone = emptyMap()
        act(Part.list, "note")
    }

    /** Pulled down. The ring stays until the workspace has looked, but never longer than a few seconds. */
    suspend fun refresh(part: Part) { withTimeoutOrNull(8000) { ask(part, "refresh") } }

    fun rows(rows: List<RowModel>): List<RowModel> = if (gone.isEmpty()) rows else rows.filter { it.id !in gone }

    private fun settle(part: Part, sections: List<Section>) = settleRows(part, sections.flatMap { it.rows })
    /** Only the part a row left can say that it is really gone. */
    private fun settleRows(part: Part, rows: List<RowModel>) {
        if (gone.isEmpty()) return
        val here = rows.mapTo(HashSet()) { it.id }
        gone = gone.filter { (id, away) -> away.part != part || id in here }
    }
}
