// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Bold, italics, code and links inside a line. Everything larger arrives as its own block.
func inlineMarkdown(_ text: String) -> AttributedString {
    (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
}

/// The circle that fills, the one sign for the state of a task, a run or a step.
struct StateMark: View {
    let state: String
    var body: some View {
        switch state {
        case "running": ProgressView().controlSize(.small)
        case "needs": Image(systemName: "circle.inset.filled").foregroundStyle(Palette.action)
        case "done": Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.quiet)
        case "failed": Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.danger)
        case "stopped": Image(systemName: "minus.circle.fill").foregroundStyle(Palette.quiet)
        default: Image(systemName: "circle").foregroundStyle(Palette.quiet)
        }
    }
}

/// Where a group of a status stands. A mark, not an activity: nothing spins here.
struct GroupMark: View {
    let state: String
    var body: some View {
        Image(systemName: state == "done" ? "checkmark.circle.fill" : state == "running" ? "circle.lefthalf.filled" : state == "needs" ? "circle.inset.filled"
            : state == "failed" ? "xmark.circle.fill" : state == "stopped" ? "minus.circle.fill" : "circle")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(state == "needs" ? Palette.action : state == "failed" ? Palette.danger : Palette.quiet)
            .accessibilityHidden(true)
    }
}

struct LetterMark: View {
    let letter: String
    var body: some View {
        Text(letter).font(.footnote.weight(.semibold)).foregroundStyle(.primary)
            .frame(width: 28, height: 28).background(Palette.well, in: Circle())
    }
}

struct LeadView: View {
    let lead: RowModel.Lead?
    var body: some View {
        Group {
            if let symbol = lead?.symbol { Image(systemName: symbol).foregroundStyle(Palette.quiet) }
            else if let emoji = lead?.emoji { Text(emoji) }
            else if let letter = lead?.letter { LetterMark(letter: letter) }
            else if let state = lead?.state { StateMark(state: state) }
        }
        .font(.title3)
        .frame(width: 28, height: 28)
        .accessibilityHidden(true)
    }
}

/// Ticks a task off. It fills at once, the row leaves when the hand is gone.
struct CheckButton: View {
    let title: String
    var on = false
    let done: (Bool) -> Void
    /// What the hand said, until the workspace says the same.
    @State private var said: Bool?
    private var ticked: Bool { said ?? on }
    var body: some View {
        Button {
            guard said == nil else { return }
            let next = !on
            withAnimation(.snappy) { said = next }
            Haptics.shared.play(next ? .medium : .light)
            Task {
                try? await Task.sleep(for: .milliseconds(350))
                done(next)
                try? await Task.sleep(for: .seconds(2))
                said = nil
            }
        } label: {
            Image(systemName: ticked ? "checkmark.circle.fill" : "circle")
                .font(.title2).foregroundStyle(ticked ? Color.primary : Palette.quiet)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .padding(.leading, -8)
        .padding(.vertical, -8)
        .accessibilityLabel("\(ticked ? "Reopen" : "Complete") \(title)")
        .onChange(of: on) { said = nil }
    }
}

/// One row of a list: sign, title with a second line, and a short word on the right.
struct RowLine: View {
    let row: RowModel
    var lines = 1
    var showsLead = true
    var body: some View {
        HStack(spacing: 12) {
            if showsLead, row.lead != nil { LeadView(lead: row.lead) }
            if let tint = row.tint { Capsule().fill(Color(uiColor: Palette.inks[tint] ?? Palette.quietColor)).frame(width: 4).padding(.vertical, 2).accessibilityHidden(true) }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).font(.body).fontWeight(row.unread == true ? .semibold : .regular)
                    .strikethrough(row.lead?.on == true, color: Palette.quiet)
                    .foregroundStyle(row.lead?.on == true ? Palette.quiet : Color.primary).lineLimit(row.detail == nil ? 2 : lines)
                if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(lines) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            if let end = row.end {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(end).foregroundStyle(row.tone == "danger" ? Palette.danger : row.tone == "needs" ? Palette.action : row.until == nil ? Palette.quiet : Color.primary)
                    if let until = row.until { Text(until).foregroundStyle(Palette.quiet) }
                }
                .font(.subheadline).monospacedDigit().lineLimit(1).layoutPriority(1)
            }
            if row.unread == true { Circle().fill(Palette.action).frame(width: 8, height: 8).accessibilityLabel("Unread") }
        }
        .contentShape(Rectangle())
    }
}

/// A conversation: who and when, what it is about, how it begins. The place for the dot stays free, so all names stand on one edge.
struct LetterLine: View {
    let row: RowModel
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(row.unread == true ? Palette.action : .clear).frame(width: 9, height: 9).padding(.leading, -8)
                .accessibilityHidden(row.unread != true).accessibilityLabel("Unread")
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(row.title).font(.body.weight(row.unread == true ? .semibold : .regular)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(row.marks ?? [], id: \.self) { Image(systemName: $0).font(.caption).foregroundStyle(Palette.quiet).accessibilityHidden(true) }
                    if let end = row.end { Text(end).font(.subheadline).monospacedDigit().foregroundStyle(row.unread == true ? Palette.action : Palette.quiet).lineLimit(1).layoutPriority(1) }
                }
                if let detail = row.detail { Text(detail).font(.subheadline.weight(row.unread == true ? .medium : .regular)).lineLimit(1) }
                if let preview = row.preview { Text(preview).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(1) }
            }
            .foregroundStyle(.primary)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

/// A row in a list of iOS with what it can do: tap, swipe, hold.
struct ListRow: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let row: RowModel
    var lines = 1
    var letter = false

    var body: some View {
        Group {
            if row.lead?.check == true {
                HStack(spacing: 4) {
                    CheckButton(title: row.title, on: row.lead?.on == true) { on in
                        if part == .list { store.act(part, "check", row.id, on) } else if let action = row.actions?.first(where: { $0.leaves == true }) { store.run(action, on: row, in: part) }
                    }
                    Button { store.tap(part, row) } label: { RowLine(row: row, lines: lines, showsLead: false) }.buttonStyle(.borderless)
                }
            } else {
                Button { store.tap(part, row) } label: { if letter { LetterLine(row: row) } else { RowLine(row: row, lines: lines) } }
            }
        }
        .tint(.primary)
        .listRowBackground(Palette.card)
        .swipeActions(edge: .leading) { buttons(on: "leading") }
        .swipeActions(edge: .trailing) { buttons(on: "trailing") }
        .modifier(HoldMenu(store: store, part: part, row: row))
    }

    @ViewBuilder private func buttons(on edge: String) -> some View {
        ForEach((row.actions ?? []).filter { $0.edge == edge }) { action in
            Button { store.run(action, on: row, in: part) } label: { Label(action.label, systemImage: action.symbol ?? "circle") }
                .tint(action.danger == true ? Palette.danger : edge == "leading" ? Palette.swipeQuiet : Palette.action)
        }
    }
}

struct HoldMenu: ViewModifier {
    let store: ScreenStore
    let part: ScreenStore.Part
    let row: RowModel
    func body(content: Content) -> some View {
        if let actions = row.actions, !actions.isEmpty {
            content.contextMenu {
                ForEach(actions) { action in
                    if let choices = action.choices {
                        Menu {
                            ForEach(choices) { choice in
                                Button { store.run(action, on: row, in: part, choice: choice.id) } label: {
                                    if choice.on == true { Label(choice.label, systemImage: "checkmark") } else if let symbol = choice.symbol { Label(choice.label, systemImage: symbol) } else { Text(choice.label) }
                                }
                            }
                        } label: { Label(action.label, systemImage: action.symbol ?? "circle") }
                    } else {
                        Button(role: action.danger == true ? .destructive : nil) { store.run(action, on: row, in: part) } label: { Label(action.label, systemImage: action.symbol ?? "circle") }
                    }
                }
            }
        } else { content }
    }
}

/// The large title of a screen. It lies in the list and scrolls with it; the bar shows the small one afterwards.
struct ScreenTitle<Trailing: View>: View {
    let title: String
    var detail: String?
    var icon: String?
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                if let icon { Text(icon).font(.largeTitle).accessibilityHidden(true) }
                Text(title).font(.largeTitle.bold()).foregroundStyle(.primary).accessibilityAddTraits(.isHeader)
                if let detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet) }
            }
            Spacer(minLength: 8)
            trailing
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        // The row is cut to the round corners of its group. Without room below, they take a piece of the first letter.
        .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: detail == nil ? 0 : 12, trailing: 4))
    }
}

extension ScreenTitle where Trailing == EmptyView {
    init(title: String, detail: String? = nil) { self.init(title: title, detail: detail) { EmptyView() } }
}

struct SectionTitle: View {
    let title: String?
    var body: some View {
        if let title { Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet).textCase(nil).padding(.leading, -12) }
    }
}

struct EmptyScreen: View {
    let model: EmptyModel
    let symbol: String
    var press: () -> Void = {}
    var body: some View {
        ContentUnavailableView {
            Label(model.title, systemImage: model.symbol ?? symbol)
        } description: { Text(model.text) } actions: {
            if let button = model.button { Button(button) { Haptics.shared.play(.soft); press() }.buttonStyle(.bordered).tint(.primary) }
        }
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}

extension View {
    /// Every list of Based on iPhone: grouped as in Settings, on the ground of Based.
    func screenList() -> some View {
        listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Palette.ground.ignoresSafeArea())
            .listSectionSpacing(20)
            .contentMargins(.top, 0, for: .scrollContent)
            .environment(\.defaultMinListRowHeight, 44)
    }
}

/// A section whose content is pushed sideways: it starts at the margin of the list and leaves at the edge of the screen.
/// Before iOS 26 a section can't give up its margin, there it ends with the list.
struct EdgeToEdge: ViewModifier {
    /// What the content has to keep free itself: the margin of a grouped list, wider on Plus, Max and iPad.
    @MainActor static var margin: CGFloat {
        guard #available(iOS 26, *) else { return 0 }
        return UIScreen.main.bounds.width >= 414 ? 20 : 16
    }
    func body(content: Content) -> some View {
        if #available(iOS 26, *) { content.listSectionMargins(.horizontal, 0) } else { content }
    }
}

/// A hint and what can be done about it. It stands in a group of its own, as quiet as a row.
struct NoteCard: View {
    let note: NoteModel
    let press: (ButtonModel) -> Void
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            if let symbol = note.symbol { Image(systemName: symbol).foregroundStyle(note.danger == true ? Palette.danger : Palette.quiet).frame(width: 24).accessibilityHidden(true) }
            VStack(alignment: .leading, spacing: 4) {
                if let title = note.title { Text(title).font(.body.weight(.semibold)) }
                ForEach(Array(note.lines.enumerated()), id: \.offset) { Text($1).font(.subheadline).foregroundStyle(note.title == nil ? Color.primary : Palette.quiet) }
                if !note.buttons.isEmpty { Flow(spacing: 8) { ForEach(note.buttons) { button($0) } }.padding(.top, 2) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func button(_ model: ButtonModel) -> some View {
        Button { Haptics.shared.play(.soft); press(model) } label: {
            Text(model.label).font(.subheadline.weight(.semibold))
                .foregroundStyle(model.primary == true ? Color.white : model.quiet == true ? Palette.quiet : Color.primary)
                .padding(.horizontal, model.quiet == true ? 6 : 14).frame(minHeight: 34)
                .background(model.primary == true ? Palette.action : model.quiet == true ? .clear : Palette.raised, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).disabled(model.disabled == true).opacity(model.disabled == true ? 0.4 : 1)
    }
}

/// A button that floats over what scrolls: glass since iOS 26, before that the material of the bars.
struct FloatLook: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26, *) { content.glassEffect(.regular.interactive(), in: Capsule()) } else { content.background(.regularMaterial, in: Capsule()) }
    }
}

/// A card gives way under the finger.
struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.55 : 1).animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The quiet button next to the blue one. The grey of `.bordered` weighs more than the decision beside it.
struct SoftStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(Color.primary.opacity(enabled ? 1 : 0.4))
            .padding(.horizontal, 20).frame(minHeight: 50)
            .background(Palette.raised.opacity(configuration.isPressed ? 0.6 : 1), in: Capsule())
            .contentShape(Capsule())
    }
}

/// Buttons side by side; what doesn't fit goes to the next line.
struct Flow: Layout {
    /// A field takes what is left of its line, and goes on to the next one only when less than this is left.
    struct Rest: LayoutValueKey { static let defaultValue: CGFloat? = nil }
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let places = place(subviews, in: proposal.width ?? .infinity)
        return CGSize(width: proposal.width ?? places.map(\.maxX).max() ?? 0, height: places.map(\.maxY).max() ?? 0)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, rect) in zip(subviews, place(subviews, in: bounds.width)) {
            view.place(at: CGPoint(x: bounds.minX + rect.minX, y: bounds.minY + rect.minY), proposal: ProposedViewSize(rect.size))
        }
    }
    private func place(_ subviews: Subviews, in width: CGFloat) -> [CGRect] {
        var at = CGPoint.zero, height: CGFloat = 0
        return subviews.map { view in
            let left = width - at.x, rest = width.isFinite ? view[Rest.self].map { $0 <= left ? left : width } : nil
            let wish = view.sizeThatFits(rest.map { ProposedViewSize(width: $0, height: nil) } ?? .unspecified)
            let size = wish.width <= width ? wish : view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if at.x > 0, at.x + size.width > width { at = CGPoint(x: 0, y: at.y + height + spacing); height = 0 }
            defer { at.x += size.width + spacing; height = max(height, size.height) }
            return CGRect(origin: at, size: size)
        }
    }
}
