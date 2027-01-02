// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// What the workspace says about a screen (apps/web/src/mobile/nativeScreens.ts). Data and rules stay there: these types
/// only hold what is to be seen, and every tap goes back with the id of its row.
struct RowModel: Decodable, Equatable, Identifiable {
    struct Lead: Decodable, Equatable { let symbol: String?; let emoji: String?; let letter: String?; let state: String?; let part: Double?; let check: Bool?; let on: Bool?
        /// The colour of a page, the same as on its card on Home (nativeTone).
        let tone: String?
    }
    struct Action: Decodable, Equatable, Identifiable {
        let id: String; let label: String; let symbol: String?
        let danger: Bool?; let edge: String?; let leaves: Bool?
        /// Puts something aside, decides nothing: no blue on the swipe.
        let quiet: Bool?
        /// A submenu, or a question for a day ("" while there is none). The answer goes back as a value.
        let choices: [ChoiceModel]?; let day: String?
    }
    /// What a card of a gallery shows above its name.
    struct Cover: Decodable, Equatable { let image: String?; let text: String?; let emoji: String?; let color: String? }
    let id: String; let title: String; let detail: String?; let end: String?; let tone: String?
    let lead: Lead?; let unread: Bool?; let strong: Bool?; let actions: [Action]?
    let cover: Cover?
    /// First and last day on a timeline.
    let span: [Int]?
    /// An event: when it ends (`end` says when it begins), the colour of its calendar, whether another one takes the same time.
    let until: String?; let tint: String?; let clash: Bool?; let free: Bool?
    /// Its place in the day: minutes from and to, its column and how many share the width. `moves`: it may be dragged.
    let spot: [Int]?; let moves: Bool?
    /// A conversation: how its last message begins, and small signs beside the time.
    let preview: String?; let marks: [String]?
    /// What stands in the columns of a table after the name (ListTable.swift).
    let cells: [CellModel]?
    /// An address outside. iOS opens it itself.
    let link: String?
    /// Only to read, so no button (a step of a plan in Ask Based).
    let plain: Bool?
    /// A question under “Needs you”: the project it belongs to.
    let project: String?
}

struct SectionModel: Decodable, Equatable, Identifiable {
    let id: String; let title: String?; let cards: Bool?; let state: String?; let count: Int?; let open: Bool?; let rows: [RowModel]
    /// Places beside each other, and the agents as round faces.
    let tiles: Bool?; let faces: Bool?
}
struct FieldModel: Decodable, Equatable { let label: String; let value: String }
struct ChoiceModel: Decodable, Equatable, Identifiable { let id: String; let label: String; let detail: String?; let on: Bool?; let symbol: String?; let choices: [ChoiceModel]?; let many: Bool?; let disabled: Bool? }
extension ChoiceModel {
    init(id: String, label: String, on: Bool) { self.init(id: id, label: label, detail: nil, on: on, symbol: nil, choices: nil, many: nil, disabled: nil) }
}
struct ButtonModel: Decodable, Equatable, Identifiable { let id: String; let label: String; let primary: Bool?; let quiet: Bool?; let symbol: String?; let disabled: Bool? }
/// A hint with its own buttons, above a list or at a message.
struct NoteModel: Decodable, Equatable, Identifiable { let id: String; let title: String?; let lines: [String]; let symbol: String?; let danger: Bool?; let warn: String?; let buttons: [ButtonModel] }
struct EmptyModel: Decodable, Equatable { let title: String; let text: String; let symbol: String?; let button: String? }

struct HomeModel: Decodable, Equatable { let title: String; let date: String; let sections: [SectionModel]; let note: String? }
struct WaitingModel: Decodable, Equatable { let rows: [RowModel] }

struct ApprovalModel: Decodable, Equatable {
    let key: String; let who: String; let action: String; let title: String
    let fields: [FieldModel]; let body: String?; let details: [FieldModel]; let note: String?
    let busy: Bool; let checked: Bool; let error: String?; let decide: Bool; let always: Bool?; let open: String?
    /// Something just changed. For a moment not even "Deny" counts.
    let hold: Bool?
    /// Allowing it deletes for good.
    let forever: Bool?
}

struct InboxModel: Decodable, Equatable {
    let title: String; let views: [ChoiceModel]; let view: String; let filters: [ChoiceModel]?; let filter: String?
    let sections: [SectionModel]; let empty: EmptyModel?
}

struct AskModel: Decodable, Equatable {
    struct About: Decodable, Equatable { let title: String; let on: Bool }
    /// `over`: what the workspace knew to stand in the field when it put this there (`AskSheet.merged`).
    struct Draft: Decodable, Equatable { let text: String; let rev: Int; let over: [String]? }
    struct Status: Decodable, Equatable { let state: String; let text: String }
    struct Choice: Decodable, Equatable, Identifiable { let id: String; let label: String; let primary: Bool?; let quiet: Bool?; let disabled: Bool? }
    struct Notice: Decodable, Equatable { let text: String; let button: String? }
    struct Block: Decodable, Equatable {
        let kind: String; let text: String?; let level: Int?; let mark: String?; let depth: Int?; let cells: [String]?; let head: Bool?
        /// An item that goes on after a picture: no mark of its own.
        let rest: Bool?
        /// A picture: what it is loaded by, and where it lies if that is somewhere else.
        let src: String?; let host: String?
    }
    /// Which request in which state stands here. A button takes it along, so a tap can never count for the next one.
    let key: String
    let title: String; let placeholder: String; let ideas: [RowModel]; let about: About?; let suggest: [RowModel]
    let draft: Draft; let status: Status?; let steps: [RowModel]; let lines: [String]; let answer: [Block]
    let buttons: [Choice]; let sources: [RowModel]; let notice: Notice?; let error: String?
    let writable: Bool; let sending: Bool; let working: Bool
    /// "+" at the field, and what of it goes along with the next question.
    let menu: [ChoiceModel]?; let chips: [ChoiceModel]?
}

struct SearchModel: Decodable, Equatable {
    let sections: [SectionModel]; let chips: [ChoiceModel]; let status: String?; let empty: EmptyModel?; let retry: Bool?
}

/// The list of a database, tasks among them. `page` says which one.
struct ListModel: Decodable, Equatable {
    struct Create: Decodable, Equatable { let label: String; let rev: Int }
    struct Note: Decodable, Equatable {
        let text: String; let button: String
        /// Which change it takes back.
        let id: Int?
    }
    enum Layout: String, Decodable { case board, gallery, calendar, timeline, chart, map, form, dashboard, table }
    /// The first section holds the rows of `day`. Days count from 1970 (DayNumber), `marks` has the busy ones.
    struct Month: Decodable, Equatable { let day: Int; let today: Int; let weekStart: Int; let marks: [String: Int] }
    struct Axis: Decodable, Equatable { let from: Int; let to: Int; let today: Int; let scale: String; let major: [Tick]; let minor: [Tick] }
    struct Tick: Decodable, Equatable, Identifiable {
        let day: Int; let label: String
        var id: Int { day }
        init(from decoder: Decoder) throws {
            var pair = try decoder.unkeyedContainer()
            day = try pair.decode(Int.self)
            label = try pair.decode(String.self)
        }
    }
    let page: String; let layout: Layout?; let title: String; let detail: String?; let icon: String?
    let tabs: [ChoiceModel]?; let tab: String?; let scopes: [ChoiceModel]?; let scope: String?
    let views: [ChoiceModel]; let tools: [ChoiceModel]; let sections: [SectionModel]
    let searching: Bool?; let more: Bool?; let sortable: Bool?; let create: Create?; let note: Note?; let empty: EmptyModel?
    let month: Month?; let axis: Axis?; let cards: String?
    /// A board with lanes: then `sections` are only the heads of its columns. And the columns of a table, the name first.
    let lanes: [LaneModel]?; let columns: [ColumnModel]?
    /// What the menu beside the title chooses. Without a name it is the project.
    let scopeLabel: String?; let scopeSymbol: String?; let notes: [NoteModel]?
    /// One of these for the layout of its name (ViewChart.swift, ViewMap.swift, ViewForm.swift, ViewDashboard.swift).
    let chart: ChartModel?; let map: PlacesModel?; let form: QuestionsModel?; let dashboard: DashboardModel?
    /// While it is there, a tap chooses a row, and what can be done with the chosen ones stands below (ListPicks.swift).
    struct Picks: Decodable, Equatable { let ids: [String]; let title: String; let all: String?; let done: String; let buttons: [RowModel.Action] }
    let picks: Picks?
    /// Which view of which list this is. Goes back with every tap (`EnvironmentValues.seat`).
    let seat: String?
}

/// Days are counted from 1970, as the workspace counts them. A day is no moment: no time zone may move it.
enum DayNumber {
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        calendar.locale = Locale(identifier: "en_US")
        return calendar
    }()
    static func parts(_ day: Int) -> DateComponents {
        var parts = calendar.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: Double(day) * 86_400))
        parts.calendar = calendar
        return parts
    }
    static func of(_ parts: DateComponents) -> Int? {
        calendar.date(from: DateComponents(year: parts.year, month: parts.month, day: parts.day ?? 1)).map { Int(($0.timeIntervalSince1970 / 86_400).rounded(.down)) }
    }
}

extension EnvironmentValues {
    /// Which list, form or conversation a view was drawn from, as the workspace named it. Every tap that changes something
    /// takes it along: on the way it may have become another one.
    @Entry var seat: String?
    /// Rows here don't move sideways (`ScreenStore.swipesRows`).
    @Entry var firm = false
}

/// The screens SwiftUI draws, always as the workspace last described them.
@MainActor @Observable
final class ScreenStore {
    enum Part: String { case home, approval, waiting, inbox, request, ask, search, list, page, text, peers, fields, run, subtasks, github, connected, talk, calendar, form, thread, compose, chat, turns, asked, panel, graph, net, start, board, objects, frame }
    /// A row waiting for its day.
    struct Dating: Identifiable { let page: String; let row: RowModel; let action: RowModel.Action; let seat: String?; var id: String { row.id + action.id } }

    private(set) var home: HomeModel?
    private(set) var approval: ApprovalModel?
    private(set) var waiting: WaitingModel?
    private(set) var inbox: InboxModel?
    private(set) var request: ApprovalModel?
    private(set) var ask: AskModel?
    private(set) var search: SearchModel?
    private(set) var calendar: CalendarModel?
    private(set) var form: FormModel?
    private(set) var lastForm: FormModel?
    private(set) var compose: ComposeModel?
    private(set) var lastCompose: ComposeModel?
    /// The sheet was pulled down with something written in it.
    var leavesCompose = false
    /// Conversations by id, and what they are linked to by the id under which that arrives.
    private(set) var threads: [String: ThreadModel] = [:]
    private(set) var links: [String: ConnectedModel] = [:]
    /// The conversation with Based, and what was said in it.
    private(set) var chat: ChatModel?
    let turns = ChatTurns()
    /// What agents asked for in their answers, by answer.
    private(set) var asked: [String: AskedModel] = [:]
    /// The graph, and apart from it its pages with their places: those only come when they change.
    private(set) var graph: GraphModel?
    private(set) var net: GraphNet?
    /// By page. The screens of the lists seen last stay as they were (ScreenStage).
    private(set) var lists: [String: ListModel] = [:]
    /// Areas without a screen of their own, by address.
    private(set) var panels: [String: PanelModel] = [:]
    /// Pages with text, by id. They tell their screen themselves: SwiftUI has no part in what is typed.
    @ObservationIgnored private var docs: [String: PageDoc] = [:]
    /// The page others can write on at the same time.
    @ObservationIgnored private weak var live: PageDoc?
    @ObservationIgnored private var drafts: [String: PageDrafts] = [:]
    /// Rows written in a list that the workspace did not take, by page and in the order they were written (ListScreen).
    @ObservationIgnored var unsent: [String: [UnsentRow]] = [:]
    /// Whiteboards, by page. Their surface asks them itself, only the bars belong to SwiftUI.
    @ObservationIgnored private var boards: [String: BoardDoc] = [:]
    /// The list the workspace is showing.
    @ObservationIgnored private var page = ""
    /// The screen on top, as ScreenStage names it.
    @ObservationIgnored var open: String?
    /// The first start and its tour, above everything else. The steps stay readable while one slides away.
    private(set) var start: StartModel?
    private(set) var startSteps: [String: StartModel.Step] = [:]
    /// The page of the open artifact and its place (ArtifactFrame.swift).
    @ObservationIgnored private(set) var frame: FrameModel?
    var dating: Dating?
    /// Screens at the start of a place. Its capsule says the name already, so they begin with their content.
    private(set) var roots: Set<String> = ["home", "inbox"]
    /// Forms that still wait for a file or for dictated words from this iPhone, and for how many. “Save” would leave them out.
    private(set) var loading: [String: Int] = [:]
    /// Rows swiped or ticked away. The workspace takes a moment to agree, and until then they must not come back.
    /// Each belongs to the list it left: another one that doesn't have it says nothing about it.
    private(set) var gone: [String: (list: String, turn: Int)] = [:]
    @ObservationIgnored private var turn = 0
    @ObservationIgnored var bridge: (_ part: String, _ seat: String?, _ name: String, _ values: [Any], _ done: ((Any?) -> Void)?) -> Void = { _, _, _, _, done in done?(nil) }

    /// Asks the workspace. `seat` is what the view that asks was drawn from (`\.seat`): if something else stands there by
    /// the time this arrives, nothing happens, and the answer is nil, as if it had never arrived.
    func call(_ part: String, _ name: String, _ values: [Any], seat: String? = nil, _ done: ((Any?) -> Void)? = nil) { bridge(part, seat, name, values, done) }

    /// This page no longer has that section.
    func drop(_ name: String, of page: String) {
        guard let doc = docs[page] else { return }
        switch Part(rawValue: name) {
        case .fields: doc.take(\.fields, nil)
        case .run: doc.take(\.run, nil)
        case .subtasks: doc.take(\.subtasks, nil)
        case .github: doc.take(\.github, nil)
        case .connected: doc.take(\.connected, nil)
        case .talk: doc.take(\.talk, nil)
        default: break
        }
    }

    /// False when the message can't be read, so the workspace learns that this shell is older than it is. Then nothing
    /// changes: a sheet on the screen keeps what it shows until the workspace takes it away.
    func take(_ name: String, _ value: Any?) -> Bool {
        guard let part = Part(rawValue: name) else { return false }
        let empty = value == nil || value is NSNull
        func read<T: Decodable>(_ type: T.Type) -> T? { empty ? nil : BarsController.decode(type, value) }
        switch part {
        // A page that slides away uncovers the screen it came from, so these three keep their last state.
        case .home: if let next = read(HomeModel.self) { home = next; settle(next.sections, in: name) } else { return empty }
        case .inbox: if let next = read(InboxModel.self) { inbox = next; settle(next.sections, in: name) } else { return empty }
        case .search: if let next = read(SearchModel.self) { search = next } else { return empty }
        case .list: if let next = read(ListModel.self) { page = next.page; lists[next.page] = next; settle(next.sections + (next.lanes ?? []).flatMap(\.sections), in: "list:" + next.page) } else { return empty }
        case .page: if let next = read(PageModel.self) { doc(next.page).take(next) } else { return empty }
        case .text: if let next = read(PagePatch.self) { return doc(next.page).take(next) } else { return empty }
        case .peers:
            let next = read(PeersModel.self)
            guard empty || next != nil else { return false }
            // Gone together with the connection. What stays drawn would point to where nobody writes.
            if next?.page != live?.id { live?.take(peers: nil) }
            live = next.map { doc($0.page) }
            live?.take(peers: next?.peers)
        case .fields: if let next = read(FieldsModel.self) { doc(next.page).take(\.fields, next) } else { return empty }
        case .run: if let next = read(RunLinkModel.self) { doc(next.page).take(\.run, next) } else { return empty }
        case .subtasks: if let next = read(SubtasksModel.self) { doc(next.page).take(\.subtasks, next) } else { return empty }
        case .github: if let next = read(GithubModel.self) { doc(next.page).take(\.github, next) } else { return empty }
        case .connected: 
            guard let next = read(ConnectedModel.self) else { return empty }
            if next.page.hasPrefix("mail:") { links[next.page] = next } else { doc(next.page).take(\.connected, next) }
        case .talk: if let next = read(TalkModel.self) { doc(next.page).take(\.talk, next) } else { return empty }
        case .calendar: if let next = read(CalendarModel.self) { calendar = next; settle(next.days.flatMap { $0.whole + $0.rows }, in: name) } else { return empty }
        case .form:
            let next = read(FormModel.self)
            guard empty || next != nil else { return false }
            form = next
            if next != nil { lastForm = next }
        case .thread: if let next = read(ThreadModel.self) { threads[next.page] = next } else { return empty }
        case .compose:
            let next = read(ComposeModel.self), before = compose?.id
            guard empty || next != nil else { return false }
            compose = next
            if next != nil { lastCompose = next }
            // The question whether to keep a message stays while something else about this message changes.
            if next?.id != before { leavesCompose = false }
        case .chat: if let next = read(ChatModel.self) { chat = next } else { return empty }
        case .turns: if let next = read(TurnsPatch.self) { return turns.take(next) } else { return empty }
        case .asked:
            let next = read(AskedPart.self)
            guard empty || next != nil else { return false }
            asked = Dictionary((next?.turns ?? []).map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        case .panel: if let next = read(PanelModel.self) { panels[next.page] = next } else { return empty }
        case .graph: if let next = read(GraphModel.self) { graph = next } else { return empty }
        case .net: if let next = GraphNet(value) { net = next } else { return empty }
        case .board: if let next = read(BoardModel.self) { board(next.page).take(next) } else { return empty }
        case .objects:
            // By hand: a stroke has thousands of numbers, and none of them needs a type of its own.
            guard let patch = value as? [String: Any], let page = patch["page"] as? String else { return empty }
            return board(page).take(patch)
        case .start:
            let next = read(StartModel.self).flatMap { model in model.steps.contains(where: { $0.id == model.at }) ? model : nil }
            guard empty || next != nil else { return false }
            for step in next?.steps ?? [] where startSteps[step.id] != step { startSteps[step.id] = step }
            start = next
        case .frame: if let next = read(FrameModel.self) { frame = next } else if empty { frame = nil } else { return false }
        case .approval: if let next = read(ApprovalModel.self) { approval = next } else if empty { approval = nil } else { return false }
        case .waiting: if let next = read(WaitingModel.self) { waiting = next } else if empty { waiting = nil } else { return false }
        case .request: if let next = read(ApprovalModel.self) { request = next } else if empty { request = nil } else { return false }
        case .ask: if let next = read(AskModel.self) { ask = next } else if empty { ask = nil } else { return false }
        }
        return true
    }

    /// A page that loads again starts from nothing: no sheet may stay that nobody answers.
    /// `anew`: the workspace itself was loaded again and doesn't know what it said before. A question of an agent would stay
    /// for good then, and the numbers of the graph begin again. Lists and pages stay until they come once more.
    func reset(anew: Bool = false) {
        approval = nil; waiting = nil; request = nil; ask = nil; form = nil; compose = nil; dating = nil; frame = nil; gone = [:]
        if anew { asked = [:]; graph = nil; net = nil }
    }

    /// The first start needs no bars and outlives them. Only a page that loads anew ends it.
    func endStart() { start = nil }
    /// Its table is gone from the screen, and with it what was typed there.
    func forgetStart() { if start == nil { startSteps = [:] } }
    /// Steps that are neither told any more nor on the screen go, and with them what was typed there.
    func forgetSteps(but shown: String?) {
        let told = Set(start?.steps.map(\.id) ?? [])
        for id in Array(startSteps.keys) where id != shown && !told.contains(id) { startSteps[id] = nil }
    }

    func doc(_ page: String) -> PageDoc {
        if let held = docs[page] { return held }
        let made = PageDoc(id: page, written: drafts.removeValue(forKey: page) ?? PageDrafts(page: page))
        docs[page] = made
        return made
    }

    func board(_ page: String) -> BoardDoc {
        if let held = boards[page] { return held }
        let made = BoardDoc(id: page)
        boards[page] = made
        return made
    }

    /// `screen` is a list, a page or a conversation: "list:…", "page:…", "thread:…", "chat:…". Or the graph.
    func forget(_ screen: String) {
        if screen == "graph" { graph = nil; net = nil; return }
        guard let colon = screen.firstIndex(of: ":") else { return }
        let id = String(screen[screen.index(after: colon)...])
        switch screen[..<colon] {
        case "page":
            // What was written and never arrived waits for the next time this page opens.
            if let written = docs[id]?.written, !written.isEmpty { drafts[id] = written }
            docs[id] = nil
        case "thread":
            if let link = threads[id]?.links { links[link] = nil }
            threads[id] = nil
        case "chat":
            // There is one conversation at a time. Meanwhile it may be another one.
            guard chat?.page == id else { return }
            chat = nil
            turns.clear()
            asked = [:]
        case "panel": panels[id] = nil
        // A stroke nobody has answered yet waits here for its board.
        case "board": if boards[id]?.strokes.isEmpty == true { boards[id] = nil }
        default: lists[id] = nil
        }
    }

    func mark(_ screen: String, root: Bool) {
        guard screen != "search", roots.contains(screen) != root else { return }
        if root { roots.insert(screen) } else { roots.remove(screen) }
    }

    /// Whether a finger sideways moves a row. At the start of a place it changes the place instead (Elijá, 28.12.2026), and what the
    /// row can do stands in its menu. Mail keeps its swipes: there they are the quickest way.
    func swipesRows(_ screen: String) -> Bool { !roots.contains(screen) || screen == "list:mail" }

    /// What stands large on the screen, for the bar once that has gone under it. Mail names itself "Mail" everywhere.
    func heading(_ screen: String?) -> String? {
        guard let screen else { return nil }
        if screen == "list:mail" { return lists["mail"]?.title }
        // The bar says what the screen itself says: “Overview” is only a part of a project (Astra F158).
        if screen.hasPrefix("panel:") { return panels[String(screen.dropFirst(6))]?.title }
        return screen.hasPrefix("thread:") ? threads[String(screen.dropFirst(7))]?.title : nil
    }

    func act(_ part: Part, seat: String? = nil, _ name: String, _ values: Any...) { bridge(part.rawValue, seat, name, values, nil) }

    /// Something is on its way into this form. Every `wait` ends with one `arrived`, also when it failed.
    func wait(in form: String) { loading[form, default: 0] += 1 }
    func arrived(in form: String) { loading[form] = loading[form].flatMap { $0 > 1 ? $0 - 1 : nil } }

    func tap(_ part: Part, _ row: RowModel, seat: String? = nil) {
        Haptics.shared.play(.soft)
        act(part, seat: seat, "tap", row.id)
    }

    func run(_ action: RowModel.Action, on row: RowModel, in part: Part, choice: String? = nil, seat: String? = nil) {
        if action.day != nil {
            Haptics.shared.play(.soft)
            dating = Dating(page: page, row: row, action: action, seat: seat ?? lists[page]?.seat)
            return
        }
        Haptics.shared.play(action.leaves == true ? .medium : .soft)
        if action.leaves == true {
            turn += 1
            let mine = turn, list = part == .list ? "list:" + page : part.rawValue
            withAnimation { gone[row.id] = (list: list, turn: mine) }
            Task { try? await Task.sleep(for: .seconds(3)); if gone[row.id]?.turn == mine { withAnimation { gone[row.id] = nil } } }
        }
        if let choice { act(part, seat: seat, "action", row.id, action.id, choice) } else { act(part, seat: seat, "action", row.id, action.id) }
    }

    /// Takes the last change of a list back. What was swiped away may return at once.
    func undo(_ note: Int?, seat: String? = nil) {
        Haptics.shared.play(.light)
        withAnimation { gone = gone.filter { $0.value.list != "list:" + page } }
        if let note { act(.list, seat: seat, "note", note) } else { act(.list, seat: seat, "note") }
    }

    /// Pulled down. The spinner stays until the workspace has looked, but never longer than a few seconds.
    func refresh(_ part: Part) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            var open = true
            let finish = { if open { open = false; done.resume() } }
            call(part.rawValue, "refresh", []) { _ in finish() }
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) { finish() }
        }
    }

    func rows(_ rows: [RowModel]) -> [RowModel] { gone.isEmpty ? rows : rows.filter { gone[$0.id] == nil } }

    /// A row at its place in one of several groups that share a lazy stack. By its own id alone, SwiftUI takes the row in
    /// another group for the one it drew before and never draws it anew: the cells kept their old values, and a tap came
    /// from the view that was open before and led nowhere (Astra F112).
    struct Placed: Identifiable { let id: String; let row: RowModel }
    func placed(_ section: SectionModel) -> [Placed] { rows(section.rows).map { Placed(id: section.id + "\u{1E}" + $0.id, row: $0) } }

    private func settle(_ sections: [SectionModel], in list: String) { settle(sections.flatMap(\.rows), in: list) }
    private func settle(_ rows: [RowModel], in list: String) {
        guard gone.contains(where: { $0.value.list == list }) else { return }
        let here = Set(rows.map(\.id))
        gone = gone.filter { $0.value.list != list || here.contains($0.key) }
    }
}
