// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The room a step has. The keyboard takes from the height and gives to the lower edge, so the sum stays.
struct StartRoom {
    let width: CGFloat
    let height: CGFloat
    let top: CGFloat
    let bottom: CGFloat

    init(_ room: GeometryProxy) {
        width = room.size.width
        height = room.size.height
        top = room.safeAreaInsets.top
        bottom = room.safeAreaInsets.bottom
    }

    /// An iPhone SE is lower than this. There the height belongs to the text (screens/welcome.css).
    var isTall: Bool { height + top + bottom >= 704 }
    static let side: CGFloat = 20
}

enum StartInk {
    static let full = Color(uiColor: Palette.inkColor)
    /// The quieter words on a table: ink that lets a little of its colour through.
    static let soft = Color(uiColor: Palette.inkColor.withAlphaComponent(0.76))

    /// The blue of the pen. On dark ground the ink needs more light, as in the workspace.
    static func pen(light: Bool) -> Color {
        let more = light ? 1.0 : 1.7
        func part(_ shift: UInt32) -> Double { min(1, Double(StartPaths.ink >> shift & 0xFF) / 255 * more) }
        return Color(red: part(16), green: part(8), blue: part(0))
    }
}

/// A figure in the scale of the drawing, and never wider than its place.
struct StartFigure: View {
    let name: String
    let unit: CGFloat
    var most: CGFloat = .infinity

    var body: some View {
        if let drawing = FigurePaths.all[name] {
            let scale = min(unit, most / CGFloat(drawing.width))
            Figure(name: name, height: CGFloat(drawing.height) * scale)
        }
    }
}

/// Words written by hand. What they say stands in the label beside them.
struct PenWords: View {
    let name: String
    let height: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let pen = StartPaths.pens[name] {
            let scale = height / CGFloat(pen.height)
            Canvas { context, _ in
                context.scaleBy(x: scale, y: scale)
                let path = Path(Strokes.path(pen.path)), ink = GraphicsContext.Shading.color(StartInk.pen(light: scheme != .dark))
                if pen.filled { context.fill(path, with: ink) }
                context.stroke(path, with: ink, style: StrokeStyle(lineWidth: pen.line))
            }
            .frame(width: CGFloat(pen.width) * scale, height: height)
        }
    }
}

/// The pen through a printed word, as long as the word is.
private struct PenStrike: View {
    var body: some View {
        Canvas { context, size in
            guard let pen = StartPaths.pens["strike"] else { return }
            // Its ends run a little over the drawing, so the canvas is wider than the word.
            let room = CGRect(origin: .zero, size: size).insetBy(dx: 4, dy: 0)
            let fit = CGAffineTransform(translationX: room.minX, y: room.minY).scaledBy(x: room.width / CGFloat(pen.width), y: room.height / CGFloat(pen.height))
            context.stroke(Path(Strokes.path(pen.path)).applying(fit), with: .color(StartInk.pen(light: true)), style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
    }
}

/// Words side by side on one line of writing, on to the next line where they don't fit.
private struct WordFlow: Layout {
    let gap: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(subviews, in: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, spot) in zip(subviews, place(subviews, in: bounds.width).spots) {
            view.place(at: CGPoint(x: bounds.minX + spot.minX, y: bounds.minY + spot.minY), proposal: ProposedViewSize(spot.size))
        }
    }

    private struct Word { let size: CGSize; let rise: CGFloat }

    private func place(_ subviews: Subviews, in width: CGFloat) -> (spots: [CGRect], size: CGSize) {
        var lines: [[Word]] = [[]], left: CGFloat = 0
        for view in subviews {
            let wish = view.dimensions(in: .unspecified)
            let word = wish.width <= width ? wish : view.dimensions(in: ProposedViewSize(width: width, height: nil))
            // The bounds are rounded to pixels: without the point of room a word would leave the line it was measured on.
            if left > 0, left + word.width > width + 1 { lines.append([]); left = 0 }
            lines[lines.count - 1].append(Word(size: CGSize(width: word.width, height: word.height), rise: word[VerticalAlignment.firstTextBaseline]))
            left += word.width + gap
        }
        var spots: [CGRect] = [], widest: CGFloat = 0, top: CGFloat = 0
        for line in lines {
            let rise = line.map(\.rise).max() ?? 0
            var x: CGFloat = 0, below: CGFloat = 0
            for word in line {
                spots.append(CGRect(origin: CGPoint(x: x, y: top + rise - word.rise), size: word.size))
                x += word.size.width + gap
                below = max(below, word.size.height - word.rise)
            }
            widest = max(widest, x - gap)
            top += rise + below
        }
        return (spots, CGSize(width: max(0, widest), height: top))
    }
}

/// The title of a step. Where something printed is wrong, the pen has corrected it; read aloud is only what is right.
struct StartTitle: View {
    let step: StartModel.Step
    @ScaledMetric(relativeTo: .largeTitle) private var em: CGFloat = 34

    var body: some View {
        words
            .font(.largeTitle.bold())
            .foregroundStyle(StartInk.full)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(step.title)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var words: some View {
        if let fix = step.fix {
            WordFlow(gap: em * 0.24) {
                ForEach(Array(fix.before.split(separator: " ").enumerated()), id: \.offset) { _, word in Text(String(word)) }
                Text(fix.wrong).overlay { PenStrike().padding(.horizontal, -em * 0.1 - 4).padding(.top, em * 0.1) }
                PenWords(name: fix.pen, height: em * 0.88)
                    .rotationEffect(.degrees(-4))
                    .alignmentGuide(.firstTextBaseline) { $0.height - em * 0.08 }
            }
        } else {
            Text(step.title).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// The B walks in once and stays. The same walk as in the workspace (components/logoTimeline.ts).
struct StartLogo: View {
    /// Once per launch: it does not walk in again on every way back.
    private static var walked = false
    private static let size: CGFloat = 68
    /// Room to its left, where it comes from.
    private static let way: CGFloat = 100
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var began: Date?

    var body: some View {
        Color.clear
            .frame(width: Self.size, height: Self.size)
            .overlay { drawing.padding(.horizontal, -Self.way).padding(.vertical, -8) }
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Based")
            .accessibilityAddTraits(.isImage)
            .onAppear {
                guard !Self.walked else { return }
                Self.walked = true
                if !still { began = .now }
            }
            .task(id: began) {
                guard began != nil else { return }
                try? await Task.sleep(for: .milliseconds(Int(StartPaths.walk.duration) + 100))
                if !Task.isCancelled { began = nil }
            }
            .onChange(of: still) { _, now in if now { began = nil } }
    }

    @ViewBuilder private var drawing: some View {
        if let began {
            TimelineView(.animation) { time in mark(time.date.timeIntervalSince(began) * 1000) }
        } else {
            mark(StartPaths.walk.duration)
        }
    }

    private func mark(_ time: Double) -> some View {
        Canvas { context, _ in
            context.translateBy(x: Self.way, y: 8)
            context.scaleBy(x: Self.size / 100, y: Self.size / 100)
            Self.draw(context, at: time)
        }
    }

    private static func draw(_ context: GraphicsContext, at time: Double) {
        let walk = StartPaths.walk, part = min(1, max(0, time / walk.duration))
        let way = 1 - pow(1 - part, 1.7)
        let crossed = part < 1 ? (1 - cos(2 * Double.pi * way * walk.steps)) / 2 : 0
        var walker = context
        walker.opacity = part < 1 ? min(1, max(0, time) / walk.fade) : 1
        walker.translateBy(x: CGFloat((way - 1) * walk.steps * walk.stride), y: CGFloat(-crossed * walk.lift))
        draw(StartPaths.back, turned: crossed * walk.back, in: walker)
        draw(StartPaths.front, turned: crossed * walk.front, in: walker)
        walker.fill(Path(Strokes.path(StartPaths.body)), with: .color(StartInk.full))
    }

    private static func draw(_ leg: StartPaths.Leg, turned: Double, in context: GraphicsContext) {
        let ink = GraphicsContext.Shading.color(StartInk.full)
        var sheet = context
        sheet.translateBy(x: CGFloat(leg.hip.x), y: CGFloat(leg.hip.y))
        sheet.rotate(by: .degrees(turned))
        sheet.translateBy(x: CGFloat(-leg.hip.x), y: CGFloat(-leg.hip.y))
        sheet.stroke(Path(Strokes.path(leg.path)), with: ink, style: StrokeStyle(lineWidth: CGFloat(StartPaths.legWidth), lineCap: .round, lineJoin: .round))
        sheet.translateBy(x: CGFloat(leg.shoe.x), y: CGFloat(leg.shoe.y))
        sheet.rotate(by: .degrees(leg.shoe.turn))
        sheet.scaleBy(x: CGFloat(leg.shoe.scale), y: CGFloat(leg.shoe.scale))
        let shoe = Path(Strokes.path(StartPaths.shoe))
        sheet.fill(shoe, with: ink)
        sheet.stroke(shoe, with: ink, style: StrokeStyle(lineWidth: CGFloat(StartPaths.shoeEdge), lineCap: .round, lineJoin: .round))
    }
}

/// How far the tour is.
struct StartDots: View {
    let at: Int
    let of: Int

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(0..<max(of, 0)), id: \.self) { index in
                Circle().fill(StartInk.full.opacity(index + 1 == at ? 1 : 0.25)).frame(width: 8, height: 8)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(at) of \(of)")
    }
}

/// The blue one, the one beside it on a table, and the quiet ones below.
private struct StartStyle: ButtonStyle {
    enum Kind { case main, second, quiet }
    let kind: Kind
    var busy = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(kind == .main ? Color.white : kind == .second ? StartInk.full : Color.primary)
            .background(ground, in: Capsule())
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.6 : enabled || busy ? 1 : 0.4)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }

    private var ground: Color {
        switch kind {
        case .main: return Palette.action
        case .second: return Palette.card
        case .quiet: return .clear
        }
    }
}

struct StartButton: View {
    let store: ScreenStore
    let model: ButtonModel
    var busy = false
    @Environment(\.seat) private var seat

    private var main: Bool { model.primary == true }

    var body: some View {
        Button {
            Haptics.shared.play(main ? .medium : .soft)
            store.act(.start, seat: seat, "press", model.id)
        } label: {
            Text(model.label)
                .font(model.quiet == true ? .body : .body.weight(.semibold))
                .multilineTextAlignment(.center)
                .opacity(busy && main ? 0 : 1)
                .overlay { if busy, main { ProgressView().tint(.white) } }
                .padding(.horizontal, 20).padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: model.quiet == true ? 44 : 50)
        }
        .buttonStyle(StartStyle(kind: main ? .main : model.quiet == true ? .quiet : .second, busy: busy && main))
        .disabled(busy || model.disabled == true)
        .accessibilityLabel(model.label)
        .accessibilityValue(busy && main ? "In progress" : "")
        .accessibilityIdentifier("start-\(model.id)")
    }
}

/// A quiet way beside the fields.
struct StartPill: View {
    let label: String
    let id: String
    let press: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button { Haptics.shared.play(.soft); press() } label: {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(StartInk.full.opacity(enabled ? 1 : 0.4))
                .padding(.horizontal, 16).padding(.vertical, 8).frame(minHeight: 44)
                .background(Palette.card.opacity(0.55), in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityIdentifier("start-\(id)")
    }
}

/// One field on the table. What is typed goes out at once, what comes back is only taken when it is something else.
struct StartField: View {
    let store: ScreenStore
    let field: StartModel.Field
    let focus: FocusState<String?>.Binding
    /// The last one sends, the others lead on.
    let last: Bool
    /// The step is about to change its fields.
    var leaves = false
    let done: () -> Void
    @Environment(\.seat) private var seat
    @State private var text = ""
    /// What went out and has not come back yet, in its order.
    @State private var told: [String] = []
    /// Whether the field is covered while the finger is in it: as it was when it was touched. A short code is typed in the
    /// open and may turn into a token on the way.
    @State private var held: Bool?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(field.label).font(.subheadline.weight(.medium)).foregroundStyle(StartInk.full).accessibilityHidden(true)
            input
                .font(.body).foregroundStyle(StartInk.full)
                .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 50)
                .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .contentShape(Rectangle())
                .onTapGesture { focus.wrappedValue = field.id }
            if let hint = field.hint { Text(hint).font(.footnote).foregroundStyle(StartInk.soft).accessibilityHidden(true) }
        }
        .disabled(field.disabled == true)
        .opacity(field.disabled == true ? 0.6 : 1)
        .onAppear { if told.isEmpty { text = field.value } }
        .onChange(of: focus.wrappedValue == field.id, initial: true) { _, inside in held = inside ? field.keys == "secret" : nil }
        // Words the workspace took two at a time get no answer of their own. Once both sides agree, nothing is on its way.
        .task(id: [text, field.value]) {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled, field.value == text { told = [] }
        }
        .onChange(of: text) { _, new in
            guard new != told.last ?? field.value else { return }
            told.append(new)
            store.act(.start, seat: seat, "set", field.id, new)
        }
        .onChange(of: field.value) { _, new in
            // The first of its kind: the same may have been typed again since, and that answer is still to come.
            if let at = told.firstIndex(of: new) { told.removeFirst(at + 1) } else if new != text { told = []; text = new }
        }
    }

    /// Swapping the field under the finger would take the keyboard and what was typed, so it closes once the finger has left
    /// and stays closed when it comes back.
    private var secret: Bool { field.disabled == true ? field.keys == "secret" : held ?? (field.keys == "secret") }

    /// iOS offers to save whatever stands in a secret field when it goes. A device token is no password: while it is sent
    /// or left, the field is empty for iOS and shows the dots as its placeholder.
    private var veiled: Bool { field.keys == "secret" && field.fill == nil && (leaves || field.disabled == true) }

    private var input: some View {
        Group {
            if secret { SecureField(veiled ? String(repeating: "•", count: text.count) : field.placeholder ?? "", text: veiled ? .constant("") : $text) } else { TextField(field.placeholder ?? "", text: $text) }
        }
        .focused(focus, equals: field.id)
        .textContentType(fill)
        .keyboardType(field.keys == "url" ? .URL : field.keys == "email" ? .emailAddress : field.keys == "code" ? .asciiCapable : .default)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .submitLabel(last ? .go : .next)
        .onSubmit(done)
        .accessibilityLabel(field.label)
        .accessibilityHint(field.hint ?? "")
        .accessibilityIdentifier("start-field-\(field.id)")
    }

    private var fill: UITextContentType? {
        switch field.fill {
        case "username": return .username
        case "password": return .password
        case "new-password": return .newPassword
        case "one-time-code": return .oneTimeCode
        default: return field.keys == "secret" ? .oneTimeCode : nil
        }
    }
}
