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
import com.friedrichulrich.based.model.PeersModel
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
import com.friedrichulrich.based.model.Undo
import com.friedrichulrich.based.model.WaitingModel
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.model.shown
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/** A part of the workspace that Compose draws. The names are those of NativeParts (apps/web/src/mobile/nativeScreens.ts). */
@Suppress("EnumEntryName")
enum class Part { home, approval, waiting, inbox, request, ask, search, list, connected, calendar, form, thread, compose, chat, turns, asked, panel, page, text, peers, fields, run, subtasks, github, talk, graph, net, board, objects, frame, start }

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
        // Checked before anything changes: a gap keeps what stands, and the words of another conversation never come along.
        val come = patch.set.mapTo(HashSet()) { it.id }
        if (patch.order.any { it !in come && (patch.chat != chat || it !in held) }) return false
        if (patch.chat != chat) held.clear()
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

/** Something written for a new row that has not arrived: where it was to go, in which view of the list, and when. `spot`: the
 *  project and the day that view showed, `first`: the group at the top then, `unsure`: nobody can say any more whether it arrived. */
@Serializable
class UnsentRow(val title: String, val place: String, val seat: String?, val at: Long, val spot: String? = null, val first: String? = null, val unsure: Boolean = false)

/** The screens Compose draws, always as the workspace last described them. The same rules as ScreenStore.swift. */
@Stable
class Store(private val scope: CoroutineScope, val haptics: Haptics, private val drafts: DraftFiles? = null, private val send: (target: String, values: List<Any?>, done: ((JsonElement?) -> Unit)?) -> Unit) {
    /** Whose place a part takes right now. A tap takes it along (`from` in nativeScreens.ts): if something else stands there by
     *  the time it arrives, nothing happens, and the answer is null. Whatever is told later than it was meant (a coroutine, a
     *  sheet on its way down) or has several of a kind (areas, conversations, pages) names its seat itself. */
    fun seat(part: Part): String? = when (part) {
        Part.list -> listAt?.let { lists[it]?.seat }
        Part.form -> form?.seat
        Part.compose -> compose?.seat
        Part.chat -> chat?.seat
        Part.graph -> graph?.seat
        Part.start -> start?.seat
        else -> null
    }
    private fun call(part: Part, seat: String?, name: String, values: List<Any?>, done: ((JsonElement?) -> Unit)?) {
        if (seat != null) send("seated", listOf(part.name, seat, name) + values, done) else send("screens", listOf(part.name, name) + values, done)
    }

    /** A row waiting for its day. */
    class Dating(val row: RowModel, val action: RowAction, val seat: String?)

    var home by mutableStateOf<HomeModel?>(null); private set
    var approval by mutableStateOf<ApprovalModel?>(null); private set
    var waiting by mutableStateOf<WaitingModel?>(null); private set
    var inbox by mutableStateOf<InboxModel?>(null); private set
    var request by mutableStateOf<ApprovalModel?>(null); private set
    var ask by mutableStateOf<AskModel?>(null); private set
    var search by mutableStateOf<SearchModel?>(null); private set
    var calendar by mutableStateOf<CalendarModel?>(null); private set
    var form by mutableStateOf<FormModel?>(null); private set
    private val opening = Opening()
    /** Grows with every form that opens, also with the same one once more. */
    val formTurn: Int get() = opening.turn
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
    /** New rows no list could take, by page, in the order they were written. They wait there for a hand to send them. */
    val unsent = mutableStateMapOf<String, List<UnsentRow>>()
    fun keepRow(page: String, row: UnsentRow) { unsent[page] = (unsent[page].orEmpty() + row).sortedBy { it.at }; storeRows(page) }
    fun dropRow(page: String, row: UnsentRow) { val rest = unsent[page].orEmpty().filter { it !== row }; if (rest.isEmpty()) unsent.remove(page) else unsent[page] = rest; storeRows(page) }
    /** Which workspace this device holds. What was begun in another one does not belong here. */
    fun enter(room: String) { if (drafts?.enter(room) == true) { recalled.clear(); going.clear(); writing.clear(); unsent.clear() } }
    /** On their way, and without an answer yet. */
    private val going = HashMap<String, List<UnsentRow>>()
    /** What stands in the field, and the waiting row it takes the place of. */
    private val writing = HashMap<String, Pair<UnsentRow, UnsentRow?>>()
    fun writeRow(page: String, row: UnsentRow?, over: UnsentRow?) { if (row != null) writing[page] = row to over else if (writing.remove(page) == null) return; storeRows(page) }
    /** All three lie on the disk, in case the app ends before they arrived. */
    private fun storeRows(page: String) {
        val (row, over) = writing[page] ?: (null to null)
        drafts?.write(rowsOf(page), KeptDrafts(rows = unsent[page].orEmpty().filter { it !== over } + going[page].orEmpty().map { UnsentRow(it.title, it.place, it.seat, it.at, it.spot, it.first, true) } + listOfNotNull(row)))
    }
    private fun rowsOf(page: String) = "rows-" + page.replace("/", "--")
    private val recalled = HashSet<String>()
    /** What was still open when the app ended waits here again. */
    fun recallRows(page: String) {
        if (!recalled.add(page)) return
        val kept = drafts?.read(rowsOf(page))?.rows.orEmpty()
        if (kept.isNotEmpty()) unsent[page] = (unsent[page].orEmpty() + kept).sortedBy { it.at }
    }
    /** A new row for the list and the view it was written in. `done` hears whether it is there: only `true` says so, another list
     *  may have stood in its place by then. */
    fun addRow(page: String, row: UnsentRow, group: String, top: Boolean, done: (Boolean) -> Unit) {
        going[page] = going[page].orEmpty() + row
        storeRows(page)
        call(Part.list, row.seat, "add", listOf(row.title, group, top)) { going[page] = going[page].orEmpty().filter { one -> one !== row }; done(it.text == "true"); storeRows(page) }
    }
    /** Areas without a screen of their own, by address. */
    val panels = mutableStateMapOf<String, PanelModel>()
    /** Pages with text, also before their first words have arrived. */
    private val docs = HashMap<String, PageDoc>()
    fun doc(page: String): PageDoc = docs.getOrPut(page) { PageDoc(page, PageDrafts(page, drafts)) }
    /** The page others can write on at the same time. */
    private var live: PageDoc? = null
    /** Whiteboards, by page. Their surface asks them itself, only the bars belong to Compose. */
    private val boards = HashMap<String, BoardDoc>()
    fun board(page: String): BoardDoc = boards.getOrPut(page) { BoardDoc(page) }
    var dating by mutableStateOf<Dating?>(null)
    /** Screens at the start of a place. Its capsule says the name already, so they begin with their content. */
    var roots by mutableStateOf(setOf("home", "inbox")); private set
    /** A row on its way out of a part. Each time is one of its own, so the clock of an earlier one can't end a later one. */
    private class Away(val list: String)
    /** Rows swiped or ticked away, by id. The workspace takes a moment to agree, and until then they must not come back. */
    private var gone by mutableStateOf(emptyMap<String, Away>())

    /** False when the message can't be read, so the workspace learns that this shell is older than it is. `page`: that page is still open
     *  and no longer has this part. Without it a part that ends only means that its page has gone, and that one stays as it was. */
    fun take(name: String, value: JsonElement?, page: String? = null): Boolean {
        val part = Part.entries.firstOrNull { it.name == name } ?: return false
        val empty = value == null || value is JsonNull
        if (empty && page != null) when (part) {
            Part.fields -> docs[page]?.fields = null
            Part.run -> docs[page]?.run = null
            Part.subtasks -> docs[page]?.subtasks = null
            Part.github -> docs[page]?.github = null
            Part.talk -> docs[page]?.talk = null
            Part.connected -> links.remove(page)
            else -> Unit
        }
        when (part) {
            // A page that slides away uncovers the screen it came from, so these keep their last state.
            Part.home -> home = (read<HomeModel>(value) ?: return empty).also { settle(name, it.sections) }
            Part.inbox -> inbox = (read<InboxModel>(value) ?: return empty).also { settle(name, it.sections) }
            Part.search -> search = read(value) ?: return empty
            Part.list -> (read<ListModel>(value) ?: run { if (empty) listAt = null; return empty }).let { next ->
                val place = "list:" + next.page
                // Another view may show what left the one before.
                if (lists[next.page]?.seat != next.seat) gone = gone.filterValues { it.list != place }
                listAt = next.page; lists[next.page] = next; settleRows(place, next.shown)
            }
            Part.calendar -> calendar = (read<CalendarModel>(value) ?: return empty).also { next -> settleRows(name, next.days.flatMap { it.whole + it.rows }) }
            Part.thread -> (read<ThreadModel>(value) ?: return empty).let { threads[it.page] = it }
            Part.connected -> (read<ConnectedModel>(value) ?: return empty).let { links[it.page] = it }
            Part.chat -> chat = read(value) ?: return empty
            Part.turns -> return turns.take(read(value) ?: return empty)
            Part.asked -> asked = (read<AskedPart>(value) ?: if (empty) null else return false)?.turns.orEmpty().associateBy { it.id }
            Part.panel -> (read<PanelModel>(value) ?: return empty).let { panels[it.page] = it }
            Part.page -> (read<PageModel>(value) ?: return empty).let { doc(it.page).model = it }
            Part.text -> return (read<PagePatch>(value) ?: return empty).let { doc(it.page).take(it) }
            Part.peers -> {
                val next = read<PeersModel>(value) ?: if (empty) null else return false
                // Gone together with the connection. What stays drawn would point to where nobody writes.
                if (live?.id != next?.page) live?.peers = null
                live = next?.let { doc(it.page) }
                live?.peers = next?.peers
            }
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
            // What can't be read changes nothing: a sheet keeps what it shows until the workspace takes it away.
            Part.form -> { form = read(value) ?: if (empty) null else return false; opening.see(form?.id) }
            Part.compose -> compose = read(value) ?: if (empty) null else return false
            Part.approval -> approval = read(value) ?: if (empty) null else return false
            Part.waiting -> waiting = read(value) ?: if (empty) null else return false
            Part.request -> request = read(value) ?: if (empty) null else return false
            Part.ask -> ask = read(value) ?: if (empty) null else return false
            Part.frame -> frame = read(value) ?: if (empty) null else return false
            Part.start -> {
                val next = read<StartModel>(value)?.takeIf { model -> model.steps.any { it.id == model.at } }
                if (next == null && !empty) return false
                next?.steps?.forEach { startSteps[it.id] = it }
                start = next
            }
        }
        return true
    }

    /** A page that loads again starts from nothing: no sheet may stay that nobody answers. */
    fun reset() { approval = null; waiting = null; request = null; ask = null; form = null; opening.forget(); compose = null; frame = null; dating = null; gone = emptyMap(); listAt = null; live?.peers = null; live = null }
    /** The workspace itself was loaded again and doesn't know what it said before: a question of an agent would stay for good, and the
     *  numbers of the graph begin again. */
    fun restart() { reset(); asked = emptyMap(); graph = null; net = null }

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
            "page" -> { if (docs[id]?.drafts?.isEmpty != false) docs.remove(id); links.remove(id) }
        }
    }

    fun mark(screen: String, root: Boolean) { if (screen != "search" && (screen in roots) != root) roots = if (root) roots + screen else roots - screen }

    /** What stands large on the screen, for the bar once that has gone under it. Mail names itself "Mail" everywhere. */
    fun heading(screen: String?): String? = when {
        screen == "list:mail" -> lists["mail"]?.title
        screen?.startsWith("thread:") == true -> threads[screen.substring(7)]?.title
        // The bar says what the screen itself says: "Overview" is only a part of a project.
        screen?.startsWith("panel:") == true -> panels[screen.substring(6)]?.title
        else -> null
    }

    fun act(part: Part, name: String, vararg values: Any?, seat: String? = seat(part)) = call(part, seat, name, values.toList(), null)
    /** The same, with an answer. */
    suspend fun ask(part: Part, name: String, vararg values: Any?, seat: String? = seat(part)): JsonElement? =
        suspendCancellableCoroutine { wait -> call(part, seat, name, values.toList()) { if (wait.isActive) wait.resume(it) } }

    fun tap(part: Part, row: RowModel, seat: String? = seat(part)) {
        haptics.play(Haptics.Kind.Soft)
        tapped = System.nanoTime()
        act(part, "tap", row.id, seat = seat)
    }
    private var tapped: Long? = null
    /** A row was tapped a moment ago, and what it opens may still be on its way. */
    val opens: Boolean get() = tapped?.let { System.nanoTime() - it < 600_000_000 } == true

    fun run(action: RowAction, row: RowModel, part: Part, choice: String? = null, seat: String? = seat(part)) {
        if (action.day != null) {
            haptics.play(Haptics.Kind.Soft)
            dating = Dating(row, action, seat)
            return
        }
        // On its way out nothing else may happen to it.
        val place = if (part == Part.list) "list:$listAt" else part.name
        if (gone[row.id]?.list == place) return
        haptics.play(if (action.leaves == true) Haptics.Kind.Medium else Haptics.Kind.Soft)
        if (action.leaves == true) {
            val away = Away(place)
            gone = gone + (row.id to away)
            scope.launch { delay(3000); if (gone[row.id] === away) gone = gone - row.id }
        }
        if (choice != null) act(part, "action", row.id, action.id, choice, seat = seat) else act(part, "action", row.id, action.id, seat = seat)
    }

    /** Takes a change of a list back: this one, and no other that came after it. What was swiped away may return at once. */
    fun undo(note: Undo, seat: String? = seat(Part.list)) {
        haptics.play(Haptics.Kind.Light)
        gone = gone.filterValues { it.list != "list:$listAt" }
        act(Part.list, "note", *listOfNotNull(note.id).toTypedArray(), seat = seat)
    }

    /** Pulled down. The ring stays until the workspace has looked, but never longer than a few seconds. */
    suspend fun refresh(part: Part) { withTimeoutOrNull(8000) { ask(part, "refresh") } }

    /** Without those on their way out. `list`: only out of this one ("list:…"), as another list may show the same row. */
    fun rows(rows: List<RowModel>, list: String? = null): List<RowModel> = if (gone.isEmpty()) rows else rows.filter { row -> gone[row.id].let { it == null || list != null && it.list != list } }

    private fun settle(list: String, sections: List<Section>) = settleRows(list, sections.flatMap { it.rows })
    /** Only the list a row left can say that it is really gone. */
    private fun settleRows(list: String, rows: List<RowModel>) {
        if (gone.isEmpty()) return
        val here = rows.mapTo(HashSet()) { it.id }
        gone = gone.filter { (id, away) -> away.list != list || id in here }
    }
}
