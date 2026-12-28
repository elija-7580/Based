// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Bold, italics, code and links inside a line. Everything larger arrives as its own block.
func inlineMarkdown(_ text: String) -> AttributedString {
    (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
}

/// The circle that fills, the one sign for the state of a task, a run or a step. Drawn here, not a symbol: it has the same
/// line as every sign of Based.
struct StateMark: View {
    let state: String
    var size: CGFloat = 20
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1
    var body: some View {
        if state == "running" { ProgressView().controlSize(.small) } else { StateDisc(state: state).frame(width: size * min(scale, SignGrowth.most), height: size * min(scale, SignGrowth.most)) }
    }
}

/// Where a group of a status stands. A mark, not an activity: nothing spins here.
struct GroupMark: View {
    let state: String
    @ScaledMetric(relativeTo: .footnote) private var size = 15.0
    var body: some View { StateDisc(state: state).frame(width: size, height: size).accessibilityHidden(true) }
}

/// Empty, half, waiting, done, failed or stopped. Always the same circle.
struct StateDisc: View {
    let state: String
    private var color: Color { state == "needs" ? Palette.action : state == "failed" ? Palette.danger : Palette.quiet }
    var body: some View {
        Canvas { context, size in
            let unit = size.width / 20, ring = CGRect(origin: .zero, size: size).insetBy(dx: unit * 1.4, dy: unit * 1.4)
            let line = StrokeStyle(lineWidth: unit * 1.8, lineCap: .round, lineJoin: .round)
            func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * unit, y: y * unit) }
            switch state {
            case "done", "failed", "stopped":
                context.fill(Path(ellipseIn: ring.insetBy(dx: -unit * 0.6, dy: -unit * 0.6)), with: .color(color))
                var sign = Path()
                if state == "done" { sign.move(to: at(6.2, 10.4)); sign.addLine(to: at(8.9, 13)); sign.addLine(to: at(13.8, 7.6)) }
                else if state == "failed" { sign.move(to: at(7.2, 7.2)); sign.addLine(to: at(12.8, 12.8)); sign.move(to: at(12.8, 7.2)); sign.addLine(to: at(7.2, 12.8)) }
                else { sign.move(to: at(6.6, 10)); sign.addLine(to: at(13.4, 10)) }
                context.stroke(sign, with: .color(Palette.card), style: line)
            default:
                context.stroke(Path(ellipseIn: ring), with: .color(color), style: line)
                if state == "needs" { context.fill(Path(ellipseIn: ring.insetBy(dx: unit * 3.4, dy: unit * 3.4)), with: .color(color)) }
                if state == "running" {
                    var half = Path()
                    half.move(to: at(10, 10))
                    half.addArc(center: at(10, 10), radius: unit * 5.2, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
                    half.closeSubpath()
                    context.fill(half, with: .color(color))
                }
            }
        }
    }
}

/// How far a project is: the circle closes. The same ring as in the workspace (packages/ui, ProgressCircle).
struct PartRing: View {
    let part: Double
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 21
    var body: some View {
        ZStack {
            Circle().stroke(Palette.raised, lineWidth: 3.5)
            Circle().trim(from: 0, to: min(1, max(0, part))).stroke(Color.primary, style: StrokeStyle(lineWidth: 3.5, lineCap: .round)).rotationEffect(.degrees(-90))
        }
        .frame(width: min(size, 21 * SignGrowth.most), height: min(size, 21 * SignGrowth.most))
        .animation(.snappy, value: part)
    }
}

struct LetterMark: View {
    let letter: String
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 28
    private var side: CGFloat { min(max(28, size), 28 * SignGrowth.most) }
    var body: some View {
        Text(letter).font(.footnote.weight(.semibold)).foregroundStyle(.primary).dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .frame(width: side, height: side).background(Palette.well, in: Circle())
    }
}

struct LeadView: View {
    let lead: RowModel.Lead?
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 28
    private var side: CGFloat { min(max(28, size), 28 * SignGrowth.most) }
    var body: some View {
        Group {
            if let symbol = lead?.symbol { SignView(name: symbol).foregroundStyle(lead?.tone == nil ? Palette.quiet : Color(uiColor: Palette.inkColor)) }
            else if let emoji = lead?.emoji { Text(emoji) }
            else if let letter = lead?.letter { LetterMark(letter: letter) }
            else if let part = lead?.part { PartRing(part: part) }
            else if let state = lead?.state { StateMark(state: state) }
        }
        .font(lead?.tone == nil ? .title3 : .body)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .frame(width: side, height: side)
        // As on the cards of Home: a page carries its colour wherever it is named.
        .background { if let tone = lead?.tone { RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Palette.desk(tone)) } }
        .accessibilityHidden(true)
    }
}

/// Ticks a task off. It fills and says so at once; the workspace lets it stand for a moment before the row leaves (`afterTick`).
struct CheckButton: View {
    let title: String
    var on = false
    let done: (Bool) -> Void
    /// What the hand said, until the workspace says the same.
    @State private var said: Bool?
    @State private var wait: Task<Void, Never>?
    private var ticked: Bool { said ?? on }
    var body: some View {
        Button {
            guard said == nil else { return }
            let next = !on
            withAnimation(.snappy) { said = next }
            Haptics.shared.play(next ? .medium : .light)
            done(next)
            wait?.cancel()
            wait = Task {
                try? await Task.sleep(for: .milliseconds(2400))
                if !Task.isCancelled { said = nil }
            }
        } label: {
            StateMark(state: ticked ? "done" : "open", size: 23)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .padding(.leading, -8)
        .padding(.vertical, -8)
        .accessibilityLabel("\(ticked ? "Reopen" : "Complete") \(title)")
        .onChange(of: on) { said = nil }
    }
}

/// A name and what belongs to it. They stand beside each other while the value fits on one line and leaves the name room to
/// be read. Otherwise the value goes below. Neither of the two loses its end (Astra F148, F152, F154, F159).
struct NameAndValue: Layout {
    /// What a name needs to read as words. It grows with the text, see `column` where it is used.
    static let column: CGFloat = 120
    private static let gap: CGFloat = 8, below: CGFloat = 2
    let column: CGFloat

    private struct Room { let name: CGSize; let value: CGSize; let beside: Bool }

    private func measure(_ width: CGFloat?, _ parts: Subviews) -> Room {
        let name = parts[0].sizeThatFits(.unspecified), value = parts[1].sizeThatFits(.unspecified)
        guard let width, width.isFinite else { return Room(name: name, value: value, beside: true) }
        if value.width + Self.gap + min(name.width, max(width * 0.4, column)) <= width {
            return Room(name: parts[0].sizeThatFits(ProposedViewSize(width: width - value.width - Self.gap, height: nil)), value: value, beside: true)
        }
        let all = ProposedViewSize(width: width, height: nil)
        return Room(name: parts[0].sizeThatFits(all), value: parts[1].sizeThatFits(all), beside: false)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let room = measure(proposal.width, subviews)
        return CGSize(width: proposal.width ?? room.name.width + Self.gap + room.value.width,
                      height: room.beside ? max(room.name.height, room.value.height) : room.name.height + Self.below + room.value.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let room = measure(bounds.width, subviews)
        if room.beside {
            subviews[0].place(at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading, proposal: ProposedViewSize(width: bounds.width - room.value.width - Self.gap, height: room.name.height))
            subviews[1].place(at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing, proposal: ProposedViewSize(room.value))
        } else {
            subviews[0].place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(width: bounds.width, height: room.name.height))
            subviews[1].place(at: CGPoint(x: bounds.minX, y: bounds.maxY), anchor: .bottomLeading, proposal: ProposedViewSize(width: bounds.width, height: room.value.height))
        }
    }
}

/// One row of a list: sign, title with a second line, and a short word on the right.
struct RowLine: View {
    let row: RowModel
    var lines = 1
    var showsLead = true
    /// The one that counts among several: a check mark at its end.
    var chosen = false
    @Environment(\.dynamicTypeSize) private var type
    @ScaledMetric(relativeTo: .body) private var column = NameAndValue.column
    /// Large text takes more lines instead of losing its end.
    private var limit: Int { type.isAccessibilitySize ? max(lines, 3) : lines }
    /// The state or the progress of the sign in front, for VoiceOver, unless the words beside it name it already.
    private var said: String? {
        guard showsLead, let lead = row.lead, lead.symbol == nil, lead.emoji == nil, lead.letter == nil else { return nil }
        let words = [row.detail, row.end].compactMap { $0 }
        if let part = lead.part { return words.contains { $0.contains("%") } ? nil : "\(Int((min(1, max(0, part)) * 100).rounded())) percent done" }
        guard let state = lead.state, let word = ["running": "Running", "needs": "Needs you", "done": "Done", "failed": "Failed", "stopped": "Stopped"][state] else { return nil }
        return words.contains { $0.localizedCaseInsensitiveContains(word) } ? nil : word
    }
    var body: some View {
        HStack(spacing: 12) {
            if showsLead, row.lead != nil { LeadView(lead: row.lead) }
            if let tint = row.tint { Capsule().fill(Color(uiColor: Palette.inks[tint] ?? Palette.quietColor)).frame(width: 4).padding(.vertical, 2).accessibilityHidden(true) }
            Group {
                if let end = row.end { NameAndValue(column: column) { words; ending(end) } } else { words }
            }
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            if row.unread == true { Circle().fill(Palette.action).frame(width: 8, height: 8).accessibilityLabel("Unread") }
            if chosen { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Palette.action).accessibilityHidden(true) }
        }
        .contentShape(Rectangle())
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.title).font(.body).fontWeight(row.unread == true || row.strong == true ? .semibold : .regular)
                .strikethrough(row.lead?.on == true, color: Palette.quiet)
                .foregroundStyle(row.lead?.on == true ? Palette.quiet : Color.primary).lineLimit(row.detail == nil ? max(2, limit) : limit)
                .accessibilityLabel(said.map { "\(row.title), \($0)" } ?? row.title)
            if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(limit) }
        }
        // In a button a second line would stand in the middle.
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func ending(_ end: String) -> some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(end).foregroundStyle(row.tone == "danger" ? Palette.danger : row.tone == "needs" ? Palette.accent : row.until == nil ? Palette.quiet : Color.primary)
            if let until = row.until { Text(until).foregroundStyle(Palette.quiet) }
        }
        .font(.subheadline).monospacedDigit()
    }
}

/// A conversation: who and when, what it is about, how it begins. The place for the dot stays free, so all names stand on one edge.
struct LetterLine: View {
    let row: RowModel
    @Environment(\.dynamicTypeSize) private var type
    /// Large text takes more lines, and the time stands below the name. Beside it, only its first letters had room.
    private var limit: Int { type.isAccessibilitySize ? 3 : 1 }
    private var head: AnyLayout { type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 6)) }
    private static let marks = ["paperclip": "Has attachments", "clock": "Reminder set", "bell.slash": "Muted", "flag.fill": "Flagged"]
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(row.unread == true ? Palette.action : .clear).frame(width: 9, height: 9).padding(.leading, -8)
                .accessibilityHidden(row.unread != true).accessibilityLabel("Unread")
            VStack(alignment: .leading, spacing: 2) {
                head {
                    Text(row.title).font(.body.weight(row.unread == true ? .semibold : .regular)).lineLimit(limit).frame(maxWidth: .infinity, alignment: .leading)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        ForEach(row.marks ?? [], id: \.self) { Image(sign: $0, 15).font(.caption).foregroundStyle(Palette.quiet).accessibilityLabel(Self.marks[$0] ?? "").accessibilityHidden(Self.marks[$0] == nil) }
                        if let end = row.end { Text(end).font(.subheadline).monospacedDigit().foregroundStyle(row.unread == true ? Palette.accent : Palette.quiet).lineLimit(1) }
                    }
                    .layoutPriority(1)
                }
                if let detail = row.detail { Text(detail).font(.subheadline.weight(row.unread == true ? .medium : .regular)).lineLimit(limit) }
                if let preview = row.preview { Text(preview).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(limit) }
            }
            .foregroundStyle(.primary).multilineTextAlignment(.leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

/// A row in a list of iOS with what it can do: tap, swipe, hold. Whatever a swipe does stands in the menu, too.
struct ListRow: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let row: RowModel
    var lines = 1
    var letter = false
    var chosen = false
    @Environment(\.seat) private var seat
    @Environment(\.firm) private var firm

    var body: some View {
        Group {
            if row.lead?.check == true {
                HStack(spacing: 4) {
                    CheckButton(title: row.title, on: row.lead?.on == true) { on in
                        store.act(part, seat: seat, "check", row.id, on)
                    }
                    Button { store.tap(part, row, seat: seat) } label: { RowLine(row: row, lines: lines, showsLead: false) }.buttonStyle(.borderless)
                }
            } else {
                Button { store.tap(part, row, seat: seat) } label: { if letter { LetterLine(row: row) } else { RowLine(row: row, lines: lines, chosen: chosen) } }
                    .accessibilityAddTraits(chosen ? .isSelected : [])
            }
        }
        .tint(.primary)
        .listRowBackground(Palette.card)
        .swipeActions(edge: .leading) { buttons(on: "leading") }
        .swipeActions(edge: .trailing) { buttons(on: "trailing") }
        .modifier(HoldMenu(store: store, part: part, row: row))
    }

    @ViewBuilder private func buttons(on edge: String) -> some View {
        ForEach((firm ? [] : row.actions ?? []).filter { $0.edge == edge }) { action in
            Button { store.run(action, on: row, in: part, seat: seat) } label: { Label(action.label, sign: action.symbol ?? "circle") }
                .tint(action.danger == true ? Palette.danger : edge == "leading" || action.quiet == true ? Palette.swipeQuiet : Palette.action)
        }
    }
}

struct HoldMenu: ViewModifier {
    let store: ScreenStore
    let part: ScreenStore.Part
    let row: RowModel
    @Environment(\.seat) private var seat
    func body(content: Content) -> some View {
        if let actions = row.actions, !actions.isEmpty {
            content.contextMenu {
                ForEach(actions) { action in
                    if let choices = action.choices {
                        Menu {
                            ForEach(choices) { choice in
                                let choose: () -> Void = { store.run(action, on: row, in: part, choice: choice.id, seat: seat) }
                                // The check mark is the one of iOS: a sign of our own left the menu with very large text (Astra F144).
                                if choice.on == true {
                                    Toggle(isOn: Binding(get: { true }, set: { _ in choose() })) { sign(choice) }
                                } else { Button(action: choose) { sign(choice) } }
                            }
                        } label: { Label(action.label, sign: action.symbol ?? "circle") }
                    } else {
                        Button(role: action.danger == true ? .destructive : nil) { store.run(action, on: row, in: part, seat: seat) } label: { Label(action.label, sign: action.symbol ?? "circle") }
                    }
                }
            }
        } else { content }
    }

    @ViewBuilder private func sign(_ choice: ChoiceModel) -> some View {
        if let symbol = choice.symbol { Label(choice.label, sign: symbol) } else { Text(choice.label) }
    }
}

/// The agents as round faces, to push sideways. A ring says that one is at work.
struct FaceShelf: View {
    var title: String?
    let rows: [RowModel]
    let open: (RowModel) -> Void
    @ScaledMetric(relativeTo: .footnote) private var width = 72.0

    var body: some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 6) { ForEach(rows) { face($0) } }
            }
            .contentMargins(.horizontal, max(0, EdgeToEdge.margin - 4), for: .scrollContent)
            .scrollClipDisabled()
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
        } header: { SectionTitle(title: title).padding(.leading, EdgeToEdge.margin) }
        .modifier(EdgeToEdge())
    }

    private func face(_ row: RowModel) -> some View {
        let works = row.lead?.state == "running"
        return Button { open(row) } label: {
            VStack(spacing: 7) {
                ZStack {
                    Circle().fill(Palette.desk(row.cover?.color))
                    if let letter = row.lead?.letter { Text(letter).font(.title3.weight(.semibold)).foregroundStyle(row.cover?.color == nil ? Color.primary : Color(uiColor: Palette.inkColor)) }
                    else if let symbol = row.lead?.symbol { SignView(name: symbol).foregroundStyle(.primary) }
                }
                .frame(width: 56, height: 56).padding(4)
                .overlay { if works { Circle().strokeBorder(Palette.action, lineWidth: 2.5) } }
                Text(row.title).font(.footnote).foregroundStyle(.primary).lineLimit(1)
            }
            .frame(width: width).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .ignore).accessibilityLabel(row.title).accessibilityValue(works ? "Working" : "").accessibilityAddTraits(.isButton)
    }
}

/// The large title of a screen below the start of a place. It lies in the list and scrolls with it; the bar shows the
/// small one afterwards.
struct ScreenTitle<Trailing: View>: View {
    let title: String
    var detail: String?
    var icon: String?
    @ViewBuilder var trailing: Trailing
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            VStack(alignment: .leading, spacing: 2) {
                if let icon { Text(icon).font(.largeTitle).accessibilityHidden(true) }
                // The signs stand at the height of the name, also with a line below it.
                HStack(spacing: 8) {
                    // Large text takes a second line and loses nothing.
                    Text(title).font(.title.bold()).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    trailing
                }
                // As high as its signs, also without any: the title stands at the same place on every screen.
                .frame(minHeight: 44)
            }
            .background(TitleMark())
            if let detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet) }
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        // The row is cut to the round corners of its group. Without room above and below, they take a piece of the first letter.
        .listRowInsets(EdgeInsets(top: 6, leading: 4, bottom: detail == nil ? 0 : 12, trailing: 4))
    }
}

extension ScreenTitle where Trailing == EmptyView {
    init(title: String, detail: String? = nil, icon: String? = nil) { self.init(title: title, detail: detail, icon: icon) { EmptyView() } }
}

/// Lies behind the large title and tells the stage where it ends. One with a sign or two lines leaves the screen later than
/// a short one, and only then the small title belongs into the bar.
struct TitleMark: UIViewRepresentable {
    final class Mark: UIView {
        override func layoutSubviews() { super.layoutSubviews(); tell() }
        override func didMoveToWindow() { super.didMoveToWindow(); tell() }
        /// A moment later: the row finds its place after its content.
        private func tell() {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window != nil else { return }
                var next: UIResponder? = self
                while let at = next {
                    if let stage = at as? ScreenStage { stage.title(self); return }
                    next = at.next
                }
            }
        }
    }
    func makeUIView(context: Context) -> Mark {
        let made = Mark()
        made.isUserInteractionEnabled = false
        return made
    }
    func updateUIView(_ view: Mark, context: Context) {}
}

struct SectionTitle: View {
    let title: String?
    var body: some View {
        if let title { Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet).textCase(nil).padding(.leading, -12) }
    }
}

/// Nothing here. Where a place is empty because all is done or nothing has begun, a figure says so. A search without
/// results and an error stay plain.
struct EmptyScreen: View {
    let model: EmptyModel
    let symbol: String
    var figure: (name: String, tone: String)?
    /// A second way, right below the first.
    var other: (label: String, press: () -> Void)?
    var press: () -> Void = {}
    @Environment(\.dynamicTypeSize) private var type
    private var shown: (name: String, tone: String)? { symbol == "magnifyingglass" || model.symbol?.hasPrefix("exclamationmark") == true ? nil : figure ?? (model.symbol == "person" ? ("crew", "sky") : nil) }
    var body: some View {
        Group {
            // While one searches the keyboard takes the lower half: what was not found is said right below the field.
            if symbol == "magnifyingglass", model.symbol?.hasPrefix("exclamationmark") != true { plain } else { full }
        }
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
    }

    private var plain: some View {
        VStack(spacing: 6) {
            Text(model.title).font(.headline)
            Text(model.text).font(.subheadline).foregroundStyle(Palette.quiet)
            if let button = model.button { Button(button) { Haptics.shared.play(.soft); press() }.font(.body.weight(.medium)).buttonStyle(SoftStyle()).padding(.top, 8) }
        }
        .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, type.isAccessibilitySize ? 0 : 16)
        // Large text needs the whole width, or it ends behind the keyboard.
        .listRowInsets(type.isAccessibilitySize ? EdgeInsets() : nil)
    }

    private var full: some View {
        ContentUnavailableView {
            if let shown {
                VStack(spacing: 20) {
                    FigureDesk(name: shown.name, tone: shown.tone).frame(maxWidth: 300)
                    Text(model.title).fixedSize(horizontal: false, vertical: true)
                }
            } else {
                Label { Text(model.title).fixedSize(horizontal: false, vertical: true) } icon: { SignView(name: model.symbol ?? symbol, size: 36).foregroundStyle(Palette.quiet) }
            }
        } description: { Text(model.text).fixedSize(horizontal: false, vertical: true) } actions: {
            if let button = model.button { Button(button) { Haptics.shared.play(.soft); press() }.font(.body.weight(.medium)).buttonStyle(SoftStyle()) }
            if let other {
                Button { Haptics.shared.play(.soft); other.press() } label: {
                    Text(other.label).font(.body.weight(.medium)).foregroundStyle(Color.primary).padding(.horizontal, 20).frame(minHeight: 50).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
            }
        }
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
            if let symbol = note.symbol {
                Image(sign: symbol).foregroundStyle(note.danger == true ? Palette.danger : Palette.quiet).frame(width: 24).accessibilityHidden(true)
                    // A drawn sign has no baseline and would stand on the line: its middle belongs to the middle of the capitals.
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5.5 }
            }
            VStack(alignment: .leading, spacing: 4) {
                if let title = note.title { Text(title).font(.body.weight(.semibold)) }
                ForEach(Array(note.lines.enumerated()), id: \.offset) { Text($1).font(.subheadline).foregroundStyle(note.title == nil ? Color.primary : Palette.quiet).fixedSize(horizontal: false, vertical: true) }
                if let warn = note.warn {
                    Label(warn, sign: "exclamationmark.triangle").font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 12).padding(.vertical, 8)
                        .background(Color(uiColor: Palette.grounds["orange"] ?? Palette.wellColor), in: RoundedRectangle(cornerRadius: 14, style: .continuous)).padding(.top, 4)
                }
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
    /// The corners of what may take several lines. In a single one of 48 points or a little more it looks like a capsule.
    var round: CGFloat = 1000
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: round, style: .continuous)
        if #available(iOS 26, *) { content.glassEffect(.regular.interactive(), in: shape) } else { content.background(.regularMaterial, in: shape) }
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
    var tint = Color.primary
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(tint.opacity(enabled ? 1 : 0.4))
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
