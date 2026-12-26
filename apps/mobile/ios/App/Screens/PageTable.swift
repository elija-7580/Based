// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// One row of a table. Cells missing at its end are empty (apps/web/src/mobile/pageTable.ts).
struct PageTableRow: Decodable, Equatable { let id: String?; let cells: [[PageLine.Run]]; let colors: [String?]? }

/// From row `at` on, `gone` rows go and `rows` come. Everything else is said for the whole table.
struct PageTablePatch: Decodable {
    let id: String; let first: Bool?; let cols: Int; let headerRow: Bool?; let headerColumn: Bool?
    let widths: [Double]?; let colors: [String?]?; let at: Int; let gone: Int; let rows: [PageTableRow]
}

/// The cell where writing goes on.
struct PageCell: Decodable, Equatable { let id: String; let row: Int; let col: Int }

/// A table and where its cells lie. In the text it is one character: TextKit asks here how much room it needs, and
/// PageTableView draws it over that room. Measured is only what changed.
@MainActor
final class TableSheet {
    /// A cell being written in: its room follows the typing at once, not the answer of the workspace.
    struct Draft { let row: Int; let col: Int; let words: NSAttributedString }

    static let pad = CGSize(width: 12, height: 12)
    static let edge: CGFloat = 1
    /// By block. The attachment in the text only knows which block it belongs to.
    private static let all: NSMapTable<NSString, TableSheet> = .strongToWeakObjects()

    let id: String
    private(set) var cols = 1
    private(set) var rows: [PageTableRow] = []
    private(set) var headerRow = false
    private(set) var headerColumn = false
    private var fixed: [Double]?
    private var tints: [String?] = []
    /// Size of the words of each cell on one line, and the height of each row. Nil waits for its turn.
    private var sizes: [[CGSize]?] = []
    private var heights: [CGFloat?] = []
    private(set) var lefts: [CGFloat] = [0]
    private(set) var tops: [CGFloat] = [0]
    private(set) var room: CGFloat = 0
    private var stale = true
    /// Changes with everything that can be seen.
    private(set) var version = 0
    private(set) var draft: Draft?

    init(id: String) {
        self.id = id
        Self.all.setObject(self, forKey: id as NSString)
    }

    /// How wide the table may be without rolling. `width` is that of the text container.
    static func room(_ width: CGFloat, _ style: BlockStyle?) -> CGFloat {
        guard let style else { return max(40, width) }
        return max(40, width - style.indent - (style.look.boxed ? BlockStyle.pad : 0))
    }

    static func height(_ style: BlockStyle?, in width: CGFloat) -> CGFloat {
        guard let style, let sheet = all.object(forKey: style.look.id as NSString) else { return 44 }
        sheet.layout(in: room(width, style))
        return sheet.size.height
    }

    var size: CGSize { CGSize(width: lefts.last ?? 0, height: tops.last ?? 0) }

    static func fits(_ patch: PageTablePatch, on count: Int) -> Bool {
        patch.at >= 0 && patch.gone >= 0 && patch.at + patch.gone <= (patch.first == true ? 0 : count)
    }

    /// False when it doesn't fit to what is here. Then nothing has changed.
    func take(_ patch: PageTablePatch) -> Bool {
        guard Self.fits(patch, on: rows.count) else { return false }
        if patch.first == true { rows = []; sizes = []; heights = [] }
        let place = patch.at..<(patch.at + patch.gone)
        rows.replaceSubrange(place, with: patch.rows)
        sizes.replaceSubrange(place, with: [[CGSize]?](repeating: nil, count: patch.rows.count))
        heights.replaceSubrange(place, with: [CGFloat?](repeating: nil, count: patch.rows.count))
        let next = max(1, patch.cols), names = patch.headerRow == true, side = patch.headerColumn == true
        if next != cols || names != headerRow || side != headerColumn || patch.widths != fixed { forget() }
        cols = next
        headerRow = names
        headerColumn = side
        fixed = patch.widths
        tints = patch.colors ?? []
        if let draft, !(rows.indices.contains(draft.row) && draft.col < cols) { self.draft = nil }
        stale = true
        return true
    }

    /// Everything is measured again: another size of the text, other columns.
    func forget() {
        sizes = [[CGSize]?](repeating: nil, count: rows.count)
        heights = [CGFloat?](repeating: nil, count: rows.count)
        stale = true
    }

    func write(_ next: Draft?) {
        for row in [draft?.row, next?.row].compactMap({ $0 }) where rows.indices.contains(row) {
            sizes[row] = nil
            heights[row] = nil
        }
        draft = next
        stale = true
    }

    // MARK: Words and colours

    func isHeader(_ row: Int, _ col: Int) -> Bool { headerRow && row == 0 || headerColumn && col == 0 }

    func color(_ row: Int, _ col: Int) -> String? {
        if rows.indices.contains(row), let colors = rows[row].colors, colors.indices.contains(col), let own = colors[col] { return own }
        return tints.indices.contains(col) ? tints[col] : nil
    }

    func runs(_ row: Int, _ col: Int) -> [PageLine.Run] {
        guard rows.indices.contains(row), rows[row].cells.indices.contains(col) else { return [] }
        return rows[row].cells[col]
    }

    func plain(_ row: Int, _ col: Int) -> String { runs(row, col).map(\.t).joined() }

    func ground(_ row: Int, _ col: Int) -> UIColor {
        BlockStyle.ground(color(row, col)) ?? (isHeader(row, col) ? Palette.wellColor : Palette.paperColor)
    }

    private static func font(_ marks: String, strong: Bool) -> UIFont {
        let base = UIFont.preferredFont(forTextStyle: .subheadline)
        let weight: UIFont.Weight = strong || marks.contains("b") ? .semibold : .regular
        let made = marks.contains("c") ? UIFont.monospacedSystemFont(ofSize: base.pointSize * 0.9, weight: weight) : weight == .semibold ? base.weight(weight) : base
        guard marks.contains("i"), let look = made.fontDescriptor.withSymbolicTraits(made.fontDescriptor.symbolicTraits.union(.traitItalic)) else { return made }
        return UIFont(descriptor: look, size: made.pointSize)
    }

    /// How a stretch of a cell looks; without one, what is typed into an empty cell.
    func look(_ row: Int, _ col: Int, _ run: PageLine.Run? = nil) -> [NSAttributedString.Key: Any] {
        let marks = run?.m ?? "", own = rows.indices.contains(row) ? color(row, col) : nil
        let ink: UIColor = BlockStyle.ink(run?.color) ?? BlockStyle.ink(own) ?? .label
        var made: [NSAttributedString.Key: Any] = [.font: Self.font(marks, strong: isHeader(row, col)), .foregroundColor: ink]
        if marks.contains("s") { made[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if marks.contains("u") { made[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if run?.link != nil {
            made[.underlineStyle] = NSUnderlineStyle.single.rawValue
            made[.underlineColor] = UIColor.tertiaryLabel
        }
        if let ground = BlockStyle.ground(run?.color) { made[.backgroundColor] = ground } else if marks.contains("c") { made[.backgroundColor] = Palette.wellColor }
        return made
    }

    func words(_ row: Int, _ col: Int) -> NSAttributedString {
        let made = NSMutableAttributedString()
        for run in runs(row, col) { made.append(NSAttributedString(string: run.t, attributes: look(row, col, run))) }
        return made
    }

    // MARK: Places

    func frame(_ row: Int, _ col: Int) -> CGRect {
        guard row >= 0, col >= 0, row + 1 < tops.count, col + 1 < lefts.count else { return .zero }
        return CGRect(x: lefts[col], y: tops[row], width: lefts[col + 1] - lefts[col] - Self.edge, height: tops[row + 1] - tops[row] - Self.edge)
    }

    /// Rows between two heights, and columns between two widths.
    func rowSpan(from: CGFloat, to: CGFloat) -> Range<Int> { Self.span(tops, from, to) }
    func colSpan(from: CGFloat, to: CGFloat) -> Range<Int> { Self.span(lefts, from, to) }

    private static func span(_ edges: [CGFloat], _ from: CGFloat, _ to: CGFloat) -> Range<Int> {
        let count = edges.count - 1
        guard count > 0, to > from else { return 0..<0 }
        var low = 0, high = count
        while low < high {
            let middle = (low + high) / 2
            if edges[middle + 1] > from { high = middle } else { low = middle + 1 }
        }
        var end = low
        while end < count, edges[end] < to { end += 1 }
        return low..<end
    }

    /// Columns as wide as their words, within reason for a phone; if there is room left, they share it.
    func layout(in width: CGFloat) {
        guard stale || width != room else { return }
        let wider = width != room
        room = width
        stale = false
        let old = lefts
        for row in rows.indices where sizes[row] == nil { sizes[row] = (0..<cols).map { measure(row, $0) } }
        let next = columns(old, wider)
        if next != old { heights = [CGFloat?](repeating: nil, count: rows.count) }
        lefts = next
        tops = [0]
        tops.reserveCapacity(rows.count + 1)
        for row in rows.indices {
            let height = heights[row] ?? tall(row)
            heights[row] = height
            tops.append((tops.last ?? 0) + height)
        }
        version += 1
    }

    private func measure(_ row: Int, _ col: Int) -> CGSize {
        let words = text(row, col)
        guard words.length > 0 else { return .zero }
        // Longer than any column: it breaks in any case.
        guard words.length < 200 else { return CGSize(width: CGFloat.greatestFiniteMagnitude, height: 0) }
        let size = words.size()
        return CGSize(width: ceil(size.width) + 1, height: ceil(size.height))
    }

    private func text(_ row: Int, _ col: Int) -> NSAttributedString {
        if let draft, draft.row == row, draft.col == col { return draft.words }
        return words(row, col)
    }

    private func columns(_ old: [CGFloat], _ wider: Bool) -> [CGFloat] {
        let scale = UIFontMetrics(forTextStyle: .subheadline).scaledValue(for: 1)
        var widths = [CGFloat](repeating: 0, count: cols)
        if let fixed, fixed.count == cols {
            for col in 0..<cols { widths[col] = min(max(CGFloat(fixed[col]), 64), 480) }
        } else {
            let least = 88 * scale, most = max(least, min(240 * scale, room * 0.8))
            for col in 0..<cols {
                var natural: CGFloat = 0
                for row in sizes { if let row { natural = max(natural, row[col].width) } }
                let wanted: CGFloat = natural + Self.pad.width * 2 + Self.edge
                widths[col] = ceil(min(max(wanted, least), most))
            }
            // While someone writes, a column may grow but not shrink below their finger.
            if draft != nil, !wider, old.count == cols + 1 { for col in 0..<cols { widths[col] = max(widths[col], old[col + 1] - old[col]) } }
            let total = widths.reduce(0, +)
            if total < room { for col in 0..<cols { widths[col] += (room - total) / CGFloat(cols) } }
        }
        var made: [CGFloat] = [0]
        for width in widths { made.append((made.last ?? 0) + width) }
        return made
    }

    private func tall(_ row: Int) -> CGFloat {
        var height = ceil(UIFont.preferredFont(forTextStyle: .subheadline).lineHeight)
        for col in 0..<cols {
            let size = sizes[row]?[col] ?? .zero, inside = lefts[col + 1] - lefts[col] - Self.edge - Self.pad.width * 2
            if size.width <= inside { height = max(height, size.height) } else {
                let box = text(row, col).boundingRect(with: CGSize(width: inside, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
                height = max(height, ceil(box.height))
            }
        }
        return max(44, height + Self.pad.height * 2) + Self.edge
    }
}

/// One cell that is on the screen. What rolls away gives its view to the next one.
private final class TableCell: UIView, UIContextMenuInteractionDelegate {
    private let label = UILabel()
    var menu: (() -> UIMenu?)?
    var activate: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.numberOfLines = 0
        addSubview(label)
        isAccessibilityElement = true
        addInteraction(UIContextMenuInteraction(delegate: self))
    }
    required init?(coder: NSCoder) { nil }

    func show(_ sheet: TableSheet, _ row: Int, _ col: Int) {
        backgroundColor = sheet.ground(row, col)
        label.attributedText = sheet.words(row, col)
        let words = sheet.plain(row, col), head = sheet.headerRow && row > 0 ? sheet.plain(0, col) : ""
        accessibilityLabel = "Row \(row + 1), column \(col + 1)" + (head.isEmpty ? "" : ", \(head)")
        accessibilityValue = words.isEmpty ? "Empty" : words
        accessibilityTraits = sheet.isHeader(row, col) ? .header : .staticText
        accessibilityIdentifier = "table-cell-\(row)-\(col)"
        place()
    }

    private func place() {
        let pad = TableSheet.pad, room = CGSize(width: max(0, bounds.width - pad.width * 2), height: max(0, bounds.height - pad.height * 2))
        let height = min(room.height, ceil(label.sizeThatFits(CGSize(width: room.width, height: .greatestFiniteMagnitude)).height))
        label.frame = CGRect(x: pad.width, y: pad.height, width: room.width, height: max(0, height))
    }

    override func accessibilityActivate() -> Bool {
        guard let activate else { return false }
        activate()
        return true
    }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let menu = menu?() else { return nil }
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in menu }
    }
}

/// A table over its room in the page. It rolls sideways inside itself and only has the cells that can be seen.
final class PageTableView: UIScrollView {
    fileprivate struct Spot: Hashable { let row: Int; let col: Int }
    let sheet: TableSheet
    /// Holds the cells; the lines between them are its ground.
    let board = UIView()
    var tapped: ((Int, Int, CGPoint) -> Void)?
    var menu: ((Int, Int) -> UIMenu?)?
    /// Selected as a whole in the text.
    var chosen = false { didSet { if chosen != oldValue { paint() } } }
    private var live: [Spot: TableCell] = [:]
    private var spare: [TableCell] = []
    private var seen: (top: CGFloat, bottom: CGFloat) = (0, 0)
    private var drawn: (rows: Range<Int>, cols: Range<Int>, version: Int) = (0..<0, 0..<0, -1)

    init(sheet: TableSheet) {
        self.sheet = sheet
        super.init(frame: .zero)
        backgroundColor = .clear
        showsVerticalScrollIndicator = false
        alwaysBounceVertical = false
        isDirectionalLockEnabled = true
        contentInsetAdjustmentBehavior = .never
        // Otherwise a tap on the clock would no longer lead the page to its top.
        scrollsToTop = false
        accessibilityIdentifier = "page-table"
        board.backgroundColor = .separator
        board.clipsToBounds = true
        board.layer.cornerRadius = 8
        addSubview(board)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap)))
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: PageTableView, _: UITraitCollection) in view.paint() }
        paint()
    }
    required init?(coder: NSCoder) { nil }

    private func paint() {
        let color: UIColor = chosen ? UIColor(Palette.accent) : .separator
        board.layer.borderColor = color.resolvedColor(with: traitCollection).cgColor
        board.layer.borderWidth = chosen ? 2 : TableSheet.edge
    }

    /// `place` in the page, `inset` up to the words left and right, `seen` the part of the height that is on the screen.
    func show(_ place: CGRect, inset: UIEdgeInsets, seen: (top: CGFloat, bottom: CGFloat)) {
        let rests = contentOffset.x <= -contentInset.left + 0.5
        if frame != place { frame = place }
        if board.frame.size != sheet.size {
            board.frame = CGRect(origin: .zero, size: sheet.size)
            contentSize = sheet.size
        }
        if contentInset != inset { contentInset = inset }
        let rolls = sheet.size.width > place.width - inset.left - inset.right + 0.5
        if isScrollEnabled != rolls { isScrollEnabled = rolls }
        if rests || !rolls, contentOffset.x != -inset.left { contentOffset.x = -inset.left }
        self.seen = seen
        lay()
    }

    /// Rolled sideways.
    override func layoutSubviews() {
        super.layoutSubviews()
        lay()
    }

    private func lay() {
        let rows = sheet.rowSpan(from: seen.top - 160, to: seen.bottom + 160), cols = sheet.colSpan(from: bounds.minX - 80, to: bounds.maxX + 80)
        guard drawn.version != sheet.version || drawn.rows != rows || drawn.cols != cols else { return }
        let fresh = drawn.version != sheet.version
        drawn = (rows, cols, sheet.version)
        UIView.performWithoutAnimation {
            for (spot, cell) in live where !rows.contains(spot.row) || !cols.contains(spot.col) {
                live[spot] = nil
                cell.isHidden = true
                spare.append(cell)
            }
            for row in rows { for col in cols { put(Spot(row: row, col: col), fresh) } }
        }
    }

    private func put(_ spot: Spot, _ fresh: Bool) {
        if !fresh, live[spot] != nil { return }
        let cell = live[spot] ?? spare.popLast() ?? TableCell()
        if cell.superview == nil { board.insertSubview(cell, at: 0) }
        live[spot] = cell
        cell.isHidden = false
        cell.menu = { [weak self] in self?.menu?(spot.row, spot.col) }
        cell.activate = { [weak self] in self?.tapped?(spot.row, spot.col, .zero) }
        cell.frame = sheet.frame(spot.row, spot.col)
        cell.show(sheet, spot.row, spot.col)
    }

    /// In the cell being written, a tap places the caret.
    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        if gesture is UITapGestureRecognizer, board.subviews.contains(where: { $0 is UITextView && $0.frame.contains(gesture.location(in: board)) }) { return false }
        return super.gestureRecognizerShouldBegin(gesture)
    }

    @objc private func tap(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: board)
        guard board.bounds.contains(point), let row = sheet.rowSpan(from: point.y, to: point.y + 1).first, let col = sheet.colSpan(from: point.x, to: point.x + 1).first else { return }
        let place = sheet.frame(row, col)
        tapped?(row, col, CGPoint(x: point.x - place.minX, y: point.y - place.minY))
    }
}

/// The text of one cell while it is written. Like the title it is a field of its own inside the page.
private final class CellField: UITextView {
    var move: ((String) -> Void)?
    var turn: ((String) -> Void)? { didSet { history.turn = turn } }
    private let history = PageHistory()
    override var undoManager: UndoManager? { history }
    /// As the workspace writes it: a break inside a cell is a plain one there.
    var said: String { (text ?? "").replacingOccurrences(of: "\u{2028}", with: "\n") }

    init() {
        super.init(frame: .zero, textContainer: nil)
        isScrollEnabled = false
        textContainer.lineFragmentPadding = 0
        textContainerInset = UIEdgeInsets(top: TableSheet.pad.height, left: TableSheet.pad.width, bottom: TableSheet.pad.height, right: TableSheet.pad.width)
        allowsEditingTextAttributes = false
        returnKeyType = .next
        layer.borderWidth = 2
        accessibilityIdentifier = "table-field"
    }
    required init?(coder: NSCoder) { nil }

    override var keyCommands: [UIKeyCommand]? {
        let own = [
            UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(tabbed)), UIKeyCommand(input: "\t", modifierFlags: .shift, action: #selector(untabbed)),
            UIKeyCommand(input: "\r", modifierFlags: .shift, action: #selector(broke)), UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(left))
        ]
        for command in own { command.wantsPriorityOverSystemBehavior = true }
        return own + (super.keyCommands ?? [])
    }
    @objc private func tabbed() { move?("next") }
    @objc private func untabbed() { move?("previous") }
    @objc private func broke() { insertText("\u{2028}") }
    @objc private func left() { move?("close") }
}

/// Above the keyboard while a cell is written.
private final class TableBar: UIView {
    var tapped: ((String) -> Void)?
    private let plate = UIVisualEffectView(effect: TableBar.glass())
    private let stack = UIStackView()
    private let more = UIButton(type: .system)
    private static let bar: CGFloat = 48

    private static func glass() -> UIVisualEffect {
        if #available(iOS 26, *) { return UIGlassEffect() }
        return UIBlurEffect(style: .systemChromeMaterial)
    }
    /// Like the bar of the page: a strip across the screen, since iOS 26 a floating one.
    private static var floats: Bool {
        if #available(iOS 26, *) { return true }
        return false
    }

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: 320, height: Self.bar + (Self.floats ? 8 : 0)))
        autoresizingMask = .flexibleWidth
        addSubview(plate)
        stack.distribution = .fillEqually
        plate.contentView.addSubview(stack)
        if Self.floats { plate.layer.cornerRadius = Self.bar / 2; plate.clipsToBounds = true }
        add(UIButton(type: .system), "previous", "chevron.backward", "Previous cell")
        add(UIButton(type: .system), "next", "chevron.forward", "Next cell")
        add(UIButton(type: .system), "row", "table.row.below", "Add row")
        add(UIButton(type: .system), "column", "table.column.right", "Add column")
        add(UIButton(type: .system), "undo", "arrow.uturn.backward", "Undo")
        add(more, "more", "ellipsis", "Table options")
        // Above the keyboard a menu opens upwards, and iOS would turn it around.
        more.preferredMenuElementOrder = .fixed
        more.showsMenuAsPrimaryAction = true
        add(UIButton(type: .system), "close", "keyboard.chevron.compact.down", "Hide keyboard")
    }
    required init?(coder: NSCoder) { nil }

    private func add(_ button: UIButton, _ id: String, _ symbol: String, _ label: String) {
        button.setImage(Sign.image(symbol), for: .normal)
        button.tintColor = .label
        button.accessibilityLabel = label
        button.accessibilityIdentifier = "table-" + id
        button.addAction(UIAction { [weak self] _ in Haptics.shared.play(.soft); self?.tapped?(id) }, for: .touchUpInside)
        stack.addArrangedSubview(button)
    }

    func options(_ menu: UIMenu?) { more.menu = menu }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side: CGFloat = Self.floats ? 10 : 0
        plate.frame = CGRect(x: side, y: 0, width: bounds.width - side * 2, height: Self.bar)
        stack.frame = plate.bounds.insetBy(dx: 4, dy: 0)
    }
}

/// The tables of a page: puts them over their room and writes in their cells.
@MainActor
final class PageTables: NSObject, UITextViewDelegate {
    /// A cell, in a table that had so many columns and rows: columns have no name of their own, nor have rows of old tables.
    private struct Place { let id: String; var row: Int; var col: Int; var rid: String?; let cols: Int; var count: Int }
    /// A table on the screen: its look, where it lies in the text container and at which character.
    private struct Hit { let style: BlockStyle; let top: CGFloat; let spot: Int }

    /// Sends a command of the page.
    var send: (([String: Any]) -> Void)?
    var open: ((String) -> Void)?
    /// The room of a table has changed: its line is laid out again.
    var relay: ((String) -> Void)?
    private unowned let field: PageField
    private let doc: PageDoc
    private var views: [String: PageTableView] = [:]
    /// Where each table on the screen stands in the text.
    private var spots: [String: Int] = [:]
    private let cell = CellField()
    private let bar = TableBar()
    private var at: Place?
    private var sent = ""
    /// The field goes from one cell to another: that ends nothing.
    private var moving = false
    /// Writing goes on there as soon as it is on the screen.
    private var want: (cell: PageCell, until: Date)?

    init(field: PageField, doc: PageDoc) {
        self.field = field
        self.doc = doc
        super.init()
        cell.delegate = self
        cell.inputAccessoryView = bar
        cell.move = { [weak self] in self?.use($0) }
        cell.turn = { [weak self] in self?.send?(["op": $0]) }
        bar.tapped = { [weak self] in self?.use($0) }
    }

    // MARK: Over the page

    /// Called with every layout of the page, so also while it rolls.
    func place() {
        guard !doc.tables.isEmpty, let layout = field.textLayoutManager, let shown = layout.textViewportLayoutController.viewportRange else {
            if !views.isEmpty { clear(except: []) }
            return
        }
        var found: [Hit] = []
        layout.enumerateTextLayoutFragments(from: shown.location, options: []) { fragment in
            guard fragment.rangeInElement.location.compare(shown.endLocation) == .orderedAscending else { return false }
            if let line = fragment as? BlockFragment, line.style.look.thing?.table == true {
                let spot = layout.offset(from: layout.documentRange.location, to: line.rangeInElement.location)
                found.append(Hit(style: line.style, top: line.layoutFragmentFrame.minY + line.words.top, spot: spot))
            }
            return true
        }
        spots = [:]
        let inset = field.textContainerInset, width = field.textContainer.size.width, bounds = field.bounds
        for hit in found {
            let id = hit.style.look.id
            guard let sheet = doc.tables[id] else { continue }
            let room = TableSheet.room(width, hit.style)
            sheet.layout(in: room)
            let view = views[id] ?? make(sheet)
            if view.superview == nil { field.addSubview(view) }
            let x = inset.left + hit.style.indent, y = inset.top + hit.top, height = sheet.size.height
            // On a coloured ground it stays inside. Otherwise it rolls out to the edge of the screen.
            let boxed = hit.style.look.boxed
            let frame = boxed ? CGRect(x: x, y: y, width: room, height: height) : CGRect(x: 0, y: y, width: bounds.width, height: height)
            let sides = boxed ? UIEdgeInsets.zero : UIEdgeInsets(top: 0, left: x, bottom: 0, right: max(0, bounds.width - x - room))
            spots[id] = hit.spot
            UIView.performWithoutAnimation { view.show(frame, inset: sides, seen: (bounds.minY - y, bounds.maxY - y)) }
            if let at, at.id == id { fit(at, sheet) }
        }
        clear(except: Set(found.map(\.style.look.id)))
        mark()
        guard let next = want else { return }
        // A table that comes into sight much later must not call the keyboard.
        if next.until < Date() { want = nil; return }
        guard spots[next.cell.id] != nil else { return }
        want = nil
        // Not in the middle of a layout.
        DispatchQueue.main.async { [weak self] in self?.begin(next.cell.id, next.cell.row, next.cell.col) }
    }

    private func make(_ sheet: TableSheet) -> PageTableView {
        let id = sheet.id, view = PageTableView(sheet: sheet)
        view.tapped = { [weak self] row, col, point in self?.tap(id, row, col, point) }
        view.menu = { [weak self] row, col in self?.options(id, row, col) }
        views[id] = view
        return view
    }

    private func clear(except ids: Set<String>) {
        // They stay at hand: one that comes back is still rolled to where it was.
        for (id, view) in views where !ids.contains(id) && at?.id != id { view.removeFromSuperview() }
        let now = views.values.filter { $0.superview != nil }
        if field.tables.count != now.count || !now.allSatisfy({ view in field.tables.contains { $0 === view } }) { field.tables = now }
    }

    /// A table that lies in the selection of the text says so.
    func mark() {
        let chosen = field.selectedRange
        for (id, view) in views { view.chosen = spots[id].map { chosen.location <= $0 && chosen.upperBound > $0 } ?? false }
    }

    /// Another size of the text.
    func restyle() {
        for sheet in doc.tables.values { sheet.forget() }
        if let at, let sheet = doc.tables[at.id] { fill(at, sheet) }
        field.setNeedsLayout()
    }

    // MARK: From the workspace

    func changed(_ ids: [String], _ next: PageCell?) {
        if let next { want = (next, Date().addingTimeInterval(2)) }
        for id in ids {
            if at?.id == id { follow() }
            refresh(id)
        }
        if let at, !doc.lines.contains(where: { $0.id == at.id }) { cell.resignFirstResponder() }
        field.setNeedsLayout()
    }

    /// Measures again. Only another height concerns the text around the table.
    private func refresh(_ id: String) {
        guard let sheet = doc.tables[id], sheet.room > 0 else { return }
        let before = sheet.size.height
        sheet.layout(in: sheet.room)
        if sheet.size.height != before { relay?(id) }
        field.setNeedsLayout()
    }

    /// The cell being written may stand elsewhere now, be gone, or say something else (Undo, another device).
    private func follow() {
        guard var place = at, let sheet = doc.tables[place.id] else { return }
        let row = place.rid.flatMap { rid in sheet.rows.firstIndex { $0.id == rid } } ?? (place.rid == nil && place.count == sheet.rows.count ? place.row : -1)
        guard sheet.rows.indices.contains(row), place.cols == sheet.cols else {
            // Another cell may stand in its place now. What is in the field no longer belongs anywhere.
            sent = cell.said
            sheet.write(nil)
            // With the place to go on already said, the keyboard stays.
            if want?.cell.id != place.id { at = nil; cell.resignFirstResponder() }
            return
        }
        place.row = row
        place.rid = sheet.rows[row].id
        place.count = sheet.rows.count
        at = place
        // What was typed counts until the workspace has all of it.
        if doc.settled, cell.markedTextRange == nil, cell.said == sent, sheet.plain(row, place.col) != sent { fill(place, sheet) }
        else { sheet.write(TableSheet.Draft(row: row, col: place.col, words: cell.attributedText)) }
        bar.options(options(place.id, row, place.col))
    }

    // MARK: Writing in a cell

    private func tap(_ id: String, _ row: Int, _ col: Int, _ point: CGPoint) {
        guard field.isEditable else {
            if let link = links(id, row, col).first { open?(link.link) }
            return
        }
        begin(id, row, col, point)
    }

    private func begin(_ id: String, _ row: Int, _ col: Int, _ point: CGPoint? = nil) {
        guard field.isEditable, let view = views[id], view.window != nil, let sheet = doc.tables[id], sheet.rows.indices.contains(row), col >= 0, col < sheet.cols else { return }
        moving = true
        finish()
        let place = Self.spot(sheet, row, col)
        at = place
        fill(place, sheet)
        if cell.superview !== view.board { view.board.addSubview(cell) }
        fit(place, sheet)
        bar.options(options(id, row, col))
        let ready = cell.isFirstResponder || cell.becomeFirstResponder()
        moving = false
        guard ready else {
            finish()
            cell.removeFromSuperview()
            return
        }
        if let point, let spot = cell.closestPosition(to: point) { cell.selectedTextRange = cell.textRange(from: spot, to: spot) }
        else { cell.selectedRange = NSRange(location: cell.textStorage.length, length: 0) }
        // An empty field forgets how its text should look.
        if cell.textStorage.length == 0 { cell.typingAttributes = sheet.look(row, col) }
        reveal()
    }

    /// What the workspace says goes into the field.
    private func fill(_ place: Place, _ sheet: TableSheet) {
        cell.attributedText = sheet.words(place.row, place.col)
        cell.typingAttributes = sheet.look(place.row, place.col)
        cell.accessibilityLabel = "Row \(place.row + 1), column \(place.col + 1)"
        sent = cell.said
        sheet.write(TableSheet.Draft(row: place.row, col: place.col, words: cell.attributedText))
    }

    private func fit(_ place: Place, _ sheet: TableSheet) {
        cell.backgroundColor = sheet.ground(place.row, place.col)
        cell.layer.borderColor = UIColor(Palette.accent).resolvedColor(with: field.traitCollection).cgColor
        let frame = sheet.frame(place.row, place.col)
        if cell.frame != frame { UIView.performWithoutAnimation { cell.frame = frame } }
    }

    /// The field leaves its cell. Nothing typed may be lost with it.
    private func finish() {
        guard let old = at else { return }
        say()
        at = nil
        doc.tables[old.id]?.write(nil)
        refresh(old.id)
    }

    private func say() {
        guard let at, cell.said != sent else { return }
        sent = cell.said
        send?(Self.about(at, ["op": "cell", "text": sent]))
    }

    private static func spot(_ sheet: TableSheet, _ row: Int, _ col: Int) -> Place {
        Place(id: sheet.id, row: row, col: col, rid: sheet.rows.indices.contains(row) ? sheet.rows[row].id : nil, cols: sheet.cols, count: sheet.rows.count)
    }

    /// Says which cell was meant when the hand was there, not which one stands in its place by now.
    private static func about(_ place: Place, _ more: [String: Any]) -> [String: Any] {
        var made: [String: Any] = ["id": place.id, "row": place.row, "col": place.col, "cols": place.cols]
        if let rid = place.rid { made["rid"] = rid }
        return made.merging(more) { $1 }
    }

    func textViewDidChange(_ view: UITextView) {
        guard let at, let sheet = doc.tables[at.id] else { return }
        // While a word is being composed it belongs to the keyboard alone.
        if cell.markedTextRange == nil { say() }
        sheet.write(TableSheet.Draft(row: at.row, col: at.col, words: cell.attributedText))
        refresh(at.id)
        reveal()
    }

    func textViewDidEndEditing(_ view: UITextView) {
        guard !moving else { return }
        finish()
        // Taken away while it still gives up the keyboard, iOS would hand that to the page around it.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.at == nil, !self.cell.isFirstResponder else { return }
            self.cell.removeFromSuperview()
        }
    }

    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        guard text == "\n" else { return true }
        use("down")
        return false
    }

    /// Keeps the cell above the keyboard and between the edges of the screen.
    func reveal() {
        guard let at, let sheet = doc.tables[at.id], let view = views[at.id], view.superview === field else { return }
        let frame = sheet.frame(at.row, at.col)
        if view.isScrollEnabled { view.scrollRectToVisible(CGRect(x: frame.minX - 8, y: 0, width: frame.width + 16, height: 1), animated: false) }
        // Of a cell higher than the screen, the line that is being written.
        var line = CGRect(x: 0, y: 0, width: 1, height: frame.height)
        if frame.height > 160, let end = cell.selectedTextRange?.end { line = cell.caretRect(for: end) }
        guard line.minY.isFinite, line.height.isFinite else { return }
        field.scrollRectToVisible(CGRect(x: 0, y: view.frame.minY + frame.minY + line.minY - 12, width: 1, height: line.height + 24), animated: false)
    }

    // MARK: Commands

    private func use(_ tool: String) {
        guard let at, let sheet = doc.tables[at.id] else { return }
        let last = sheet.rows.count - 1
        switch tool {
        case "next":
            if at.col < sheet.cols - 1 { begin(at.id, at.row, at.col + 1) } else if at.row < last { begin(at.id, at.row + 1, 0) } else { var first = at; first.col = 0; run("row", first) }
        case "previous":
            if at.col > 0 { begin(at.id, at.row, at.col - 1) } else if at.row > 0 { begin(at.id, at.row - 1, sheet.cols - 1) } else { Haptics.shared.play(.warning) }
        case "down":
            if at.row < last { begin(at.id, at.row + 1, at.col) } else { leave() }
        case "row", "column": run(tool, at)
        case "undo":
            say()
            send?(["op": "undo"])
        case "close":
            cell.resignFirstResponder()
            field.endEditing(true)
        default: break
        }
    }

    /// Below the last row the text goes on.
    private func leave() {
        guard let place = at else { return }
        if let spot = spots[place.id] { field.selectedRange = NSRange(location: min(spot + 2, field.textStorage.length), length: 0) }
        // Before the field of the page takes over: it sends what it has first.
        say()
        field.becomeFirstResponder()
        send?(Self.about(place, ["op": "table", "do": "leave"]))
    }

    private func run(_ what: String, _ place: Place, _ more: [String: Any] = [:]) {
        let writes = at?.id == place.id
        if writes { say() }
        if what == "delete" { cell.resignFirstResponder() }
        var edit = Self.about(place, more.merging(["op": "table", "do": what]) { $1 })
        if writes, what != "delete" { edit["write"] = true }
        send?(edit)
    }

    private func links(_ id: String, _ row: Int, _ col: Int) -> [(title: String, link: String)] {
        var found: [(title: String, link: String)] = []
        for run in doc.tables[id]?.runs(row, col) ?? [] { if let link = run.link { found.append((title: run.t, link: link)) } }
        return found
    }

    /// A small field of that colour. Its edge has the ink of the same colour, or the pale ones look alike on a white menu.
    private func swatch(_ ground: UIColor, _ edge: UIColor) -> UIImage {
        let look = field.traitCollection
        return UIGraphicsImageRenderer(size: CGSize(width: 20, height: 20)).image { _ in
            let shape = UIBezierPath(roundedRect: CGRect(x: 0.5, y: 0.5, width: 19, height: 19), cornerRadius: 5)
            ground.resolvedColor(with: look).setFill()
            shape.fill()
            edge.resolvedColor(with: look).withAlphaComponent(0.55).setStroke()
            shape.stroke()
        }.withRenderingMode(.alwaysOriginal)
    }

    /// The colours that can lie behind a cell, its row or its column. `now` has the check.
    private func grounds(_ now: String?, _ place: Place, _ whole: String? = nil) -> [UIAction] {
        let names: [String?] = [nil] + BlockStyle.colors.map { $0 }
        let held = now == "default" ? nil : now
        return names.map { name in
            let color = name.map { $0 + "Background" }
            return UIAction(title: name?.capitalized ?? "Default", image: swatch(name.flatMap { Palette.grounds[$0] } ?? Palette.paperColor, name.flatMap { Palette.inks[$0] } ?? .separator), state: whole == nil && color == held ? .on : .off) { [weak self] _ in
                Haptics.shared.play(.selection)
                var more: [String: Any] = [:]
                if let color { more["color"] = color }
                if let whole { more["whole"] = whole }
                self?.run("color", place, more)
            }
        }
    }

    private func options(_ id: String, _ row: Int, _ col: Int) -> UIMenu? {
        guard let sheet = doc.tables[id], sheet.rows.indices.contains(row) else { return nil }
        var read = links(id, row, col).map { hit in UIAction(title: "Open “\(hit.title)”", image: Sign.image("link")) { [weak self] _ in self?.open?(hit.link) } }
        let words = sheet.plain(row, col)
        if !words.isEmpty { read.append(UIAction(title: "Copy", image: Sign.image("doc.on.doc")) { _ in UIPasteboard.general.string = words }) }
        guard field.isEditable else { return read.isEmpty ? nil : UIMenu(children: read) }
        let place = Self.spot(sheet, row, col)
        let act = { [weak self] (title: String, symbol: String?, what: String, look: UIMenuElement.Attributes, on: Bool) -> UIAction in
            UIAction(title: title, image: symbol.flatMap { Sign.image($0) }, attributes: look, state: on ? .on : .off) { [weak self] _ in
                Haptics.shared.play(look.contains(.destructive) ? .medium : .soft)
                self?.run(what, place)
            }
        }
        let add = [act("Add row below", "table.row.below", "row", [], false), act("Add column to the right", "table.column.right", "column", [], false)]
        let heads = [act("Header row", nil, "headerRow", [], sheet.headerRow), act("Header column", nil, "headerColumn", [], sheet.headerColumn)]
        let fewRows: UIMenuElement.Attributes = sheet.rows.count > 1 ? .destructive : [.destructive, .disabled]
        let fewCols: UIMenuElement.Attributes = sheet.cols > 1 ? .destructive : [.destructive, .disabled]
        let remove = [act("Delete row", "trash", "deleteRow", fewRows, false), act("Delete column", "trash", "deleteColumn", fewCols, false), act("Delete table", "trash", "delete", .destructive, false)]
        let paint = UIMenu(title: "Color", image: Sign.image("paintpalette"), children: [
            // First, or they would lie below nine colours.
            UIMenu(options: .displayInline, children: [UIMenu(title: "Whole row", children: grounds(nil, place, "row")), UIMenu(title: "Whole column", children: grounds(nil, place, "column"))]),
            UIMenu(options: .displayInline, children: grounds(sheet.color(row, col), place))
        ])
        let groups: [[UIMenuElement]] = [read, add, [paint], heads, remove]
        return UIMenu(children: groups.filter { !$0.isEmpty }.map { UIMenu(options: .displayInline, children: $0) })
    }
}
