// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Ask Based: a question, what became of it, and the field for the next one.
struct AskSheet: View {
    let store: ScreenStore
    @Environment(\.dynamicTypeSize) private var type
    @State private var text = ""
    @State private var rev = -1
    /// Text put in by the workspace. It knows that one already.
    @State private var given: String?
    @State private var dictation = Dictation()
    @FocusState private var writing: Bool

    var body: some View {
        NavigationStack {
            Group {
                if let model = store.ask { content(model) } else { Color.clear }
            }
            .background(Palette.panel.ignoresSafeArea())
            .navigationTitle(asked ? "" : store.ask?.title ?? "").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { store.act(.ask, "close") } } }
        }
        .environment(\.openURL, OpenURLAction { url in
            if ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { return .systemAction }
            // Everything else is a thing of Based or nothing at all, as in a conversation. The workspace knows which.
            store.act(.ask, "link", url.absoluteString)
            return .handled
        })
    }

    /// A request stands here, whatever became of it.
    private var asked: Bool { store.ask?.key.isEmpty == false }

    private func content(_ model: AskModel) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if asked {
                    Text(model.title).font(.title2.bold()).textSelection(.enabled).accessibilityAddTraits(.isHeader)
                    if let status = model.status {
                        HStack(spacing: 10) { StateMark(state: status.state).font(.title3); Text(status.text).foregroundStyle(Palette.quiet) }
                    }
                    ForEach(Array(model.lines.enumerated()), id: \.offset) { _, line in Text(inlineMarkdown(line)).textSelection(.enabled) }
                    if !model.steps.isEmpty { group(model.steps) }
                    if !model.answer.isEmpty { AnswerView(blocks: model.answer, store: store, part: .ask) }
                    if !model.buttons.isEmpty { Flow { ForEach(model.buttons) { button($0, of: model.key) } } }
                    if !model.sources.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Sources").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet)
                            group(model.sources)
                        }
                    }
                } else {
                    if text.isEmpty { FigureDesk(name: "call", tone: "sky", height: 96) }
                    ForEach(model.ideas) { idea($0) }.disabled(!model.writable || model.sending).opacity(model.writable ? 1 : 0.4)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, 12)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { composer(model) }
        .onAppear { take(model.draft); if !asked { writing = true } }
        .onChange(of: model.key) { _, _ in dictation.stop() }
        .onChange(of: model.draft) { _, next in take(next) }
        .onDisappear { dictation.stop() }
        .onChange(of: text) { old, new in
            dictation.changed(new)
            let own = new != given
            given = nil
            if own { store.act(.ask, "type", new, Caret.place(in: new) ?? Self.cursor(old, new)) }
        }
    }

    private func take(_ draft: AskModel.Draft) {
        guard draft.rev != rev else { return }
        // A sheet that just opened has nothing of its own yet.
        let next = rev < 0 ? draft.text : Self.merged(text, draft.text, over: draft.over)
        rev = draft.rev
        guard text != next else { return }
        // What is left of one's own words the workspace has yet to hear.
        given = next == draft.text ? next : nil
        text = next
    }

    /// What stands in a field after the workspace has put something into it. `over` is what it knew to stand there. If it is
    /// something else, that was written meanwhile and stays; only what was sent goes from its beginning.
    static func merged(_ text: String, _ put: String, over: [String]?) -> String {
        guard let over, !over.contains(text) else { return put }
        guard put.isEmpty else { return text }
        let sent = over.filter { !$0.isEmpty && text.hasPrefix($0) }.max { $0.count < $1.count }
        return String(text.dropFirst(sent?.count ?? 0))
    }

    /// Where the hand is after a change, when the field itself can't say (`Caret`): behind what differs. Counted as JavaScript counts.
    static func cursor(_ old: String, _ new: String) -> Int {
        let a = Array(old.utf16), b = Array(new.utf16)
        var same = 0, start = 0
        while start < min(a.count, b.count), a[start] == b[start] { start += 1 }
        while same < min(a.count, b.count) - start, a[a.count - 1 - same] == b[b.count - 1 - same] { same += 1 }
        return b.count - same
    }

    private func idea(_ row: RowModel) -> some View {
        Button { store.tap(.ask, row) } label: { RowLine(row: row).frame(minHeight: 44) }.buttonStyle(PressStyle())
    }

    private func group(_ rows: [RowModel]) -> some View {
        VStack(spacing: 0) {
            ForEach(rows) { row in
                let line = RowLine(row: row).padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48)
                if row.plain == true { line.accessibilityElement(children: .combine) } else { Button { store.tap(.ask, row) } label: { line }.buttonStyle(PressStyle()) }
                if row.id != rows.last?.id { Divider().padding(.leading, 54).padding(.trailing, 14) }
            }
        }
        .background(Palette.well, in: Self.well)
    }

    private static let well = RoundedRectangle(cornerRadius: 18, style: .continuous)

    /// `key` is what was read here when this button was drawn.
    @ViewBuilder private func button(_ choice: AskModel.Choice, of key: String) -> some View {
        let press = { Haptics.shared.play(.soft); store.act(.ask, "press", choice.id, key) }
        Group {
            if choice.primary == true { Button(choice.label, action: press).buttonStyle(.borderedProminent).controlSize(.large).tint(Palette.action) }
            else if choice.quiet == true { Button(choice.label, action: press).buttonStyle(.borderless).controlSize(.large).tint(Palette.quiet).frame(minHeight: 44).padding(.horizontal, 8) }
            else { Button(choice.label, action: press).buttonStyle(SoftStyle()) }
        }
        .disabled(choice.disabled == true)
    }

    private func composer(_ model: AskModel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !model.suggest.isEmpty {
                SuggestRows(rows: model.suggest) { store.tap(.ask, $0) }
                    .background(Palette.well, in: Self.well).clipShape(Self.well)
                    .accessibilityElement(children: .contain).accessibilityIdentifier("ask-suggestions")
                    // The field below gets its height first.
                    .layoutPriority(-1)
            }
            DictateFault(dictation: dictation)
            if let error = model.error { Text(error).font(.footnote).foregroundStyle(Palette.danger).padding(.horizontal, 6) }
            VStack(alignment: .leading, spacing: 4) {
                // With very large text the hits need the room, and the notice comes back after them.
                if let notice = model.notice, !type.isAccessibilitySize || model.suggest.isEmpty {
                    let place = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 6))
                    place {
                        Text(notice.text).foregroundStyle(Palette.quiet)
                        if let label = notice.button { Button(label) { Haptics.shared.play(.soft); store.act(.ask, "model") }.fontWeight(.semibold).tint(.primary) }
                    }
                    .font(.footnote).padding(.top, 4)
                }
                if let chips = model.chips, !chips.isEmpty { FieldChips(chips: chips) { store.act(.ask, "chip", $0) } }
                TextField(FieldHint.shown(model.placeholder, listening: dictation.on, at: type), text: $text, axis: .vertical).lineLimit(1...6).focused($writing)
                    .padding(.vertical, 8).disabled(!model.writable)
                    .accessibilityLabel(model.placeholder).accessibilityIdentifier("native-ask-field")
                HStack(spacing: 4) {
                    if let menu = model.menu, !menu.isEmpty {
                        FieldMenu(items: menu, name: "ask-menu") { item, choice in
                            if let choice { store.act(.ask, "menu", item, choice) } else { store.act(.ask, "menu", item) }
                        }
                    }
                    Button("Mention", sign: "at") {
                        Haptics.shared.play(.soft)
                        Caret.mention(in: $text, writing: writing)
                        writing = true
                    }
                    .disabled(!model.writable).opacity(model.writable ? 1 : 0.4)
                    .labelStyle(.iconOnly).foregroundStyle(.primary).frame(width: 44, height: 44).padding(.leading, model.menu?.isEmpty == false ? 0 : -12)
                    if let about = model.about {
                        Button { Haptics.shared.play(.selection); store.act(.ask, "about") } label: {
                            Label(about.title, sign: about.on ? "doc.text.fill" : "doc.text").lineLimit(1).font(.subheadline)
                                .foregroundStyle(about.on ? Color.primary : Palette.quiet)
                                .padding(.horizontal, 12).frame(minHeight: 32)
                                .background(about.on ? Palette.raised : Color.clear, in: Capsule())
                                .frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .accessibilityLabel("About this page").accessibilityValue(about.on ? "On" : "Off")
                    }
                    Spacer(minLength: 0)
                    DictateButton(dictation: dictation, store: store, part: "ask", seat: nil, enabled: model.writable && !model.sending, text: $text, writing: writing)
                    Button { dictation.stop(); store.act(.ask, "send", text, rev) } label: {
                        ZStack {
                            Circle().fill(Palette.action.opacity(empty || model.sending ? 0.4 : 1))
                            if model.sending { ProgressView().tint(.white) } else { Image(systemName: "arrow.up").font(.body.weight(.semibold)).foregroundStyle(.white) }
                        }
                        .frame(width: 36, height: 36).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .disabled(dictation.serverBusy || empty || model.sending || !model.writable)
                    .padding(.trailing, -8)
                    .accessibilityLabel("Send")
                }
                .dynamicTypeSize(FieldHint.row)
            }
            .padding(.horizontal, 16).padding(.vertical, 6)
            .background(Palette.well, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 10)
        .background(Palette.panel)
    }

    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// What "/" and "@" offer above a field. Every row takes the height its text needs. All of them together are as low as
/// they are, and where there is little room (large text, the phone on its side) they give way to the field and scroll.
struct SuggestRows: View {
    let rows: [RowModel]
    let tap: (RowModel) -> Void
    /// How high all rows are together, once they have been laid out.
    @State private var whole: CGFloat?
    /// The first row stands there in full, also with very large text.
    @State private var first: CGFloat = 48

    var body: some View {
        let height = min(whole ?? CGFloat(rows.count) * 49, 260)
        ScrollView {
            VStack(spacing: 0) {
                ForEach(rows) { row in
                    Button { tap(row) } label: { RowLine(row: row).padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 48) }.buttonStyle(PressStyle())
                        .background { if row.id == rows.first?.id { GeometryReader { room in Color.clear.onChange(of: room.size.height, initial: true) { _, next in if next > 0, first != next { first = next } } } } }
                    if row.id != rows.last?.id { Divider().padding(.leading, 54).padding(.trailing, 14) }
                }
            }
            .background {
                GeometryReader { room in Color.clear.onChange(of: room.size.height, initial: true) { _, next in if next > 0, whole != next { whole = next } } }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(minHeight: min(height, first), maxHeight: height)
    }
}

/// The hand in the field one writes in. SwiftUI only tells the text; where the hand stands in it, the field of iOS knows.
@MainActor
enum Caret {
    fileprivate static weak var first: UIResponder?

    private static var field: (any UITextInput)? {
        first = nil
        UIApplication.shared.sendAction(#selector(UIResponder.basedIsFirst(_:)), to: nil, from: nil, for: nil)
        return first as? any UITextInput
    }

    /// Counted as JavaScript counts. Nil when nobody writes, or when the field holds something else than `text`.
    static func place(in text: String) -> Int? {
        guard let field, let hand = field.selectedTextRange,
              let all = field.textRange(from: field.beginningOfDocument, to: field.endOfDocument), field.text(in: all) == text else { return nil }
        return field.offset(from: field.beginningOfDocument, to: hand.end)
    }

    /// The language of the keyboard one writes with: the best guess for the one that is spoken.
    static var language: String? {
        _ = field
        return first?.textInputMode?.primaryLanguage
    }

    /// Puts "@" where the hand is, at the end when nobody writes. A word before it gets a space: only then it is a mention.
    static func mention(in text: Binding<String>, writing: Bool) {
        let now = text.wrappedValue, units = Array(now.utf16)
        if writing, let at = place(in: now), at < units.count, let field {
            let joins = at > 0 && !(Unicode.Scalar(units[at - 1]).map { CharacterSet.whitespacesAndNewlines.contains($0) } ?? false)
            field.insertText(joins ? " @" : "@")
        } else {
            text.wrappedValue = now + (now.isEmpty || now.last?.isWhitespace == true ? "@" : " @")
        }
    }
}

extension UIResponder {
    @objc fileprivate func basedIsFirst(_ sender: Any?) { Caret.first = self }
}

/// An answer in its pieces.
struct AnswerView: View {
    let blocks: [AskModel.Block]
    /// Who fetches the pictures. Without one they are only named.
    var store: ScreenStore?
    var part: ScreenStore.Part = .chat

    /// Rows of a table belong together, everything else stands alone.
    private var groups: [[AskModel.Block]] {
        blocks.reduce(into: []) { all, block in
            if block.kind == "row", block.head != true, all.last?.last?.kind == "row" { all[all.count - 1].append(block) } else { all.append([block]) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in piece(group) }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        // A group of its own: without it every piece takes this name, and a picture loses its own.
        .accessibilityElement(children: .contain).accessibilityIdentifier("native-answer")
    }

    @ViewBuilder private func piece(_ group: [AskModel.Block]) -> some View {
        let block = group[0], text = block.text ?? ""
        switch block.kind {
        case "heading": Text(inlineMarkdown(text)).font((block.level ?? 1) <= 2 ? .title3.bold() : .headline).padding(.top, 6).accessibilityAddTraits(.isHeader)
        case "quote":
            Text(inlineMarkdown(text)).foregroundStyle(Palette.quiet).padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Palette.raised).frame(width: 3) }
        case "code":
            ScrollView(.horizontal, showsIndicators: false) { Text(text).font(.callout.monospaced()).padding(14) }
                .background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        case "item":
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(block.mark ?? "•").foregroundStyle(Palette.quiet).monospacedDigit().opacity(block.rest == true ? 0 : 1).accessibilityHidden(block.rest == true)
                Text(inlineMarkdown(text))
            }
            .padding(.leading, CGFloat(block.depth ?? 0) * 18)
        case "image":
            if let store, let source = block.src { AnswerPicture(source: source, name: text, host: block.host, store: store, part: part).id(source) } else { Text(text.isEmpty ? "Image" : text) }
        case "row":
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .topLeading, horizontalSpacing: 18, verticalSpacing: 8) {
                    ForEach(Array(group.enumerated()), id: \.offset) { index, row in
                        GridRow {
                            ForEach(Array((row.cells ?? []).enumerated()), id: \.offset) { _, cell in
                                Text(inlineMarkdown(cell)).fontWeight(row.head == true ? .semibold : .regular).frame(maxWidth: 220, alignment: .leading)
                            }
                        }
                        if index < group.count - 1 { Divider().gridCellUnsizedAxes(.horizontal) }
                    }
                }
                .font(.subheadline).padding(14)
            }
            .background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        default: Text(inlineMarkdown(text)).fixedSize(horizontal: false, vertical: true)
        }
    }
}
