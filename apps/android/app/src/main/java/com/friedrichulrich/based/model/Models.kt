// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive

// What the workspace says about a screen (apps/web/src/mobile/nativeScreens.ts), the same parts the iPhone gets
// (apps/mobile/ios/App/Screens). Data and rules stay there: these types only hold what is to be seen, and every tap goes
// back with the id of its row.

/** New fields of a newer workspace are passed over, a missing one that is needed makes the part unreadable. */
val Reader = Json { ignoreUnknownKeys = true }

inline fun <reified T> read(value: JsonElement?): T? =
    if (value == null || value is JsonNull) null else runCatching { Reader.decodeFromJsonElement<T>(value) }.getOrNull()

@Serializable data class Lead(
    val symbol: String? = null, val emoji: String? = null, val letter: String? = null, val state: String? = null,
    val part: Double? = null, val check: Boolean? = null, val on: Boolean? = null,
    /** The colour of a page, the same as on its card on Home (nativeTone). */
    val tone: String? = null,
)

/** `leaves`: the row goes away. `quiet`: puts something aside, decides nothing. `day`: a question for a day, "" while there is none. */
@Serializable data class RowAction(
    val id: String, val label: String, val symbol: String? = null, val danger: Boolean? = null, val edge: String? = null,
    val leaves: Boolean? = null, val quiet: Boolean? = null, val choices: List<Choice>? = null, val day: String? = null,
)

/** What a card of a gallery shows above its name. */
@Serializable data class Cover(val image: String? = null, val text: String? = null, val emoji: String? = null, val color: String? = null)

@Serializable data class RowModel(
    val id: String, val title: String, val detail: String? = null, val end: String? = null, val tone: String? = null,
    val lead: Lead? = null, val unread: Boolean? = null, val strong: Boolean? = null, val actions: List<RowAction>? = null, val cover: Cover? = null,
    /** First and last day on a timeline. */
    val span: List<Int>? = null,
    /** An event: when it ends (`end` says when it begins), the colour of its calendar, whether another one takes the same time. */
    val until: String? = null, val tint: String? = null, val clash: Boolean? = null, val free: Boolean? = null,
    /** Its place in the day: minutes from and to, its column and how many share the width. `moves`: it may be dragged. */
    val spot: List<Int>? = null, val moves: Boolean? = null,
    /** A conversation: how its last message begins, and small signs beside the time. */
    val preview: String? = null, val marks: List<String>? = null,
    /** In a table: what stands in the columns after the first. */
    val cells: List<CellModel>? = null,
    /** Its address on GitHub. */
    val link: String? = null,
    /** Only to read, so no button (a step of a plan in "Ask Based"). */
    val plain: Boolean? = null,
)

@Serializable data class Section(
    val id: String, val title: String? = null, val cards: Boolean? = null, val state: String? = null, val count: Int? = null,
    val open: Boolean? = null, val rows: List<RowModel>, val tiles: Boolean? = null, val faces: Boolean? = null,
)

@Serializable data class Fact(val label: String, val value: String)
@Serializable data class Choice(
    val id: String, val label: String, val detail: String? = null, val on: Boolean? = null, val symbol: String? = null,
    val choices: List<Choice>? = null, val many: Boolean? = null, val disabled: Boolean? = null,
)
@Serializable data class Press(
    val id: String, val label: String, val primary: Boolean? = null, val quiet: Boolean? = null, val symbol: String? = null, val disabled: Boolean? = null,
)
/** A hint with its own buttons, above a list or at a message. */
@Serializable data class Note(
    val id: String, val title: String? = null, val lines: List<String>, val symbol: String? = null, val danger: Boolean? = null,
    val warn: String? = null, val buttons: List<Press>,
)
@Serializable data class Empty(val title: String, val text: String, val symbol: String? = null, val button: String? = null)

@Serializable data class HomeModel(val title: String, val date: String, val sections: List<Section>, val note: String? = null)
@Serializable data class WaitingModel(val rows: List<RowModel>)

@Serializable data class ApprovalModel(
    val key: String, val who: String, val action: String, val title: String, val fields: List<Fact>, val body: String? = null,
    val details: List<Fact>, val note: String? = null, val busy: Boolean, val checked: Boolean, val error: String? = null,
    val decide: Boolean, val always: Boolean? = null, val open: String? = null,
    /** Another decision of the same answer is on its way. */
    val hold: Boolean? = null,
    /** What it allows cannot be taken back. Then the button says so and is not the blue one. */
    val forever: Boolean? = null,
)

/** What agents asked for in their answers (apps/web/src/mobile/NativeChatRequests.tsx). */
@Serializable data class AskedPart(val page: String, val chat: String, val turns: List<AskedModel>)
@Serializable data class AskedModel(
    val id: String, val line: String? = null, val outcomes: List<Outcome>, val pages: Pages? = null, val asks: List<ApprovalModel>,
    val more: String? = null, val error: String? = null,
    /** How many decisions wait here: another one in the same answer is news too. */
    val waits: Int? = null,
) {
    @Serializable data class Outcome(val id: String, val state: String, val label: String, val text: String, val reason: String? = null)
    @Serializable data class Page(val id: String, val page: String, val title: String, val detail: String? = null, val on: Boolean)
    /** `key` names the ticked pages as they stand here. With `all` some are hidden: first show them, then decide. */
    @Serializable data class Pages(
        val key: String, val title: String, val text: String, val rows: List<Page>, val all: String? = null, val allow: String, val deny: String,
        val status: String? = null, val missed: String? = null, val busy: Boolean? = null, val off: Boolean? = null,
    )
}

/** The place of an artifact, in CSS pixels of the workspace (apps/web/src/mobile/ArtifactFrame.tsx). Another `id` is another page.
 *  `look`: colours and type, once they changed under the page while it runs. */
@Serializable data class FrameModel(val id: String, val shown: Boolean, val x: Double, val y: Double, val width: Double, val height: Double, val look: String? = null)

@Serializable data class InboxModel(
    val title: String, val views: List<Choice>, val view: String, val filters: List<Choice>? = null, val filter: String? = null,
    val sections: List<Section>, val empty: Empty? = null,
)

/** A piece of an answer. */
@Serializable data class Block(
    val kind: String, val text: String? = null, val level: Int? = null, val mark: String? = null, val depth: Int? = null,
    val cells: List<String>? = null, val head: Boolean? = null,
    /** A picture: what it is loaded by, and where it lies if that is somewhere else. */
    val src: String? = null, val host: String? = null,
    /** An item that goes on after a picture: no mark of its own. */
    val rest: Boolean? = null,
)

@Serializable data class AskModel(
    val title: String, val placeholder: String, val ideas: List<RowModel>, val about: About? = null, val suggest: List<RowModel>,
    val draft: Draft, val status: Status? = null, val steps: List<RowModel>, val lines: List<String>, val answer: List<Block>,
    val buttons: List<Press>, val sources: List<RowModel>, val notice: Notice? = null, val error: String? = null,
    val writable: Boolean, val sending: Boolean, val working: Boolean,
    /** Which request in which state stands here. A button takes it along, so a tap never counts for the next one. */
    val key: String = "",
    /** "+" at the field, and what of it goes along with the next question. */
    val menu: List<Choice>? = null, val chips: List<Choice>? = null,
) {
    @Serializable data class About(val title: String, val on: Boolean)
    /** `over`: what the workspace knew to stand in the field when it put this there. Anything else there is newer. */
    @Serializable data class Draft(val text: String, val rev: Int, val over: List<String>? = null)
    @Serializable data class Status(val state: String, val text: String)
    @Serializable data class Notice(val text: String, val button: String? = null)
    /** A request stands here, whatever became of it. */
    val asked: Boolean get() = key.isNotEmpty() || status != null || answer.isNotEmpty()
}

@Serializable data class SearchModel(
    val sections: List<Section>, val chips: List<Choice>, val status: String? = null, val empty: Empty? = null, val retry: Boolean? = null,
)

/** The first section holds the rows of `day`. Days count from 1970, `marks` has the busy ones. */
@Serializable data class Month(val day: Int, val today: Int, val weekStart: Int, val marks: Map<String, Int>)
@Serializable data class Axis(val from: Int, val to: Int, val today: Int, val scale: String, val major: List<Tick>, val minor: List<Tick>)
/** Arrives as `[day, label]`. */
@Serializable(with = TickReader::class) data class Tick(val day: Int, val label: String)
object TickReader : KSerializer<Tick> {
    override val descriptor = buildClassSerialDescriptor("Tick")
    override fun deserialize(decoder: Decoder): Tick {
        val pair = (decoder as JsonDecoder).decodeJsonElement() as JsonArray
        return Tick(pair[0].jsonPrimitive.int, pair[1].jsonPrimitive.content)
    }
    override fun serialize(encoder: Encoder, value: Tick) = encoder.encodeSerializableValue(String.serializer(), value.label)
}

/** `id`: which change it takes back. It goes back with the tap, as the next one may stand there by then. */
@Serializable data class Undo(val text: String, val button: String, val id: Int? = null)

/** The list of a database, tasks among them. `page` says which one. */
@Serializable data class ListModel(
    val page: String, val layout: Layout? = null, val title: String, val detail: String? = null, val icon: String? = null,
    val tabs: List<Choice>? = null, val tab: String? = null, val scopes: List<Choice>? = null, val scope: String? = null,
    val views: List<Choice>, val tools: List<Choice>, val sections: List<Section>,
    val searching: Boolean? = null, val more: Boolean? = null, val sortable: Boolean? = null, val create: Create? = null,
    val note: Undo? = null, val empty: Empty? = null, val month: Month? = null, val axis: Axis? = null, val cards: String? = null,
    val scopeLabel: String? = null, val scopeSymbol: String? = null, val notes: List<Note>? = null, val picks: Picks? = null,
    /** What a view of its own kind shows (Views.kt). With lanes `sections` are only the heads of the columns. */
    val lanes: List<LaneModel>? = null, val columns: List<ColumnModel>? = null, val chart: ChartModel? = null, val map: PlacesModel? = null,
    val form: QuestionsModel? = null, val dashboard: DashboardModel? = null,
    /** A tap on the title changes the name. */
    val renames: Boolean? = null,
    /** Whose place this takes, as the workspace named it. Goes back with every tap: by then something else may stand there. */
    val seat: String? = null,
) {
    /** Several rows are being chosen: a tap chooses, `buttons` say what can be done with them. */
    @Serializable data class Picks(val ids: List<String>, val title: String, val all: String? = null, val done: String, val buttons: List<RowAction>)
    @Serializable enum class Layout {
        @SerialName("board") Board, @SerialName("gallery") Gallery, @SerialName("calendar") Calendar, @SerialName("timeline") Timeline,
        @SerialName("table") Table, @SerialName("chart") Chart, @SerialName("map") Map, @SerialName("form") Form, @SerialName("dashboard") Dashboard,
    }
    @Serializable data class Create(val label: String, val rev: Int)
    /** Can a new row go into this group, or without one above all of them? */
    fun takes(group: String?) = create != null && (group == null || sections.any { it.id == group } || lanes.orEmpty().any { lane -> lane.sections.any { it.id == group } })
}

/** The calendar (apps/web/src/mobile/NativeCalendar.tsx). Times are minutes of the day. */
@Serializable data class CalendarModel(
    val title: String, val layout: Layout, val views: List<Choice>, val tools: List<Choice>, val day: Int, val today: Int,
    val weekStart: Int, val columns: Int, val zoom: Double, val work: List<Int>? = null, val open: Int,
    val days: List<Day>, val marks: Map<String, Int>, val searching: Boolean? = null, val more: Boolean? = null,
    val create: Boolean? = null, val note: Undo? = null, val empty: Empty? = null, /** The first day that is loaded, and the one after the last. */ val range: List<Int>? = null,
) {
    /** Whether a day without anything is a free one. */
    fun knows(day: Int) = range == null || range.size != 2 || day in range[0] until range[1]
    @Serializable enum class Layout { @SerialName("day") Day, @SerialName("days") Days, @SerialName("month") Month, @SerialName("list") List }
    /** `whole`: all day and due. */
    @Serializable data class Day(val day: Int, val label: String, val whole: List<RowModel>, val rows: List<RowModel>)
    fun on(day: Int) = days.firstOrNull { it.day == day }
    fun week(of: Int) = of - Math.floorMod(weekday(of) - weekStart, 7)
    companion object {
        /** 0 is Sunday; the first of January 1970 was a Thursday. */
        fun weekday(day: Int) = Math.floorMod(day + 4, 7)
    }
}

// A page with text

/** Title and what stands around the text (apps/web/src/mobile/NativePage.tsx). */
@Serializable data class PageModel(
    val page: String, val title: String, val icon: String? = null, val iconImage: String? = null, val detail: String? = null, val cover: String? = null,
    val readOnly: Boolean? = null, val links: List<RowModel>, val linksTitle: String? = null, val focus: Focus? = null, val find: Int? = null,
    /** Why the page can only be read, and the way out. */
    val notes: List<Note>? = null,
    /** Its text did not arrive, also when it was sent again. */
    val stuck: Boolean? = null,
) {
    @Serializable data class Focus(val at: String, val rev: Double)
}

/** One block of a page, as a line of the text (apps/web/src/mobile/pageText.ts). */
@Serializable data class PageLine(
    val id: String, val kind: String, val depth: Int, val runs: List<Run>? = null, val mark: String? = null, val on: Boolean? = null, val folds: Boolean? = null,
    val color: String? = null, val box: String? = null, val boxColor: String? = null, val thing: Thing? = null,
) {
    @Serializable data class Run(val t: String, val m: String? = null, val color: String? = null, val link: String? = null, val atom: Boolean? = null)
    @Serializable data class Thing(val title: String, val detail: String? = null, val lead: Lead? = null, val image: String? = null, val divider: Boolean? = null, val link: String? = null, val table: Boolean? = null, val card: ThingCard? = null)
    val text: String get() = if (thing != null) "\uFFFC" else runs.orEmpty().joinToString("") { it.t }
}
@Serializable data class PageSuggestion(val id: String, val title: String, val detail: String? = null, val lead: Lead? = null)

/** From line `at` on, `gone` lines go and `lines` come. `ack` is the last edit of ours it contains. */
@Serializable data class PagePatch(
    val page: String, val feed: String, val rev: Int, val ack: Int, val first: Boolean? = null, val at: Int, val gone: Int,
    val lines: List<PageLine>, val caret: Caret? = null, val suggest: List<PageSuggestion>? = null, val begin: String? = null,
    /** Tables that changed, and the cell where writing goes on. */
    val tables: List<PageTablePatch>? = null, val cell: PageCell? = null,
    /** With `first`: our edit of this number was not taken. What it said stands only here. */
    val refused: Int? = null,
) {
    @Serializable data class Caret(val from: Int, val to: Int)
}

/** A property of a row. What a field may become is decided by the workspace (apps/web/src/mobile/NativeFields.tsx). */
@Serializable data class PropertyModel(
    val id: String, val label: String, val text: String, val symbol: String, val edit: String? = null, val source: String? = null, val keys: String? = null,
    val unit: String? = null, val on: Boolean? = null, val choices: List<Choice>? = null, val many: Boolean? = null, val date: Date? = null, val link: String? = null,
    val pages: List<Linked>? = null, val pills: List<Pill>? = null, val state: String? = null,
    /** It has a list of its own below the text: the sub-tasks. */
    val listed: Boolean? = null,
) {
    @Serializable data class Pill(val label: String, val color: String)
    @Serializable data class Date(val start: String, val end: String? = null, val time: Boolean? = null)
    @Serializable data class Linked(val id: String, val label: String)
    /** A box without its tick is an answer too: taken away it would be gone right after the tap. */
    val empty: Boolean get() = text.isEmpty() && on == null && pills == null
}
@Serializable data class FieldsModel(val page: String, val fields: List<PropertyModel>, val failed: String? = null)
@Serializable data class RunLinkModel(val page: String, val row: RowModel)
@Serializable data class SubtasksModel(val page: String, val rows: List<RowModel>, val done: Int, val create: Boolean? = null)
@Serializable data class TalkModel(
    val page: String, val items: List<Post>, val quick: List<Choice>, val writable: Boolean? = null, val assign: Boolean? = null, val busy: Boolean? = null, val error: String? = null,
    /** The post somebody came here for. */
    val focus: String? = null,
) {
    @Serializable data class Post(
        val id: String, val who: String, val `when`: String, val text: List<Block>? = null, val source: String? = null, val state: String? = null, val line: String? = null,
    )
}
/** What a search inside a field finds. */
@Serializable data class FoundModel(val choices: List<Choice>, val add: String? = null, val hint: String? = null)

/** An entry of a menu. Without words it divides, with a heading it names what follows. */
@Serializable data class MenuItem(
    val label: String? = null, val symbol: String? = null, val detail: String? = null, val heading: String? = null,
    val checked: Boolean? = null, val disabled: Boolean? = null, val danger: Boolean? = null,
)

/** A sheet with fields (apps/web/src/mobile/nativeForm.ts). No field decides anything itself. */
@Serializable data class FormModel(
    val id: String, val title: String, val lead: Head? = null, val sections: List<Part>, val save: Save? = null, val close: String? = null,
    val busy: Boolean? = null, val error: String? = null, val half: Boolean? = null, val dirty: Boolean? = null,
    val search: Search? = null, val tabs: Tabs? = null,
    /** One page deeper: at the top left the arrow leads back, told by `press` with this id. */
    val back: String? = null,
    /** Whose place this takes, as the workspace named it. Goes back with every tap: by then something else may stand there. */
    val seat: String? = null,
) {
    @Serializable data class Head(val title: String, val lines: List<String>, val tint: String? = null)
    @Serializable data class Save(val label: String, val disabled: Boolean? = null, val id: String? = null)
    /** `fold` names the button that opens and closes the section, `count` is what it holds then. `form` opened between the others by a tap. */
    @Serializable data class Part(
        val id: String, val title: String? = null, val note: String? = null, val count: String? = null, val fold: String? = null,
        val open: Boolean? = null, val form: Boolean? = null, val items: List<Item>,
    )
    @Serializable data class Point(val label: String, val value: Double)
    @Serializable data class Search(val placeholder: String, val value: String, val id: String? = null)
    @Serializable data class Tabs(val id: String, val choices: List<Choice>, val free: Boolean? = null)
    @Serializable data class Item(
        val id: String, val kind: String, val label: String, val symbol: String? = null, val detail: String? = null, val disabled: Boolean? = null,
        val value: String? = null, val placeholder: String? = null, val keys: String? = null, val long: Boolean? = null, val focus: Boolean? = null,
        val on: Boolean? = null, val choices: List<Choice>? = null, val time: String? = null, val min: String? = null, val none: String? = null,
        val link: Boolean? = null, val role: String? = null, val people: List<Choice>? = null, val row: RowModel? = null, val tap: Boolean? = null,
        val bold: Boolean? = null, val tone: String? = null, val blocks: List<Block>? = null, val items: List<MenuItem>? = null,
        val points: List<Point>? = null, val named: Boolean? = null, val fills: String? = null, val problem: String? = null, val lines: List<MailLine>? = null, val rev: Int? = null,
        /** A secret the workspace has already and does not send along. */
        val filled: Boolean? = null,
        /** The tap leads to another page of the sheet. */
        val more: Boolean? = null,
        /** One may speak into this field. */
        val dictate: Boolean? = null,
        /** Pages from the camera are wanted here as one PDF, and under this name they arrive. */
        val scan: String? = null,
        /** It takes along what stands in the form, so it waits for words and files still on their way. */
        val waits: Boolean? = null,
    )
}

/** Every area without a screen of its own (apps/web/src/mobile/nativeMirror.ts). */
@Serializable data class PanelModel(
    val page: String, val title: String, val detail: String? = null, val loading: Boolean? = null, val tabs: FormModel.Tabs? = null,
    val search: FormModel.Search? = null, val tools: List<FormModel.Item>? = null, val sections: List<FormModel.Part>, val empty: Blank? = null,
) {
    @Serializable data class Blank(
        val title: String, val text: String, val symbol: String? = null, val button: String? = null, val press: String? = null,
        val other: String? = null, val pressOther: String? = null,
    )
}

@Serializable data class MailFile(val id: String, val name: String, val size: String, val symbol: String, val image: Boolean? = null)

/** A conversation by mail (apps/web/src/mobile/NativeMail.tsx). `links`: the id under which `connected` arrives. */
@Serializable data class ThreadModel(
    val page: String, val title: String, val links: String? = null, val loading: Boolean? = null, val error: String? = null,
    val notes: List<Note>, val messages: List<Message>, val buttons: List<Press>,
) {
    /** Folded only its head. `html` changes with the document that `document` gives for it. */
    @Serializable data class Message(
        val id: String, val who: String, val letter: String, val address: String, val time: String, val snippet: String, val open: Boolean,
        @SerialName("when") val at: String? = null, val to: String? = null, val text: String? = null, val quoted: String? = null, val html: String? = null,
        val notes: List<Note>? = null, val details: List<Fact>? = null, val files: List<MailFile>? = null, val tools: List<Choice>? = null, val paper: Boolean? = null,
    )
}

@Serializable data class ConnectedModel(val page: String, val sections: List<Section>, val tools: List<Choice>, val note: Hint? = null) {
    @Serializable data class Hint(val text: String, val button: String? = null)
}

/** A mail being written (apps/web/src/mobile/NativeCompose.tsx). */
@Serializable data class ComposeModel(
    val id: String, val title: String, val from: Pick? = null, val to: List<Choice>, val cc: List<Choice>, val bcc: List<Choice>, val copies: Boolean,
    val subject: String, val text: String, val quoted: String? = null, val focus: String, val files: List<MailFile>, val originals: Originals? = null,
    val weight: String? = null, val signature: Signature? = null, val signatures: Pick? = null, val delivery: Pick? = null, val after: Pick? = null,
    val problems: Map<String, String>, val error: String? = null, val busy: Boolean? = null, val dirty: Boolean? = null, val send: String,
    val body: MailBody? = null, val suggest: Suggest? = null,
    /** It is saved as soon as the files have been read. */
    val saves: Boolean? = null,
    /** Whose place this takes, as the workspace named it. Goes back with every tap: by then something else may stand there. */
    val seat: String? = null,
) {
    /** What an "@" at the caret may mean. */
    @Serializable data class Suggest(val rows: List<PageSuggestion>, val note: String? = null)
    @Serializable data class Pick(val value: String, val choices: List<Choice>, val day: String? = null, val time: String? = null, val note: String? = null) {
        val label: String get() = choices.firstOrNull { it.id == value }?.label ?: ""
    }
    @Serializable data class Originals(val title: String, val choices: List<Choice>)
    @Serializable data class Signature(val on: Boolean, val text: String)
}

/** What stands around a conversation with Based (apps/web/src/mobile/NativeChat.tsx). */
@Serializable data class ChatModel(
    val page: String, val title: String, val loading: Boolean? = null, val empty: Empty? = null, val error: String? = null, val detail: String? = null,
    val notes: List<Note>, val queue: List<Waiting>, val approval: ApprovalModel? = null, val focus: Focus? = null, val field: Field? = null,
    /** Whose place this takes, as the workspace named it. Goes back with every tap: by then something else may stand there. */
    val seat: String? = null,
) {
    @Serializable data class Waiting(val id: String, val text: String)
    @Serializable data class Focus(val at: String, val rev: Int)
    /** The text belongs to one chat. When that or `rev` changes, the field takes it over. */
    @Serializable data class Draft(val id: String, val text: String, val rev: Int, val over: List<String>? = null)
    @Serializable data class Field(
        val placeholder: String, val draft: Draft, val suggest: List<RowModel>, val chips: List<Choice>, val menu: List<Choice>,
        val model: String? = null, val logo: String? = null, val running: Boolean? = null, val send: Boolean, val write: Boolean,
    )
}

@Serializable data class TurnModel(
    val id: String, val kind: String, val runs: List<Run>? = null, val tag: String? = null, val about: String? = null, val label: String? = null,
    val pieces: List<Piece>? = null, val version: Version? = null, val activity: Activity? = null, val meta: String? = null, val lines: List<String>? = null,
    val notes: List<Note>? = null, val tools: List<Choice>? = null,
) {
    @Serializable data class Run(val t: String, val link: String? = null)
    @Serializable data class Step(
        val id: String, val label: String, val state: String, val target: String? = null, val count: Int? = null, val failed: String? = null,
        val items: List<String>? = null, val output: String? = null, val open: Boolean? = null, val undo: String? = null, val note: String? = null,
        /** The end of the output is missing; `whole` gets it. */
        val cut: Boolean? = null,
    )
    @Serializable data class Artifact(val title: String, val detail: String, val symbol: String)
    @Serializable data class Piece(val id: String, val blocks: List<Block>? = null, val steps: List<Step>? = null, val thought: List<Block>? = null, val artifact: Artifact? = null)
    @Serializable data class Version(val at: Int, val count: Int, val label: String? = null)
    /** `since` counts milliseconds from 1970. Without `open` there are no details to unfold. */
    @Serializable data class Activity(
        val label: String, val live: Boolean? = null, val needs: Boolean? = null, val count: String? = null, val since: Double? = null, val open: Boolean? = null,
    )
}
@Serializable data class TurnsPatch(val page: String, val chat: String, val order: List<String>, val set: List<TurnModel>)

/** What the workspace says about its bars (apps/web/src/mobile/nativeBars.ts). */
@Serializable data class BarsState(
    val tabs: List<Tab>, val tab: String, val title: String, val subtitle: String? = null, val showsTitle: Boolean, val back: String? = null,
    val actions: List<Action>, val covered: Boolean, val ask: String? = null, val speak: String? = null, val recording: Recording? = null,
    val look: String, val still: Boolean? = null, val screen: String? = null, val islands: List<Rect>? = null, val plain: Boolean? = null,
    val workspace: String? = null, val root: Boolean? = null, val creates: Boolean? = null, val picks: Boolean? = null,
    /** Held, the microphone offers the typed note too. */
    val types: Boolean? = null,
    /** False: Settings > Phone > Swipe gestures is off. Then no swipe leads anywhere. */
    val swipes: Boolean? = null,
    /** The screen of ours is still the one before. Until the new one stands, a finger would hit what is about to go. */
    val settles: Boolean? = null,
    /** The workspace on this device: what was begun belongs to it (PageDrafts.kt). */
    val room: String? = null,
    /** First day of the week, 0 is Sunday: the one the calendar has, for every month to choose a day from. */
    val weekStart: Int? = null,
) {
    @Serializable data class Tab(val id: String, val label: String, val symbol: String, val badge: Int? = null)
    /** `create`: it makes something new and stands at the bottom right. */
    @Serializable data class Action(
        val id: String, val label: String, val symbol: String? = null, val menu: Boolean? = null, val on: Boolean? = null,
        val disabled: Boolean? = null, val create: Boolean? = null,
    )
    @Serializable data class Recording(val label: String, val time: String? = null, val action: String? = null, val live: Boolean)
    /** What the workspace still shows above a screen of ours and needs a tap, in CSS pixels. */
    @Serializable data class Rect(val x: Double, val y: Double, val width: Double, val height: Double)
    /** A chat and a mail have their own row at the bottom. */
    val talks: Boolean get() = screen?.startsWith("chat:") == true || screen?.startsWith("thread:") == true
    val hidden: Boolean get() = covered || plain == true
    /** The screen of ours is what one sees. */
    val gives: Boolean get() = screen != null && !covered
}
@Serializable data class Confirm(val title: String, val message: String, val action: String, val danger: Boolean)
