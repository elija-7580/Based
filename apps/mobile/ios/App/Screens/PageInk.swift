// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

extension NSAttributedString.Key {
    /// The block a character belongs to. Its layout draws bullets, boxes and grounds from it.
    static let block = NSAttributedString.Key("based.block")
    /// What a stretch of text looks like. Together with the block it says everything about font and colour.
    static let run = NSAttributedString.Key("based.run")
}

/// What one line of the page needs besides its words. Compared by value: a line is drawn anew only if something differs.
final class BlockStyle: NSObject {
    struct Look: Equatable {
        var id = "", kind = "text", depth = 0, mark: String?, on = false, folds = false, color: String?
        /// The ground this line shares with its neighbours, and whether it is the first or the last one on it.
        var boxed = false, boxColor: String?, boxDepth = 0, top = false, bottom = false
        var thing: PageLine.Thing?
    }
    let look: Look
    init(_ look: Look) { self.look = look }
    override func isEqual(_ object: Any?) -> Bool { (object as? BlockStyle)?.look == look }
    override var hash: Int { look.id.hashValue }

    /// The room for bullet, number, circle or chevron.
    private(set) lazy var lead: CGFloat = {
        switch look.kind {
        case "bullet": max(24, ceil(((look.mark ?? "") as NSString).size(withAttributes: [.font: PageInkFonts.body(digits: false)]).width) + 13)
        case "toggle": 14 * PageInkFonts.growth + 10
        // "100." needs more room than "1.", and all of them more with large text.
        case "number": max(24, ceil(((look.mark ?? "") as NSString).size(withAttributes: [.font: PageInkFonts.body(digits: true)]).width) + 6)
        case "todo": 22 * PageInkFonts.growth + 10
        case "callout": max(32, ceil(((look.mark ?? "") as NSString).size(withAttributes: [.font: PageInkFonts.body(digits: false)]).width) + 8)
        case "quote": 16
        default: look.folds ? 14 * PageInkFonts.growth + 14 : 0
        }
    }()
    static let step: CGFloat = 24, pad: CGFloat = 14
    /// Where the words begin.
    var indent: CGFloat { CGFloat(look.depth) * Self.step + lead + (look.boxed ? Self.pad : 0) }

    var space: (before: CGFloat, after: CGFloat) {
        let own: (CGFloat, CGFloat) = switch look.kind {
        case "h1": (18, 4)
        case "h2": (14, 3)
        case "h3", "h4": (10, 2)
        case "bullet", "number", "toggle": (2, 3)
        case "todo": (4, 5)
        case "thing": (4, 4)
        default: (3, 4)
        }
        return (look.top ? Self.pad + 5 : own.0, look.bottom ? Self.pad + 5 : own.1)
    }

    static let colors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]
    /// Text and ground of a colour name: "red" or "redBackground".
    static func ink(_ color: String?) -> UIColor? { color.flatMap { $0.hasSuffix("Background") ? nil : Palette.inks[$0] } }
    static func ground(_ color: String?) -> UIColor? { color.flatMap { $0.hasSuffix("Background") ? Palette.grounds[String($0.dropLast(10))] : nil } }
}

/// How a stretch of text looks. Kept as one word in the text ("bi|red|link|atom"), so two stretches compare quickly.
struct RunStyle: Equatable {
    var marks = "", color = "", link = "", atom = false
    init(marks: String = "") { self.marks = marks }
    init(_ run: PageLine.Run) { marks = run.m ?? ""; color = run.color ?? ""; link = run.link ?? ""; atom = run.atom == true }
    init(word: String) {
        let parts = word.split(separator: "|", maxSplits: 3, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 4 else { return }
        marks = parts[0]; color = parts[1]; atom = parts[2] == "1"; link = parts[3]
    }
    var word: String { "\(marks)|\(color)|\(atom ? "1" : "")|\(link)" }
}

/// Fonts, colours and spacing of a page.
@MainActor
enum PageInk {
    private static func scaled(_ size: CGFloat, _ weight: UIFont.Weight, _ style: UIFont.TextStyle) -> UIFont {
        UIFontMetrics(forTextStyle: style).scaledFont(for: .systemFont(ofSize: size, weight: weight))
    }

    static func font(_ kind: String, _ marks: String = "") -> UIFont {
        let base: UIFont = switch kind {
        case "h1": scaled(28, .bold, .title1)
        case "h2": scaled(22, .bold, .title2)
        case "h3": scaled(19, .semibold, .title3)
        case "h4": scaled(17, .semibold, .headline)
        case "code": UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 14, weight: .regular))
        default: .preferredFont(forTextStyle: .body)
        }
        let bold = marks.contains("b"), italic = marks.contains("i"), code = marks.contains("c")
        guard bold || italic || code else { return base }
        var made = code ? UIFont.monospacedSystemFont(ofSize: base.pointSize * 0.88, weight: bold ? .semibold : .regular) : base
        var traits = made.fontDescriptor.symbolicTraits
        if bold { traits.insert(.traitBold) }
        if italic { traits.insert(.traitItalic) }
        if let look = made.fontDescriptor.withSymbolicTraits(traits) { made = UIFont(descriptor: look, size: made.pointSize) }
        return made
    }

    static func attributes(_ block: BlockStyle, _ run: RunStyle) -> [NSAttributedString.Key: Any] {
        let look = block.look
        let done = look.kind == "todo" && look.on
        let shape = NSMutableParagraphStyle()
        shape.firstLineHeadIndent = block.indent
        shape.headIndent = block.indent
        shape.tailIndent = look.boxed ? -BlockStyle.pad : 0
        shape.lineSpacing = look.kind == "code" ? 2 : 3
        shape.paragraphSpacingBefore = block.space.before
        shape.paragraphSpacing = block.space.after
        let ink: UIColor = done ? Palette.quietColor : BlockStyle.ink(run.color) ?? BlockStyle.ink(look.color) ?? BlockStyle.ink(look.boxColor) ?? .label
        var made: [NSAttributedString.Key: Any] = [.block: block, .run: run.word, .paragraphStyle: shape, .font: font(look.kind, run.marks), .foregroundColor: ink]
        if done || run.marks.contains("s") { made[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if run.marks.contains("u") { made[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if !run.link.isEmpty {
            made[.underlineStyle] = NSUnderlineStyle.single.rawValue
            made[.underlineColor] = UIColor.tertiaryLabel
        }
        if let ground = BlockStyle.ground(run.color) { made[.backgroundColor] = ground } else if run.marks.contains("c") { made[.backgroundColor] = Palette.wellColor }
        return made
    }

    /// Text at the end of the page, where no block is yet.
    static var plain: [NSAttributedString.Key: Any] { attributes(BlockStyle(.init()), RunStyle()) }

    /// How deep the first line on the ground of this one lies.
    static func depth(_ lines: [PageLine], _ at: Int) -> Int {
        var first = at
        while first > 0, lines[first - 1].box == lines[at].box { first -= 1 }
        return lines[first].depth
    }

    static func block(_ lines: [PageLine], _ at: Int, _ depth: Int) -> BlockStyle {
        let line = lines[at]
        var look = BlockStyle.Look()
        look.id = line.id
        look.kind = line.kind
        look.mark = line.mark
        look.on = line.on == true
        look.folds = line.folds == true
        look.color = line.color
        look.thing = line.thing
        look.depth = line.depth
        if let box = line.box {
            look.boxed = true
            look.boxColor = line.boxColor
            look.top = at == 0 || lines[at - 1].box != box
            look.bottom = at == lines.count - 1 || lines[at + 1].box != box
            look.boxDepth = depth
        }
        return BlockStyle(look)
    }

    /// One line with its break, as it should stand in the text view. `depth`: that of its ground.
    static func line(_ lines: [PageLine], _ at: Int, _ depth: Int) -> NSAttributedString {
        let line = lines[at], block = block(lines, at, depth)
        let made = NSMutableAttributedString()
        if let thing = line.thing {
            var look = attributes(block, RunStyle())
            let card = BlockAttachment(thing: thing, indent: block.indent, side: block.look.boxed ? BlockStyle.pad : 0)
            // A card speaks for itself.
            if thing.card == nil { card.accessibilityLabel = [thing.title, thing.detail == thing.title ? nil : thing.detail].compactMap { $0 }.joined(separator: ", ") }
            look[.attachment] = card
            made.append(NSAttributedString(string: "\u{FFFC}", attributes: look))
        }
        for run in line.runs ?? [] { made.append(NSAttributedString(string: run.t, attributes: attributes(block, RunStyle(run)))) }
        made.append(NSAttributedString(string: "\n", attributes: attributes(block, RunStyle())))
        return made
    }
}

/// Keeps the room for a block without words. BlockFragment draws it.
final class BlockAttachment: NSTextAttachment {
    let thing: PageLine.Thing
    private let indent: CGFloat
    /// Room to the right that a card leaves free.
    private let side: CGFloat

    init(thing: PageLine.Thing, indent: CGFloat, side: CGFloat = 0) {
        self.thing = thing
        self.indent = indent
        self.side = side
        super.init(data: nil, ofType: nil)
    }

    required init?(coder: NSCoder) { nil }

    static func line(_ style: UIFont.TextStyle) -> CGFloat { ceil(UIFont.preferredFont(forTextStyle: style).lineHeight) }
    /// Room for the caption of a picture, and for a link: its name and its place below each other. They grow with the text.
    static var caption: CGFloat { max(26, line(.footnote) + 10) }
    static var rows: (name: CGFloat, place: CGFloat) { (max(22, line(.subheadline)), max(22, line(.footnote))) }
    static var link: CGFloat { max(64, rows.name + rows.place + 20) }

    /// Size of a picture in a column of this width. Small ones stay small, as in the browser.
    static func size(of image: UIImage?, in width: CGFloat) -> CGSize {
        guard let image, image.size.width > 0, image.size.height > 0 else { return CGSize(width: width, height: min(180, width * 0.56)) }
        let by = min(1, width / image.size.width, 520 / image.size.height)
        return CGSize(width: image.size.width * by, height: image.size.height * by)
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: any NSTextLocation, textContainer: NSTextContainer?,
                                   proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let width = max(40, (textContainer?.size.width ?? proposedLineFragment.width) - indent)
        if thing.card != nil { return CGRect(x: 0, y: 0, width: width - side - 1, height: ThingRoom.height(thing, max(40, width - side))) }
        let height: CGFloat
        if thing.divider == true { height = 20 }
        else if thing.table == true {
            let style = attributes[.block] as? BlockStyle, whole = textContainer?.size.width ?? proposedLineFragment.width
            height = MainActor.assumeIsolated { TableSheet.height(style, in: whole) }
        }
        else if let source = thing.image {
            height = Self.size(of: MainActor.assumeIsolated { PagePictures.shared.held(source) }, in: width).height + (thing.detail == nil ? 0 : Self.caption)
        }
        else if thing.lead != nil, thing.detail == nil { height = max(40, Self.line(.body) + 16) }
        else { height = Self.link }
        // One point less than the column, so the break behind it stays on this line.
        return CGRect(x: 0, y: 0, width: width - 1, height: height)
    }

    override func image(for bounds: CGRect, attributes: [NSAttributedString.Key: Any], location: any NSTextLocation, textContainer: NSTextContainer?) -> UIImage? { UIImage() }
}

/// Draws a line of the page with what stands around its words.
final class BlockFragment: NSTextLayoutFragment {
    var style = BlockStyle(.init())

    private var width: CGFloat { textLayoutManager?.textContainer?.size.width ?? layoutFragmentFrame.width }
    /// The lines with words. Behind the last break of a page TextKit adds an empty one, which belongs to no block.
    private var filled: [NSTextLineFragment] { textLineFragments.filter { $0.characterRange.length > 0 } }

    override var renderingSurfaceBounds: CGRect {
        let frame = layoutFragmentFrame
        return super.renderingSurfaceBounds.union(CGRect(x: -frame.minX - 12, y: -24, width: width + 24, height: frame.height + 48))
    }

    /// From the top of the first to the bottom of the last line, in the fragment.
    var words: (top: CGFloat, bottom: CGFloat) {
        let lines = filled
        return (lines.first?.typographicBounds.minY ?? 0, lines.last?.typographicBounds.maxY ?? layoutFragmentFrame.height)
    }

    override func draw(at point: CGPoint, in context: CGContext) {
        UIGraphicsPushContext(context)
        // From here on x counts from the margin of the page.
        let left = point.x - layoutFragmentFrame.minX
        ground(left, point.y)
        super.draw(at: point, in: context)
        if let thing = style.look.thing { if thing.card == nil { draw(thing, left + style.indent, point.y) } } else { mark(left, point.y) }
        UIGraphicsPopContext()
    }

    private func ground(_ left: CGFloat, _ y: CGFloat) {
        let look = style.look, (top, bottom) = words, space = style.space
        if look.boxed {
            let x = left + CGFloat(look.boxDepth) * BlockStyle.step
            let from = y + top - (look.top ? BlockStyle.pad : space.before), to = y + bottom + (look.bottom ? BlockStyle.pad : space.after + 1)
            var corners: UIRectCorner = []
            if look.top { corners.formUnion([.topLeft, .topRight]) }
            if look.bottom { corners.formUnion([.bottomLeft, .bottomRight]) }
            (BlockStyle.ground(look.boxColor) ?? Palette.wellColor).setFill()
            UIBezierPath(roundedRect: CGRect(x: x, y: from, width: left + width - x, height: to - from), byRoundingCorners: corners, cornerRadii: CGSize(width: 14, height: 14)).fill()
        }
        if let color = BlockStyle.ground(look.color) {
            color.setFill()
            let x = left + CGFloat(look.depth) * BlockStyle.step + (look.boxed ? BlockStyle.pad : 0) - 6
            UIBezierPath(roundedRect: CGRect(x: x, y: y + top - 3, width: left + width + 6 - x, height: bottom - top + 6), cornerRadius: 8).fill()
        }
    }

    private func mark(_ left: CGFloat, _ y: CGFloat) {
        let look = style.look
        guard style.lead > 0, let first = textLineFragments.first else { return }
        let line = first.typographicBounds, x = left + style.indent - style.lead
        let middle = y + line.minY + first.glyphOrigin.y - PageInkFonts.height(look.kind) / 2
        switch look.kind {
        case "quote":
            UIColor.label.setFill()
            UIBezierPath(roundedRect: CGRect(x: x, y: y + words.top, width: 3, height: words.bottom - words.top), cornerRadius: 1.5).fill()
        case "todo":
            symbol(look.on ? "checkmark.circle.fill" : "circle", 20, .regular, Palette.quietColor, CGPoint(x: x + 11 * PageInkFonts.growth, y: middle))
        case "toggle":
            symbol(look.on ? "chevron.down" : "chevron.right", 13, .semibold, Palette.quietColor, CGPoint(x: x + 9 * PageInkFonts.growth, y: middle))
        case "bullet", "number", "callout":
            guard let mark = look.mark else { return }
            let font = PageInkFonts.body(digits: look.kind == "number")
            let color = BlockStyle.ink(look.color) ?? UIColor.label
            NSAttributedString(string: mark, attributes: [.font: font, .foregroundColor: color])
                .draw(at: CGPoint(x: x + (look.kind == "bullet" ? 5 : 0), y: y + line.minY + first.glyphOrigin.y - font.ascender))
        default:
            if look.folds { symbol(look.on ? "chevron.down" : "chevron.right", 14, .semibold, Palette.quietColor, CGPoint(x: x + 9 * PageInkFonts.growth, y: middle)) }
        }
    }

    private func symbol(_ name: String, _ size: CGFloat, _ weight: UIImage.SymbolWeight, _ color: UIColor, _ center: CGPoint) {
        let shape = UIImage.SymbolConfiguration(font: UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: size), maximumPointSize: size * SignGrowth.most), scale: .medium)
            .applying(UIImage.SymbolConfiguration(weight: weight))
        guard let image = UIImage(systemName: name, withConfiguration: shape)?.withTintColor(color, renderingMode: .alwaysOriginal) else { return }
        image.draw(at: CGPoint(x: center.x - image.size.width / 2, y: center.y - image.size.height / 2))
    }

    // MARK: Blocks without words

    private func draw(_ thing: PageLine.Thing, _ x: CGFloat, _ y: CGFloat) {
        // PageTableView lies over the room of a table.
        if thing.table == true { return }
        let (top, bottom) = words
        let area = CGRect(x: x, y: y + top, width: width - style.indent - (style.look.boxed ? BlockStyle.pad : 0), height: bottom - top)
        if thing.divider == true {
            UIColor.separator.setFill()
            UIRectFill(CGRect(x: area.minX, y: area.midY - 0.5, width: area.width, height: 1))
        } else if let source = thing.image { picture(source, thing.detail, area) } else if thing.detail == nil {
            if let lead = thing.lead { sign(lead, CGPoint(x: area.minX + 12, y: area.midY)) }
            write(thing.title, .preferredFont(forTextStyle: .body).weight(.medium), .label, CGRect(x: area.minX + 32, y: area.minY, width: area.width - 32, height: area.height), underlined: true)
        } else {
            let height = BlockAttachment.link, rows = BlockAttachment.rows
            let card = UIBezierPath(roundedRect: CGRect(x: area.minX + 0.5, y: area.minY + 0.5, width: area.width - 1, height: height - 1), cornerRadius: 12)
            Palette.wellColor.setFill()
            card.fill()
            if let lead = thing.lead { sign(lead, CGPoint(x: area.minX + 24, y: area.minY + height / 2)) }
            let room = CGRect(x: area.minX + 48, y: area.minY + (height - rows.name - rows.place) / 2, width: area.width - 60, height: rows.name)
            write(thing.title, .preferredFont(forTextStyle: .subheadline).weight(.semibold), .label, room)
            write(thing.detail ?? "", .preferredFont(forTextStyle: .footnote), Palette.quietColor, CGRect(x: room.minX, y: room.maxY, width: room.width, height: rows.place))
        }
    }

    private func picture(_ source: String, _ caption: String?, _ area: CGRect) {
        let image = MainActor.assumeIsolated { PagePictures.shared.held(source) }
        let place = CGRect(origin: area.origin, size: BlockAttachment.size(of: image, in: width - style.indent))
        let edge = UIBezierPath(roundedRect: place, cornerRadius: 12)
        if let image {
            let context = UIGraphicsGetCurrentContext()
            context?.saveGState()
            edge.addClip()
            image.draw(in: place)
            context?.restoreGState()
        } else {
            Palette.wellColor.setFill()
            edge.fill()
            symbol("photo", 24, .regular, Palette.quietColor, CGPoint(x: place.midX, y: place.midY))
        }
        if let caption { write(caption, .preferredFont(forTextStyle: .footnote), Palette.quietColor, CGRect(x: area.minX, y: place.maxY + 4, width: area.width, height: max(20, BlockAttachment.line(.footnote)))) }
    }

    private func sign(_ lead: RowModel.Lead, _ center: CGPoint) {
        if let name = lead.symbol { symbol(name, 18, .regular, Palette.quietColor, center) } else if let emoji = lead.emoji {
            let text = NSAttributedString(string: emoji, attributes: [.font: UIFont.preferredFont(forTextStyle: .title3)]), size = text.size()
            text.draw(at: CGPoint(x: center.x - size.width / 2, y: center.y - size.height / 2))
        }
    }

    /// One line, cut at the end if it doesn't fit, in the middle of its room.
    private func write(_ text: String, _ font: UIFont, _ color: UIColor, _ room: CGRect, underlined: Bool = false) {
        let shape = NSMutableParagraphStyle()
        shape.lineBreakMode = .byTruncatingTail
        var look: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: shape]
        if underlined { look[.underlineStyle] = NSUnderlineStyle.single.rawValue; look[.underlineColor] = UIColor.tertiaryLabel }
        NSAttributedString(string: text, attributes: look).draw(with: CGRect(x: room.minX, y: room.midY - font.lineHeight / 2, width: room.width, height: font.lineHeight), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
    }
}

/// Fonts for what is drawn beside the text. TextKit draws on the main thread, but doesn't say so to the compiler.
enum PageInkFonts {
    /// How much larger the signs beside the text are than at the usual size. Smaller text keeps their room.
    static var growth: CGFloat { min(max(1, UIFontMetrics(forTextStyle: .body).scaledValue(for: 100) / 100), SignGrowth.most) }
    static func height(_ kind: String) -> CGFloat { MainActor.assumeIsolated { PageInk.font(kind).capHeight } }
    static func body(digits: Bool) -> UIFont {
        let base = UIFont.preferredFont(forTextStyle: .body)
        return digits ? .monospacedDigitSystemFont(ofSize: base.pointSize, weight: .regular) : base
    }
}

extension UIFont {
    func weight(_ weight: UIFont.Weight) -> UIFont { UIFont(descriptor: fontDescriptor.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: weight]]), size: pointSize) }
}
