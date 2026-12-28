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
    struct Saved: Decodable, Equatable, Identifiable { let id: String; let label: String; let ink: String; let width: Int; let marker: Bool?; let on: Bool? }
    struct Pen: Decodable, Equatable {
        let color: String; let ink: String; let width: Int; let colors: [Ink]; let widths: [Width]; let saved: [Saved]; let saves: Bool?; let snap: Bool?
    }
    struct Row: Decodable, Equatable, Identifiable { let id: String; let label: String; let colors: [Ink] }
    /// Another `key`: something else is chosen.
    struct Chosen: Decodable, Equatable { let key: Int; let title: String; let rows: [Row]; let actions: [RowModel.Action] }
    struct Slide: Decodable, Equatable {
        let at: Int; let of: Int; let title: String
        /// x, y, width and height of the frame on the board.
        let box: [Double]?
        var frame: CGRect? { box.flatMap { $0.count == 4 ? CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) : nil } }
    }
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
struct BoardStroke: Codable {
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
    /// When it was drawn. Strokes that waited for the next start come in this order.
    var time = Date().timeIntervalSince1970

    var path: CGPath { Self.smooth(points) }

    static func smooth(_ points: [Double]) -> CGPath {
        var course = BoardCourse()
        for index in stride(from: 0, to: points.count - 2, by: 3) { course.add(CGPoint(x: points[index], y: points[index + 1])) }
        return course.path
    }
}

/// A line while it grows, through the middles between its points, as the workspace draws it. What lies behind the last
/// point never changes any more, so a long line costs no more with every new one.
struct BoardCourse {
    private let body = CGMutablePath()
    private var count = 0
    private var last = CGPoint.zero

    mutating func add(_ point: CGPoint) {
        if count == 0 { body.move(to: point) } else if count > 1 {
            body.addQuadCurve(to: CGPoint(x: (last.x + point.x) / 2, y: (last.y + point.y) / 2), control: last)
        }
        count += 1
        last = point
    }

    /// One point alone is a dot: a line of no length has round ends.
    var path: CGPath {
        guard count > 0, let made = body.mutableCopy() else { return CGMutablePath() }
        made.addLine(to: last)
        return made
    }
}

/// Strokes the workspace has not taken over yet, a file for each, so that they outlive the app. It knows a stroke by its
/// id: one that is handed over twice lies there once.
enum BoardOutbox {
    private static let queue = DispatchQueue(label: "based.board.outbox", qos: .userInitiated)

    /// The id of a page becomes a path, so only letters, digits and dashes may stand in it.
    private static func place(of page: String) -> URL? {
        let plain = page.utf8.allSatisfy { (byte: UInt8) -> Bool in
            switch byte {
            case 45, 48 ... 57, 65 ... 90, 97 ... 122: return true
            default: return false
            }
        }
        guard plain, !page.isEmpty, let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        return root.appendingPathComponent("BoardStrokes", isDirectory: true).appendingPathComponent(page, isDirectory: true)
    }

    static func keep(_ stroke: BoardStroke, on page: String) {
        guard let folder = place(of: page) else { return }
        queue.async {
            guard let data = try? JSONEncoder().encode(stroke) else { return }
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? data.write(to: folder.appendingPathComponent(stroke.id).appendingPathExtension("json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    static func drop(_ id: String, on page: String, after time: Double) {
        guard let folder = place(of: page) else { return }
        queue.asyncAfter(deadline: .now() + time) {
            let files = FileManager.default
            try? files.removeItem(at: folder.appendingPathComponent(id).appendingPathExtension("json"))
            if let left = try? files.contentsOfDirectory(atPath: folder.path), left.isEmpty { try? files.removeItem(at: folder) }
        }
    }

    /// There may be hundreds of them: nobody waits for the files, `done` comes later on the main thread.
    static func strokes(on page: String, done: @escaping @MainActor ([BoardStroke]) -> Void) {
        guard let folder = place(of: page) else { return }
        queue.async {
            let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
            let read: [BoardStroke] = files.compactMap { (file: URL) -> BoardStroke? in
                guard file.pathExtension == "json", let data = try? Data(contentsOf: file) else { return nil }
                return try? JSONDecoder().decode(BoardStroke.self, from: data)
            }
            let sorted = read.sorted { $0.time < $1.time }
            guard !sorted.isEmpty else { return }
            Task { @MainActor in done(sorted) }
        }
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
    /// From the lowest to the topmost (`below`).
    @ObservationIgnored private(set) var list: [BoardItem] = []
    /// What lies over the objects, in places of the board.
    @ObservationIgnored private(set) var over = Over()
    @ObservationIgnored private(set) var strokes: [BoardStroke] = []
    @ObservationIgnored var changed: ((Change?) -> Void)?
    /// A new beginning: the workspace knows nothing of this screen yet.
    @ObservationIgnored var began: (() -> Void)?
    @ObservationIgnored private var items: [String: BoardItem] = [:]
    @ObservationIgnored private var feed = ""
    @ObservationIgnored private var rev = 0
    @ObservationIgnored private var coming: Coming?
    @ObservationIgnored private var asked: [String: Int] = [:]
    /// Strokes that lay on the board already, while their files still wait for the workspace to save them.
    @ObservationIgnored private var echoed: Set<String> = []

    /// Pieces wait here for the last one: a board with half of its objects must not look like all of it.
    private struct Coming {
        let first: Bool
        var set: [BoardItem] = []
        var gone: [String] = []
        var inks: [String: UIColor]?
        var dark = false
        var background: String?
        var over: Over?
    }

    struct Over {
        struct Link { let from: CGRect; let to: CGPoint; let target: CGRect? }
        var selection: CGRect?
        var handles = false
        var marquee: CGRect?
        var link: Link?
    }

    init(id: String) {
        self.id = id
        BoardOutbox.strokes(on: id) { [weak self] in self?.add(waited: $0) }
    }

    /// Strokes an earlier start left behind. By now the board may lie here with some of them, and new ones may have been drawn.
    private func add(waited: [BoardStroke]) {
        let known = echoed.union(strokes.map(\.id))
        var older: [BoardStroke] = []
        for stroke in waited where !known.contains(stroke.id) { if items[stroke.id] != nil { drop(stroke.id) } else { older.append(stroke) } }
        guard !older.isEmpty else { return }
        strokes = older + strokes
        changed?(nil)
        // Before the first pieces are here, their end asks for the strokes.
        if whole { began?() }
    }

    /// The workspace has begun anew, and what lies here is still the board before: it can be looked at, no more.
    var renews: Bool { coming?.first == true }

    func take(_ next: BoardModel) { if next != model { model = next } }

    /// One piece of the board. False when one before it is missing: the workspace then begins anew.
    func take(_ patch: [String: Any]) -> Bool {
        guard let feed = patch["feed"] as? String, let rev = patch["rev"] as? Int, let set = patch["set"] as? [[String: Any]], let gone = patch["gone"] as? [String] else { return false }
        let first = patch["first"] as? Bool == true
        guard first || feed == self.feed && rev == self.rev + 1 else { return false }
        // Read before anything changes: a piece counts as a whole or not at all.
        let fresh = first || coming?.first == true
        var read: [BoardItem] = []
        for value in set {
            guard let item = BoardItem(value, old: fresh ? nil : (value["id"] as? String).flatMap { items[$0] }) else { return false }
            read.append(item)
        }
        self.feed = feed
        self.rev = rev
        var next = Coming(first: first)
        if !first, let held = coming { next = held }
        coming = nil
        next.set += read
        next.gone += gone
        if first {
            next.inks = (patch["inks"] as? [String: String])?.compactMapValues(Self.color)
            next.dark = patch["dark"] as? Bool == true
        }
        if let ground = patch["background"] as? String { next.background = ground }
        if let over = patch["over"] as? [String: Any] { next.over = Self.over(over) }
        if patch["more"] as? Bool == true { coming = next } else { lay(next) }
        return true
    }

    /// All pieces are there: objects, colours and what lies over them change in one step.
    private func lay(_ next: Coming) {
        var spoilt: Change?
        // Where an object paints is known once all of its steps are read. That is only asked for while it counts.
        func spoil(_ rect: @autoclosure () -> CGRect) {
            switch spoilt {
            case .some(.all): break
            case .some(.part(let old)): spoilt = .part(old.union(rect()))
            case .none: spoilt = .part(rect())
            }
        }
        if next.first {
            spoilt = .all
            if let named = next.inks { inks = named }
            dark = next.dark
            items = [:]
            for item in next.set { items[item.id] = item }
            list = items.values.sorted(by: Self.below)
        } else {
            // Many new ones are read by the painter, not here where the finger waits.
            if next.set.filter({ items[$0.id]?.drawing !== $0.drawing }).count > 64 { spoilt = .all }
            // A few find their place by themselves, for many it is quicker to sort once.
            let sorts = next.gone.count + next.set.filter { items[$0.id]?.z != $0.z }.count > 64
            for id in next.gone {
                // Taken back: after the next start its file must not bring it again.
                if echoed.remove(id) != nil { BoardOutbox.drop(id, on: self.id, after: 0) }
                guard let old = items.removeValue(forKey: id) else { continue }
                spoil(old.reach)
                if !sorts { list.remove(at: place(of: old)) }
            }
            for item in next.set {
                let old = items.updateValue(item, forKey: item.id)
                spoil(item.reach)
                if let old { spoil(old.reach) }
                if sorts { continue }
                if let old, old.z == item.z { list[place(of: old)] = item } else {
                    if let old { list.remove(at: place(of: old)) }
                    list.insert(item, at: place(of: item))
                }
            }
            if sorts { list = items.values.sorted(by: Self.below) }
        }
        if let ground = next.background, ground != background { background = ground; spoilt = .all }
        if let over = next.over { self.over = over }
        if !strokes.isEmpty {
            let came = Set(next.set.map(\.id))
            for stroke in strokes where came.contains(stroke.id) { drop(stroke.id) }
        }
        if !whole { whole = true }
        changed?(spoilt)
        if next.first { began?() }
    }

    nonisolated private static func below(_ a: BoardItem, _ b: BoardItem) -> Bool { a.z == b.z ? a.id < b.id : a.z < b.z }

    /// Where it lies in the list, or belongs.
    private func place(of item: BoardItem) -> Int {
        var low = 0, high = list.count
        while low < high {
            let middle = (low + high) / 2
            if Self.below(list[middle], item) { low = middle + 1 } else { high = middle }
        }
        return low
    }

    // MARK: Strokes

    /// Stays here until the object with its id has come, or the workspace has refused it.
    func keep(_ stroke: BoardStroke) {
        strokes.append(stroke)
        BoardOutbox.keep(stroke, on: id)
    }

    /// `refused`: it won't lie on the board. Otherwise its file stays a moment longer, until the workspace has saved it.
    func drop(_ stroke: String, refused: Bool = false) {
        strokes.removeAll { $0.id == stroke }
        asked[stroke] = nil
        if !refused { echoed.insert(stroke) }
        BoardOutbox.drop(stroke, on: id, after: refused ? 0 : 2)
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
