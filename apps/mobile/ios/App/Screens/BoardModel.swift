// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Observation
import UIKit

/// The bars of a whiteboard as the workspace describes them (apps/web/src/mobile/NativeBoard.tsx). What lies on the board
/// comes beside it in pieces (BoardDoc).
struct BoardModel: Decodable, Equatable {
    /// What one finger does with a tool: tap, draw a line of its own, drag for the workspace, or only push the board.
    enum Hand: String, Decodable { case tap, draw, drag, move }
    struct Tool: Decodable, Equatable, Identifiable { let id: String; let label: String; let symbol: String; let kind: Hand; let group: Bool? }
    struct Add: Decodable, Equatable, Identifiable { let id: String; let label: String; let symbol: String }
    /// `ink` is the name of a colour in BoardDoc.inks.
    struct Ink: Decodable, Equatable, Identifiable { let id: String; let label: String; let ink: String; let on: Bool? }
    struct Width: Decodable, Equatable, Identifiable { let id: Int; let label: String; let size: Double }
    struct Saved: Decodable, Equatable, Identifiable { let id: Int; let label: String; let ink: String; let width: Int; let marker: Bool?; let on: Bool? }
    struct Pen: Decodable, Equatable {
        let color: String; let ink: String; let width: Int; let colors: [Ink]; let widths: [Width]; let saved: [Saved]; let saves: Bool?; let snap: Bool?
    }
    struct Row: Decodable, Equatable, Identifiable { let id: String; let label: String; let colors: [Ink] }
    struct Chosen: Decodable, Equatable { let title: String; let rows: [Row]; let actions: [RowModel.Action] }
    struct Slide: Decodable, Equatable { let at: Int; let of: Int; let title: String }
    /// The text being written. `at` is x, y, width and height on the board, all sizes are those at zoom 1.
    struct Edit: Decodable, Equatable {
        let key: Int; let kind: String; let at: [Double]; let text: String; let size: Double; let weight: Int; let leading: Double; let pad: Double; let ink: String
        let center: Bool?; let single: Bool?; let next: Bool?
        var frame: CGRect { at.count == 4 ? CGRect(x: at[0], y: at[1], width: at[2], height: at[3]) : .zero }
    }
    /// Another `rev`: the board moves there.
    struct Look: Decodable, Equatable { let x: Double; let y: Double; let zoom: Double; let rev: Int }

    let page: String; let title: String; let readOnly: Bool?; let count: Int; let empty: EmptyModel?
    let tool: String; let tools: [Tool]?; let adds: [Add]?
    let pen: Pen?; let chosen: Chosen?
    let undo: Bool?; let redo: Bool?; let slides: Int?; let present: Slide?
    let edit: Edit?; let look: Look?; let busy: Int?

    /// Without tools the board is only there to be looked at.
    var hand: Hand { tools?.first { $0.id == tool }?.kind ?? .tap }
}

/// Which part of the board the screen shows: the point at its upper left corner, and how close.
struct BoardSight: Equatable {
    var x: CGFloat
    var y: CGFloat
    var k: CGFloat

    func place(_ point: CGPoint) -> CGPoint { CGPoint(x: (point.x - x) * k, y: (point.y - y) * k) }
    func place(_ rect: CGRect) -> CGRect { CGRect(x: (rect.minX - x) * k, y: (rect.minY - y) * k, width: rect.width * k, height: rect.height * k) }
    func source(_ point: CGPoint) -> CGPoint { CGPoint(x: point.x / k + x, y: point.y / k + y) }
    func source(_ rect: CGRect) -> CGRect { CGRect(x: rect.minX / k + x, y: rect.minY / k + y, width: rect.width / k, height: rect.height / k) }
    /// The same zoom with `point` of the board at `spot` on the screen.
    static func at(_ k: CGFloat, _ point: CGPoint, on spot: CGPoint) -> BoardSight { BoardSight(x: point.x - spot.x / k, y: point.y - spot.y / k, k: k) }
    static let closest: CGFloat = 8, farthest: CGFloat = 0.1
}

/// One object on the board. It never changes: a changed one takes its place.
final class BoardItem: @unchecked Sendable {
    /// From far away an object is a rectangle: below `least` points, or `flat` once the whole board is small.
    struct Far { let ink: String; let least: CGFloat; let flat: Bool }
    let id: String
    let z: String
    let frame: CGRect
    /// Radians around the middle.
    let turn: CGFloat
    let label: String
    let line: Bool
    let far: Far?
    let drawing: BoardDrawing

    /// Nil when it can't be read. `old` has the drawing of an object that only moved.
    init?(_ value: [String: Any], old: BoardItem?) {
        guard let id = value["id"] as? String, let z = value["z"] as? String, let at = value["at"] as? [Double], at.count == 2, let size = value["size"] as? [Double], size.count == 2 else { return nil }
        if let steps = value["ops"] as? [Any] { drawing = BoardDrawing(steps) } else if let old { drawing = old.drawing } else { return nil }
        self.id = id
        self.z = z
        frame = CGRect(x: at[0], y: at[1], width: size[0], height: size[1])
        turn = CGFloat(value["rot"] as? Double ?? 0) * .pi / 180
        label = value["label"] as? String ?? "Object"
        line = value["line"] as? Bool == true
        if let far = value["far"] as? [String: Any], let ink = far["ink"] as? String, let least = far["least"] as? Double {
            self.far = Far(ink: ink, least: CGFloat(least), flat: far["flat"] as? Bool == true)
        } else { self.far = nil }
    }

    /// All of the board it paints on: names stand above their frame, lines bend beyond their ends.
    var reach: CGRect {
        let own = line ? drawing.bounds.offsetBy(dx: frame.minX, dy: frame.minY) : frame.union(drawing.bounds.offsetBy(dx: frame.minX, dy: frame.minY))
        guard turn != 0 else { return own.insetBy(dx: -4, dy: -4) }
        let middle = CGPoint(x: frame.midX, y: frame.midY)
        let around = CGAffineTransform(translationX: middle.x, y: middle.y).rotated(by: turn).translatedBy(x: -middle.x, y: -middle.y)
        return own.applying(around).insetBy(dx: -4, dy: -4)
    }
}

/// A stroke of this phone, until the workspace has laid it on the board under the same id.
struct BoardStroke {
    let id: String
    let tool: String
    let color: String
    let ink: String
    /// The place in the list of widths, and how wide that is on the board.
    let width: Int
    let size: CGFloat
    let zoom: CGFloat
    let pen: Bool
    /// On the board: x, y and pressure, one after the other.
    var points: [Double] = []
    var held = false

    var path: CGPath { Self.smooth(points) }

    /// Through the middles between the points, as the workspace draws a line.
    static func smooth(_ points: [Double]) -> CGPath {
        let made = CGMutablePath(), count = points.count / 3
        guard count > 0 else { return made }
        func at(_ index: Int) -> CGPoint { CGPoint(x: points[index * 3], y: points[index * 3 + 1]) }
        made.move(to: at(0))
        // A dot: a line of no length has round ends.
        guard count > 1 else { made.addLine(to: at(0)); return made }
        var index = 1
        while index < count - 1 {
            let here = at(index), next = at(index + 1)
            made.addQuadCurve(to: CGPoint(x: (here.x + next.x) / 2, y: (here.y + next.y) / 2), control: here)
            index += 1
        }
        made.addLine(to: at(count - 1))
        return made
    }
}

/// A board as the workspace last described it, and what was drawn here and isn't in it yet. The surface asks it itself:
/// SwiftUI has no part in what moves under the finger.
@MainActor @Observable
final class BoardDoc {
    /// What another picture has to show: a part of the board, or all of it.
    enum Change { case part(CGRect), all }
    let id: String
    private(set) var model: BoardModel?
    /// False while the first pieces are still coming.
    private(set) var whole = false
    /// Colours by the name the objects use.
    private(set) var inks: [String: UIColor] = [:]
    private(set) var dark = false

    @ObservationIgnored private(set) var background = "dots"
    /// From the lowest to the topmost. `sorted` runs ahead of it while pieces are still coming.
    @ObservationIgnored private(set) var list: [BoardItem] = []
    @ObservationIgnored private var sorted: [BoardItem] = []
    /// What lies over the objects, in places of the board.
    @ObservationIgnored private(set) var over = Over()
    @ObservationIgnored private(set) var strokes: [BoardStroke] = []
    @ObservationIgnored var changed: ((Change?) -> Void)?
    /// A new beginning: the workspace knows nothing of this screen yet.
    @ObservationIgnored var began: (() -> Void)?
    @ObservationIgnored private var items: [String: BoardItem] = [:]
    @ObservationIgnored private var feed = ""
    @ObservationIgnored private var rev = 0
    /// Waits for the last piece: a board with half of its objects must not look like all of it.
    @ObservationIgnored private var spoilt: Change?
    @ObservationIgnored private var asked: [String: Int] = [:]

    struct Over {
        struct Link { let from: CGRect; let to: CGPoint; let target: CGRect? }
        var selection: CGRect?
        var handles = false
        var marquee: CGRect?
        var link: Link?
    }

    init(id: String) { self.id = id }

    func take(_ next: BoardModel) { if next != model { model = next } }

    /// One piece of the board. False when one before it is missing: the workspace then begins anew.
    func take(_ patch: [String: Any]) -> Bool {
        guard let feed = patch["feed"] as? String, let rev = patch["rev"] as? Int, let set = patch["set"] as? [[String: Any]], let gone = patch["gone"] as? [String] else { return false }
        let first = patch["first"] as? Bool == true
        guard first || feed == self.feed && rev == self.rev + 1 else { return false }
        // Read before anything changes: a piece counts as a whole or not at all.
        var read: [BoardItem] = []
        for value in set {
            guard let item = BoardItem(value, old: first ? nil : (value["id"] as? String).flatMap { items[$0] }) else { return false }
            read.append(item)
        }
        self.feed = feed
        self.rev = rev
        if first {
            items = [:]
            spoilt = .all
            if let named = patch["inks"] as? [String: String] { inks = named.compactMapValues(Self.color) }
            dark = patch["dark"] as? Bool == true
        }
        if let ground = patch["background"] as? String, ground != background { background = ground; spoilt = .all }
        var sorts = false
        var placed: [String: BoardItem] = [:]
        for id in gone {
            guard let old = items.removeValue(forKey: id) else { continue }
            spoil(old.reach)
            sorts = true
        }
        for item in read {
            let old = items[item.id]
            items[item.id] = item
            placed[item.id] = item
            if !first { spoil(item.reach) }
            if let old { spoil(old.reach) }
            if old == nil || old?.z != item.z { sorts = true }
        }
        if sorts || first { sorted = items.values.sorted { $0.z == $1.z ? $0.id < $1.id : $0.z < $1.z } } else if !placed.isEmpty { sorted = sorted.map { placed[$0.id] ?? $0 } }
        if let over = patch["over"] as? [String: Any] { self.over = Self.over(over) }
        for stroke in strokes where placed[stroke.id] != nil { drop(stroke.id) }
        guard patch["more"] as? Bool != true else { return true }
        list = sorted
        if !whole { whole = true }
        let change = spoilt
        spoilt = nil
        changed?(change)
        if first { began?() }
        return true
    }

    private func spoil(_ rect: CGRect) {
        switch spoilt {
        case .some(.all): break
        case .some(.part(let old)): spoilt = .part(old.union(rect))
        case .none: spoilt = .part(rect)
        }
    }

    // MARK: Strokes

    /// Stays here until the object with its id has come, or the workspace has refused it.
    func keep(_ stroke: BoardStroke) { strokes.append(stroke) }

    func drop(_ id: String) {
        strokes.removeAll { $0.id == id }
        asked[id] = nil
    }

    /// Counts how often a stroke was handed over, so that an old answer changes nothing.
    func ask(_ id: String) -> Int {
        let next = (asked[id] ?? 0) + 1
        asked[id] = next
        return next
    }
    func isAsked(_ id: String, _ count: Int) -> Bool { asked[id] == count }

    // MARK: Reading

    nonisolated private static func over(_ value: [String: Any]) -> Over {
        var made = Over()
        made.selection = rect(value["selection"])
        made.handles = value["handles"] as? Bool == true
        made.marquee = rect(value["marquee"])
        if let link = value["link"] as? [String: Any], let from = rect(link["from"]), let to = link["to"] as? [Double], to.count == 2 {
            made.link = Over.Link(from: from, to: CGPoint(x: to[0], y: to[1]), target: rect(link["target"]))
        }
        return made
    }

    nonisolated static func rect(_ value: Any?) -> CGRect? {
        guard let at = value as? [Double], at.count == 4 else { return nil }
        return CGRect(x: at[0], y: at[1], width: at[2], height: at[3])
    }

    /// "#rrggbbaa"
    nonisolated private static func color(_ text: String) -> UIColor? {
        guard text.count == 9, text.hasPrefix("#"), let value = UInt32(text.dropFirst(), radix: 16) else { return nil }
        return UIColor(red: CGFloat(value >> 24 & 0xFF) / 255, green: CGFloat(value >> 16 & 0xFF) / 255, blue: CGFloat(value >> 8 & 0xFF) / 255, alpha: CGFloat(value & 0xFF) / 255)
    }
}
