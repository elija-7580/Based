// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Observation
import SwiftUI
import UIKit

/// One line of what somebody writes in a mail (apps/web/src/mobile/mailText.ts). The workspace turns the lines into the
/// HTML that the browser writes too, and back.
struct MailLine: Decodable, Equatable {
    /// `m` holds letters out of "bius", `size` and `color` what the browser can set and this field only shows.
    struct Run: Decodable, Equatable { let t: String; let m: String?; let link: String?; let size: String?; let color: String? }
    let kind: String
    /// A new list or quote begins here, although the line above is of the same kind.
    let start: Bool?
    let runs: [Run]

    var plain: [String: Any] {
        var made: [String: Any] = ["kind": kind]
        if start == true { made["start"] = true }
        made["runs"] = runs.map { run -> [String: Any] in
            var one: [String: Any] = ["t": run.t]
            if let m = run.m { one["m"] = m }
            if let link = run.link { one["link"] = link }
            if let size = run.size { one["size"] = size }
            if let color = run.color { one["color"] = color }
            return one
        }
        return made
    }
}

/// The lines as the workspace holds them. A new `rev` means that it wrote them itself, then the field takes them over.
struct MailBody: Decodable, Equatable { let lines: [MailLine]; let rev: Int }

extension NSAttributedString.Key {
    /// What a stretch of a mail looks like, as one word. Together with the block it says everything about it.
    static let mail = NSAttributedString.Key("based.mail")
}

struct MailLook: Equatable {
    var marks = "", size = "", color = "", link = ""

    init() {}
    init(_ run: MailLine.Run) { marks = run.m ?? ""; size = run.size ?? ""; color = run.color ?? ""; link = run.link ?? "" }
    init(word: String) {
        let parts = word.split(separator: "|", maxSplits: 3, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 4 else { return }
        marks = parts[0]; size = parts[1]; color = parts[2]; link = parts[3]
    }

    var word: String { "\(marks)|\(size)|\(color)|\(link)" }

    mutating func set(_ mark: String, _ on: Bool) {
        let now = marks
        marks = ["b", "i", "u", "s"].filter { $0 == mark ? on : now.contains($0) }.joined()
    }

    func run(_ text: String) -> MailLine.Run {
        MailLine.Run(t: text, m: marks.isEmpty ? nil : marks, link: link.isEmpty ? nil : link, size: size.isEmpty ? nil : size, color: color.isEmpty ? nil : color)
    }
}

/// Fonts and spacing of a mail, taken from those of a page so both read alike.
@MainActor
enum MailInk {
    static func block(_ kind: String, _ start: Bool, _ number: Int) -> BlockStyle {
        var look = BlockStyle.Look()
        look.kind = kind
        look.id = start ? "start" : ""
        if kind == "bullet" { look.mark = "•" } else if kind == "number" { look.mark = "\(max(1, number))." }
        return BlockStyle(look)
    }

    static func attributes(_ block: BlockStyle, _ look: MailLook) -> [NSAttributedString.Key: Any] {
        var run = RunStyle(marks: look.marks)
        run.color = look.color
        run.link = look.link
        var made = PageInk.attributes(block, run)
        made[.mail] = look.word
        let by: CGFloat = switch look.size {
        case "2": 0.85
        case "4": 1.15
        case "6": 1.8
        default: 1
        }
        if by != 1, let font = made[.font] as? UIFont { made[.font] = font.withSize(font.pointSize * by) }
        return made
    }

    /// Every line with its break, the last one too: only so an empty line has something that says what it is.
    static func text(_ lines: [MailLine]) -> NSAttributedString {
        let made = NSMutableAttributedString()
        for line in lines {
            let style = block(line.kind, line.start == true, 1)
            for run in line.runs { made.append(NSAttributedString(string: MailPen.clean(run.t), attributes: attributes(style, MailLook(run)))) }
            made.append(NSAttributedString(string: "\n", attributes: attributes(style, MailLook())))
        }
        if made.length == 0 { made.append(NSAttributedString(string: "\n", attributes: attributes(block("text", false, 1), MailLook()))) }
        return made
    }
}

/// The text view of a mail. The clipboard brings words only; how they look is said here.
final class MailTextView: UITextView {
    weak var pen: MailPen?

    override func deleteBackward() {
        if selectedRange == NSRange(location: 0, length: 0) { pen?.backspaceAtStart() } else { super.deleteBackward() }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        switch action {
        case #selector(toggleBoldface(_:)), #selector(toggleItalics(_:)), #selector(toggleUnderline(_:)): return isEditable && selectedRange.length > 0
        case #selector(paste(_:)): return isEditable && UIPasteboard.general.hasStrings
        case #selector(pasteAndMatchStyle(_:)): return false
        default: return super.canPerformAction(action, withSender: sender)
        }
    }

    override func toggleBoldface(_ sender: Any?) { pen?.toggle("b") }
    override func toggleItalics(_ sender: Any?) { pen?.toggle("i") }
    override func toggleUnderline(_ sender: Any?) { pen?.toggle("u") }
    override func paste(_ sender: Any?) { if let text = UIPasteboard.general.string { pen?.insert(text) } }
}

/// Writes in a `MailField`. What stands in the text view is the truth while the hand writes; after every change its lines
/// go to the workspace. Bars and buttons read from here what the text at the caret is.
@MainActor @Observable
final class MailPen: NSObject, UITextViewDelegate, NSTextLayoutManagerDelegate {
    /// Letters out of "bius" that hold for the whole selection.
    private(set) var marks = ""
    /// The kind of all lines touched, or nothing if they differ.
    private(set) var kind = "text"
    private(set) var linked = false
    private(set) var writes = false
    private(set) var empty = true

    @ObservationIgnored private(set) var lines: [MailLine] = []
    /// What the lines are now. The answer is the `rev` of the workspace that they went into, or nothing if it did not take them.
    @ObservationIgnored var changed: (([MailLine], @escaping (Int?) -> Void) -> Void)?
    /// The line up to the caret, whenever an "@" stands in it. The workspace knows whether that is a question.
    @ObservationIgnored var asked: ((String) -> Void)?
    /// Makes an address out of what was typed, or nothing.
    @ObservationIgnored var address: ((String, @escaping (String?) -> Void) -> Void)?

    @ObservationIgnored private weak var view: MailTextView?
    @ObservationIgnored private var typing = MailLook()
    @ObservationIgnored private var place = NSRange(location: NSNotFound, length: 0)
    @ObservationIgnored private var applying = false
    /// Breaks just typed: the lines behind them go on with the list, they do not begin a new one.
    @ObservationIgnored private var broken: NSRange?
    @ObservationIgnored private(set) var question = ""
    /// Counts the texts put in from outside. What was asked about an earlier one no longer has a place here.
    @ObservationIgnored private var edition = 0
    /// Counts what changed in the text by hand.
    @ObservationIgnored private var changes = 0
    /// How often the lines went to the workspace, and how many of these it has answered.
    @ObservationIgnored private var sent = 0
    @ObservationIgnored private var heard = 0
    /// The workspace did not take the lines it was sent last.
    @ObservationIgnored private var due = false
    @ObservationIgnored private var tries = 0
    /// Whoever has to know first whether the workspace has everything.
    @ObservationIgnored private var asking: [(Bool) -> Void] = []
    /// Lines of the workspace that came while a word was being composed or an answer was still missing.
    @ObservationIgnored private var waiting: MailBody?
    @ObservationIgnored private var size: DynamicTypeSize?
    /// Text and caret at one moment. What was asked about them may only be put in while they are still the same.
    struct Stand: Equatable { fileprivate let edition: Int; fileprivate let changes: Int; fileprivate let at: NSRange? }
    var stand: Stand { Stand(edition: edition, changes: changes, at: view?.selectedRange) }
    private struct Moment { let text: NSAttributedString; let at: NSRange }

    // MARK: View

    /// A list may make a field twice, to measure a row or to move it. The one that is written in counts.
    private func hold(_ writing: UITextView) {
        guard view !== writing, let writing = writing as? MailTextView else { return }
        view = writing
    }

    func make(_ label: String, _ identifier: String) -> MailTextView {
        let made = MailTextView(usingTextLayoutManager: true)
        made.pen = self
        made.textLayoutManager?.delegate = self
        made.delegate = self
        made.isScrollEnabled = false
        // What is offered in grey stands in the text already, but nobody has written it.
        made.inlinePredictionType = .no
        made.backgroundColor = .clear
        made.textContainerInset = .zero
        made.textContainer.lineFragmentPadding = 0
        made.adjustsFontForContentSizeCategory = false
        made.tintColor = UIColor(Palette.accent)
        made.accessibilityLabel = label
        made.accessibilityIdentifier = identifier
        made.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        if #available(iOS 18.0, *) { made.allowedWritingToolsResultOptions = .plainText }
        view = made
        load(lines)
        return made
    }

    func load(_ next: [MailLine]) {
        lines = next
        edition += 1
        heard = sent
        due = false
        tries = 0
        asking = []
        waiting = nil
        let nothing = Self.blank(next)
        if nothing != empty { empty = nothing }
        question = ""
        guard let view else { return }
        applying = true
        write { $0.setAttributedString(MailInk.text(next)) }
        tidy()
        view.undoManager?.removeAllActions()
        // Whoever opens a text that was begun goes on writing behind it (Astra F161).
        let whole = view.textStorage.string as NSString
        view.selectedRange = NSRange(location: whole.hasSuffix("\n") ? whole.length - 1 : whole.length, length: 0)
        applying = false
        settle(again: true)
        // As the field says it, so that leaving it untouched is no change.
        lines = read()
        view.invalidateIntrinsicContentSize()
    }

    /// The workspace has written the lines of this text anew. What the hand wrote is on its way there and counts more.
    func renew(_ next: [MailLine], rev: Int) {
        // Only the newest counts, also when it says again what stands here already.
        guard next != lines else { waiting = nil; return }
        guard sent == heard, !due, view?.markedTextRange == nil else { waiting = MailBody(lines: next, rev: rev); return }
        guard let view else { load(next); return }
        let caret = view.selectedRange.location, writing = view.isFirstResponder
        load(next)
        guard writing, view.textStorage.length > 0 else { return }
        let place = min(caret, view.textStorage.length - 1)
        view.selectedRange = NSRange(location: (view.textStorage.string as NSString).rangeOfComposedCharacterSequence(at: place).location, length: 0)
        settle(again: true)
    }

    /// Text sizes chosen in iOS count for what is already written.
    func fit(_ next: DynamicTypeSize) {
        defer { size = next }
        guard let size, size != next, let view else { return }
        let whole = NSRange(location: 0, length: view.textStorage.length)
        applying = true
        paint(whole)
        applying = false
        settle(again: true)
        view.invalidateIntrinsicContentSize()
    }

    func focus() { view?.becomeFirstResponder() }
    func blur() { view?.resignFirstResponder() }

    private static func blank(_ lines: [MailLine]) -> Bool { lines.isEmpty || lines.count == 1 && lines[0].runs.isEmpty && lines[0].kind == "text" }

    // MARK: Reading

    private func read() -> [MailLine] {
        guard let storage = view?.textStorage else { return lines }
        let text = storage.string as NSString
        var made: [MailLine] = [], at = 0
        while at < text.length {
            let line = text.paragraphRange(for: NSRange(location: at, length: 0))
            at = line.upperBound
            let ends = text.character(at: line.upperBound - 1) == 10
            let words = NSRange(location: line.location, length: line.length - (ends ? 1 : 0))
            var runs: [MailLine.Run] = []
            storage.enumerateAttribute(.mail, in: words) { word, part, _ in
                runs.append(MailLook(word: word as? String ?? "").run(text.substring(with: part)))
            }
            let block = storage.attribute(.block, at: line.location, effectiveRange: nil) as? BlockStyle
            made.append(MailLine(kind: block?.look.kind ?? "text", start: block?.look.id == "start" ? true : nil, runs: runs))
        }
        return made
    }

    private func tell() {
        guard let view, view.markedTextRange == nil else { return }
        let now = read(), held = waiting
        guard now != lines || due else {
            waiting = nil
            if let held { renew(held.lines, rev: held.rev) }
            return
        }
        // What the hand wrote counts more. The same lines once again say nothing new: the answer decides which are newer.
        if now != lines { waiting = nil }
        lines = now
        let nothing = Self.blank(now)
        if nothing != empty { empty = nothing }
        guard let changed else { return }
        sent += 1
        due = false
        let mine = sent, text = edition
        changed(now) { [weak self] rev in self?.answered(mine, text, rev) }
    }

    private func answered(_ mine: Int, _ text: Int, _ rev: Int?) {
        guard text == edition else { return }
        heard = max(heard, mine)
        // Every message holds all lines, so only the last one counts, also when an older answer comes after it.
        guard mine == sent else { return }
        due = rev == nil
        // Whoever waits for this answer is told in any case. Taking other lines over forgets them.
        let done = asking
        asking = []
        var changed = false
        if let rev {
            tries = 0
            // A newer text of the workspace came before this answer. An older one has just been replaced by what the hand wrote.
            if let held = waiting { waiting = nil; if held.rev > rev { changed = held.lines != lines; renew(held.lines, rev: held.rev) } }
        } else if tries < 5 {
            tries += 1
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                guard let self, text == self.edition, self.due else { return }
                self.tell()
            }
        }
        // Other words stand here now than those that were to be sent.
        for each in done { each(rev != nil && !changed) }
    }

    /// Calls back once the workspace has answered to the last lines: `true` if it has them all.
    func settled(_ done: @escaping (Bool) -> Void) {
        tell()
        if sent == heard { done(!due) } else { asking.append(done) }
    }

    // MARK: Changing

    private func write(_ work: @escaping (NSTextStorage) -> Void) {
        guard let view else { return }
        let storage = view.textStorage
        let all = {
            storage.beginEditing()
            work(storage)
            storage.endEditing()
        }
        if let content = view.textLayoutManager?.textContentManager { content.performEditingTransaction(all) } else { all() }
    }

    /// Draws anew what the words themselves say. With a kind, the lines become that.
    private func paint(_ range: NSRange, kind: String? = nil, _ edit: ((inout MailLook) -> Void)? = nil) {
        guard let storage = view?.textStorage, range.length > 0 else { return }
        var parts: [(NSRange, [NSAttributedString.Key: Any])] = []
        storage.enumerateAttributes(in: range) { now, part, _ in
            var look = MailLook(word: now[.mail] as? String ?? "")
            edit?(&look)
            let old = now[.block] as? BlockStyle ?? MailInk.block("text", false, 1)
            parts.append((part, MailInk.attributes(kind.map { MailInk.block($0, false, 1) } ?? old, look)))
        }
        write { storage in for (part, look) in parts { storage.setAttributes(look, range: part) } }
    }

    /// Every line is of one kind and numbers count on from the line above. Whatever iOS itself put in (dictation, the
    /// keyboard, writing tools) gets the look it stands for, so nothing is seen that is not sent.
    private func tidy() {
        guard let view else { return }
        let storage = view.textStorage
        if storage.length == 0 || (storage.string as NSString).character(at: storage.length - 1) != 10 {
            write { $0.append(NSAttributedString(string: "\n", attributes: MailInk.attributes(MailInk.block("text", false, 1), MailLook()))) }
        }
        let text = storage.string as NSString
        var parts: [(NSRange, [NSAttributedString.Key: Any])] = [], at = 0, above = "", count = 0
        while at < text.length {
            let line = text.paragraphRange(for: NSRange(location: at, length: 0))
            at = line.upperBound
            let old = (storage.attribute(.block, at: line.location, effectiveRange: nil) as? BlockStyle)?.look
            let kind = old?.kind ?? "text"
            let goesOn = broken.map { line.location > $0.location && line.location <= $0.upperBound } ?? false
            let start = old?.id == "start" && kind == above && !goesOn
            count = kind == above && !start ? count + 1 : 1
            above = kind
            let block = MailInk.block(kind, start, count)
            let words = NSRange(location: line.location, length: line.length - 1), end = NSRange(location: line.upperBound - 1, length: 1)
            storage.enumerateAttributes(in: words) { now, part, _ in
                let known = now[.mail] as? String
                if known != nil, now[.block] as? BlockStyle == block { return }
                parts.append((part, MailInk.attributes(block, known.map { MailLook(word: $0) } ?? typing)))
            }
            // The break of a line has no look of its own.
            let last = storage.attributes(at: end.location, effectiveRange: nil)
            if last[.mail] as? String != MailLook().word || last[.block] as? BlockStyle != block { parts.append((end, MailInk.attributes(block, MailLook()))) }
        }
        guard !parts.isEmpty else { return }
        let was = view.selectedRange
        write { storage in for (part, look) in parts { storage.setAttributes(look, range: part) } }
        if view.selectedRange != was { view.selectedRange = was }
    }

    private var moment: Moment? { view.map { Moment(text: NSAttributedString(attributedString: $0.textStorage), at: $0.selectedRange) } }

    /// A change that iOS did not make itself, so it cannot take it back by itself either.
    private func change(select: NSRange? = nil, _ work: () -> Void) {
        guard let before = moment else { return }
        remember(before)
        apply(select ?? before.at, work)
    }

    private func remember(_ old: Moment) {
        view?.undoManager?.registerUndo(withTarget: self) { pen in
            MainActor.assumeIsolated {
                guard let now = pen.moment else { return }
                pen.remember(now)
                pen.apply(old.at) { pen.write { $0.setAttributedString(old.text) } }
            }
        }
    }

    private func apply(_ select: NSRange, _ work: () -> Void) {
        guard let view else { return }
        applying = true
        changes += 1
        work()
        tidy()
        let end = max(0, view.textStorage.length - 1), from = min(select.location, end)
        view.selectedRange = NSRange(location: from, length: min(select.length, end - from))
        applying = false
        settle(again: true)
        tell()
        view.invalidateIntrinsicContentSize()
        reveal()
    }

    /// Line breaks of every kind become the one that ends a line here; other signs nobody sees stay out.
    fileprivate static func clean(_ text: String) -> String {
        guard text.unicodeScalars.contains(where: { odd($0) }) else { return text }
        var made = text.replacingOccurrences(of: "\r\n", with: "\n")
        for sign in ["\r", "\u{2028}", "\u{2029}", "\u{85}", "\u{0B}", "\u{0C}"] { made = made.replacingOccurrences(of: sign, with: "\n") }
        made.unicodeScalars.removeAll { odd($0) }
        return made
    }

    private static func odd(_ sign: Unicode.Scalar) -> Bool {
        switch sign.value {
        case 9, 10: false
        case 0..<32, 0x85, 0x2028, 0x2029, 0xFFFC: true
        default: false
        }
    }

    private func replace(_ range: NSRange, _ text: String, _ look: MailLook) {
        guard let view else { return }
        let end = max(0, view.textStorage.length - 1), from = min(range.location, end), to = max(from, min(range.upperBound, end))
        let old = view.textStorage.length > 0 ? view.textStorage.attribute(.block, at: from, effectiveRange: nil) as? BlockStyle : nil
        let words = NSAttributedString(string: text, attributes: MailInk.attributes(old ?? MailInk.block("text", false, 1), look))
        broken = text.contains("\n") ? NSRange(location: from, length: words.length) : nil
        change(select: NSRange(location: from + words.length, length: 0)) {
            write { $0.replaceCharacters(in: NSRange(location: from, length: to - from), with: words) }
        }
        broken = nil
    }

    func insert(_ text: String) {
        guard let view, view.isEditable else { return }
        replace(view.selectedRange, Self.clean(text), typing)
    }

    /// Puts words in the place of the last ones before the caret, for what was chosen from a list. Only while the line up to
    /// the caret (`question`) is still the one that was asked about, in the same place: another line may read the same.
    func insert(_ text: String, over count: Int, of before: String, at asked: Stand) {
        guard let view, view.isEditable, view.markedTextRange == nil, asked == stand, before == question, count > 0, count <= (before as NSString).length else { return }
        var look = typing
        look.link = ""
        replace(NSRange(location: view.selectedRange.location - count, length: count), Self.clean(text), look)
    }

    func toggle(_ mark: String) {
        guard let view, view.isEditable else { return }
        Haptics.shared.play(.selection)
        let on = !marks.contains(mark), at = view.selectedRange
        if at.length == 0 {
            typing.set(mark, on)
            view.typingAttributes = MailInk.attributes(block(at: at.location), typing)
            marks = typing.marks
        } else { change { paint(at) { $0.set(mark, on) } } }
    }

    func turn(_ next: String) {
        guard let view, view.isEditable, view.textStorage.length > 0 else { return }
        Haptics.shared.play(.selection)
        turn(lines: view.selectedRange, into: kind == next ? "text" : next)
    }

    private func turn(lines at: NSRange, into next: String) {
        guard let view else { return }
        let text = view.textStorage.string as NSString, end = max(0, text.length - 1), from = min(at.location, end)
        let whole = text.paragraphRange(for: NSRange(location: from, length: max(0, min(at.upperBound, end) - from)))
        change { paint(whole, kind: next) }
    }

    func backspaceAtStart() {
        if view?.isEditable == true, block(at: 0).look.kind != "text" { turn(lines: NSRange(location: 0, length: 0), into: "text") }
    }

    private func block(at place: Int) -> BlockStyle {
        guard let storage = view?.textStorage, storage.length > 0 else { return MailInk.block("text", false, 1) }
        let line = (storage.string as NSString).paragraphRange(for: NSRange(location: min(place, storage.length - 1), length: 0))
        return storage.attribute(.block, at: line.location, effectiveRange: nil) as? BlockStyle ?? MailInk.block("text", false, 1)
    }

    // MARK: Link

    private func link(at place: Int) -> String {
        guard let storage = view?.textStorage, place >= 0, place < storage.length else { return "" }
        return MailLook(word: storage.attribute(.mail, at: place, effectiveRange: nil) as? String ?? "").link
    }

    /// With words chosen they become the link, in a link that one is changed, otherwise the address itself is written.
    func link() {
        guard let view, view.isEditable, let host = Self.controller(of: view) else { return }
        var at = view.selectedRange
        var old = link(at: at.length > 0 ? at.location : at.location - 1)
        if old.isEmpty, at.length == 0 { old = link(at: at.location) }
        if at.length == 0, !old.isEmpty {
            var from = at.location, to = at.location
            while from > 0, link(at: from - 1) == old { from -= 1 }
            while link(at: to) == old { to += 1 }
            at = NSRange(location: from, length: to - from)
        }
        link(at, old, (view.textStorage.string as NSString).substring(with: at), edition, over: host)
    }

    /// `at` said `words` when the question came up. `typed`: what was written into it before the text size changed.
    private func link(_ at: NSRange, _ old: String, _ words: String, _ text: Int, typed: String? = nil, over host: UIViewController) {
        let ask = UIAlertController(title: "Link", message: nil, preferredStyle: .alert)
        ask.addTextField { input in
            input.placeholder = "https://… or name@example.com"
            input.text = typed ?? old
            input.keyboardType = .URL
            input.autocapitalizationType = .none
            input.autocorrectionType = .no
            input.clearButtonMode = .whileEditing
            input.accessibilityIdentifier = "mail-link"
        }
        ask.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.focus() })
        if !old.isEmpty { ask.addAction(UIAlertAction(title: "Remove link", style: .destructive) { [weak self] _ in
            guard let self, text == self.edition else { return }
            self.connect(at, words, "", "", of: self.stand)
        }) }
        ask.addAction(UIAlertAction(title: "Done", style: .default) { [weak self, weak ask] _ in
            let typed = (ask?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard let self, text == self.edition else { return }
            // Opening the question ended a word still being composed, so the place of the caret and the text count from here.
            let spot = at.length > 0 ? at : self.view?.selectedRange ?? at, stand = self.stand
            if typed.isEmpty { if old.isEmpty { self.focus() } else { self.connect(spot, words, "", "", of: stand) }; return }
            self.address?(typed) { [weak self] href in
                if let href { self?.connect(spot, words, href, typed, of: stand) } else { self?.refuse() }
            }
        })
        ask.returns(with: view?.window) { [weak self, weak host] typed in
            guard let self, let host, self.view?.window != nil, host.presentedViewController == nil, text == self.edition else { return }
            self.link(at, old, words, text, typed: typed, over: host)
        }
        host.present(ask, animated: true)
    }

    /// Only where the words still stand: text and caret may have changed in the meantime. Then the keyboard stays where it is, too.
    private func connect(_ at: NSRange, _ words: String, _ href: String, _ typed: String, of asked: Stand) {
        guard asked == stand, let view, view.markedTextRange == nil, at.upperBound <= view.textStorage.length, (view.textStorage.string as NSString).substring(with: at) == words else { Haptics.shared.play(.error); return }
        focus()
        if at.length == 0 {
            var look = typing
            look.link = href
            replace(at, typed, look)
        } else { change(select: at) { paint(at) { $0.link = href } } }
    }

    private func refuse() {
        Haptics.shared.play(.error)
        guard let view, let host = Self.controller(of: view) else { return }
        let note = UIAlertController(title: "Use a web address or an email address.", message: nil, preferredStyle: .alert)
        note.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.focus() })
        host.present(note, animated: true)
    }

    private static func controller(of view: UIView) -> UIViewController? {
        var next: UIResponder? = view
        while let now = next, !(now is UIViewController) { next = now.next }
        return next as? UIViewController
    }

    // MARK: Caret

    /// What is typed next looks like the text before it, but never makes a link longer.
    private func settle(again: Bool = false) {
        guard let view, view.textStorage.length > 0 else { return }
        let at = view.selectedRange
        guard again || at != place else { return }
        place = at
        let storage = view.textStorage, text = storage.string as NSString
        let line = text.paragraphRange(for: NSRange(location: min(at.location, text.length - 1), length: 0))
        if broken == nil {
            let near = at.length > 0 || at.location == line.location ? at.location : at.location - 1
            if near < storage.length, let word = storage.attribute(.mail, at: near, effectiveRange: nil) as? String { typing = MailLook(word: word) }
        }
        if at.length == 0, link(at: at.location) != typing.link || at.location == line.location { typing.link = "" }
        view.typingAttributes = MailInk.attributes(block(at: at.location), typing)

        var all = typing.marks, kinds: Set<String> = []
        if at.length > 0 {
            all = "bius"
            storage.enumerateAttribute(.mail, in: at) { word, part, _ in
                if part.length == 1, text.character(at: part.location) == 10 { return }
                let has = MailLook(word: word as? String ?? "").marks
                all = all.filter { has.contains($0) }
            }
        }
        storage.enumerateAttribute(.block, in: text.paragraphRange(for: at.length > 0 ? at : NSRange(location: line.location, length: 0))) { block, _, _ in
            kinds.insert((block as? BlockStyle)?.look.kind ?? "text")
        }
        let one = kinds.count == 1 ? kinds.first ?? "text" : "", inLink = !(at.length > 0 ? link(at: at.location) : typing.link).isEmpty
        if all != marks { marks = all }
        if one != kind { kind = one }
        if inLink != linked { linked = inLink }

        let before = at.length == 0 && at.location > line.location ? text.substring(with: NSRange(location: line.location, length: at.location - line.location)) : ""
        let next = before.contains("@") ? before : ""
        if next != question { question = next; asked?(next) }
    }

    /// The sheet around the text scrolls, not the text itself.
    private func reveal() {
        DispatchQueue.main.async { [weak self] in
            guard let view = self?.view, view.isFirstResponder, let end = view.selectedTextRange?.end else { return }
            var above = view.superview
            while let next = above, !(next is UIScrollView) { above = next.superview }
            let caret = view.caretRect(for: end)
            guard let scroll = above as? UIScrollView, caret.minY.isFinite, caret.height.isFinite, caret.height > 0 else { return }
            scroll.scrollRectToVisible(view.convert(caret, to: scroll).insetBy(dx: 0, dy: -24), animated: false)
        }
    }

    // MARK: What iOS says

    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        hold(view)
        guard view.markedTextRange == nil else { return true }
        let all = view.textStorage.string as NSString, words = Self.clean(text)
        // The last break belongs to the field. Whoever chooses everything and deletes it keeps an empty line to write on.
        if range.upperBound >= all.length || words != text {
            let whole = range.location == 0 && range.length >= all.length && words.isEmpty
            replace(range, words, typing)
            if whole, block(at: 0).look.kind != "text" { backspaceAtStart() }
            return false
        }
        let line = all.paragraphRange(for: NSRange(location: range.location, length: 0))
        // Return in an empty point ends the list.
        if text == "\n", range.length == 0, line.length == 1, block(at: line.location).look.kind != "text" {
            turn(lines: line, into: "text")
            return false
        }
        // Delete at the start of a point takes the point away first, then the line.
        if text.isEmpty, range.length == 1, all.character(at: range.location) == 10, view.selectedRange == NSRange(location: range.upperBound, length: 0),
           block(at: range.upperBound).look.kind != "text" {
            turn(lines: view.selectedRange, into: "text")
            return false
        }
        broken = text.contains("\n") ? NSRange(location: range.location, length: (text as NSString).length) : nil
        return true
    }

    func textViewDidChange(_ view: UITextView) {
        hold(view)
        view.invalidateIntrinsicContentSize()
        changes += 1
        guard !applying, view.markedTextRange == nil else { return }
        applying = true
        tidy()
        applying = false
        settle(again: true)
        broken = nil
        tell()
        reveal()
    }

    func textViewDidChangeSelection(_ view: UITextView) {
        guard !applying, view.markedTextRange == nil else { return }
        let at = view.selectedRange, length = view.textStorage.length
        // Behind the last break nothing is written.
        if at.length == 0, at.location == length, length > 0 { view.selectedRange = NSRange(location: length - 1, length: 0); return }
        settle()
        reveal()
    }

    func textViewDidBeginEditing(_ view: UITextView) {
        hold(view)
        writes = true
        settle(again: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in self?.reveal() }
    }

    func textViewDidEndEditing(_ view: UITextView) {
        writes = false
        if !question.isEmpty { question = ""; asked?("") }
        applying = true
        tidy()
        applying = false
        tell()
    }

    nonisolated func textLayoutManager(_ manager: NSTextLayoutManager, textLayoutFragmentFor location: any NSTextLocation, in element: NSTextElement) -> NSTextLayoutFragment {
        let made = BlockFragment(textElement: element, range: element.elementRange)
        if let text = (element as? NSTextParagraph)?.attributedString, text.length > 0, let style = text.attribute(.block, at: 0, effectiveRange: nil) as? BlockStyle { made.style = style }
        return made
    }
}

struct MailField: UIViewRepresentable {
    let pen: MailPen
    let label: String
    var identifier = ""
    var enabled = true
    var least: CGFloat = 132
    @Environment(\.dynamicTypeSize) private var size

    func makeUIView(context: Context) -> MailTextView { pen.make(label, identifier) }

    func updateUIView(_ view: MailTextView, context: Context) {
        if view.isEditable != enabled { view.isEditable = enabled }
        pen.fit(size)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: MailTextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: max(least, uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height.rounded(.up)))
    }
}

/// What can be done with the words, in the look of the bar of a page.
struct MailTools: View {
    let pen: MailPen

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                tool("bold", "Bold", pen.marks.contains("b")) { pen.toggle("b") }
                tool("italic", "Italic", pen.marks.contains("i")) { pen.toggle("i") }
                tool("underline", "Underline", pen.marks.contains("u")) { pen.toggle("u") }
                tool("strikethrough", "Strikethrough", pen.marks.contains("s")) { pen.toggle("s") }
                tool("list.bullet", "Bulleted list", pen.kind == "bullet") { pen.turn("bullet") }
                tool("list.number", "Numbered list", pen.kind == "number") { pen.turn("number") }
                tool("text.quote", "Quote", pen.kind == "quote") { pen.turn("quote") }
                tool("link", "Link", pen.linked) { pen.link() }
            }
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }

    private func tool(_ symbol: String, _ label: String, _ on: Bool, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            Image(sign: symbol).font(.body.weight(.medium)).foregroundStyle(.primary).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 40, height: 36)
                .background(on ? Palette.well : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .frame(minWidth: 44, minHeight: 48).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier("mail-format-" + label.lowercased().replacingOccurrences(of: " ", with: "-"))
    }
}
