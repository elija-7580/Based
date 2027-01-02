// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// A sheet with fields, described by the workspace (apps/web/src/mobile/nativeForm.ts). Every change goes back at once,
/// and what the workspace makes of it comes here again: no field decides anything itself.
struct FormModel: Decodable, Equatable {
    struct Lead: Decodable, Equatable { let title: String; let lines: [String]; let tint: String? }
    /// `id` goes back with the tap, so it means the button that stood there and not the one that took its place.
    struct Save: Decodable, Equatable { let label: String; let disabled: Bool?; let id: String? }
    /// `fold` names the button that opens and closes the section, `count` is what it holds then.
    struct Part: Decodable, Equatable, Identifiable {
        let id: String; let title: String?; let note: String?; let count: String?; let fold: String?; let open: Bool?; let form: Bool?; let items: [Item]
    }
    struct Point: Decodable, Equatable { let label: String; let value: Double }
    struct Search: Decodable, Equatable { let placeholder: String; let value: String; let id: String? }
    /// `free`: none of them may be open, and a second tap on the open one closes it.
    struct Tabs: Decodable, Equatable { let id: String; let choices: [ChoiceModel]; let free: Bool? }
    struct Item: Decodable, Equatable, Identifiable {
        let id: String; let kind: String; let label: String; let symbol: String?; let detail: String?; let disabled: Bool?
        let value: String?; let placeholder: String?; let keys: String?; let long: Bool?; let focus: Bool?
        let on: Bool?; let choices: [ChoiceModel]?; let time: String?; let min: String?; let none: String?
        let link: Bool?; let role: String?; let people: [ChoiceModel]?
        /// What an area without its own screen holds besides fields (nativeMirror.ts): rows, words, a menu, bars.
        let row: RowModel?; let tap: Bool?; let bold: Bool?; let tone: String?; let blocks: [AskModel.Block]?; let items: [BarsMenuItem]?; let points: [Point]?
        /// The label of a field stands above it, because the placeholder says something else.
        let named: Bool?
        /// A secret the workspace holds already. It says so and never what it is.
        let filled: Bool?
        /// What the keychain may offer, and what is wrong with the value.
        let fills: String?; let problem: String?
        /// Text with formatting: its lines, and a number that moves on when the workspace changes them. A `frame` only has the number.
        let lines: [MailLine]?; let rev: Int?
        /// An `info` that leads to another page of the sheet: name and value stay, a chevron ends the row.
        let more: Bool?
        /// An `attach` that also takes paper: the name under which the PDF of a scan arrives.
        let scan: String?
        /// A text with a microphone below it.
        let dictate: Bool?
        /// A button that, like “Save”, waits for words and files still on their way into the form.
        let waits: Bool?
    }
    let id: String; let title: String; let lead: Lead?; let sections: [Part]
    let save: Save?; let close: String?; let busy: Bool?; let error: String?; let half: Bool?; let dirty: Bool?; let search: Search?; let tabs: Tabs?
    /// One page deeper: what the chevron at the top left presses.
    let back: String?
}

struct FormSheet: View {
    let store: ScreenStore
    @FocusState private var focus: String?
    @State private var shared: Shared?
    @State private var parts = false
    /// When “Save” was last pressed.
    @State private var saved = Date.distantPast
    private struct Shared: Identifiable { let id = UUID(); let text: String }

    var body: some View {
        NavigationStack {
            // While the sheet leaves, it still shows what it held.
            if let form = store.form ?? store.lastForm {
                List {
                    if let lead = form.lead { Section { head(lead, under: form.title) } }
                    if let error = form.error {
                        Section { Label(error, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).listRowBackground(Palette.card) }
                    }
                    if let search = form.search { ScreenSearch(store: store, part: .form, prompt: search.placeholder, field: search.id, value: search.value, starts: false).disabled(form.busy == true).plainRow() }
                    if let tabs = form.tabs { TabLine(tabs: tabs.choices, free: tabs.free == true) { store.act(.form, seat: form.id, "set", tabs.id, $0) }.disabled(form.busy == true).plainRow() }
                    ForEach(form.sections) { FormSection(store: store, model: $0, focus: $focus, busy: form.busy == true) { press($0, in: form.id) } }
                }
                .screenList()
                .id(form.id)
                .environment(\.seat, form.id)
                .contentMargins(.top, 8, for: .scrollContent)
                .scrollDismissesKeyboard(.interactively)
                .modifier(FirmHead())
                .modifier(KeepsFocus(focus: focus, rows: form.sections.flatMap(\.items).map(\.id)))
                .navigationTitle(form.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .principal) { BarTitle(text: form.title) }
                    buttons(form)
                }
                .task(id: form.id) { await start(form) }
            }
        }
        .sheet(item: $shared) { ShareSheet(text: $0.text).presentationDetents([.medium, .large]) }
    }

    @ToolbarContentBuilder private func buttons(_ form: FormModel) -> some ToolbarContent {
        // One page deeper the left side leads back; the sheet itself closes there again.
        if let back = form.back {
            ToolbarItem(placement: .topBarLeading) {
                Button { Haptics.shared.play(.soft); rest(); store.act(.form, seat: form.id, "press", back) } label: { Image(systemName: "chevron.backward").accessibilityLabel("Back") }
                    .tint(.primary).disabled(form.busy == true).accessibilityIdentifier("form-back")
            }
        }
        let label = form.close ?? (form.save == nil ? "Done" : "Cancel")
        if form.back == nil || form.save == nil { ToolbarItem(placement: label == "Done" ? .confirmationAction : .cancellationAction) {
            Button { Haptics.shared.play(.soft); rest(); store.act(.form, seat: form.id, "close") } label: {
                if label == "Close" { Image(systemName: "xmark").accessibilityLabel("Close") } else { Text(label) }
            }
            .tint(.primary).disabled(form.busy == true && form.save != nil)
        } }
        if let save = form.save {
            ToolbarItem(placement: .confirmationAction) {
                if form.busy == true { ProgressView() } else {
                    Button(Self.short(save.label)) {
                        // Two quick taps are one: a moment later the workspace says “busy”, the sheet is gone, or something is missing.
                        guard Date.now.timeIntervalSince(saved) > 0.6 else { return }
                        saved = .now
                        Haptics.shared.play(.light)
                        settle { if let id = save.id { store.act(.form, seat: form.id, "save", id) } else { store.act(.form, seat: form.id, "save") } }
                    }
                        .accessibilityLabel(save.label).fontWeight(.semibold).tint(Palette.accent).disabled(save.disabled == true || store.loading[form.id] != nil).accessibilityIdentifier("form-save")
                }
            }
        }
    }

    /// The title says what it is about, so a long button only says what it does: “Create”, not “Create database”.
    private static func short(_ label: String) -> String {
        guard label.count > 12, let verb = label.split(separator: " ").first, !["Turn", "Log", "Sign", "Set", "Try"].contains(verb) else { return label }
        return String(verb)
    }

    /// A title that the bar above says already is not said twice.
    private func head(_ lead: FormModel.Lead, under title: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if lead.title != title { Text(lead.title).font(.title2.bold()).foregroundStyle(.primary).accessibilityAddTraits(.isHeader).textSelection(.enabled) }
            ForEach(Array(lead.lines.enumerated()), id: \.offset) { Text($1).font(.subheadline).foregroundStyle(Palette.quiet) }
        }
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        // The row is cut to the round corners of its group. Without room they take a piece of the first and the last line.
        .listRowInsets(EdgeInsets(top: 12, leading: 4, bottom: 12, trailing: 4))
    }

    /// The field to begin with, once the sheet stands. What is filled in already is to be read first.
    private func start(_ form: FormModel) async {
        guard let first = form.sections.flatMap(\.items).first(where: { $0.focus == true && $0.value?.isEmpty != false }) else { return }
        try? await Task.sleep(for: .milliseconds(450))
        // Whoever was quicker has chosen a field already.
        if !Task.isCancelled, focus == nil, !Typing.busy { focus = first.id }
    }

    /// The keyboard goes at once, also from the fields of UIKit, so that a word still being composed is told before what follows.
    private func rest() {
        focus = nil
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    /// iOS may still correct the last word while the keyboard goes, and SwiftUI tells it with the next drawing. What the
    /// button does comes after that. Until then the first tap counts, no other.
    private func settle(_ act: @escaping @MainActor () -> Void) {
        guard !parts else { return }
        let writes = focus != nil
        rest()
        guard writes else { return act() }
        parts = true
        Task {
            try? await Task.sleep(for: .milliseconds(60))
            parts = false
            act()
        }
    }

    private func press(_ item: FormModel.Item, in seat: String) {
        Haptics.shared.play(item.role == "danger" ? .light : .soft)
        settle {
            store.call(ScreenStore.Part.form.rawValue, "press", [item.id], seat: seat) { value in
                guard let errand = value as? [String: Any] else { return }
                if let text = errand["copy"] as? String { UIPasteboard.general.string = text; Haptics.shared.play(.success) }
                if let text = errand["share"] as? String { shared = Shared(text: text) }
            }
        }
    }
}

/// What the hand has just said, until the workspace says the same. Otherwise a switch would jump back for a moment.
struct Answer<Value: Equatable, Content: View>: View {
    let value: Value
    let tell: (Value) -> Void
    let content: (Binding<Value>) -> Content
    @State private var said: Value?
    @State private var wait: Task<Void, Never>?

    init(value: Value, tell: @escaping (Value) -> Void, @ViewBuilder content: @escaping (Binding<Value>) -> Content) {
        self.value = value
        self.tell = tell
        self.content = content
    }

    var body: some View {
        content(Binding(get: { said ?? value }, set: { next in
            guard next != said ?? value else { return }
            Haptics.shared.play(.selection)
            said = next
            tell(next)
            wait?.cancel()
            wait = Task { try? await Task.sleep(for: .seconds(2)); if !Task.isCancelled { said = nil } }
        }))
        .onChange(of: value) { _, new in if new == said { said = nil } }
    }
}

struct FormRow: View {
    let store: ScreenStore
    var part = ScreenStore.Part.form
    let item: FormModel.Item
    let focus: FocusState<String?>.Binding
    let press: (FormModel.Item) -> Void
    @Environment(\.seat) private var seat
    @ScaledMetric(relativeTo: .body) private var column = NameAndValue.column

    var body: some View {
        switch item.kind {
        case "text":
            // The field keeps its place when the problem comes, or the keyboard would leave with it.
            VStack(alignment: .leading, spacing: 4) {
                if item.keys == "secret" { FormSecret(store: store, part: part, item: item, focus: focus) } else if item.keys == "code", item.long == true { FormCode(store: store, part: part, item: item) } else { FormText(store: store, part: part, item: item, focus: focus) }
                if let problem = item.problem {
                    Text(problem).font(.footnote).foregroundStyle(Palette.danger).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("form-\(item.id)-problem")
                }
            }
        case "rich": FormRich(store: store, part: part, item: item)
        // The document comes from the workspace, which keeps scripts out of it.
        case "frame": MailWeb(store: store, part: part, message: item.id, rev: String(item.rev ?? 0), paper: false, follow: { UIApplication.shared.open($0) }).accessibilityElement(children: .contain).accessibilityLabel(item.label)
        case "toggle":
            Answer(value: item.on == true) { store.act(part, seat: seat, "set", item.id, $0) } content: { on in
                HStack(spacing: 4) {
                    Toggle(isOn: on) { name }.tint(Palette.action)
                    if let row = item.row, let actions = row.actions, !actions.isEmpty { FormLine(store: store, part: part, item: item, row: row).more(actions) }
                }
            }
        case "pick":
            Answer(value: item.value ?? "") { store.act(part, seat: seat, "set", item.id, $0) } content: { chosen in
                // The whole row opens the choices. Name and value stand beside each other always: a list would put the value
                // below a long explanation, where it hangs in the air.
                Menu {
                    Picker(item.label, selection: chosen) { ForEach(item.choices ?? []) { Text($0.label).tag($0.id).selectionDisabled($0.disabled == true) } }.pickerStyle(.inline)
                } label: {
                    NameAndValue(column: column) {
                        name
                        HStack(spacing: 4) {
                            Text((item.choices ?? []).first { $0.id == chosen.wrappedValue }?.label ?? "").multilineTextAlignment(.leading)
                            Image(systemName: "chevron.up.chevron.down").font(.footnote)
                        }
                        .foregroundStyle(Palette.quiet)
                    }
                    .contentShape(Rectangle())
                }
                .tint(.primary)
                .accessibilityLabel(item.label)
                .accessibilityValue((item.choices ?? []).first { $0.id == chosen.wrappedValue }?.label ?? "")
                .accessibilityHint(item.detail ?? "")
            }
        case "segments":
            Answer(value: item.value ?? "") { store.act(part, seat: seat, "set", item.id, $0) } content: { chosen in
                Picker(item.label, selection: chosen) { ForEach(item.choices ?? []) { Text($0.label).tag($0.id).selectionDisabled($0.disabled == true) } }.pickerStyle(.segmented)
            }
            .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
        case "find":
            NavigationLink { FindPage(store: store, part: part, seat: seat, item: item) } label: {
                NameAndValue(column: column) { name; Text(item.value ?? "").foregroundStyle(Palette.quiet).multilineTextAlignment(.leading) }
            }
        case "chips": chips
        case "date": DayField(label: item.label, value: item.value, time: item.time, min: item.min, none: item.none) { store.act(part, seat: seat, "set", item.id, $0) }
        case "time": TimeField(label: item.label, value: item.value, none: item.none) { store.act(part, seat: seat, "set", item.id, $0) }
        case "people": FormPeople(store: store, part: part, item: item, focus: focus)
        case "info": info
        case "row": if let row = item.row { FormLine(store: store, part: part, item: item, row: row) }
        case "words": Text(inlineMarkdown(item.label)).font(item.tone == nil ? .body : .subheadline).foregroundStyle(item.tone == "danger" ? Palette.danger : item.tone == nil ? Color.primary : Palette.quiet)
                .frame(maxWidth: .infinity, alignment: .leading)
        case "blocks": AnswerView(blocks: item.blocks ?? []).padding(.vertical, 4)
        case "qr": CodePicture(text: item.value ?? "", label: item.label)
        case "menu": menu
        case "attach": FormAttach(store: store, part: part, item: item)
        case "chart": FormChart(label: item.label, points: item.points ?? [])
        default: button
        }
    }

    @ViewBuilder private var name: some View {
        if let symbol = item.symbol { Label { words } icon: { Image(sign: symbol).foregroundStyle(Sign.isLogo(symbol) ? Color.primary : Palette.quiet) } } else { words }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(item.label)
            if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
        }
        // Inside a button or a menu iOS centres the second line of a long name.
        .multilineTextAlignment(.leading)
    }

    private var menu: some View {
        Menu { MenuItems(items: item.items ?? []) { store.act(part, seat: seat, "pick", item.id, $0, $1) } } label: {
            NameAndValue(column: column) {
                name
                HStack(spacing: 8) {
                    if let value = item.value { Text(value).multilineTextAlignment(.leading) }
                    Image(systemName: "chevron.up.chevron.down").font(.footnote)
                }
                .foregroundStyle(Palette.quiet)
            }
            .contentShape(Rectangle())
        }
        .tint(.primary)
    }

    private var chips: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.label)
            Flow(spacing: 8) {
                ForEach(item.choices ?? []) { choice in
                    Answer(value: choice.on == true) { store.act(part, seat: seat, "set", item.id, choice.id, $0) } content: { on in
                        Button { on.wrappedValue.toggle() } label: {
                            Text(choice.label).font(.subheadline.weight(.medium)).monospacedDigit().padding(.horizontal, 12).frame(minHeight: 34)
                                .foregroundStyle(on.wrappedValue ? Palette.ground : Color.primary)
                                .background(on.wrappedValue ? Color.primary : Palette.well, in: Capsule())
                                .frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle()).accessibilityAddTraits(on.wrappedValue ? .isSelected : [])
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private var info: some View {
        if item.link == true {
            Button { press(item) } label: {
                HStack(spacing: 12) {
                    let leads = part == .panel || item.more == true, text = leads ? item.label : item.value ?? item.label
                    let name = Group {
                        if let symbol = item.symbol { Label { Text(text) } icon: { Image(sign: symbol).foregroundStyle(Sign.isLogo(symbol) ? Color.primary : Palette.quiet) } } else { Text(text) }
                    }
                    .multilineTextAlignment(.leading)
                    if leads, let value = item.value.map({ Text($0).foregroundStyle(Palette.quiet) }) {
                        // Beside each other while both are whole, otherwise the value goes below. A long address left no room for its name.
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 12) { name.lineLimit(1); Spacer(minLength: 0); value.lineLimit(1) }
                            VStack(alignment: .leading, spacing: 2) { name; value.multilineTextAlignment(.leading) }.frame(maxWidth: .infinity, alignment: .leading)
                        }
                    } else { name; Spacer(minLength: 0) }
                    Image(systemName: leads ? "chevron.right" : "arrow.up.forward").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet)
                }
                .contentShape(Rectangle())
            }
            .tint(.primary).accessibilityLabel("\(item.label), \(item.value ?? "")")
        } else if item.label.isEmpty {
            Text(item.value ?? "").textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
        } else {
            LabeledContent { Text(item.value ?? "").foregroundStyle(Palette.quiet).textSelection(.enabled) } label: { name }
        }
    }

    private var held: Bool { item.waits == true && seat.map { store.loading[$0] != nil } == true }

    @ViewBuilder private var button: some View {
        if item.role == "primary" {
            Button { press(item) } label: {
                Label(item.label, sign: item.symbol ?? "checkmark").labelStyle(.titleAndIcon).font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 34)
            }
            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Palette.action)
            .listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)).listRowSeparator(.hidden)
        } else {
            Button { press(item) } label: {
                HStack(spacing: 8) {
                    name.frame(maxWidth: .infinity, alignment: .leading)
                    if item.on == true { Image(sign: "checkmark").accessibilityHidden(true) }
                }
                .contentShape(Rectangle())
            }
                .accessibilityAddTraits(item.on == true ? .isSelected : [])
                .tint(item.role == "danger" ? Palette.danger : .primary)
                .foregroundStyle(item.role == "danger" ? Palette.danger : held ? Palette.quiet : Color.primary)
                .disabled(held)
        }
    }
}

/// Text with formatting, its bar right above it.
private struct FormRich: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    @State private var pen = MailPen()
    @State private var begun = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.seat) private var seat

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            MailTools(pen: pen).padding(.leading, -8)
            MailField(pen: pen, label: item.label, identifier: "form-\(item.id)", enabled: enabled, least: 110)
                .overlay(alignment: .topLeading) {
                    if pen.empty, let hint = item.placeholder { Text(hint).foregroundStyle(Palette.quiet).padding(.top, 3).allowsHitTesting(false).accessibilityHidden(true) }
                }
        }
        .onAppear { begin() }
        .onChange(of: item.rev) { pen.renew(item.lines ?? [], rev: item.rev ?? 0) }
    }

    private func begin() {
        // A row that comes back into sight still holds what was written.
        guard !begun else { return }
        begun = true
        // Only these and not the row: it holds the pen, and neither would ever go.
        let store = self.store, seat = self.seat, part = self.part.rawValue, id = item.id
        pen.changed = { lines, done in store.call(part, "lines", [id, lines.map(\.plain)], seat: seat) { done($0 as? Bool == true ? 0 : nil) } }
        pen.address = { typed, done in store.call(part, "link", [typed], seat: seat) { done($0 as? String) } }
        pen.load(item.lines ?? [])
    }
}

/// Code stands as it was typed: iOS would turn its quotes into curly ones.
private struct FormCode: UIViewRepresentable {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    @Environment(\.isEnabled) private var enabled
    @Environment(\.seat) private var seat

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var tell: (String) -> Void = { _ in }
        var leave: () -> Void = {}
        /// What the workspace knows already.
        var told = ""
        /// What it said last, and what went out since: its older answers are none of its own changes.
        var seen = ""
        var mine: [String] = []

        func textViewDidChange(_ view: UITextView) { if view.markedTextRange == nil { say(view.text) } }

        /// A word still being composed is only finished here.
        func textViewDidEndEditing(_ view: UITextView) {
            say(view.text)
            leave()
        }

        private func say(_ text: String) {
            guard text != told else { return }
            told = text
            mine = mine.suffix(40) + [text]
            tell(text)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.textContainerInset = UIEdgeInsets(top: 8, left: 0, bottom: 8, right: 0)
        view.textContainer.lineFragmentPadding = 0
        view.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .monospacedSystemFont(ofSize: 13, weight: .regular))
        view.adjustsFontForContentSizeCategory = true
        view.autocorrectionType = .no
        view.autocapitalizationType = .none
        view.spellCheckingType = .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.inlinePredictionType = .no
        view.accessibilityLabel = item.label
        view.accessibilityIdentifier = "form-\(item.id)"
        view.text = item.value ?? ""
        context.coordinator.told = view.text
        context.coordinator.seen = view.text
        // Not one of the fields that `focus` knows. As there, what is filled in already is to be read first.
        if item.focus == true, view.text.isEmpty {
            Task { @MainActor [weak view] in
                try? await Task.sleep(for: .milliseconds(450))
                // Whoever was quicker has chosen a field already.
                if !Typing.busy { _ = view?.becomeFirstResponder() }
            }
        }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.tell = { store.act(part, seat: seat, "set", item.id, $0) }
        context.coordinator.leave = { store.act(part, seat: seat, "leave", item.id) }
        view.isEditable = enabled
        // Who is writing is ahead of the answers, and stays ahead until the last of them is here.
        let hand = context.coordinator, value = item.value ?? ""
        if hand.mine.contains(value) {
            if value == hand.told { hand.mine = [] }
            hand.seen = value
        } else if !view.isFirstResponder, value != hand.seen {
            hand.seen = value
            hand.told = value
            hand.mine = []
            if view.text != value { view.text = value }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: 180)
    }
}

private func contentType(_ fills: String?) -> UITextContentType? {
    switch fills {
    case "username": .username
    case "password": .password
    case "name": .name
    default: nil
    }
}

/// A password goes one way only. The workspace never sends it back, and what was typed lives as long as the sheet.
private struct FormSecret: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    let focus: FocusState<String?>.Binding
    @State private var text = ""
    @State private var told = ""
    @Environment(\.seat) private var seat

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if item.named == true { Text(item.label).font(.footnote).foregroundStyle(Palette.quiet).accessibilityHidden(true) }
            field
            if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
        }
        .takesFocus(focus, item.id)
    }

    private func tell(_ new: String) {
        guard new != told else { return }
        told = new
        store.act(part, seat: seat, "set", item.id, new)
    }

    /// What is filled in already shows as dots, as in every other app. The name stays when it stands nowhere else.
    private var prompt: String {
        guard item.filled == true else { return item.placeholder ?? (item.named == true ? "" : item.label) }
        return item.named == true ? "••••••••" : "\(item.label) ••••••••"
    }

    private var field: some View {
        SecureField(prompt, text: $text)
            .focused(focus, equals: item.id)
            .textContentType(contentType(item.fills))
            .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.done)
            .privacySensitive()
            .accessibilityLabel(item.label).accessibilityIdentifier("form-\(item.id)")
            .accessibilityHint(item.filled == true && text.isEmpty ? "Filled in already" : "")
            .onSubmit {
                let now = Typing.text(focus.wrappedValue == item.id) ?? text
                if now != text { text = now }
                tell(now)
                // Nothing typed is no answer: what is filled in already stays.
                if now.isEmpty { store.act(part, seat: seat, "submit", item.id) } else { store.act(part, seat: seat, "submit", item.id, now) }
            }
            .onChange(of: focus.wrappedValue) { old, new in if old == item.id, new != item.id { tell(text); store.act(part, seat: seat, "leave", item.id) } }
            .onChange(of: text) { _, new in tell(new) }
            // Emptied in the workspace: Return must not put the old one back. Whoever is typing is ahead of it.
            .onChange(of: item.filled) { old, now in if old == true, now != true, focus.wrappedValue != item.id { told = ""; text = "" } }
    }
}

private extension View {
    /// The name above belongs to the field, and one tap is enough even while the list still settles.
    func takesFocus(_ focus: FocusState<String?>.Binding, _ id: String) -> some View {
        contentShape(Rectangle())
            .simultaneousGesture(TapGesture().onEnded {
                if focus.wrappedValue != id { focus.wrappedValue = id }
                Task { @MainActor in
                    // The list makes room for the keyboard and may lay out this very row anew, and with it the keyboard is
                    // gone again. Whoever tapped wants to write, so the field asks once more (Astra F034, F103).
                    try? await Task.sleep(for: .milliseconds(450))
                    guard !Typing.busy, focus.wrappedValue == id || focus.wrappedValue == nil else { return }
                    focus.wrappedValue = nil
                    try? await Task.sleep(for: .milliseconds(50))
                    if focus.wrappedValue == nil, !Typing.busy { focus.wrappedValue = id }
                }
            })
    }
}

/// What the field under the hand holds right now. SwiftUI may report Return before its binding has the last letters.
@MainActor private enum Typing {
    fileprivate static weak var field: UIResponder?

    /// Some field has the keyboard, whether SwiftUI knows it or UIKit.
    static var busy: Bool {
        field = nil
        UIApplication.shared.sendAction(#selector(UIResponder.basedTellField(_:)), to: nil, from: nil, for: nil)
        // The page behind the sheet takes text as well, and is no field.
        return field is UITextField || field is UITextView
    }

    /// Nothing when `here` is false: another field has the hand, or none.
    static func text(_ here: Bool) -> String? {
        guard here else { return nil }
        field = nil
        UIApplication.shared.sendAction(#selector(UIResponder.basedTellField(_:)), to: nil, from: nil, for: nil)
        return (field as? UITextField)?.text
    }
}

private extension UIResponder {
    @objc func basedTellField(_ sender: Any?) { Typing.field = self }
}

private let straightQuotes: [Character: String] = ["“": "\"", "”": "\"", "„": "\"", "‘": "'", "’": "'"]

/// A quote the hand has just typed, straight again. Text that was there or pasted keeps its own.
private func straight(_ new: String, after old: String) -> String {
    guard new.count == old.count + 1 else { return new }
    let same = zip(new, old).prefix(while: { $0.0 == $0.1 }).count
    let at = new.index(new.startIndex, offsetBy: same)
    guard let plain = straightQuotes[new[at]] else { return new }
    var without = new
    without.remove(at: at)
    guard without == old else { return new }
    return new.replacingCharacters(in: at...at, with: plain)
}

/// The hand writes here, the workspace hears every letter. What it says back counts only when it is none of those.
private struct FormText: View {
    let store: ScreenStore
    var part = ScreenStore.Part.form
    let item: FormModel.Item
    let focus: FocusState<String?>.Binding
    @State private var text = ""
    @State private var told: [String] = []
    /// What the workspace said last, as this field has taken it in. Only what differs from it was written here: an older
    /// text that is still on its way out must not replace what was written elsewhere meanwhile (Astra F109).
    @State private var seen = ""
    @Environment(\.seat) private var seat
    @Environment(\.dynamicTypeSize) private var type
    /// A value of an area that became a field where it stands: name left, value right, so the row keeps its height.
    /// Large text needs the whole width for the name: “Monthly budget in euro” lost its euro (Astra F145).
    private var inPlace: Bool { part == .panel && item.named == true && item.focus == true && item.long != true && type < .xxLarge }

    private var keyboard: UIKeyboardType {
        switch item.keys { case "url": .URL; case "email": .emailAddress; case "number": .numbersAndPunctuation; case "code": .asciiCapable; default: .default }
    }

    private var busy: Bool { item.disabled == true || part == .form && store.form?.busy == true }

    var body: some View {
        // The microphone stands outside the field: a tap on it must not bring the keyboard.
        VStack(alignment: .leading, spacing: 0) {
            written
            if item.dictate == true { FormDictation(store: store, part: part, enabled: !busy, text: $text, writing: focus.wrappedValue == item.id) }
        }
    }

    @ViewBuilder private var written: some View {
        if inPlace {
            // What is wrong with the value stands below. The field keeps its place, or the keyboard would leave with it.
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    // The name is read whole, the amount needs little room.
                    Text(item.label).lineLimit(1).layoutPriority(1).accessibilityHidden(true)
                    field.multilineTextAlignment(.trailing).padding(.horizontal, 10).padding(.vertical, 5).frame(minWidth: 96)
                        .background(Palette.well, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
            }
        } else if item.named == true {
            VStack(alignment: .leading, spacing: 4) {
                Text(item.label).font(.footnote).foregroundStyle(Palette.quiet).accessibilityHidden(true)
                field
                if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
            }
            .padding(.vertical, 2)
            .takesFocus(focus, item.id)
        } else {
            // The placeholder says the name. What the field asks for stands below it all the same.
            VStack(alignment: .leading, spacing: 4) {
                field
                if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
            }
            .takesFocus(focus, item.id)
        }
    }

    /// “1,5”, “1.” and “1.234,56” are the numbers 1.5, 1 and 1234.56 on their way. The workspace answers with those, and the hand
    /// writes on. It reads them the same way (`numberText` in nativeMirror.ts).
    private func same(_ one: String, _ other: String) -> Bool {
        func plain(_ typed: String) -> String {
            let text = typed.filter { !$0.isWhitespace && $0 != "'" && $0 != "’" }
            guard let mark = text.last(where: { $0 == "," || $0 == "." }) else { return text }
            let whole = text.filter { $0 == mark || $0 != "," && $0 != "." }, dots = whole.filter { $0 == mark }.count > 1 ? whole.filter { $0 != mark } : whole.replacingOccurrences(of: String(mark), with: ".")
            return dots.hasSuffix(".") ? String(dots.dropLast()) : dots
        }
        return one == other || item.keys == "number" && plain(one) == plain(other)
    }

    /// Tells the workspace and says what it now knows.
    @discardableResult private func tell(_ typed: String) -> String {
        let known = told.last ?? seen
        let new = item.keys == "code" ? straight(typed, after: known) : typed
        guard new != known else { return new }
        told.append(new)
        store.act(part, seat: seat, "set", item.id, new)
        return new
    }

    private var field: some View {
        Group {
            // A name that stands above is not said again in the field (Astra F155).
            TextField(item.placeholder ?? (item.named == true ? "" : item.label), text: $text, axis: item.long == true ? .vertical : .horizontal)
                .lineLimit(item.long == true ? 3...12 : 1...1)
        }
        .focused(focus, equals: item.id)
        .keyboardType(keyboard)
        .fontDesign(item.keys == "code" ? .monospaced : nil)
        .textInputAutocapitalization(item.keys == nil ? .sentences : .never)
        .autocorrectionDisabled(item.keys != nil)
        .textContentType(contentType(item.fills))
        .submitLabel(.done)
        // Some fields save with Return, others once the hand leaves them.
        // SwiftUI may report Return before the last letters: the value goes along, or “20” is saved as “2”.
        .onSubmit {
            guard item.long != true else { return }
            let now = Typing.text(focus.wrappedValue == item.id) ?? text
            if now != text { text = now }
            store.act(part, seat: seat, "submit", item.id, tell(now))
        }
        .onChange(of: focus.wrappedValue) { old, new in if old == item.id, new != item.id { tell(text); store.act(part, seat: seat, "leave", item.id) } }
        .accessibilityLabel(item.label).accessibilityIdentifier("form-\(item.id)")
        .onAppear { if told.isEmpty { seen = item.value ?? ""; text = seen } }
        .onChange(of: text) { old, new in
            // In code a curly quote means something else than a straight one.
            let plain = item.keys == "code" && new != item.value ? straight(new, after: old) : new
            if plain != new { text = plain }
            // Not left to the next change: SwiftUI drops a second one in the same frame.
            tell(plain)
        }
        .onChange(of: item.value) { _, new in
            let new = new ?? ""
            seen = new
            // The oldest one: of “2”, “20”, “2” the first answer means the first, and the second is still to come.
            if let at = told.firstIndex(where: { same($0, new) }) { told.removeFirst(at + 1) } else if !same(new, text) { told = [new]; text = new }
        }
        // Answers may come together as one. Whoever has paused has heard them all: the next value is news again.
        .task(id: told) {
            guard !told.isEmpty else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled, same(item.value ?? "", text) { told = [] }
        }
    }
}

/// A time of day on its own ("09:00"), for what repeats.
struct TimeField: View {
    let label: String
    let value: String?
    /// The time may be missing.
    var none: String?
    let tell: (String) -> Void

    private var date: Date {
        let parts = (value ?? "").split(separator: ":").map { Int($0) ?? -1 }
        guard parts.count >= 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return Date(timeIntervalSince1970: 9 * 3600) }
        return Date(timeIntervalSince1970: Double(parts[0] * 3600 + parts[1] * 60))
    }

    var body: some View {
        // Nine o'clock on the wheel would look as if it were chosen.
        if value?.isEmpty == true { EmptyDay(label: label, text: none ?? "Choose a time") { tell("09:00") } } else {
            HStack(spacing: 4) {
                wheel
                if none != nil { RemoveButton(label: label) { tell("") } }
            }
        }
    }

    private var wheel: some View {
        Answer(value: date) { new in
            let minutes = Int(new.timeIntervalSince1970 / 60) % 1440
            tell(String(format: "%02d:%02d", minutes / 60, minutes % 60))
        } content: { date in
            DatePicker(label, selection: date, displayedComponents: .hourAndMinute)
                .datePickerStyle(.compact).tint(Palette.action)
                .environment(\.timeZone, .gmt).environment(\.calendar, DayNumber.calendar).environment(\.locale, Locale(identifier: "en_GB"))
        }
    }
}

/// No day or time yet: a row that says so. The first tap takes the nearest one, the wheel stands there after that.
private struct EmptyDay: View {
    let label: String
    let text: String
    let choose: () -> Void
    var body: some View {
        Button { Haptics.shared.play(.selection); choose() } label: {
            LabeledContent(label) { Text(text) }.contentShape(Rectangle())
        }
        .tint(.primary)
    }
}

/// Takes a day or a time away again.
private struct RemoveButton: View {
    let label: String
    let act: () -> Void
    var body: some View {
        Button { Haptics.shared.play(.light); act() } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless).padding(.trailing, -14).accessibilityLabel("Remove \(label.lowercased())")
    }
}

/// A day, with its time when there is one. Both are plain numbers: the sheet names the zone, iOS must not convert.
struct DayField: View {
    let label: String
    let value: String?
    var time: String?
    var min: String?
    /// The day may be missing, and is called this then.
    var none: String?
    let tell: (String) -> Void
    @Environment(\.dynamicTypeSize) private var size

    private static let format: DateFormatter = {
        let format = DateFormatter()
        format.calendar = DayNumber.calendar
        format.timeZone = .gmt
        format.locale = Locale(identifier: "en_US_POSIX")
        return format
    }()

    private static func read(_ day: String, _ time: String?) -> Date? {
        format.dateFormat = "yyyy-MM-dd HH:mm"
        return format.date(from: day + " " + (time ?? "12:00"))
    }

    private static func write(_ date: Date, _ timed: Bool) -> String {
        format.dateFormat = timed ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd"
        return format.string(from: date)
    }

    private static var today: String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: .now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    var body: some View {
        // Today on the wheel would look as if it were chosen, also where a day has to be named.
        if value?.isEmpty != false {
            EmptyDay(label: label, text: none ?? "Choose a day") { tell(Swift.max(min ?? "", Self.today) + (time.map { " " + $0 } ?? "")) }
        } else {
            HStack(spacing: 4) {
                Answer(value: Self.read(value ?? "", time) ?? .now) { tell(Self.write($0, time != nil)) } content: { date in
                    let from = min.flatMap { Self.read($0, "00:00") } ?? .distantPast
                    Group {
                        if size.isAccessibilitySize {
                            DatePicker(label, selection: date, in: from..., displayedComponents: time == nil ? .date : [.date, .hourAndMinute])
                        } else {
                            // The day and the time each on their own: together iOS measures them too narrow outside a list
                            // and cuts the day off ("26/12/20…").
                            // Where the name does not fit beside them it stands above: "Starts" broke into "Star/ts".
                            ViewThatFits(in: .horizontal) {
                                HStack(spacing: 8) {
                                    Text(label).lineLimit(1).accessibilityHidden(true)
                                    Spacer(minLength: 0)
                                    wheels(date, from)
                                }
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(label).fixedSize(horizontal: false, vertical: true).accessibilityHidden(true)
                                    HStack(spacing: 8) { wheels(date, from); Spacer(minLength: 0) }
                                }
                            }
                        }
                    }
                        .datePickerStyle(.compact).tint(Palette.action)
                        .environment(\.timeZone, .gmt).environment(\.calendar, DayNumber.calendar).environment(\.locale, Locale(identifier: "en_GB"))
                }
                if none != nil {
                    RemoveButton(label: label) { tell("") }
                }
            }
        }
    }

    @ViewBuilder private func wheels(_ date: Binding<Date>, _ from: Date) -> some View {
        DatePicker(label, selection: date, in: from..., displayedComponents: .date).labelsHidden()
        if time != nil { DatePicker("\(label), time", selection: date, in: from..., displayedComponents: .hourAndMinute).labelsHidden() }
    }
}

/// Addresses in a form.
private struct FormPeople: View {
    let store: ScreenStore
    var part = ScreenStore.Part.form
    let item: FormModel.Item
    let focus: FocusState<String?>.Binding
    @State private var typed = ""
    @Environment(\.seat) private var seat

    var body: some View {
        PeopleField(id: item.id, label: item.label, people: item.people ?? [], typed: Binding(get: { typed }, set: tell), focus: focus, find: { words, done in
            store.call(part.rawValue, "find", [item.id, words], seat: seat) { done(BarsController.decode([ChoiceModel].self, $0) ?? []) }
        }, set: { text, on, done in
            // Without an answer it has not arrived: the text stays.
            store.call(part.rawValue, "set", [item.id, text, on], seat: seat) { done($0 as? Bool == true) }
        })
    }

    /// The workspace knows every letter, so that what is not finished yet is not left out by "Save".
    private func tell(_ text: String) {
        guard text != typed else { return }
        typed = text
        store.act(part, seat: seat, "typed", item.id, text)
    }
}

/// Many answers: the workspace searches, a tap chooses and goes back.
private struct FindPage: View {
    let store: ScreenStore
    var part = ScreenStore.Part.form
    let seat: String?
    let item: FormModel.Item
    @State private var words = ""
    @State private var found: [ChoiceModel]?
    /// The search itself went wrong, which is something else than no result.
    @State private var failed = false
    @State private var asked = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            ForEach(found ?? []) { choice in
                Button { Haptics.shared.play(.selection); store.act(part, seat: seat, "set", item.id, choice.id); dismiss() } label: {
                    HStack {
                        Text(choice.label).frame(maxWidth: .infinity, alignment: .leading)
                        if choice.on == true { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Palette.action) }
                    }
                    .contentShape(Rectangle())
                }
                .tint(.primary).listRowBackground(Palette.card).accessibilityAddTraits(choice.on == true ? .isSelected : [])
            }
            if failed {
                EmptyScreen(model: EmptyModel(title: "Search didn’t work", text: "Your entry is unchanged.", symbol: nil, button: "Try again"), symbol: "magnifyingglass") { find() }
            } else if found?.isEmpty == true { ContentUnavailableView.search(text: words).listRowBackground(Color.clear).listRowSeparator(.hidden) }
        }
        .screenList()
        .navigationTitle(item.label).navigationBarTitleDisplayMode(.inline)
        .searchable(text: $words, placement: .navigationBarDrawer(displayMode: .always)).autocorrectionDisabled()
        .onAppear { find() }
        .onChange(of: words) { find() }
    }

    private func find() {
        asked += 1
        let now = asked
        store.call(part.rawValue, "find", [item.id, words], seat: seat) { value in
            guard now == asked else { return }
            found = BarsController.decode([ChoiceModel].self, value)
            failed = found == nil
        }
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    let text: String
    func makeUIViewController(context: Context) -> UIActivityViewController {
        // A link is shared as one, so Messages and Mail show where it leads.
        let link = URL(string: text).flatMap { $0.scheme == "https" ? $0 : nil }
        return UIActivityViewController(activityItems: [link as Any? ?? text], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// The name of a sheet between its two buttons. With large text it takes a second line instead of losing its end (Astra F029).
private struct BarTitle: View {
    let text: String
    var body: some View {
        Text(text).font(.headline).lineLimit(2).minimumScaleFactor(0.7).multilineTextAlignment(.center)
            // As iOS does with its own: the bar does not grow.
            .dynamicTypeSize(...DynamicTypeSize.xxLarge).accessibilityAddTraits(.isHeader)
    }
}

/// Since iOS 26 what scrolls shines through below a title. Dark buttons under it make the title unreadable halfway.
/// Told which look it has, the bar follows when it changes. By itself the title kept its old colour on the new ground.
private struct FirmHead: ViewModifier {
    @Environment(\.colorScheme) private var look
    func body(content: Content) -> some View {
        Group { if #available(iOS 26, *) { content.scrollEdgeEffectStyle(.hard, for: .top) } else { content } }
            .toolbarColorScheme(look, for: .navigationBar)
    }
}

/// Which rows of a list are in sight. Nobody draws anything from it, so it changes in silence.
@MainActor final class RowsInSight { var ids: Set<String> = [] }

extension EnvironmentValues { @Entry var inSight: RowsInSight? }

/// Larger or smaller text moves every row while the hand writes: its field comes back into sight above the keyboard.
/// Whoever reads stays where they were: iOS begins the list anew at its top.
struct KeepsFocus: ViewModifier {
    let focus: String?
    let rows: [String]
    /// The first row of a form that opened among the others, and what happens once it is in sight.
    var opens: String?
    var shown: (String) -> Void = { _ in }
    @Environment(\.dynamicTypeSize) private var type
    @State private var seen = RowsInSight()

    /// The row in the middle of the screen, unless the list still stands at its top.
    private var read: String? {
        let here = rows.filter(seen.ids.contains)
        return here.first == rows.first ? nil : here.isEmpty ? nil : here[here.count / 2]
    }

    func body(content: Content) -> some View {
        ScrollViewReader { reader in
            content.environment(\.inSight, seen).onChange(of: opens) { _, row in
                guard let row else { return }
                Task { @MainActor in
                    // A field in sight has the keyboard by then, and iOS keeps it above.
                    try? await Task.sleep(for: .milliseconds(100))
                    guard focus != row || !seen.ids.contains(row) else { return }
                    withAnimation(.snappy) { reader.scrollTo(row, anchor: .center) }
                    try? await Task.sleep(for: .milliseconds(350))
                    shown(row)
                }
            }
            .onChange(of: type) {
                guard let focus = focus ?? read else { return }
                Task { @MainActor in
                    // The rows and the keyboard take their new height first.
                    try? await Task.sleep(for: .milliseconds(350))
                    withAnimation(.snappy) { reader.scrollTo(focus, anchor: .center) }
                }
            }
        }
    }
}
