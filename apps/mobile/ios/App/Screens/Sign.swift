// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Reads the ways signs.mjs writes: M, L, C and Z with absolute numbers, everything apart by one space.
@MainActor enum Strokes {
    private static var read: [String: CGPath] = [:]

    static func path(_ text: String) -> CGPath {
        if let held = read[text] { return held }
        let made = CGMutablePath()
        let parts = text.split(separator: " ")
        var at = 0
        func point() -> CGPoint {
            defer { at += 2 }
            guard at + 1 < parts.count, let x = Double(parts[at]), let y = Double(parts[at + 1]) else { return .zero }
            return CGPoint(x: x, y: y)
        }
        while at < parts.count {
            let kind = parts[at]
            at += 1
            switch kind {
            case "M": made.move(to: point())
            case "L": made.addLine(to: point())
            case "C": let a = point(), b = point(), end = point(); made.addCurve(to: end, control1: a, control2: b)
            case "Z": made.closeSubpath()
            default: break
            }
        }
        read[text] = made
        return made
    }
}

/// The signs of Based instead of those of iOS, by the names iOS has for them: a round line, the same as on the Mac.
/// What Based has not drawn comes from iOS.
@MainActor enum Sign {
    /// Signs that stay readable as a surface. All others are lines, also when they are on.
    private static let surfaces: Set<String> = Set(SignPaths.cuts.keys).union(["star", "flag", "folder", "bubble.left"])
    private static var held: [String: UIImage] = [:]

    private static func own(_ name: String) -> (line: String, base: String, filled: Bool)? {
        if let line = SignPaths.lines[name] { return (line, name, false) }
        if name.hasSuffix(".fill") {
            let base = String(name.dropLast(5))
            return surfaces.contains(base) ? SignPaths.lines[base].map { ($0, base, true) } : nil
        }
        // The ring around a sign belongs to iOS: here the sign stands alone.
        if name == "line.3.horizontal.decrease.circle" { return own("line.3.horizontal.decrease") }
        return nil
    }

    /// "logo.openai": the logo of a provider, in its own colour whatever the place.
    private static func logo(_ name: String) -> LogoPaths.Logo? { name.hasPrefix("logo.") ? LogoPaths.all[String(name.dropFirst(5))] : nil }

    static func isOwn(_ name: String) -> Bool { own(name) != nil || logo(name) != nil }

    static func isLogo(_ name: String) -> Bool { logo(name) != nil }

    /// Takes on the colour of its place, like a symbol of iOS.
    static func image(_ name: String, _ size: CGFloat = 22) -> UIImage? {
        let key = "\(name) \(size)"
        if let image = held[key] { return image }
        if let logo = logo(name) {
            let made = UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { renderer in
                let context = renderer.cgContext
                // A little air, so a full surface is no heavier than the lines beside it.
                context.translateBy(x: size / 12, y: size / 12)
                context.scaleBy(x: size / 24 * 5 / 6, y: size / 24 * 5 / 6)
                for part in [logo] + logo.more {
                    context.addPath(Strokes.path(part.path))
                    if part.line {
                        context.setLineWidth(2)
                        context.setLineJoin(.round)
                        context.strokePath()
                        continue
                    }
                    // Laid into the drawing: SwiftUI passes over a tint given to the finished image, and every logo would be black.
                    if let color = part.color { context.setFillColor(red: CGFloat(color >> 16 & 0xFF) / 255, green: CGFloat(color >> 8 & 0xFF) / 255, blue: CGFloat(color & 0xFF) / 255, alpha: 1) }
                    context.fillPath(using: part.evenOdd ? .evenOdd : .winding)
                }
            }.withRenderingMode(logo.color == nil ? .alwaysTemplate : .alwaysOriginal)
            held[key] = made
            return made
        }
        guard let own = own(name) else {
            return UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size * 0.8, weight: .medium))
        }
        let made = UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { renderer in
            let context = renderer.cgContext
            context.scaleBy(x: size / 24, y: size / 24)
            context.setLineCap(.round)
            context.setLineJoin(.round)
            // Three dots of the width of a line would be weaker than every other sign.
            context.setLineWidth(name == "ellipsis" ? 3 : 2)
            context.addPath(Strokes.path(own.line))
            context.drawPath(using: own.filled ? .fillStroke : .stroke)
            guard own.filled, let cut = SignPaths.cuts[own.base] else { return }
            context.setBlendMode(.clear)
            context.addPath(Strokes.path(cut))
            context.strokePath()
        }.withRenderingMode(.alwaysTemplate)
        held[key] = made
        return made
    }
}

/// How far signs grow with the text. Beyond that they would lie over each other and take the room the words need.
enum SignGrowth { static let most: CGFloat = 1.6 }

/// A sign in SwiftUI. It grows with the text beside it, up to `SignGrowth.most`.
struct SignView: View {
    let name: String
    var size: CGFloat = 22
    @ScaledMetric(relativeTo: .body) private var grown: CGFloat = 1
    private var scale: CGFloat { min(grown, SignGrowth.most) }
    var body: some View {
        Group {
            // A logo without a colour is black, on dark white, also where signs are grey.
            if Sign.isLogo(name), let image = Sign.image(name, 32) { Image(uiImage: image).resizable().scaledToFit().foregroundStyle(Color.primary) }
            else if Sign.isOwn(name), let image = Sign.image(name, 32) { Image(uiImage: image).resizable().scaledToFit() }
            else { Image(systemName: name).font(.system(size: size * scale * 0.8, weight: .medium)) }
        }
        .frame(width: size * scale, height: size * scale)
        .accessibilityHidden(true)
    }
}

@MainActor extension Image {
    /// For menus, buttons and rows, where iOS wants an image and not a view.
    init(sign name: String, _ size: CGFloat = 22) {
        if Sign.isOwn(name), let image = Sign.image(name, size) { self.init(uiImage: image) } else { self.init(systemName: name) }
    }
}

@MainActor extension Label where Title == Text, Icon == Image {
    init(_ title: String, sign: String) { self.init { Text(title) } icon: { Image(sign: sign) } }
}

@MainActor extension Button where Label == SwiftUI.Label<Text, Image> {
    init(_ title: String, sign: String, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, sign: sign) }
    }
}

/// One of the paper figures of Based (docs/design/README.md, "Einstieg"). They stand where there is nothing to do yet:
/// an empty list, the first question, the start. Never beside work.
struct Figure: View {
    let name: String
    var height: CGFloat = 112

    var body: some View {
        if let drawing = FigurePaths.all[name] {
            let scale = height / drawing.height
            Canvas { context, _ in
                context.scaleBy(x: scale, y: scale)
                for ink in drawing.inks {
                    let path = Path(Strokes.path(ink.path))
                    if let fill = ink.fill { context.fill(path, with: .color(Self.color(fill).opacity(ink.faint))) }
                    if let line = ink.line { context.stroke(path, with: .color(Self.color(line).opacity(ink.faint)), style: StrokeStyle(lineWidth: ink.width, lineCap: .round, lineJoin: .round)) }
                }
            }
            .frame(width: drawing.width * scale, height: height)
            .accessibilityHidden(true)
        }
    }

    private static func color(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// A figure on its coloured table. The table stays light in the dark: paper needs light to be paper.
struct FigureDesk: View {
    let name: String
    let tone: String
    var height: CGFloat = 112
    var body: some View {
        Figure(name: name, height: height)
            .padding(.top, 20).padding(.bottom, 14)
            .frame(maxWidth: .infinity)
            .background(Palette.desk(tone), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}
