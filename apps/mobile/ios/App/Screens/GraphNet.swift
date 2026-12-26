// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// The graph as the workspace describes it (apps/web/src/mobile/NativeGraph.tsx). What changes with a tap stands here, the
/// pages and their places come once as `GraphNet`.
struct GraphModel: Decodable, Equatable {
    /// `id` is the page in its middle.
    struct Around: Decodable, Equatable { let id: String?; let text: String; let button: String }
    /// Places in the net with that `rev`.
    struct Marks: Decodable, Equatable { let rev: Int; let at: [Int] }
    struct Search: Decodable, Equatable { let words: String; let text: String; let rows: [RowModel]; let marks: Marks }
    struct Focus: Decodable, Equatable { let id: String; let rev: Int }
    struct Node: Decodable, Equatable {
        let id: String; let title: String; let lead: RowModel.Lead; let detail: String; let facts: String
        let links: [RowModel]; let more: String?; let buttons: [ButtonModel]
    }
    /// Another number: the graph was opened anew.
    let visit: Int
    let title: String; let detail: String?; let brief: String?
    let tabs: [ChoiceModel]?; let tab: String?; let views: [ChoiceModel]; let tools: [ChoiceModel]
    let waits: String?; let hint: String?; let around: Around?
    let selected: Node?; let search: Search?
    /// A higher number asks to show everything again, or to bring one page to the middle.
    let fit: Int; let focus: Focus?; let empty: EmptyModel?
    let seat: String?
}

/// Pages, their places and the lines between them. The most connected page comes first: names are given in this order.
/// Nothing in it changes, so the painter may read it away from the main thread.
final class GraphNet: @unchecked Sendable {
    struct Line { let from: Int; let to: Int }
    let rev: Int
    let ids: [String]
    let titles: [String]
    /// 0 a row, 1 a page, 2 a page at the top.
    let kinds: [Int]
    /// Databases are drawn like pages and only spoken about by their name.
    let databases: Set<Int>
    let sizes: [CGFloat]
    /// How many pages one stands for.
    let more: [Int]
    let points: [CGPoint]
    let lines: [Line]
    let near: [[Int]]
    let places: [String: Int]
    /// Around all points.
    let bounds: CGRect

    /// Read by hand: twenty thousand pages through a decoder would hold the app for a moment.
    init?(_ value: Any?) {
        guard let model = value as? [String: Any],
              let rev = (model["rev"] as? NSNumber)?.intValue,
              let ids = model["ids"] as? [String], let titles = model["titles"] as? [String],
              let kinds = model["kinds"] as? [NSNumber], let sizes = model["sizes"] as? [NSNumber], let more = model["more"] as? [NSNumber],
              let at = model["at"] as? [NSNumber], let links = model["links"] as? [NSNumber] else { return nil }
        let count = ids.count
        guard titles.count == count, kinds.count == count, sizes.count == count, more.count == count, at.count == count * 2 else { return nil }
        self.rev = rev
        self.ids = ids
        self.titles = titles
        self.kinds = kinds.map { $0.intValue }
        databases = Set((model["databases"] as? [NSNumber] ?? []).map { $0.intValue })
        self.sizes = sizes.map { CGFloat($0.doubleValue) }
        self.more = more.map { $0.intValue }
        var points: [CGPoint] = []
        points.reserveCapacity(count)
        var low = CGPoint(x: CGFloat.greatestFiniteMagnitude, y: CGFloat.greatestFiniteMagnitude)
        var high = CGPoint(x: -CGFloat.greatestFiniteMagnitude, y: -CGFloat.greatestFiniteMagnitude)
        for index in 0..<count {
            let point = CGPoint(x: at[index * 2].doubleValue, y: at[index * 2 + 1].doubleValue)
            points.append(point)
            low = CGPoint(x: min(low.x, point.x), y: min(low.y, point.y))
            high = CGPoint(x: max(high.x, point.x), y: max(high.y, point.y))
        }
        self.points = points
        bounds = count == 0 ? .zero : CGRect(x: low.x, y: low.y, width: high.x - low.x, height: high.y - low.y)
        var lines: [Line] = []
        lines.reserveCapacity(links.count / 2)
        var near = [[Int]](repeating: [], count: count)
        for index in stride(from: 0, to: links.count - 1, by: 2) {
            let from = links[index].intValue, to = links[index + 1].intValue
            guard (0..<count).contains(from), (0..<count).contains(to) else { continue }
            lines.append(Line(from: from, to: to))
            near[from].append(to)
            near[to].append(from)
        }
        self.lines = lines
        self.near = near
        places = Dictionary(zip(ids, 0..<count), uniquingKeysWith: { first, _ in first })
    }
}

/// Where the graph stands on the screen: a point of the net times `k`, moved by `x` and `y`.
struct GraphView: Equatable {
    var k: CGFloat
    var x: CGFloat
    var y: CGFloat
    func place(_ point: CGPoint) -> CGPoint { CGPoint(x: point.x * k + x, y: point.y * k + y) }
    /// What lies at a point of the screen.
    func source(_ point: CGPoint) -> CGPoint { CGPoint(x: (point.x - x) / k, y: (point.y - y) / k) }
    /// The same view with `point` of the net at `spot` on the screen.
    static func at(_ k: CGFloat, _ point: CGPoint, on spot: CGPoint) -> GraphView { GraphView(k: k, x: spot.x - point.x * k, y: spot.y - point.y * k) }
    /// Circles grow less than the distances between them.
    var dots: CGFloat { min(1.6, k.squareRoot()) }
}

/// Colours and letters, already chosen for light or dark.
struct GraphInk {
    let ground: UIColor
    let ink: UIColor
    let quiet: UIColor
    let font: UIFont
    let strong: UIFont

    @MainActor init(_ traits: UITraitCollection) {
        ground = Palette.groundColor.resolvedColor(with: traits)
        ink = UIColor.label.resolvedColor(with: traits)
        quiet = Palette.quietColor.resolvedColor(with: traits)
        // Very large names would leave room for two of them. The card and the list grow without a limit.
        let metrics = UIFontMetrics(forTextStyle: .caption1)
        font = metrics.scaledFont(for: .systemFont(ofSize: 12, weight: .medium), maximumPointSize: 20, compatibleWith: traits)
        strong = metrics.scaledFont(for: .systemFont(ofSize: 12, weight: .semibold), maximumPointSize: 20, compatibleWith: traits)
    }

    /// `part` of one colour on another, without transparency: lines painted over each other then stay as light as one.
    static func mix(_ over: UIColor, _ under: UIColor, _ part: CGFloat) -> CGColor {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        var redBelow: CGFloat = 0, greenBelow: CGFloat = 0, blueBelow: CGFloat = 0
        over.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        under.getRed(&redBelow, green: &greenBelow, blue: &blueBelow, alpha: &alpha)
        let rest = 1 - part
        return UIColor(red: red * part + redBelow * rest, green: green * part + greenBelow * rest, blue: blue * part + blueBelow * rest, alpha: 1).cgColor
    }
}

/// Everything one picture needs, by value.
struct GraphShot {
    let net: GraphNet
    let view: GraphView
    /// In points of the field and larger than it: what the finger pulls in is there already.
    let area: CGRect
    /// What is on the screen while nothing moves: no name of a page in sight is cut off at its edge.
    let still: CGRect?
    let scale: CGFloat
    /// Counts what is chosen, marked or coloured another way.
    let look: Int
    let picked: Int?
    let marks: [Int]?
    let ink: GraphInk
}

/// A name and where it stands, seen from its circle.
struct GraphTag {
    let node: Int
    let text: String
    let strong: Bool
    let offset: CGSize
    let size: CGSize
}

struct GraphPicture {
    let shot: GraphShot
    let image: UIImage
    let tags: [GraphTag]
}

/// Paints circles and lines into a picture on a queue of its own. The finger moves that picture, which costs the main
/// thread nothing however many pages there are, and the next one follows as soon as it is ready.
final class GraphPainter: @unchecked Sendable {
    private let queue = DispatchQueue(label: "based.graph", qos: .userInitiated)
    /// Only touched on the queue.
    private var widths: [String: CGFloat] = [:]
    private var measured: UIFont?

    func draw(_ shot: GraphShot, done: @escaping @MainActor @Sendable (GraphPicture) -> Void) {
        queue.async { [self] in
            let made = paint(shot)
            DispatchQueue.main.async { done(made) }
        }
    }

    private func paint(_ shot: GraphShot) -> GraphPicture {
        let spots = shot.net.points.map { shot.view.place($0) }
        let around = shot.area.insetBy(dx: -24, dy: -24)
        let seen = spots.indices.filter { around.contains(spots[$0]) }
        let lit = lights(shot)
        let format = UIGraphicsImageRendererFormat()
        format.scale = shot.scale
        format.opaque = true
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: shot.area.size, format: format).image { renderer in
            let pen = renderer.cgContext
            pen.setFillColor(shot.ink.ground.cgColor)
            pen.fill(CGRect(origin: .zero, size: shot.area.size))
            pen.translateBy(x: -shot.area.minX, y: -shot.area.minY)
            lines(shot, spots, dim: lit != nil, pen)
            dots(shot, spots, seen, lit, pen)
        }
        return GraphPicture(shot: shot, image: image, tags: names(shot, spots, seen, lit))
    }

    /// The chosen page and those beside it, or what the search found. Nil: nothing steps back.
    private func lights(_ shot: GraphShot) -> [Bool]? {
        guard shot.picked != nil || shot.marks != nil else { return nil }
        var lit = [Bool](repeating: false, count: shot.net.ids.count)
        if let picked = shot.picked {
            lit[picked] = true
            for other in shot.net.near[picked] { lit[other] = true }
        } else {
            for mark in shot.marks ?? [] where lit.indices.contains(mark) { lit[mark] = true }
        }
        return lit
    }

    private func lines(_ shot: GraphShot, _ spots: [CGPoint], dim: Bool, _ pen: CGContext) {
        let net = shot.net, area = shot.area
        // Many lines are lighter each, but one never vanishes.
        let full: CGFloat = dim ? 0.14 : 0.55, least: CGFloat = dim ? 0.08 : 0.2
        let many: CGFloat = 40 / max(1, CGFloat(net.lines.count).squareRoot())
        let weight: CGFloat = max(least, full * min(1, shot.view.dots * 1.5, many))
        pen.setLineWidth(1)
        pen.setStrokeColor(GraphInk.mix(shot.ink.quiet, shot.ink.ground, weight))
        var ends: [CGPoint] = []
        ends.reserveCapacity(400)
        // In small portions: one path of thousands of crossing lines takes many times as long.
        func flush() {
            guard !ends.isEmpty else { return }
            pen.strokeLineSegments(between: ends)
            ends.removeAll(keepingCapacity: true)
        }
        for line in net.lines {
            if let picked = shot.picked, line.from == picked || line.to == picked { continue }
            let a = spots[line.from], b = spots[line.to]
            if max(a.x, b.x) < area.minX || min(a.x, b.x) > area.maxX || max(a.y, b.y) < area.minY || min(a.y, b.y) > area.maxY { continue }
            ends.append(a)
            ends.append(b)
            if ends.count >= 400 { flush() }
        }
        flush()
        guard let picked = shot.picked, !net.near[picked].isEmpty else { return }
        pen.setLineWidth(1.5)
        let own: CGFloat = 0.8 * min(1, 12 / CGFloat(net.near[picked].count).squareRoot())
        pen.setStrokeColor(GraphInk.mix(shot.ink.ink, shot.ink.ground, own))
        for other in net.near[picked] {
            ends.append(spots[picked])
            ends.append(spots[other])
            if ends.count >= 400 { flush() }
        }
        flush()
    }

    /// Rows are small and grey, pages are rings, those at the top are filled with ink.
    private func dots(_ shot: GraphShot, _ spots: [CGPoint], _ seen: [Int], _ lit: [Bool]?, _ pen: CGContext) {
        let net = shot.net, ink = shot.ink, grow = shot.view.dots
        let row: CGColor = GraphInk.mix(ink.quiet, ink.ground, lit == nil ? 0.8 : 1)
        let fills: [CGColor] = [row, ink.ground.cgColor, ink.ink.cgColor]
        // What steps back lies below what stays.
        let passes: [Bool] = lit == nil ? [true] : [false, true]
        for on in passes {
            pen.setAlpha(on ? 1 : 0.22)
            for kind in 0...2 {
                pen.setFillColor(fills[kind])
                pen.setStrokeColor(ink.quiet.cgColor)
                pen.setLineWidth(min(1.4, grow * 2))
                for node in seen where net.kinds[node] == kind {
                    if let lit, lit[node] != on { continue }
                    let circle = Self.circle(spots[node], max(0.6, net.sizes[node] * grow))
                    pen.fillEllipse(in: circle)
                    if kind == 1 { pen.strokeEllipse(in: circle) }
                }
            }
        }
        pen.setAlpha(1)
        guard let picked = shot.picked else { return }
        pen.setLineWidth(2)
        pen.setStrokeColor(ink.ink.cgColor)
        pen.strokeEllipse(in: Self.circle(spots[picked], max(0.6, net.sizes[picked] * grow) + 3))
    }

    static func circle(_ at: CGPoint, _ radius: CGFloat) -> CGRect { CGRect(x: at.x - radius, y: at.y - radius, width: radius * 2, height: radius * 2) }

    /// Names where there is room: each keeps a box of its own, below its circle or else above or beside it. What finds no
    /// place waits until one comes closer.
    private func names(_ shot: GraphShot, _ spots: [CGPoint], _ seen: [Int], _ lit: [Bool]?) -> [GraphTag] {
        if measured != shot.ink.strong || widths.count > 6000 { widths = [:]; measured = shot.ink.strong }
        let net = shot.net, area = shot.area, grow = shot.view.dots
        func reach(_ node: Int) -> CGFloat { max(0.6, net.sizes[node] * grow) }
        // The most connected circles stay free of letters.
        let blocks = seen.prefix(250).map { Self.circle(spots[$0], reach($0) + 1) }
        let most = max(6, Int(area.width * area.height / 9000)), close = shot.view.k >= 1.15
        var used: [CGRect] = [], tags: [GraphTag] = [], tries = 0

        func name(_ node: Int, forced: Bool) {
            let strong = node == shot.picked || net.more[node] > 0 || net.kinds[node] == 2
            let font = strong ? shot.ink.strong : shot.ink.font, limit = font.pointSize * (strong ? 18 : 14)
            let end = net.more[node] > 0 ? "  +\(net.more[node])" : "", title = net.titles[node]
            var short = title.count > 34 ? String(title.prefix(33)) + "…" : title
            // The count keeps its room, only the title gives way.
            if !end.isEmpty {
                var kept = title.prefix(33)
                while kept.count > 1, width(short + end, font, strong) > limit {
                    kept = kept.dropLast()
                    short = String(kept) + "…"
                }
            }
            let text = short + end
            let size = CGSize(width: min(limit, ceil(width(text, font, strong))) + 10, height: ceil(font.lineHeight) + 4)
            let spot = spots[node], gap = reach(node) + 4
            let room = shot.still.flatMap { $0.contains(spot) ? $0.insetBy(dx: 4, dy: 0) : nil } ?? area
            let left = spot.x - size.width / 2, middle = spot.y - size.height / 2
            let places: [CGPoint] = [
                CGPoint(x: left, y: spot.y + gap), CGPoint(x: left, y: spot.y - gap - size.height),
                CGPoint(x: spot.x + gap, y: middle), CGPoint(x: spot.x - gap - size.width, y: middle)
            ]
            let ways: [Bool] = forced ? [true, false] : [true]
            for clear in ways {
                for origin in places {
                    let box = CGRect(origin: origin, size: size), roomy = box.insetBy(dx: -2, dy: -1)
                    if !room.contains(box) || used.contains(where: { $0.intersects(roomy) }) { continue }
                    if clear, blocks.contains(where: { $0.intersects(box) }) { continue }
                    used.append(box)
                    tags.append(GraphTag(node: node, text: text, strong: strong, offset: CGSize(width: box.midX - spot.x, height: box.midY - spot.y), size: size))
                    return
                }
            }
        }

        if let picked = shot.picked { name(picked, forced: true) }
        for node in seen {
            if tags.count >= most || tries >= 200 { break }
            if node == shot.picked { continue }
            if let lit { if !lit[node] { continue } } else if !close, net.ids.count > 60, net.near[node].isEmpty, net.more[node] == 0 { break }
            tries += 1
            name(node, forced: false)
        }
        return tags
    }

    private func width(_ text: String, _ font: UIFont, _ strong: Bool) -> CGFloat {
        let key = (strong ? "1" : "0") + text
        if let known = widths[key] { return known }
        let made = (text as NSString).size(withAttributes: [.font: font]).width
        widths[key] = made
        return made
    }
}
