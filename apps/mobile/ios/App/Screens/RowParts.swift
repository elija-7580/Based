// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A row of a database as a page: its properties above the text, and below it sub-tasks, what is connected and the
/// activity (apps/web/src/mobile/NativeFields.tsx). What a field may become is decided there.
struct PropertyModel: Decodable, Equatable, Identifiable {
    struct Pill: Decodable, Equatable { let label: String; let color: String }
    struct Day: Decodable, Equatable { let start: String; let end: String?; let time: Bool? }
    struct Linked: Decodable, Equatable, Identifiable { let id: String; let label: String }
    let id: String; let label: String; let text: String; let symbol: String; let edit: String?; let source: String?; let keys: String?
    /// "€" or "%" of a number, beside the field while it is written.
    let unit: String?
    let on: Bool?; let choices: [ChoiceModel]?; let many: Bool?; let date: Day?; let link: String?; let pages: [Linked]?
    let pills: [Pill]?; let state: String?
    /// It has a list of its own below the text: the sub-tasks.
    let listed: Bool?

    /// A box without its tick is an answer too: taken away it would be gone right after the tap.
    var empty: Bool { text.isEmpty && on == nil && pills == nil }
    var address: URL? { link.flatMap { URL(string: $0) }.flatMap { ["https", "http", "mailto", "tel"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil } }
}
struct FieldsModel: Decodable, Equatable { let page: String; let fields: [PropertyModel]; let failed: String? }
struct RunLinkModel: Decodable, Equatable { let page: String; let row: RowModel }
struct SubtasksModel: Decodable, Equatable { let page: String; let rows: [RowModel]; let done: Int; let create: Bool? }
struct ConnectedModel: Decodable, Equatable {
    struct Note: Decodable, Equatable { let text: String; let button: String? }
    let page: String; let sections: [SectionModel]; let tools: [ChoiceModel]; let note: Note?
}
struct TalkModel: Decodable, Equatable {
    struct Post: Decodable, Equatable, Identifiable {
        let id: String; let who: String; let when: String
        let text: [AskModel.Block]?; let source: String?; let state: String?; let line: String?
    }
    let page: String; let items: [Post]; let quick: [ChoiceModel]
    let writable: Bool?; let assign: Bool?; let busy: Bool?; let error: String?; let focus: String?
}
/// What a search inside a field finds.
struct FoundModel: Decodable, Equatable { let choices: [ChoiceModel]; let add: String?; let hint: String? }

/// The parts of a page that is a row.
struct RowParts: Equatable {
    var fields: FieldsModel?
    var run: RunLinkModel?
    var subtasks: SubtasksModel?
    var github: GithubModel?
    var connected: ConnectedModel?
    var talk: TalkModel?
}

/// What the parts of a row ask the page for: sheets belong to a screen, and these views lie in a text view.
@MainActor
protocol RowPartsHost: AnyObject {
    var store: ScreenStore { get }
    func change(_ field: PropertyModel)
    func pick(_ field: PropertyModel, _ choice: String)
    func toggle(_ field: PropertyModel)
    func follow(_ url: URL)
    func open(page: String)
    func showAllFields()
    func unfold(_ field: PropertyModel)
    func retryFields()
    func tap(_ part: ScreenStore.Part, _ row: RowModel)
    func act(_ action: RowModel.Action, _ row: RowModel, _ part: ScreenStore.Part)
    func addSubtask()
    func github(_ tool: String)
    func connect(_ tool: String)
    func undoConnect()
    func comment()
    func edit(_ post: TalkModel.Post)
    func remove(_ post: TalkModel.Post)
    func openRun(_ id: String)
    func quick(_ id: String)
    func assign()
}

/// The properties, name on the left, value on the right, as in Notion on the phone.
struct FieldsView: View {
    let model: FieldsModel
    /// Empty ones stay away while there are many.
    let all: Bool
    /// Long values shown to their end.
    var unfolded: Set<String> = []
    /// Their own list stands below the text.
    var subtasks = false
    weak var host: RowPartsHost?
    @Environment(\.dynamicTypeSize) private var type

    private static let few = 8
    private var fields: [PropertyModel] { subtasks ? model.fields.filter { $0.listed != true } : model.fields }
    private var shown: [PropertyModel] { all || fields.count <= Self.few ? fields : fields.enumerated().filter { !$1.empty || $0 < 4 }.map(\.element) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let failed = model.failed {
                HStack { Text(failed).foregroundStyle(Palette.quiet); Button("Try again") { host?.retryFields() }.fontWeight(.semibold).tint(.primary) }
                    .font(.subheadline).frame(minHeight: 44)
            }
            ForEach(shown) { field in line(field) }
            let rest = fields.count - shown.count
            if rest > 0 {
                Button { host?.showAllFields() } label: {
                    Label("\(rest) empty \(rest == 1 ? "property" : "properties")", sign: "chevron.down").font(.subheadline).foregroundStyle(Palette.quiet)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
            }
            if !model.fields.isEmpty { Divider().padding(.top, 10) }
        }
    }

    @ViewBuilder private func line(_ field: PropertyModel) -> some View {
        switch field.edit {
        case "pick":
            Menu {
                ForEach(field.choices ?? []) { choice in
                    Button { host?.pick(field, choice.id) } label: { if choice.on == true { Label(choice.label, sign: "checkmark") } else { Text(choice.label) } }
                }
                Divider()
                Button { host?.change(field) } label: { Label("Search or create…", sign: "magnifyingglass") }
            } label: { row(field) }
            .tint(.primary).modifier(Named(field: field))
        case "check":
            Button { host?.toggle(field) } label: { row(field) }.buttonStyle(PressStyle()).modifier(Named(field: field)).accessibilityAddTraits(field.on == true ? .isSelected : [])
        case nil:
            if let url = field.address { Button { host?.follow(url) } label: { row(field) }.buttonStyle(PressStyle()).modifier(Named(field: field)) }
            else if let pages = field.pages, pages.count > 1 {
                Menu { away(field) } label: { row(field) }.tint(.primary).modifier(Named(field: field))
            }
            else if let page = field.pages?.first { Button { host?.open(page: page.id) } label: { row(field) }.buttonStyle(PressStyle()).modifier(Named(field: field)) }
            else if Self.isLong(field) { Button { host?.unfold(field) } label: { row(field) }.buttonStyle(PressStyle()).modifier(Named(field: field)) }
            else { row(field).modifier(Named(field: field)) }
        default:
            Button { host?.change(field) } label: { row(field) }.buttonStyle(PressStyle()).modifier(Named(field: field))
                .contextMenu { if field.address != nil || field.pages != nil { away(field) } }
        }
    }

    /// It may not fit into the lines it gets, and there is no sheet that shows all of it.
    private static func isLong(_ field: PropertyModel) -> Bool {
        field.on == nil && field.pills == nil && field.state == nil && (field.text.count > 40 || field.text.contains("\n"))
    }

    /// Where a value leads: its address, or the pages it links.
    @ViewBuilder private func away(_ field: PropertyModel) -> some View {
        if let url = field.address {
            Button { host?.follow(url) } label: { Label(url.scheme == "tel" ? "Call" : url.scheme == "mailto" ? "Write a mail" : "Open link", sign: url.scheme == "tel" ? "phone" : url.scheme == "mailto" ? "envelope" : "safari") }
            Button { UIPasteboard.general.string = field.source ?? field.text } label: { Label("Copy", sign: "doc.on.doc") }
        }
        ForEach(field.pages ?? []) { page in Button { host?.open(page: page.id) } label: { Label(page.label.isEmpty ? "Untitled" : page.label, sign: "arrow.up.forward") } }
    }

    private func row(_ field: PropertyModel) -> some View {
        let large = type.isAccessibilitySize
        let look = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return look {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                // A drawn sign has no baseline and would stand on the line: its middle belongs to that of the small letters.
                Image(sign: field.symbol, 17).font(.footnote).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 20).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
                Text(field.label).lineLimit(large ? nil : 2).multilineTextAlignment(.leading)
            }
            .font(.subheadline).foregroundStyle(Palette.quiet)
            .frame(width: large ? nil : 132, alignment: .leading)
            value(field).font(.body).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 10).frame(minHeight: 44).contentShape(Rectangle())
    }

    @ViewBuilder private func value(_ field: PropertyModel) -> some View {
        if field.on != nil {
            // Like the sign: a box has no baseline and would stand above its name.
            CheckBox(on: field.on == true).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
        } else if let pills = field.pills {
            Flow(spacing: 6) { ForEach(Array(pills.enumerated()), id: \.offset) { _, pill in PillView(pill: pill) } }
        } else if field.text.isEmpty {
            Text("Empty").foregroundStyle(field.edit == nil ? Color(uiColor: .tertiaryLabel) : Palette.quiet)
        } else if let state = field.state {
            HStack(spacing: 6) { GroupMark(state: state); Text(field.text) }.foregroundStyle(.primary)
        } else {
            Text(field.text).foregroundStyle(.primary).multilineTextAlignment(.leading).lineLimit(unfolded.contains(field.id) ? nil : 4)
        }
    }

    private struct Named: ViewModifier {
        let field: PropertyModel
        func body(content: Content) -> some View {
            content.accessibilityElement(children: .ignore).accessibilityLabel(field.label)
                .accessibilityValue(field.on.map { $0 ? "On" : "Off" } ?? (!field.text.isEmpty ? field.text : field.pills?.isEmpty == false ? field.pills!.map(\.label).joined(separator: ", ") : "Empty"))
                .accessibilityAddTraits(field.edit == nil && field.address == nil && field.pages == nil ? [] : .isButton)
                .accessibilityIdentifier("field-" + field.label)
        }
    }
}

struct PillView: View {
    let pill: PropertyModel.Pill
    var body: some View {
        Text(pill.label).font(.subheadline).lineLimit(1).foregroundStyle(.primary)
            .padding(.horizontal, 9).padding(.vertical, 3)
            .background(Color(uiColor: Palette.grounds[pill.color] ?? Palette.wellColor), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

/// Everything below the text of a row.
struct RowTail: View {
    let parts: RowParts
    weak var host: RowPartsHost?

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            if let run = parts.run { lines([run.row], .run) }
            if let tasks = parts.subtasks { subtasks(tasks) }
            if let github = parts.github { GithubPart(model: github, host: host) }
            if let connected = parts.connected { links(connected) }
            if let talk = parts.talk { activity(talk) }
        }
        .padding(.top, 12)
        .tint(.primary)
        .environment(\.openURL, OpenURLAction { [weak host] url in host?.follow(url); return .handled })
    }

    private func title(_ text: String, _ detail: String? = nil) -> some View {
        HStack(spacing: 6) {
            Text(text).font(.headline)
            if let detail { Text(detail).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet) }
        }
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func lines(_ rows: [RowModel], _ part: ScreenStore.Part) -> some View {
        ForEach(rows) { row in
            Button { host?.tap(part, row) } label: { RowLine(row: row).padding(.vertical, 6).frame(minHeight: 48) }.buttonStyle(PressStyle())
                .contextMenu {
                    ForEach(row.actions ?? []) { action in
                        Button(role: action.danger == true ? .destructive : nil) { host?.act(action, row, part) } label: { Label(action.label, sign: action.symbol ?? "circle") }
                    }
                }
        }
    }

    private func quiet(_ label: String, _ symbol: String, _ id: String, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            HStack(spacing: 12) { Image(sign: symbol).font(.title3).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 28, height: 28); Text(label) }
                .foregroundStyle(Palette.quiet).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).accessibilityIdentifier(id)
    }

    private func subtasks(_ model: SubtasksModel) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            title("Sub-tasks", model.rows.isEmpty ? nil : "\(model.done)/\(model.rows.count)")
            lines(model.rows, .subtasks)
            if model.create == true { quiet("Add a sub-task", "plus", "row-add-subtask") { host?.addSubtask() } }
        }
    }

    private func links(_ model: ConnectedModel) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                title("Connected")
                if !model.tools.isEmpty {
                    Menu {
                        ForEach(model.tools) { tool in Button { host?.connect(tool.id) } label: { Label(tool.label, sign: tool.symbol ?? "link") } }
                    } label: { Image(sign: "plus").foregroundStyle(Palette.quiet).frame(width: 44, height: 44, alignment: .trailing).contentShape(Rectangle()) }
                    .accessibilityLabel("Connect").accessibilityIdentifier("row-connect")
                }
            }
            if let note = model.note {
                HStack { Text(note.text).foregroundStyle(Palette.quiet); if let button = note.button { Button(button) { host?.undoConnect() }.fontWeight(.semibold) } }
                    .font(.subheadline).frame(minHeight: 44)
            }
            if model.sections.isEmpty { Text("Nothing linked yet.").font(.subheadline).foregroundStyle(Palette.quiet).padding(.vertical, 6) }
            ForEach(model.sections) { section in lines(section.rows, .connected) }
        }
    }

    private func activity(_ model: TalkModel) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            title("Activity")
            ForEach(model.items) { post in
                if let line = post.line { run(post, line) } else { comment(post) }
            }
            if let error = model.error { Text(error).font(.subheadline).foregroundStyle(Palette.danger).padding(.vertical, 6) }
            if model.writable == true {
                Button { host?.comment() } label: {
                    HStack { Text("Write a comment…").foregroundStyle(Palette.quiet); Spacer(); if model.busy == true { ProgressView() } }
                        .padding(.horizontal, 16).frame(minHeight: 48).background(Palette.well, in: Capsule()).contentShape(Capsule())
                }
                .buttonStyle(PressStyle()).padding(.top, 10).accessibilityIdentifier("row-comment")
                Flow {
                    ForEach(model.quick) { quick in chip(quick.label, "sparkles") { host?.quick(quick.id) }.disabled(model.busy == true) }
                    if model.assign == true { chip("Assign to agent…", "person.badge.plus") { host?.assign() } }
                }
                .padding(.top, 10)
            }
        }
    }

    private func chip(_ label: String, _ symbol: String, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            Label(label, sign: symbol).font(.subheadline).padding(.horizontal, 14).frame(minHeight: 36)
                .overlay(Capsule().strokeBorder(Color(uiColor: .separator)))
                .padding(.vertical, 4).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
    }

    private func run(_ post: TalkModel.Post, _ line: String) -> some View {
        Button { host?.openRun(post.id) } label: {
            HStack(spacing: 12) {
                StateMark(state: post.state ?? "open").frame(width: 28)
                Text("\(line) · \(post.when)").font(.subheadline).foregroundStyle(Palette.quiet).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color(uiColor: .tertiaryLabel)).accessibilityHidden(true)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
    }

    private func comment(_ post: TalkModel.Post) -> some View {
        HStack(alignment: .top, spacing: 12) {
            LetterMark(letter: post.who.prefix(1).uppercased()).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(post.who).font(.subheadline.weight(.semibold))
                    Text(post.when).font(.subheadline).foregroundStyle(Palette.quiet)
                    Spacer(minLength: 0)
                    if post.source != nil {
                        Menu {
                            Button { host?.edit(post) } label: { Label("Edit", sign: "pencil") }
                            Button(role: .destructive) { host?.remove(post) } label: { Label("Delete", sign: "trash") }
                        } label: { Image(sign: "ellipsis").foregroundStyle(Palette.quiet).frame(width: 44, height: 44, alignment: .trailing).contentShape(Rectangle()) }
                        .padding(.vertical, -12).accessibilityLabel("Comment actions")
                    }
                }
                AnswerView(blocks: post.text ?? [], store: host?.store, part: .talk)
            }
        }
        .padding(.vertical, 10)
    }
}

/// All that stands below the text of a page.
struct PageBelow: View {
    let row: RowParts
    let links: [RowModel]
    let title: String
    weak var host: RowPartsHost?
    let tap: (RowModel) -> Void

    private var hasRow: Bool { row.run != nil || row.subtasks != nil || row.github != nil || row.connected != nil || row.talk != nil }
    var empty: Bool { !hasRow && links.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            if hasRow { RowTail(parts: row, host: host) }
            if !links.isEmpty { PageLinks(title: title, rows: links, tap: tap) }
        }
    }
}

/// The box of a property: soft corners like everything else, large enough to be seen as something to tap.
struct CheckBox: View {
    let on: Bool
    private let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
    var body: some View {
        shape.fill(on ? Palette.action : Color.clear)
            .overlay { if on { Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(.white) } else { shape.strokeBorder(Palette.quiet, lineWidth: 1.5) } }
            .frame(width: 26, height: 26)
    }
}

/// What was written on the sheets of a page and has not arrived, by sheet. It outlasts them, and the page as well (ScreenStore).
@MainActor final class PageDrafts {
    private let page: String
    private var texts: [String: String] = [:]
    /// What was begun before the app ended has been looked up.
    private var looked = false
    init(page: String) { self.page = page }
    /// Sub-tasks on their way, and those that were refused.
    let subtasks = WriteQueue()
    var isEmpty: Bool { texts.isEmpty && subtasks.isEmpty }
    subscript(sheet: String) -> String? {
        get { look(); return texts[sheet] }
        set {
            look()
            texts[sheet] = newValue
            guard !Self.loose(sheet) else { return }
            BegunTexts.keep(BegunTexts(sheets: texts.filter { !Self.loose($0.key) && !($0.value.isEmpty && ["comment", "subtask"].contains($0.key)) }), of: name)
        }
    }
    private var name: String { "page:" + page }
    /// Text of the page itself that was refused belongs to this one state of it.
    private static func loose(_ sheet: String) -> Bool { sheet.hasPrefix("kept-") }
    private func look() {
        guard !looked, BegunTexts.room != nil else { return }
        looked = true
        texts.merge(BegunTexts.of(name).sheets) { mine, _ in mine }
    }
    /// Only what was sent goes. Meanwhile something else may have been written there.
    func arrived(_ sheet: String, _ text: String) { if self[sheet] == text { self[sheet] = nil } }
}

/// Names handed over one after the other. One that was refused waits here for itself, also when the sheet is gone.
@MainActor @Observable
final class WriteQueue {
    struct Missed: Equatable, Identifiable { let id: Int; let text: String; let why: String }
    private(set) var open = 0
    private(set) var missed: [Missed] = []
    @ObservationIgnored private var last = 0
    var isEmpty: Bool { open == 0 && missed.isEmpty }

    func hand(_ text: String, again id: Int? = nil, send: (String, @escaping (WriteSheet.Outcome) -> Void) -> Void) {
        last += 1
        let turn = id ?? last
        drop(turn)
        open += 1
        send(text) { [self] outcome in
            open -= 1
            guard case .refused(let why) = outcome else { return }
            Haptics.shared.play(.error)
            missed = (missed + [Missed(id: turn, text: text, why: why)]).sorted { $0.id < $1.id }
        }
    }

    func drop(_ id: Int) { missed.removeAll { $0.id == id } }
}

/// Something written into a sheet: a value, a comment, sub-tasks one after the other.
struct WriteSheet: View {
    enum Outcome { case done, refused(String) }
    let title: String
    /// What it belongs to: the sheet covers the page it came from.
    var about = ""
    let button: String
    var unit = ""
    var hint = ""
    var keys: UIKeyboardType = .default
    /// Return makes a new line instead of sending.
    var long = false
    /// One after the other: Return frees the field at once, so what is typed while the last one is on its way stays whole.
    var queue: WriteQueue?
    @State var text: String
    /// The text was left here the last time, it does not stand on the page yet.
    var left = false
    /// Keeps what was written when the sheet is pushed away.
    var kept: (String) -> Void = { _ in }
    /// "Cancel" throws it away.
    var cancelled: () -> Void = {}
    let send: (String, @escaping (Outcome) -> Void) -> Void
    @State private var error: String?
    /// One text: it is on its way. Several: the last ones are, and nothing more is to come.
    @State private var busy = false
    @State private var key = EntryKey()
    @FocusState private var writing: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        if queue != nil {
                            EntryField(hint: hint, text: $text, id: "row-write", label: title, style: .title3, button: key, entered: enter)
                        } else {
                            // What is on its way is not written on: the answer would be about another text.
                            TextField(hint, text: $text, axis: long ? .vertical : .horizontal).lineLimit(long ? 3...12 : 1...1)
                                .focused($writing).keyboardType(keys).submitLabel(.done)
                                .textInputAutocapitalization(keys == .default ? .sentences : .never).autocorrectionDisabled(keys != .default)
                                .onSubmit { if !long { go() } }.disabled(busy)
                                .accessibilityLabel(unit.isEmpty ? title : "\(title) in \(unit)").accessibilityIdentifier("row-write")
                        }
                        if !unit.isEmpty { Text(unit).foregroundStyle(Palette.quiet).accessibilityHidden(true) }
                    }
                    .font(.title3)
                    if let error { Text(error).font(.subheadline).foregroundStyle(Palette.danger) }
                    else if left { Text("You wrote this earlier. It’s not saved yet.").font(.subheadline).foregroundStyle(Palette.quiet) }
                    if let queue { ForEach(queue.missed) { again($0, in: queue) } }
                }
                .padding(20)
            }
            .background(Palette.panel.ignoresSafeArea())
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !about.isEmpty {
                    ToolbarItem(placement: .principal) {
                        VStack(spacing: 0) { Text(title).font(.headline); Text(about).font(.footnote).foregroundStyle(Palette.quiet) }
                            .lineLimit(1).accessibilityElement(children: .combine)
                    }
                }
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { cancelled(); dismiss() }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) { Button(button) { if queue != nil { key.press() } else { go() } }.fontWeight(.semibold).tint(Palette.accent).disabled(busy) }
            }
        }
        // One text on its way: opened again, the sheet would offer it once more. “Cancel” still leads out.
        .interactiveDismissDisabled(busy && queue == nil)
        .onAppear { writing = true }
        .onChange(of: text) { _, now in
            error = nil
            kept(now)
            // Someone goes on writing: then the sheet stays after the last answer too.
            if queue != nil, !now.isEmpty { busy = false }
        }
        .onChange(of: queue?.open) { _, now in if busy, now == 0 { end() } }
    }

    private func go() {
        guard !busy else { return }
        busy = true
        send(text) { outcome in
            busy = false
            switch outcome {
            case .done: Haptics.shared.play(.success); dismiss()
            case .refused(let why):
                Haptics.shared.play(.error)
                error = why
                // The field was locked and lost the keyboard. It can take it back once it is free again.
                DispatchQueue.main.async { writing = true }
            }
        }
    }

    /// One of several, the field is empty again already. Without words Return is the end, but not before every answer is there.
    private func enter(_ sent: String) {
        guard let queue else { return }
        let words = sent.trimmingCharacters(in: .whitespaces)
        guard !words.isEmpty else {
            if queue.open == 0 { Haptics.shared.play(.success); dismiss() } else { busy = true }
            return
        }
        busy = false
        Haptics.shared.play(.soft)
        queue.hand(words, send: send)
    }

    /// Every answer is there. What was refused is shown before the sheet goes.
    private func end() {
        busy = false
        guard queue?.missed.isEmpty != false, text.isEmpty else { return }
        Haptics.shared.play(.success)
        dismiss()
    }

    private func again(_ one: WriteQueue.Missed, in queue: WriteQueue) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(one.text)
                Text(one.why).font(.subheadline).foregroundStyle(Palette.danger)
            }
            .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
            Button { Haptics.shared.play(.soft); queue.hand(one.text, again: one.id, send: send) } label: {
                Text("Try again").font(.subheadline.weight(.semibold)).frame(minHeight: 44).contentShape(Rectangle())
            }
            .foregroundStyle(Palette.accent).accessibilityLabel("Try again, \(one.text)")
            Button { Haptics.shared.play(.soft); queue.drop(one.id) } label: {
                Image(sign: "xmark").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Remove \(one.text)")
        }
        .buttonStyle(PressStyle())
    }
}

/// Search in a field and tick: options, people, linked pages.
struct FindSheet: View {
    let field: PropertyModel
    let find: (String, @escaping (FoundModel?) -> Void) -> Void
    let pick: (String) -> Void
    let add: (String) -> Void
    @State private var query = ""
    @State private var found: FoundModel?
    /// What `found` was found for. While something else stands in the field, nothing of it can be chosen.
    @State private var shown: String?
    @State private var failed = false
    /// Answers come in the order the workspace finds them, not in the order of the questions.
    @State private var asked = 0
    @Environment(\.dismiss) private var dismiss

    private var words: String { query.trimmingCharacters(in: .whitespaces) }
    private var fits: Bool { shown == words }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(found?.choices ?? []) { choice in
                        Button { if fits { Haptics.shared.play(.selection); pick(choice.id); after() } } label: {
                            HStack {
                                Text(choice.label.isEmpty ? "Untitled" : choice.label).frame(maxWidth: .infinity, alignment: .leading)
                                if choice.on == true { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Palette.action) }
                            }
                            .contentShape(Rectangle())
                        }
                        .accessibilityAddTraits(choice.on == true ? .isSelected : [])
                    }
                    if let name = found?.add { Button { if fits { Haptics.shared.play(.soft); add(name); if field.many == true, !query.isEmpty { query = "" } else { after() } } } label: { Label("Add “\(name)”", sign: "plus") } }
                    if let found, found.choices.isEmpty, found.add == nil { Text(found.hint ?? "Nothing found").foregroundStyle(Palette.quiet) }
                    if failed {
                        Text("Couldn’t search.").foregroundStyle(Palette.quiet)
                        Button { Haptics.shared.play(.soft); look() } label: { Label("Try again", sign: "arrow.clockwise") }
                    }
                }
                .tint(.primary).listRowBackground(Palette.card).allowsHitTesting(fits || failed)
            }
            .screenList()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
            .navigationTitle(field.label).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.fontWeight(.semibold).tint(.primary) } }
        }
        .onAppear { look() }
        .onChange(of: query) { _, _ in look() }
    }

    /// Until the new answer is there, the old marks are no choice: a second tap would mean the opposite.
    private func after() { if field.many == true { shown = nil; look() } else { dismiss() } }

    private func look() {
        asked += 1
        let turn = asked, wanted = words
        failed = false
        find(wanted) { next in
            guard turn == asked else { return }
            found = next
            shown = wanted
            failed = next == nil
        }
    }
}

/// A date with what may belong to it: a time, an end.
struct DateSheet: View {
    let field: PropertyModel
    let save: (_ start: String, _ end: String, _ time: Bool) -> Void
    @State private var has: Bool
    @State private var start: Date
    @State private var end: Date
    @State private var time: Bool
    @State private var ends: Bool
    @Environment(\.dismiss) private var dismiss

    init(field: PropertyModel, save: @escaping (String, String, Bool) -> Void) {
        self.field = field
        self.save = save
        let from = DayText.date(field.date?.start) ?? .now
        _has = State(initialValue: field.date != nil)
        _start = State(initialValue: from)
        _end = State(initialValue: DayText.date(field.date?.end) ?? from)
        _time = State(initialValue: field.date?.time == true)
        _ends = State(initialValue: field.date?.end != nil)
    }

    var body: some View {
        NavigationStack {
            List {
                // The calendar always marks a day, and choosing that one is no change to it.
                if !has {
                    Section {
                        Button { change($start).wrappedValue = .now } label: { Label("Today", sign: "star").frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                            .tint(.primary).accessibilityIdentifier("date-today")
                    } header: { SectionTitle(title: "No date yet") }
                        .listRowBackground(Palette.card)
                }
                Section {
                    DatePicker(field.label, selection: change($start), displayedComponents: .date).datePickerStyle(.graphical).tint(Palette.accent)
                }
                .listRowBackground(Palette.card)
                Section {
                    Toggle("Time", isOn: change($time))
                    if time { DatePicker("Starts", selection: change($start), displayedComponents: .hourAndMinute) }
                    Toggle("End date", isOn: change($ends))
                    if ends { DatePicker("Ends", selection: change($end), in: start..., displayedComponents: time ? [.date, .hourAndMinute] : .date) }
                }
                .tint(Palette.action).listRowBackground(Palette.card)
                if has {
                    Section { Button("Clear", role: .destructive) { Haptics.shared.play(.soft); save("", "", false); dismiss() } }.listRowBackground(Palette.card)
                }
            }
            .screenList()
            .navigationTitle(field.label).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.fontWeight(.semibold).tint(.primary) } }
        }
    }

    /// Every change is saved at once, as everywhere in Based.
    private func change<Value>(_ value: Binding<Value>) -> Binding<Value> {
        Binding(get: { value.wrappedValue }, set: { next in
            value.wrappedValue = next
            Haptics.shared.play(.selection)
            if end < start { end = start }
            has = true
            save(DayText.text(start, time: time), ends ? DayText.text(end, time: time) : "", time)
        })
    }
}

/// Days and times as the workspace writes them, whatever calendar the iPhone shows.
enum DayText {
    static func text(_ date: Date, time: Bool) -> String {
        let p = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute], from: date)
        let day = String(format: "%04d-%02d-%02d", p.year ?? 0, p.month ?? 0, p.day ?? 0)
        return time ? day + String(format: "T%02d:%02d", p.hour ?? 0, p.minute ?? 0) : day
    }

    static func date(_ text: String?) -> Date? {
        let parts = (text ?? "").split(whereSeparator: { "-T:".contains($0) }).compactMap { Int($0) }
        guard parts.count >= 3 else { return nil }
        return Calendar(identifier: .gregorian).date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: parts.count > 4 ? parts[3] : 12, minute: parts.count > 4 ? parts[4] : 0))
    }
}
