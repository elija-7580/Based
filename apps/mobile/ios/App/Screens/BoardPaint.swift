// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import CoreText
import UIKit

/// How one object is drawn: the steps the workspace itself would take on its canvas (packages/editor/src/whiteboard/ops.ts),
/// in places relative to the object. They are read once, when the object is first needed.
final class BoardDrawing: @unchecked Sendable {
    indirect enum Step {
        case fill(ink: String, path: CGPath, part: CGFloat)
        /// A width of 0 is as thin as the screen allows. Borders never get thinner than that, lines within a text do.
        case line(ink: String, width: CGFloat, path: CGPath, dash: [CGFloat])
        /// `at` is where the baseline begins.
        case text(ink: String, line: CTLine, at: CGPoint, size: CGFloat)
        case pen(ink: String, width: CGFloat, path: CGPath)
        case mark(ink: String, width: CGFloat, path: CGPath)
        case image(source: String, frame: CGRect, instead: [Step])
        case clip(CGPath)
        case save
        case restore
    }

    private let lock = NSLock()
    private var raw: [Any]
    private var read: (steps: [Step], bounds: CGRect)?

    init(_ raw: [Any]) { self.raw = raw }

    var steps: [Step] { made().steps }
    var bounds: CGRect { made().bounds }

    /// The painter and the finger may ask at the same time.
    private func made() -> (steps: [Step], bounds: CGRect) {
        lock.lock()
        defer { lock.unlock() }
        if let read { return read }
        let steps = Self.steps(raw)
        let made = (steps: steps, bounds: Self.bounds(steps))
        read = made
        raw = []
        return made
    }

    // MARK: Reading

    private static func steps(_ raw: [Any]) -> [Step] { raw.compactMap { ($0 as? [Any]).flatMap { Self.step($0) } } }

    private static func step(_ raw: [Any]) -> Step? {
        guard let kind = raw.first as? String else { return nil }
        func word(_ index: Int) -> String { raw.indices.contains(index) ? raw[index] as? String ?? "" : "" }
        func number(_ index: Int) -> CGFloat { raw.indices.contains(index) ? CGFloat(raw[index] as? Double ?? 0) : 0 }
        func numbers(_ index: Int) -> [Double] { raw.indices.contains(index) ? raw[index] as? [Double] ?? [] : [] }
        switch kind {
        case "fill": return .fill(ink: word(1), path: path(numbers(2)), part: raw.count > 3 ? number(3) : 1)
        case "line": return .line(ink: word(1), width: number(2), path: path(numbers(3)), dash: numbers(4).map { CGFloat($0) })
        case "text": return text(ink: word(1), word(2), CGPoint(x: number(3), y: number(4)), number(5), number(6), word(7))
        case "pen": return .pen(ink: word(1), width: number(2), path: outline(points(word(4), number(3))))
        case "mark": return .mark(ink: word(1), width: number(2), path: course(points(word(4), number(3))))
        case "image":
            let instead = raw.count > 6 ? raw[6] as? [Any] ?? [] : []
            return .image(source: word(1), frame: CGRect(x: number(2), y: number(3), width: number(4), height: number(5)), instead: steps(instead))
        case "clip": return .clip(path(numbers(1)))
        case "save": return .save
        case "restore": return .restore
        default: return nil
        }
    }

    private static func path(_ way: [Double]) -> CGPath {
        let made = CGMutablePath()
        var index = 0
        while index < way.count {
            let code = Int(exactly: way[index]) ?? -1, size = lengths.indices.contains(code) ? lengths[code] : -1
            index += 1
            guard size >= 0, index + size <= way.count else { break }
            let at = way[index ..< index + size].map { CGFloat($0) }
            index += size
            switch code {
            case 0: made.move(to: CGPoint(x: at[0], y: at[1]))
            case 1: if made.isEmpty { made.move(to: CGPoint(x: at[0], y: at[1])) } else { made.addLine(to: CGPoint(x: at[0], y: at[1])) }
            case 2: if !made.isEmpty { made.addQuadCurve(to: CGPoint(x: at[2], y: at[3]), control: CGPoint(x: at[0], y: at[1])) }
            case 3: if !made.isEmpty { made.addCurve(to: CGPoint(x: at[4], y: at[5]), control1: CGPoint(x: at[0], y: at[1]), control2: CGPoint(x: at[2], y: at[3])) }
            case 4: if !made.isEmpty { made.addArc(tangent1End: CGPoint(x: at[0], y: at[1]), tangent2End: CGPoint(x: at[2], y: at[3]), radius: at[4]) }
            case 5: if !made.isEmpty { made.closeSubpath() }
            case 6: made.addEllipse(in: CGRect(x: at[0] - at[2], y: at[1] - at[3], width: at[2] * 2, height: at[3] * 2))
            default: made.addRect(CGRect(x: at[0], y: at[1], width: at[2], height: at[3]))
            }
        }
        return made
    }
    /// How many numbers follow each code.
    private static let lengths = [2, 2, 4, 6, 5, 0, 4, 4]

    /// The workspace has measured with the same letters, so the line stands where it broke it.
    private static func text(ink: String, _ words: String, _ at: CGPoint, _ size: CGFloat, _ weight: CGFloat, _ kind: String) -> Step {
        let heavy: UIFont.Weight = weight >= 700 ? .bold : weight >= 600 ? .semibold : weight >= 500 ? .medium : .regular
        var font = kind.contains("m") ? UIFont.monospacedSystemFont(ofSize: size, weight: heavy) : UIFont.systemFont(ofSize: size, weight: heavy)
        if kind.contains("i"), let slanted = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) { font = UIFont(descriptor: slanted, size: size) }
        // The colour comes from the pen: it changes with light and dark.
        let look: [NSAttributedString.Key: Any] = [.font: font, NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: words, attributes: look))
        let wide = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        let left: CGFloat = kind.contains("c") ? at.x - wide / 2 : kind.contains("r") ? at.x - wide : at.x
        // `at.y` is the middle of the line; `descender` is negative.
        return .text(ink: ink, line: line, at: CGPoint(x: left, y: at.y + (font.ascender + font.descender) / 2), size: size)
    }

    /// Pairs of Int16, little endian.
    private static func points(_ packed: String, _ unit: CGFloat) -> [CGPoint] {
        guard let data = Data(base64Encoded: packed) else { return [] }
        let bytes = [UInt8](data)
        func value(_ at: Int) -> CGFloat { CGFloat(Int16(bitPattern: UInt16(bytes[at]) | UInt16(bytes[at + 1]) << 8)) * unit }
        return stride(from: 0, to: bytes.count - 3, by: 4).map { CGPoint(x: value($0), y: value($0 + 2)) }
    }

    private static func middle(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }

    /// The edge of a pen stroke, smooth through the middles of its points.
    private static func outline(_ points: [CGPoint]) -> CGPath {
        let made = CGMutablePath()
        guard points.count > 2 else { return made }
        made.move(to: middle(points[0], points[1]))
        for index in 1 ... points.count {
            let here = points[index % points.count], next = points[(index + 1) % points.count]
            made.addQuadCurve(to: middle(here, next), control: here)
        }
        made.closeSubpath()
        return made
    }

    private static func course(_ points: [CGPoint]) -> CGPath { BoardStroke.smooth(points.flatMap { [Double($0.x), Double($0.y), 0] }) }

    private static func bounds(_ steps: [Step]) -> CGRect {
        var all = CGRect.null
        for step in steps {
            switch step {
            case .fill(_, let path, _): if !path.isEmpty { all = all.union(path.boundingBoxOfPath) }
            case .line(_, let width, let path, _), .mark(_, let width, let path): if !path.isEmpty { all = all.union(path.boundingBoxOfPath.insetBy(dx: -width, dy: -width)) }
            case .pen(_, let width, let path): if !path.isEmpty { all = all.union(path.boundingBoxOfPath.insetBy(dx: -width, dy: -width)) }
            case .text(_, let line, let at, let size):
                all = all.union(CGRect(x: at.x, y: at.y - size, width: CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)), height: size * 1.4))
            case .image(_, let frame, _): all = all.union(frame)
            case .clip, .save, .restore: break
            }
        }
        return all.isNull ? .zero : all
    }
}

/// Everything one picture needs, by value.
struct BoardShot {
    let items: [BoardItem]
    let sight: BoardSight
    /// In points of the field and larger than it: what the finger pulls in is there already.
    let area: CGRect
    let scale: CGFloat
    /// Counts what has changed on the board.
    let look: Int
    let inks: [String: CGColor]
    let dark: Bool
    let background: String
    let pictures: [String: UIImage]
}

struct BoardPicture {
    let shot: BoardShot
    let image: UIImage
    /// Pictures that lie on this part of the board, whether they were there or not.
    let sources: Set<String>
}

/// Paints the board on a queue of its own. The finger moves the picture, which costs the main thread nothing however much
/// lies on the board, and the next one follows as soon as it is ready.
final class BoardPainter: @unchecked Sendable {
    private let queue = DispatchQueue(label: "based.board", qos: .userInitiated)

    /// `last` is the same part of the board a moment ago, and only `spoilt` (in points of the field) is different there now.
    func draw(_ shot: BoardShot, last: UIImage?, spoilt: CGRect?, done: @escaping @MainActor @Sendable (BoardPicture) -> Void) {
        queue.async { [self] in
            let made = paint(shot, last, spoilt)
            DispatchQueue.main.async { done(made) }
        }
    }

    private func paint(_ shot: BoardShot, _ last: UIImage?, _ spoilt: CGRect?) -> BoardPicture {
        var sources: Set<String> = []
        let format = UIGraphicsImageRendererFormat()
        format.scale = shot.scale
        format.opaque = true
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: shot.area.size, format: format).image { renderer in
            let pen = renderer.cgContext
            var part = shot.area
            if let last, let spoilt {
                last.draw(at: .zero)
                part = spoilt.intersection(shot.area)
                if part.isNull || part.isEmpty { return }
            }
            pen.translateBy(x: -shot.area.minX, y: -shot.area.minY)
            pen.clip(to: part)
            pen.setFillColor(shot.inks["bg"] ?? UIColor.systemBackground.cgColor)
            pen.fill(part)
            ground(shot, part, pen)
            let sight = shot.sight, seen = sight.source(part)
            pen.scaleBy(x: sight.k, y: sight.k)
            pen.translateBy(x: -sight.x, y: -sight.y)
            for item in shot.items where item.reach.intersects(seen) { draw(item, shot, pen, &sources) }
        }
        return BoardPicture(shot: shot, image: image, sources: sources)
    }

    /// Dots, lines or squares, thinned out from far away: drawGrid in packages/editor/src/whiteboard/render.ts.
    private func ground(_ shot: BoardShot, _ part: CGRect, _ pen: CGContext) {
        guard shot.background != "plain", let ink = shot.inks["dot"] else { return }
        let sight = shot.sight, ruled = shot.background == "lines", lined = ruled || shot.background == "grid"
        var step: CGFloat = ruled ? 32 : 24
        while step * sight.k < 12 { step *= 2 }
        let shift: CGFloat = lined ? 0 : 12, wide = step * sight.k
        /// The first place in the part, one step before its edge.
        func first(_ edge: CGFloat, _ from: CGFloat) -> CGFloat {
            let place = edge / sight.k + from
            return (((place - shift) / step).rounded(.down) * step + shift - from) * sight.k
        }
        pen.setFillColor(ink)
        if lined {
            var y = first(part.minY, sight.y)
            while y <= part.maxY { pen.fill(CGRect(x: part.minX, y: y.rounded(), width: part.width, height: 1)); y += wide }
            guard !ruled else { return }
            var x = first(part.minX, sight.x)
            while x <= part.maxX { pen.fill(CGRect(x: x.rounded(), y: part.minY, width: 1, height: part.height)); x += wide }
            return
        }
        let radius = max(0.8, min(1.4, 1.1 * sight.k.squareRoot())), left = first(part.minX, sight.x)
        var y = first(part.minY, sight.y)
        while y <= part.maxY + wide {
            var x = left
            while x <= part.maxX + wide {
                pen.addEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
                x += wide
            }
            y += wide
        }
        pen.fillPath()
    }

    private func draw(_ item: BoardItem, _ shot: BoardShot, _ pen: CGContext, _ sources: inout Set<String>) {
        let zoom = shot.sight.k, size = item.frame.size
        pen.saveGState()
        defer { pen.restoreGState() }
        pen.translateBy(x: item.frame.minX, y: item.frame.minY)
        if item.turn != 0 {
            pen.translateBy(x: size.width / 2, y: size.height / 2)
            pen.rotate(by: item.turn)
            pen.translateBy(x: -size.width / 2, y: -size.height / 2)
        }
        if let far = item.far, max(size.width, size.height) * zoom < far.least || far.flat && zoom < 0.2 {
            pen.setFillColor(shot.inks[far.ink] ?? UIColor.systemGray.cgColor)
            pen.fill(CGRect(x: 0, y: 0, width: max(size.width, 1 / zoom), height: max(size.height, 1 / zoom)))
            return
        }
        draw(item.drawing.steps, shot, pen, &sources)
    }

    private func draw(_ steps: [BoardDrawing.Step], _ shot: BoardShot, _ pen: CGContext, _ sources: inout Set<String>) {
        let zoom = shot.sight.k, hair = 1 / zoom
        func ink(_ name: String) -> CGColor { shot.inks[name] ?? shot.inks["ink"] ?? UIColor.label.cgColor }
        for step in steps {
            switch step {
            case .fill(let name, let path, let part):
                let color = ink(name)
                pen.setFillColor(part < 1 ? color.copy(alpha: color.alpha * part) ?? color : color)
                pen.addPath(path)
                pen.fillPath()
            case .line(let name, let width, let path, let dash):
                pen.setStrokeColor(ink(name))
                pen.setLineWidth(width > 0 && width < 1.5 ? width : max(width, hair))
                pen.setLineDash(phase: 0, lengths: dash)
                pen.addPath(path)
                pen.strokePath()
                if !dash.isEmpty { pen.setLineDash(phase: 0, lengths: []) }
            case .text(let name, let line, let at, let size):
                // Smaller letters are no longer read.
                if size * zoom < 5 { continue }
                pen.setFillColor(ink(name))
                pen.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
                pen.textPosition = at
                CTLineDraw(line, pen)
            case .pen(let name, let width, let path):
                pen.setFillColor(ink(name))
                pen.addPath(path)
                pen.fillPath()
                // From far away a thin stroke would break into pieces.
                guard width * zoom < 1.3, hair > width else { continue }
                pen.setStrokeColor(ink(name))
                pen.setLineWidth(hair - width)
                pen.addPath(path)
                pen.strokePath()
            case .mark(let name, let width, let path):
                pen.saveGState()
                pen.setBlendMode(shot.dark ? .screen : .multiply)
                pen.setLineCap(.round)
                pen.setLineJoin(.round)
                pen.setLineWidth(max(width, hair))
                pen.setStrokeColor(ink(name))
                pen.addPath(path)
                pen.strokePath()
                pen.restoreGState()
            case .image(let source, let frame, let instead):
                sources.insert(source)
                if let picture = shot.pictures[source] { picture.draw(in: frame) } else { draw(instead, shot, pen, &sources) }
            case .clip(let path):
                pen.addPath(path)
                pen.clip()
            case .save: pen.saveGState()
            case .restore: pen.restoreGState()
            }
        }
    }
}
