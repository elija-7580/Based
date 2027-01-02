// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// One step of the first start: a table in one colour, one figure, one dry sentence (docs/design/README.md, "Einstieg").
/// What it says and what a tap does decides the workspace. The table stays light in the dark: paper needs light.
struct StartScreen: View {
    let store: ScreenStore
    let id: String

    var body: some View {
        GeometryReader { room in
            if let step = store.startSteps[id] { content(step, StartRoom(room)) }
        }
        // A tap belongs to the step it was made on: a second one on "Continue" must not skip the next.
        .environment(\.seat, id)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("start-step-\(id)")
    }

    @ViewBuilder private func content(_ step: StartModel.Step, _ room: StartRoom) -> some View {
        if step.whole == true {
            StartQuestion(store: store, step: step, room: room).environment(\.colorScheme, .light)
        } else if step.fields != nil {
            StartForm(store: store, step: step, room: room).environment(\.colorScheme, .light)
        } else {
            StartTour(store: store, step: step, room: room)
        }
    }
}

/// Behind buttons that stay while the words roll: the words fade out above them instead of ending at an edge.
private struct StartFade: View {
    let color: Color
    init(_ color: Color) { self.color = color }
    var body: some View {
        LinearGradient(stops: [.init(color: color.opacity(0), location: 0), .init(color: color, location: 0.14)], startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea(edges: .bottom)
    }
}

// MARK: The first question

/// All table, and the figure runs along the lower edge of the screen.
private struct StartQuestion: View {
    let store: ScreenStore
    let step: StartModel.Step
    let room: StartRoom
    @Environment(\.dynamicTypeSize) private var type
    /// Large text needs the height for itself: no figure, and the buttons stay below while the words roll.
    private var big: Bool { type.isAccessibilitySize }
    /// Lying on its side a phone is too low for that. There they roll along.
    private var stays: Bool { big && room.height > room.width }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                words
                if !stays { buttons.padding(.top, 24) }
                if let foot = step.foot { Text(foot).font(.subheadline).foregroundStyle(StartInk.soft).padding(.top, 16) }
                if !big { runner }
            }
            .padding(.horizontal, StartRoom.side)
            .padding(.top, room.isTall ? 24 : 8)
            .frame(maxWidth: .infinity, minHeight: big ? 0 : room.height + room.bottom, alignment: .topLeading)
        }
        .scrollBounceBehavior(.basedOnSize)
        // Where the words go on below the buttons, the bar at the side says so once, and the last line fades. The fade is as high
        // as the gap between two lines and more, so it always meets one (#681).
        .scrollIndicatorsFlash(onAppear: true)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            // They keep the way on in sight, and leave the words more than half of a small screen.
            if stays { buttons.dynamicTypeSize(...DynamicTypeSize.accessibility1).padding(.horizontal, 16).padding(.top, 44).padding(.bottom, 12).background { StartFade(Palette.desk(step.tone)) } }
        }
        .ignoresSafeArea(.container, edges: big ? [] : .bottom)
        .background(Palette.desk(step.tone))
        .modifier(StartClock(tone: step.tone))
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 8) {
            if step.logo == true { StartLogo().padding(.leading, -8) }
            StartTitle(step: step)
            Text(step.lead).font(.body).foregroundStyle(StartInk.soft).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var buttons: some View {
        VStack(spacing: 8) {
            ForEach(step.buttons) { StartButton(store: store, model: $0, busy: step.busy == true) }
        }
    }

    @ViewBuilder private var runner: some View {
        Spacer(minLength: 16)
        StartFigure(name: step.figure, unit: StartRunner.unit(tall: room.isTall), most: room.width - 2 * StartRoom.side)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Where the figure of the first question runs. The picture before it (StartLaunch) shows it at the same place.
enum StartRunner {
    static func unit(tall: Bool) -> CGFloat { tall ? 1.12 : 0.8 }
}

/// From the first frame of a new device until the first question can be read: its table and its figure, nothing else.
struct StartLaunch: View {
    let tone: String
    let figure: String?

    var body: some View {
        GeometryReader { proxy in
            let room = StartRoom(proxy)
            if let figure {
                StartFigure(name: figure, unit: StartRunner.unit(tall: room.isTall), most: room.width - 2 * StartRoom.side)
                    .padding(.trailing, StartRoom.side)
                    .frame(width: room.width, height: room.height + room.bottom, alignment: .bottomTrailing)
            }
        }
        .background(Palette.desk(tone))
        .environment(\.colorScheme, .light)
    }
}

/// What rolls up goes under the colour of the table, so the clock stays readable.
private struct StartClock: ViewModifier {
    let tone: String
    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            Color.clear.frame(height: 0).background(Palette.desk(tone), ignoresSafeAreaEdges: .top)
                .environment(\.colorScheme, .light)
                .accessibilityHidden(true)
        }
    }
}

// MARK: Open a workspace

/// The fields for an address, a token or an account. The main button rides above the keyboard.
private struct StartForm: View {
    let store: ScreenStore
    let step: StartModel.Step
    let room: StartRoom
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.accessibilityReduceMotion) private var still
    @FocusState private var focus: String?
    /// Fields that got the keyboard by themselves, as long as they are there.
    @State private var asked: Set<String> = []
    @State private var scans = false
    @State private var leaves = false
    /// The one tap that leads away from these fields, and what it still has to do.
    @State private var parts = false
    @State private var parting: Task<Void, Never>?
    /// What is about to be shown and said, by its place below the fields.
    @State private var telling: [String: Task<Void, Never>] = [:]

    private var fields: [StartModel.Field] { step.fields ?? [] }
    /// The workspace stands at this step. While a finger only pulls it in from the side it is a picture: it takes no
    /// keyboard and says nothing.
    private var open: Bool { store.start?.at == step.id }
    private var wanting: [String] { open ? fields.filter { $0.focus == true }.map(\.id) : [] }
    private var busy: Bool { step.busy == true }
    /// The same sentence once more is a new failure (`tries`).
    private var trouble: Trouble { Trouble(text: open ? step.error : nil, tries: step.tries, open: open) }
    private struct Trouble: Equatable { let text: String?; let tries: Int?; let open: Bool }
    private var told: Told { Told(code: open ? step.code : nil, open: open) }
    private struct Told: Equatable { let code: StartModel.Code?; let open: Bool }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView { content.padding(.horizontal, StartRoom.side).padding(.bottom, 16) }
                .scrollBounceBehavior(.basedOnSize)
                .scrollDismissesKeyboard(.interactively)
                .safeAreaInset(edge: .bottom, spacing: 0) { footer }
                .onChange(of: trouble, initial: true) { old, now in
                    guard let error = now.text else { telling["error"]?.cancel(); return }
                    Haptics.shared.play(.error)
                    // A link that can't be read opens this step with its error. Then the step slides in first.
                    show("error", saying: error, in: reader, late: old == now || !old.open)
                }
                .onChange(of: type) {
                    // Larger type pushed the reason out of sight (Astra F135). It was said before, so it is only shown.
                    guard let id = step.error != nil ? "error" : step.code != nil ? "code" : nil, open else { return }
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(350))
                        reader.scrollTo(id, anchor: .bottom)
                    }
                }
                .onChange(of: told, initial: true) { old, now in
                    guard let code = now.code else { telling["code"]?.cancel(); return }
                    show("code", saying: spoken(code.value) + ". " + code.text, in: reader, late: old == now || !old.open)
                }
        }
        // The first tap leads away. A second one in that moment would send what is being left.
        // A veiled field would show what is typed and forget it.
        .allowsHitTesting(!parts && !leaves)
        .onDisappear {
            parting?.cancel()
            telling.values.forEach { $0.cancel() }
        }
        .background(Palette.desk(step.tone))
        .modifier(StartClock(tone: step.tone))
        .onChange(of: wanting, initial: true) { _, now in
            let next = now.last { !asked.contains($0) }
            asked = Set(now)
            if let next { focus = next }
        }
        .onChange(of: busy) { _, now in if now { focus = nil } }
        .sheet(isPresented: $scans) {
            PairScanner { text, taken in store.call(ScreenStore.Part.start.rawValue, "scan", [text], seat: step.id) { taken($0 as? Bool == true) } }
        }
    }

    /// Brings what is new below the fields into sight, and VoiceOver says it.
    private func show(_ id: String, saying words: String, in reader: ScrollViewProxy, late: Bool = false) {
        telling[id]?.cancel()
        telling[id] = Task {
            if late { try? await Task.sleep(for: .milliseconds(600)) }
            // Corrected or left in the meantime.
            guard !Task.isCancelled else { return }
            withAnimation(still ? nil : .easeOut(duration: 0.2)) { reader.scrollTo(id, anchor: .bottom) }
            UIAccessibility.post(notification: .announcement, argument: words)
        }
    }

    private func spoken(_ number: String) -> String { number.map { String($0) }.joined(separator: " ") }

    private var content: some View {
        VStack(alignment: .leading, spacing: 20) {
            head
            if let status = step.status { Text(status).font(.body).foregroundStyle(StartInk.full).fixedSize(horizontal: false, vertical: true) }
            ForEach(fields) { field in
                StartField(store: store, field: field, focus: $focus, last: field.id == fields.last?.id, leaves: leaves) { go(after: field.id) }
            }
            if step.link == true || step.tools?.isEmpty == false { ways }
            if let code = step.code { number(code).id("code") }
            if let error = step.error {
                Text(error).font(.subheadline.weight(.medium)).foregroundStyle(Palette.danger).fixedSize(horizontal: false, vertical: true)
                    .id("error").accessibilityIdentifier("start-error")
            }
            if let foot = step.foot { Text(foot).font(.footnote).foregroundStyle(StartInk.soft).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                guard let back = step.back else { return }
                Haptics.shared.play(.soft)
                focus = nil
                leave { store.act(.start, seat: step.id, "go", back) }
            } label: {
                SignView(name: "chevron.backward", size: 24).foregroundStyle(StartInk.full).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .padding(.leading, -12)
            // It keeps its place, or the whole page would jump while the server answers.
            .opacity(step.back == nil ? 0 : 1)
            .disabled(step.back == nil)
            .accessibilityHidden(step.back == nil)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("start-back")
            StartTitle(step: step)
            Text(step.lead).font(.body).foregroundStyle(StartInk.soft).fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The secret field empties itself for iOS first, then the step changes. Until then the first tap counts, no other.
    private func leave(_ act: @escaping @MainActor () -> Void) {
        guard !parts else { return }
        parts = true
        leaves = true
        parting?.cancel()
        parting = Task {
            try? await Task.sleep(for: .milliseconds(60))
            parts = false
            guard !Task.isCancelled else { return }
            act()
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { leaves = false }
        }
    }

    /// Asked for a link, iOS may be told not to give it. That is something else than none.
    private func paste() {
        let board = UIPasteboard.general
        let text: String? = board.hasStrings || board.hasURLs ? board.string : ""
        if let text { store.act(.start, seat: step.id, "link", text) } else { store.act(.start, seat: step.id, "link", NSNull()) }
    }

    private var ways: some View {
        Flow(spacing: 8) {
            if step.link == true {
                if PairScanner.hasCamera { StartPill(label: "Scan QR code", id: "scan") { focus = nil; scans = true } }
                StartPill(label: "Paste pairing link", id: "paste") { paste() }
            }
            ForEach(step.tools ?? []) { tool in
                StartPill(label: tool.label, id: tool.id) { leave { store.act(.start, seat: step.id, "press", tool.id) } }.disabled(tool.disabled == true)
            }
        }
    }

    /// The number to choose on the other device.
    private func number(_ code: StartModel.Code) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(code.value).font(.largeTitle.bold().monospacedDigit()).tracking(4).foregroundStyle(StartInk.full)
                .accessibilityLabel(spoken(code.value))
            Text(code.text).font(.subheadline).foregroundStyle(StartInk.soft).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("start-code")
    }

    private var footer: some View {
        VStack(spacing: 0) {
            VStack(spacing: 4) { ForEach(step.buttons) { StartButton(store: store, model: $0, busy: busy && $0.primary == true) } }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 8)
            // It stands on the edge of the screen, and leaves when the keyboard needs the height.
            if focus == nil, room.isTall, !type.isAccessibilitySize {
                StartFigure(name: step.figure, unit: 0.62, most: room.width - 2 * StartRoom.side)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(.trailing, StartRoom.side).padding(.top, 12).padding(.bottom, -room.bottom)
            }
        }
        .background(Palette.desk(step.tone))
    }

    /// Return leads to the next field, in the last one it sends.
    private func go(after id: String) {
        guard !parts, let at = fields.firstIndex(where: { $0.id == id }) else { return }
        if let next = fields[(at + 1)...].first(where: { $0.disabled != true }) { focus = next.id } else {
            Haptics.shared.play(.medium)
            store.act(.start, seat: step.id, "submit")
        }
    }
}

// MARK: The tour and the choice at its end

/// The table behind the clock with title and figure, and on paper below what there is to know or to choose.
private struct StartTour: View {
    let store: ScreenStore
    let step: StartModel.Step
    let room: StartRoom
    @Environment(\.dynamicTypeSize) private var type

    private var busy: Bool { step.busy == true }
    /// The choice at the end has no way on but its own rows. There "Back" stands below them.
    private var leads: Bool { step.buttons.contains { $0.primary == true } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                desk
                paper.padding(.horizontal, StartRoom.side).padding(.top, 8).padding(.bottom, 16)
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicatorsFlash(onAppear: true)
        .safeAreaInset(edge: .bottom, spacing: 0) { if leads { footer.dynamicTypeSize(...DynamicTypeSize.accessibility1) } }
        .background(Palette.ground)
        .modifier(StartClock(tone: step.tone))
    }

    private var desk: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let place = step.place, place.count == 2 { StartDots(at: place[0], of: place[1]).padding(.bottom, 8) }
            if step.logo == true { StartLogo().padding(.leading, -8) }
            StartTitle(step: step)
            Text(step.lead).font(.body).foregroundStyle(StartInk.soft).fixedSize(horizontal: false, vertical: true)
            // On a small screen with very large text the choices below would begin out of sight, and nothing would say they are there.
            if leads || room.isTall || !type.isAccessibilitySize {
                StartFigure(name: step.figure, unit: unit, most: room.width - 2 * StartRoom.side)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(.top, 8)
            } else { Color.clear.frame(height: 12) }
        }
        .padding(.horizontal, StartRoom.side)
        .padding(.top, room.isTall ? 20 : 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Pulled down, the colour goes on.
        .background { Palette.desk(step.tone).padding(.top, -1000) }
        .environment(\.colorScheme, .light)
    }

    private var unit: CGFloat { !room.isTall || type.isAccessibilitySize ? 0.48 : leads ? 0.8 : 0.62 }

    private var paper: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let points = step.points, !points.isEmpty { StartPoints(points: points) }
            if let pen = step.pen {
                PenWords(name: pen.name, height: 30).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore).accessibilityLabel(pen.label)
            }
            if let ways = step.ways, !ways.isEmpty { rows(ways) }
            if let desks = step.desks { tables(desks) }
            ForEach(step.cards ?? []) { card($0) }
            if let foot = step.foot {
                Text(foot).font(.footnote).foregroundStyle(Palette.quiet).multilineTextAlignment(.center).frame(maxWidth: .infinity)
            }
            if !leads { ForEach(step.buttons) { StartButton(store: store, model: $0, busy: busy) } }
        }
    }

    private func rows(_ ways: [StartModel.Way]) -> some View {
        VStack(spacing: 0) {
            ForEach(ways) { way in
                if way.id != ways.first?.id { Divider() }
                Button { choose(way.id) } label: { StartWay(way: way) }
                    .buttonStyle(PressStyle())
                    .accessibilityIdentifier("start-\(way.id)")
            }
        }
        .disabled(busy).opacity(busy ? 0.6 : 1)
    }

    /// Two beside each other. Very large text gets the whole width for its name.
    private func tables(_ desks: StartModel.Desks) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(desks.title).font(.footnote).foregroundStyle(Palette.quiet).accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: type.isAccessibilitySize ? 1 : 2), spacing: 8) {
                ForEach(desks.choices) { desk in
                    Button { choose(desk.id) } label: { StartTable(desk: desk) }
                        .buttonStyle(PressStyle())
                        .accessibilityLabel(desk.title)
                        .accessibilityIdentifier("start-\(desk.id)")
                }
            }
        }
        .disabled(busy).opacity(busy ? 0.6 : 1)
    }

    private func card(_ card: StartModel.Card) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(card.title).font(.body.weight(.semibold))
                Text(card.text).font(.subheadline).foregroundStyle(Palette.quiet).fixedSize(horizontal: false, vertical: true)
            }
            Button { choose(card.button.id) } label: { Text(card.button.label).frame(maxWidth: .infinity) }
                .buttonStyle(SoftStyle())
                .disabled(card.button.disabled == true)
                .accessibilityIdentifier("start-\(card.button.id)")
        }
        .padding(16)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .disabled(busy)
    }

    private var footer: some View {
        VStack(spacing: 4) {
            ForEach(step.buttons.filter { $0.primary == true }) { StartButton(store: store, model: $0, busy: busy) }
            HStack(spacing: 8) {
                ForEach(step.buttons.filter { $0.primary != true }) { StartButton(store: store, model: $0, busy: busy) }
            }
        }
        .padding(.horizontal, 16).padding(.top, 16)
        .background { StartFade(Palette.ground) }
    }

    private func choose(_ id: String) {
        Haptics.shared.play(.medium)
        store.act(.start, seat: step.id, "press", id)
    }
}

/// What a step has to say, one line below the other. In the contract the clause stands where the sign would be.
private struct StartPoints: View {
    let points: [StartModel.Point]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                if index > 0 { Divider() }
                HStack(alignment: .top, spacing: 12) {
                    if let clause = point.clause { Text(clause).font(.body.weight(.semibold).monospacedDigit()).frame(minWidth: 36, alignment: .leading) }
                    else if let symbol = point.symbol { SignView(name: symbol).foregroundStyle(Palette.quiet) }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(point.title).font(.body.weight(.semibold))
                        Text(point.text).font(.subheadline).foregroundStyle(Palette.quiet)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 12)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

private struct StartWay: View {
    let way: StartModel.Way

    var body: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(way.title).font(.body.weight(.semibold)).foregroundStyle(Color.primary)
                Text(way.detail).font(.subheadline).foregroundStyle(Palette.quiet)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            SignView(name: "chevron.right", size: 20).foregroundStyle(Palette.quiet)
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

/// A template on its own small table. Who stands on it shows what one gets.
private struct StartTable: View {
    let desk: StartModel.Desk
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The figure may reach up beside a short name.
            Text(desk.title).font(.body.weight(.semibold)).foregroundStyle(StartInk.full).multilineTextAlignment(.leading)
                .padding(.bottom, type.isAccessibilitySize ? 0 : -12)
            Spacer(minLength: 0)
            StartFigure(name: desk.figure, unit: 0.36).frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(.horizontal, 12).padding(.top, 12)
        .frame(height: type.isAccessibilitySize ? nil : 112)
        .background(Palette.desk(desk.tone))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .environment(\.colorScheme, .light)
    }
}
