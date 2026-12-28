// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import os
import SwiftUI
import UIKit

/// A page with text, all of it in one text view of iOS. What is typed stands there at once and goes to the workspace as
/// "from–to became this". There it runs through the same commands as in the browser, and what they made of it comes back
/// (apps/web/src/mobile/pageText.ts). The text view takes that over once it contains everything it has sent itself.
final class PageScreen: UIViewController, UITextViewDelegate, NSTextStorageDelegate, NSTextLayoutManagerDelegate, UIGestureRecognizerDelegate, PageFieldHost {
    let store: ScreenStore
    let doc: PageDoc
    /// TextKit 2 as well. `init(usingTextLayoutManager:)` comes from Objective-C and leaves the variables of a subclass without their first value.
    let field = PageField(frame: .zero, textContainer: nil)
    private let header = PageHeader()
    private let bar = PageBar()
    private let hint = UILabel()
    /// Files, formulas, databases: cards over the room the text keeps for them.
    let things: PageThings
    private var anyThings = false
    /// Why this page can only be read, right under its title.
    private var notes: (UIView & UIContentView)?
    /// The properties of a row, between title and text.
    private var fields: (UIView & UIContentView)?
    private var allFields = false
    /// Long values that can only be read, shown to their end.
    private var unfolded: Set<String> = []
    /// Below the text: what belongs to a row, and the pages that lead here.
    private var links: (UIView & UIContentView)?
    private var linksHeight: CGFloat = 0
    /// Our own change of the text, not one of the keyboard.
    private var applying = false
    /// The last state of the workspace the text view shows.
    private var shown = 0
    /// Typed and not sent yet: `from`–`to` of the old text is now `from`–`end`.
    private var pending: (from: Int, to: Int, end: Int)?
    /// How often the text changed for `pending`: more than once means several keys.
    private var strokes = 0
    /// Keys that came together go out one after the other. One that comes in between waits for its turn.
    private var sending = false
    /// The text as the workspace knows it from us, without `pending`.
    private var known: NSString = ""
    /// Where the caret stood in that text: keys iOS writes down without a word begin here.
    private var stood = 0
    /// Where keys were written down while a state was put in, one piece after the other as they were pressed. Nil when
    /// something else than letters came in.
    private var struck: [NSRange]? = []
    /// Our own change of the text is under way, not a key.
    private var placing = false
    /// Bold and the like, switched on without a selection: they hold for what is typed next.
    private var marks: String?
    /// The selection right after the last edit went out. If it has moved since, the answer must not pull it back.
    private var sent: NSRange?
    /// The blocks of the lines the field shows, as last put in.
    private var laid: [String] = []
    /// The text as the last state of the workspace put it here.
    private var base: NSString = ""
    /// Everything has to be drawn again, but an answer was still missing.
    private var redress = false
    /// "/" or "@" was typed: a list may still be on its way. `rest` is where the caret was left then.
    private var calling = false
    private var rest: NSRange?
    /// Counts what was copied. An answer that comes late must not replace something newer.
    private static var copies = 0
    private var focused: Double = 0
    private var found: Int?
    private var size = CGSize.zero
    private var fitted: CGFloat = 0
    /// The tables of the page lie over the room the text keeps for them (PageTable.swift).
    private lazy var tables: PageTables = {
        let made = PageTables(field: field, doc: doc)
        made.send = { [weak self] in self?.edit($0) }
        made.open = { [weak self] in self?.lead(to: $0) }
        made.relay = { [weak self] id in self?.lay { _, block in block == id } }
        return made
    }()
    /// Where others are writing (PagePeers.swift).
    private lazy var peers = PagePeers(field: field, doc: doc) { [weak self] block, from, to in self?.store.act(.peers, "caret", block.map { $0 as Any } ?? NSNull(), from, to) }
    private lazy var press: UITapGestureRecognizer = {
        let made = UITapGestureRecognizer(target: self, action: #selector(pressed))
        made.delegate = self
        return made
    }()

    init(store: ScreenStore, page: String) {
        self.store = store
        doc = store.doc(page)
        things = PageThings(store: store)
        super.init(nibName: nil, bundle: nil)
        things.screen = self
    }
    required init?(coder: NSCoder) { nil }

    /// From here on the bar shows the title.
    var titleEnd: CGFloat { max(44, header.end - 8) }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.paperColor
        field.host = self
        field.bar = bar
        field.delegate = self
        field.textStorage.delegate = self
        field.textLayoutManager?.delegate = self
        field.frame = view.bounds
        field.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        field.backgroundColor = .clear
        field.alwaysBounceVertical = true
        field.keyboardDismissMode = .interactive
        field.textContainer.lineFragmentPadding = 0
        field.allowsEditingTextAttributes = false
        field.isFindInteractionEnabled = true
        // "--" and "---" mean something here.
        field.smartDashesType = .no
        field.accessibilityIdentifier = "page-text"
        field.isEditable = false
        field.addGestureRecognizer(press)
        field.addSubview(header)
        hint.text = "Write something…"
        hint.textColor = .tertiaryLabel
        hint.adjustsFontSizeToFitWidth = true
        hint.minimumScaleFactor = 0.6
        hint.isAccessibilityElement = false
        field.addSubview(hint)
        view.addSubview(field)

        header.renamed = { [weak self] in self?.rename($0) }
        header.left = { [weak self] rest in
            guard let self else { return }
            self.field.becomeFirstResponder()
            self.field.selectedRange = NSRange(location: 0, length: 0)
            self.edit(["op": "start", "text": rest])
        }
        header.ready = { [weak self] in self?.doc.feed.isEmpty == false }
        header.iconPicked = { [weak self] in if let self { self.store.act(.page, seat: self.doc.id, "icon", $0) } }
        header.resized = { [weak self] in self?.fit() }
        bar.tapped = { [weak self] in self?.use($0) }
        bar.colored = { [weak self] in self?.color($0) }
        bar.picked = { [weak self] in self?.edit(["op": "pick", "id": $0]) }
        bar.menu(more: [
            UIAction(title: "Duplicate", image: Sign.image("plus.square.on.square")) { [weak self] _ in self?.edit(on: "duplicate") },
            UIAction(title: "Delete block", image: Sign.image("trash"), attributes: .destructive) { [weak self] _ in self?.edit(on: "delete") }
        ])
        doc.modelChanged = { [weak self] in self?.describe() }
        doc.textChanged = { [weak self] in
            guard let self else { return }
            self.apply()
            self.tables.caughtUp()
            // The first text is there: from now on it can be written in.
            if !self.field.isEditable, self.doc.model?.readOnly != true { self.describe() }
        }
        doc.tablesChanged = { [weak self] in self?.tables.changed($0, $1) }
        doc.peersChanged = { [weak self] in self?.peers.changed() }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(keyboard), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboard), name: UIResponder.keyboardWillHideNotification, object: nil)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]) { (screen: PageScreen, _: UITraitCollection) in
            screen.header.fonts()
            screen.tables.restyle()
            screen.apply(all: true)
            // The views of SwiftUI learn of another text size after this call: measured now, they would still say the old
            // height and lie over each other. `placed` gives them the size itself, and the next turn looks once more.
            screen.describe()
            screen.fit()
            DispatchQueue.main.async { [weak screen] in screen?.fit() }
        }
        describe()
        apply(all: true)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        header.above = view.safeAreaInsets.top
        if size != view.bounds.size { size = view.bounds.size; turning(false); fit() }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        header.above = view.safeAreaInsets.top
        fit()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        describe()
    }

    // MARK: What the workspace says around the text

    private func describe() {
        guard isViewLoaded, let model = doc.model else { return }
        let writes = model.readOnly != true
        // Locked or trashed while someone writes: what was typed goes out first, and the keyboard leaves.
        if field.isEditable, !writes { view.endWriting() }
        if doc.titled == model.title { doc.titled = nil }
        header.unsaved = doc.titled
        header.show(model, store: store)
        // Before the text has come, nothing typed could be sent, and it would be lost.
        field.isEditable = writes && !doc.feed.isEmpty
        let hints = (model.notes ?? []) + own(writes)
        let above: PageNotes? = hints.isEmpty ? nil : PageNotes(notes: hints, press: { [weak self] note, button in
            guard let self, !self.decide(note, button) else { return }
            self.store.act(.page, seat: self.doc.id, "note", note, button)
        })
        notes = placed(notes, above)
        show(model.links, model.linksTitle, doc.row)
        if let focus = model.focus, focus.rev != focused, view.window != nil, focus.at == "title" || !doc.feed.isEmpty {
            focused = focus.rev
            if focus.at == "title" { header.title.becomeFirstResponder() } else { field.becomeFirstResponder(); edit(["op": "end", "at": field.selectedRange.location]) }
        }
        if let find = model.find, find != found, view.window != nil {
            found = find
            field.findInteraction?.presentFindNavigator(showingReplace: false)
        }
        fit()
    }

    // MARK: What was written and not taken

    private static let keptText = "own:text", keptTitle = "own:title", stuck = "own:stuck"

    private func own(_ writes: Bool) -> [NoteModel] {
        let again = Self.button("again", "Try again", primary: true), copy = Self.button("copy", "Copy"), drop = Self.button("drop", "Discard", quiet: true)
        var made: [NoteModel] = []
        if doc.model?.stuck == true, doc.feed.isEmpty { made.append(Self.note(Self.stuck, nil, "The text of this page didn’t load.", [again])) }
        if let title = doc.titled { made.append(Self.note(Self.keptTitle, "This title isn’t saved", title, (writes ? [again] : []) + [copy, drop])) }
        if let text = doc.kept { made.append(Self.note(Self.keptText, "Not saved on this page", text, [copy, drop])) }
        return made
    }

    private static func button(_ id: String, _ label: String, primary: Bool? = nil, quiet: Bool? = nil) -> ButtonModel {
        ButtonModel(id: id, label: label, primary: primary, quiet: quiet, symbol: nil, disabled: nil)
    }

    private static func note(_ id: String, _ title: String?, _ line: String, _ buttons: [ButtonModel]) -> NoteModel {
        NoteModel(id: id, title: title, lines: [line], symbol: "exclamationmark.triangle", danger: nil, warn: nil, buttons: buttons)
    }

    /// True when the note was one of ours.
    private func decide(_ note: String, _ button: String) -> Bool {
        if note == Self.stuck {
            Haptics.shared.play(.soft)
            store.act(.page, seat: doc.id, "again")
            return true
        }
        guard note == Self.keptText || note == Self.keptTitle else { return false }
        let title = note == Self.keptTitle, text = title ? doc.titled : doc.kept
        switch button {
        case "copy":
            UIPasteboard.general.string = text
            Haptics.shared.play(.success)
        case "again": if let text { Haptics.shared.play(.soft); rename(text) }
        default:
            Haptics.shared.play(.soft)
            if title { doc.titled = nil; header.forget() } else { doc.kept = nil }
            describe()
        }
        return true
    }

    private func rename(_ text: String) {
        store.call(ScreenStore.Part.page.rawValue, "title", [text], seat: doc.id) { [weak self] value in
            guard let self, self.header.title.text == text else { return }
            let refused = value as? Bool == false, was = self.doc.titled
            self.doc.titled = refused ? text : nil
            if !refused { self.header.arrived(text) }
            if was != self.doc.titled { self.describe() }
        }
    }

    private func show(_ rows: [RowModel], _ title: String?, _ row: RowParts) {
        let above = row.fields.flatMap { $0.fields.isEmpty && $0.failed == nil ? nil : $0 }
        fields = placed(fields, above.map { FieldsView(model: $0, all: allFields, unfolded: unfolded, subtasks: row.subtasks?.rows.isEmpty == false, host: self) })
        let below = PageBelow(row: row, links: title == nil ? [] : rows, title: title ?? "", host: self) { [weak self] in if let self { self.store.tap(.page, $0, seat: self.doc.id) } }
        links = placed(links, below.empty ? nil : below)
    }

    /// Views of SwiftUI inside the text view. They take part in its rolling, and the text keeps their room free.
    private func placed(_ old: (UIView & UIContentView)?, _ content: (some View)?) -> (UIView & UIContentView)? {
        guard let content else {
            old?.removeFromSuperview()
            return nil
        }
        let type = DynamicTypeSize(traitCollection.preferredContentSizeCategory) ?? .large
        let look = UIHostingConfiguration { content.environment(\.seat, doc.id).environment(\.dynamicTypeSize, type) }.margins(.all, 0)
        if let old { old.configuration = look; return old }
        let made = look.makeContentView()
        made.backgroundColor = .clear
        field.addSubview(made)
        return made
    }

    func showAllFields() {
        allFields = true
        Haptics.shared.play(.soft)
        describe()
    }

    func unfold(_ field: PropertyModel) {
        if unfolded.remove(field.id) == nil { unfolded.insert(field.id) }
        Haptics.shared.play(.soft)
        describe()
    }

    private func tall(_ view: UIView?) -> CGFloat {
        view.map { ceil($0.systemLayoutSizeFitting(CGSize(width: self.view.bounds.width - margin * 2, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height) } ?? 0
    }

    private var margin: CGFloat { max(20, (view.bounds.width - 700) / 2) }

    /// Header above, links below: the text keeps their room free.
    private func fit() {
        guard isViewLoaded, view.bounds.width > 0 else { return }
        header.margin = margin
        let width = view.bounds.width, top = header.fit(width), notesHeight = tall(notes), fieldsHeight = tall(fields)
        let height = top + (notesHeight > 0 ? notesHeight + 16 : 0)
        header.frame = CGRect(x: 0, y: 0, width: width, height: top)
        notes?.frame = CGRect(x: margin, y: top, width: width - margin * 2, height: notesHeight)
        fields?.frame = CGRect(x: margin, y: height, width: width - margin * 2, height: fieldsHeight)
        linksHeight = tall(links)
        let room = UIEdgeInsets(top: height + (fieldsHeight > 0 ? fieldsHeight + 16 : 0), left: margin, bottom: 32 + (linksHeight > 0 ? linksHeight + 8 : 0), right: margin)
        if field.textContainerInset != room { field.textContainerInset = room }
        field.frames = ([header, notes, fields, links] as [UIView?]).compactMap { $0 }
        laidOut()
    }

    func laidOut() {
        tables.place()
        things.lay(in: field, any: anyThings)
        peers.place()
        if let links {
            let place = CGRect(x: margin, y: field.contentSize.height - linksHeight - 32, width: view.bounds.width - margin * 2, height: linksHeight)
            if links.frame != place { links.frame = place }
        }
        // A page of nothing but one empty line says what it is for.
        hint.isHidden = !(field.isEditable && doc.settled && (doc.lines.isEmpty || doc.lines.count == 1 && doc.lines[0].kind == "text" && doc.lines[0].text.isEmpty) && field.textStorage.length < 2)
        if !hint.isHidden {
            hint.font = PageInk.font("text")
            let place = CGRect(x: margin + 1, y: field.textContainerInset.top + 1, width: max(240, field.bounds.width - 2 * margin - 2), height: ceil(hint.font.lineHeight))
            if hint.frame != place { hint.frame = place }
        }
    }

    @objc private func keyboard(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let window = view.window else { return }
        let over = note.name == UIResponder.keyboardWillHideNotification ? 0 : max(0, view.bounds.maxY - view.convert(window.convert(frame, from: window.screen.coordinateSpace), from: window).minY)
        // A little air, or the line one writes in would touch the bar above the keyboard.
        let inset = over > view.safeAreaInsets.bottom ? over - view.safeAreaInsets.bottom + 12 : 0
        guard field.contentInset.bottom != inset else { return }
        field.contentInset.bottom = inset
        field.verticalScrollIndicatorInsets.bottom = inset
        tables.reveal()
        field.follow()
    }

    // MARK: From the keyboard to the workspace

    /// Every change of the text passes here with its exact place, autocorrection and dictation included.
    func textStorage(_ storage: NSTextStorage, didProcessEditing mask: NSTextStorage.EditActions, range: NSRange, changeInLength delta: Int) {
        guard mask.contains(.editedCharacters) else { return }
        peers.moved()
        guard !applying else { if !placing { strike(range.location, delta) }; return }
        strokes += 1
        let from = range.location, now = range.upperBound, before = now - delta
        guard var held = pending else { pending = (from, before, now); return }
        held.from = min(held.from, from)
        if before > held.end { held.to += before - held.end; held.end = before }
        held.end += delta
        pending = held
    }

    /// Remembers a key that comes in while a state is put in. Letters and an Enter often fit in front of a break and behind
    /// it, and only here it is certain where iOS wrote them.
    private func strike(_ at: Int, _ count: Int) {
        guard count > 0, var pieces = struck else { struck = nil; return }
        let next = pieces.last?.upperBound == at
        for each in pieces.indices where !(next && each == pieces.count - 1) {
            if pieces[each].location >= at { pieces[each].location += count } else if pieces[each].upperBound > at { struck = nil; return }
        }
        if next { pieces[pieces.count - 1].length += count } else { pieces.append(NSRange(location: at, length: count)) }
        struck = pieces
    }

    func textViewDidChange(_ view: UITextView) { flush(); field.follow() }

    /// While a word is being composed (Japanese, an accent) it belongs to the keyboard alone.
    private func flush() {
        guard !applying, !sending, pending != nil, field.markedTextRange == nil else { return }
        // Asked for once, before anything is taken: iOS may write down waiting keys for the answer, and they bring all of it
        // here by themselves. Asked for later, they would overtake what is on its way out.
        let caret = field.selectedRange
        guard var held = pending else { return }
        // First the new beginning of the workspace, with this in it.
        if doc.unheard, doc.settled { apply(); return }
        pending = nil
        var several = strokes > 1
        strokes = 0
        let now = (field.textStorage.string as NSString).copy() as? NSString ?? ""
        // What goes out has to lead from the text the workspace knows to the one that stands here, or it would lose the rest:
        // letters iOS wrote down while a state was put in, and nobody was told.
        if !explains(held, now) { held = missed(now, caret.location); several = true }
        stood = caret.location
        trim(&held, now, caret.location)
        if several, held.from == held.to { spell(held, now, caret); return }
        known = now
        let text = now.substring(with: NSRange(location: held.from, length: max(0, held.end - held.from)))
        guard held.from != held.to || !text.isEmpty else { return }
        var edit: [String: Any] = ["op": "text", "from": held.from, "to": held.to, "insert": text]
        if let marks, !text.isEmpty { edit["marks"] = marks; self.marks = nil }
        send(edit, at: caret)
    }

    private static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "page")

    /// Keys pressed while a state of the workspace was being put in. iOS writes them down in the middle of it, where they
    /// look like our own change: nobody was told, and the next state would take them away again.
    private func catchUp() {
        guard !applying, pending == nil, field.markedTextRange == nil else { return }
        // First of all, as in `flush`. What comes in with it takes the missing letters along.
        let caret = field.selectedRange.location
        guard pending == nil else { return }
        let now = (field.textStorage.string as NSString).copy() as? NSString ?? ""
        guard !now.isEqual(to: known as String) else { return }
        let held = missed(now, caret)
        // Only how many: what was written stays private.
        Self.log.fault("\(held.end - held.from) letters were typed while the page was drawn")
        if caret != held.end {
            // The caret stands behind them. More may be written down as it is put there: `gather` takes that along.
            applying = true
            struck = []
            strokes = 0
            _ = gather(at: held.end, in: now)
            applying = false
            guard now.isEqual(to: field.textStorage.string) else { catchUp(); return }
        }
        stood = held.end
        guard held.from == held.to else {
            known = now
            send(["op": "text", "from": held.from, "to": held.to, "insert": now.substring(with: NSRange(location: held.from, length: held.end - held.from))], at: NSRange(location: held.end, length: 0))
            return
        }
        spell(held, now, NSRange(location: held.end, length: 0))
    }

    /// What was written since the workspace last heard from here, and nobody was told.
    private func missed(_ now: NSString, _ caret: Int) -> (from: Int, to: Int, end: Int) {
        let found = Self.change(known, now), count = now.length - known.length
        // Letters that repeat fit in more than one place, and so does a new line in front of an empty one. They begin where
        // the caret stood in the text the workspace knows. Where it stands now comes second: right after they were written
        // down iOS may still name the old place, and an Enter ended up behind the words that came after it.
        guard found.from == found.to, count > 0, let from = [stood, caret - count].first(where: { at in
            at >= 0 && at + count <= now.length && now.replacingCharacters(in: NSRange(location: at, length: count), with: "") == known as String
        }) else { return found }
        return (from, from, from + count)
    }

    /// One key after the other, as they were pressed: in one piece "- " and "## " would look pasted and stay what they are.
    /// A key that is written down meanwhile must not overtake them, its place counts from all of them.
    private func spell(_ held: (from: Int, to: Int, end: Int), _ now: NSString, _ caret: NSRange) {
        known = now
        sending = true
        var at = held.from
        while at < held.end {
            let key = now.rangeOfComposedCharacterSequence(at: at)
            var edit: [String: Any] = ["op": "text", "from": at, "to": at, "insert": now.substring(with: NSRange(location: at, length: key.upperBound - at))]
            if let marks { edit["marks"] = marks; self.marks = nil }
            send(edit, at: caret)
            at = key.upperBound
        }
        sending = false
        flush()
    }

    /// Is this the whole difference between what the workspace knows and what stands here?
    private func explains(_ held: (from: Int, to: Int, end: Int), _ now: NSString) -> Bool {
        guard held.from <= held.to, held.from <= held.end, held.to <= known.length, held.end <= now.length, known.length - held.to == now.length - held.end else { return false }
        return (known.substring(to: held.from) as NSString).isEqual(to: now.substring(to: held.from))
            && (known.substring(from: held.to) as NSString).isEqual(to: now.substring(from: held.end))
    }

    /// The one place where two texts differ: `from`–`to` of the old one is `from`–`end` of the new one. Never through an emoji.
    private static func change(_ was: NSString, _ now: NSString) -> (from: Int, to: Int, end: Int) {
        let (head, tail) = shared(Array((was as String).utf16), Array((now as String).utf16))
        return (head, was.length - tail, now.length - tail)
    }

    /// How much two texts share at their beginning and at their end.
    private static func shared(_ was: [UInt16], _ now: [UInt16]) -> (head: Int, tail: Int) {
        let most = min(was.count, now.count)
        var head = 0, tail = 0
        while head < most, was[head] == now[head] { head += 1 }
        if head > 0, UTF16.isLeadSurrogate(was[head - 1]) { head -= 1 }
        while tail < most - head, was[was.count - 1 - tail] == now[now.count - 1 - tail] { tail += 1 }
        if tail > 0, UTF16.isTrailSurrogate(was[was.count - tail]) { tail -= 1 }
        return (head, tail)
    }

    /// iOS often counts the break behind a typed letter as changed too. Sent like that, "- " would look like pasted lines
    /// and stay what it is, so only what really differs goes out.
    private func trim(_ held: inout (from: Int, to: Int, end: Int), _ now: NSString, _ caret: Int) {
        guard held.to <= known.length, held.end <= now.length else { return }
        // Not past the caret: the answer places it at the end of what went out.
        while held.to > held.from, held.end > max(held.from, caret), known.character(at: held.to - 1) == now.character(at: held.end - 1) { held.to -= 1; held.end -= 1 }
        // Never through the middle of an emoji.
        if held.to < known.length, held.end < now.length, UTF16.isTrailSurrogate(now.character(at: held.end)) { held.to += 1; held.end += 1 }
        while held.from < held.to, held.from < held.end, known.character(at: held.from) == now.character(at: held.from) { held.from += 1 }
        if held.from > 0, UTF16.isLeadSurrogate(now.character(at: held.from - 1)) { held.from -= 1 }
    }

    /// A command. What was typed before it goes first.
    private func edit(_ edit: [String: Any], at caret: NSRange? = nil) {
        if field.markedTextRange != nil { field.unmarkText() }
        flush()
        send(edit, at: caret)
    }

    private func edit(on op: String, _ more: [String: Any] = [:]) {
        let at = field.selectedRange
        edit(["op": op, "from": at.location, "to": at.upperBound].merging(more) { $1 }, at: at)
    }

    private func send(_ edit: [String: Any], at caret: NSRange? = nil) {
        // The workspace takes nothing from a page that is only for reading, and the text would wait for its answer forever.
        guard !doc.feed.isEmpty, field.isEditable else { return }
        sent = caret ?? field.selectedRange
        rest = sent
        switch edit["op"] as? String {
        case "text": if let text = edit["insert"] as? String, text == "/" || text == "@" { calling = true }
        case "pick", "close": calling = false
        default: break
        }
        // `true`: what the workspace refuses is put back from here (`missing`).
        store.act(.page, seat: doc.id, "edit", doc.feed, shown, doc.next(), edit, true)
        laidOut()
    }

    /// The notes of a meeting: a line to write on, at their end.
    func write(_ id: String) {
        guard field.isEditable else { return }
        field.becomeFirstResponder()
        edit(["op": "write", "id": id, "at": field.selectedRange.location])
    }

    // MARK: From the workspace into the text

    private func apply(all wanted: Bool = false) {
        guard isViewLoaded, !applying else { return }
        // Asked for first: iOS may write down waiting keys for the answer. They go out as usual, and this state waits for theirs.
        let before = field.selectedRange
        bar.suggest(doc.suggest)
        let all = wanted || redress
        guard doc.settled, pending == nil || doc.unheard, field.markedTextRange == nil, let changed = all ? 0..<doc.lines.count : doc.changed else { redress = all; return }
        redress = false
        var lost: (range: NSRange, text: String)?
        applying = true
        defer {
            applying = false
            if let lost { if field.isEditable { rewrite(lost.range, lost.text) } else { keep(lost.text) } }
            catchUp()
        }
        let lines = doc.lines, storage = field.textStorage
        var starts = [Int]()
        starts.reserveCapacity(lines.count + 1)
        var whole = ""
        var length = 0
        for line in lines {
            let text = line.text
            starts.append(length)
            whole += text
            whole += "\n"
            length += text.utf16.count + 1
        }
        starts.append(length)
        if doc.unheard { lost = missing(in: whole) }
        pending = nil
        let old = Array(storage.string.utf16), new = Array(whole.utf16), rows = laid
        laid = lines.map(\.id)
        let (head, tail) = Self.shared(old, new)
        let out = NSRange(location: head, length: old.count - head - tail), into = NSRange(location: head, length: new.count - head - tail)
        // Lines the difference touches, and one more on each side: a box ends where its neighbour is another.
        var span = changed
        if out.length > 0 || into.length > 0 {
            let first = Self.line(at: head, starts), last = Self.line(at: into.upperBound, starts)
            span = min(span.lowerBound, first)..<max(span.upperBound, last + 1)
        }
        span = max(0, span.lowerBound - 1)..<max(max(0, span.lowerBound - 1), min(lines.count, span.upperBound + 1))

        let content = field.textLayoutManager?.textContentManager
        let write = {
            // Lines on one ground ask for its depth only once: a long one would be walked back to its top from each.
            var ground: (box: String, depth: Int)?
            self.placing = true
            defer { self.placing = false }
            storage.beginEditing()
            if out.length > 0 || into.length > 0 { storage.replaceCharacters(in: out, with: (whole as NSString).substring(with: into)) }
            for at in span {
                if let box = lines[at].box { if ground?.box != box { ground = (box, PageInk.depth(lines, at)) } } else { ground = nil }
                let want = PageInk.line(lines, at, ground?.depth ?? 0), place = NSRange(location: starts[at], length: want.length)
                guard all || !Self.same(storage, place, want) else { continue }
                want.enumerateAttributes(in: NSRange(location: 0, length: want.length)) { look, range, _ in
                    storage.setAttributes(look, range: NSRange(location: place.location + range.location, length: range.length))
                }
            }
            storage.endEditing()
        }
        if let content { content.performEditingTransaction(write) } else { write() }
        struck = []
        known = whole as NSString
        base = known

        for at in span { if let source = lines[at].thing?.image { load(source) } }
        anyThings = lines.contains { $0.thing?.card != nil }
        things.stays(lines)
        let caret = doc.caret
        doc.shown()
        shown = doc.rev
        var next = before
        if let caret, before == sent || sent == nil { next = NSRange(location: caret.from, length: max(0, caret.to - caret.from)) } else {
            let move = { (at: Int) -> Int in at <= head ? at : at >= out.upperBound ? at + into.length - out.length : Self.carried(at, old, rows, new, starts, lines) ?? min(at, into.upperBound) }
            next = NSRange(location: move(before.location), length: 0)
            next.length = max(0, move(before.upperBound) - next.location)
        }
        // Behind the last break only if something stands in the last line. An empty one is meant itself, as in `textViewDidChangeSelection`.
        let most = lines.last?.text.isEmpty == true ? length - 1 : length
        next = NSIntersectionRange(next, NSRange(location: 0, length: length)).length > 0 ? next : NSRange(location: min(next.location, most), length: 0)
        stood = next.location
        if next.length == 0, lost == nil { next.location = gather(at: next.location) } else if field.selectedRange != next { field.selectedRange = next }
        sent = nil
        rest = next
        settle()
        if field.isFirstResponder, next != before { field.scrollRangeToVisible(next); field.follow() }
        laidOut()
        if let id = doc.begin {
            doc.begin = nil
            DispatchQueue.main.async { [weak self] in
                guard let self, self.view.window != nil, self.doc.lines.contains(where: { $0.id == id }) else { return }
                self.things.act(id, "tap")
            }
        }
    }

    /// Places the caret in the new text. Asked for it or told it, iOS may write down waiting keys first, and it puts them
    /// where the caret stood in the text before: behind the end of the line, for one. They belong to this caret, so they
    /// move there, until nothing comes in between any more. Gives the place behind the last of them.
    private func gather(at place: Int, in start: NSString? = nil) -> Int {
        var place = place, seen = start ?? known
        let text = { [field] () -> NSString in (field.textStorage.string as NSString).copy() as? NSString ?? "" }
        // Letters that end with a new line fit in front of a break and behind it. So first counts where iOS wrote them, and if
        // that is not known, where it had its caret.
        let take = { (spot: (Int) -> Int, old: Int?) -> Bool in
            let now = text(), count = now.length - seen.length
            if count == 0 { return now.isEqual(to: seen as String) }
            // Something else than letters that came in, at one place: what differs goes out as it is.
            guard count > 0, place <= seen.length else { return false }
            let pieces = self.struck ?? []
            self.struck = []
            if !pieces.isEmpty, self.gather(pieces, at: place, from: now, to: seen) {
                place += count
                seen = text()
                return true
            }
            let typed = { (at: Int) -> Bool in at >= 0 && at + count <= now.length && now.replacingCharacters(in: NSRange(location: at, length: count), with: "") == seen as String }
            guard let from = [spot(count), old ?? place, place, Self.change(seen, now).from].first(where: typed) else { return false }
            if from != place { self.move(NSRange(location: from, length: count), to: place) }
            place += count
            seen = text()
            return true
        }
        for _ in 0..<20 {
            let stands = field.selectedRange, was = seen
            // It may still be the place from before them.
            guard take({ stands.location - $0 }, stands.location) else { break }
            if seen !== was { continue }
            if stands.location == place, stands.length == 0 { break }
            field.selectedRange = NSRange(location: place, length: 0)
            // What this brought in was written where the caret stood until now.
            guard take({ _ in stands.location }, nil) else { break }
        }
        return min(place, field.textStorage.length)
    }

    /// Puts the pieces iOS wrote down to `place`, in the order they were typed. False when they are not the whole difference.
    private func gather(_ pieces: [NSRange], at place: Int, from now: NSString, to seen: NSString) -> Bool {
        let rest = NSMutableString(string: now), last = pieces.sorted { $0.location > $1.location }
        for piece in last {
            guard piece.upperBound <= rest.length else { return false }
            rest.deleteCharacters(in: piece)
        }
        guard rest.isEqual(to: seen as String) else { return false }
        if pieces.count == 1, pieces[0].location == place { return true }
        let storage = field.textStorage, typed = NSMutableAttributedString()
        for piece in pieces { typed.append(storage.attributedSubstring(from: piece)) }
        placing = true
        defer { placing = false }
        storage.beginEditing()
        for piece in last { storage.deleteCharacters(in: piece) }
        storage.insert(typed, at: place)
        storage.endEditing()
        return true
    }

    private func move(_ range: NSRange, to place: Int) {
        let storage = field.textStorage, piece = storage.attributedSubstring(from: range)
        placing = true
        defer { placing = false }
        storage.beginEditing()
        storage.deleteCharacters(in: range)
        storage.insert(piece, at: place)
        storage.endEditing()
    }

    /// What was typed while the workspace was loaded again, as a change of the text it comes back with. It may have kept the
    /// first letters. Nil when nothing is missing, or when something else stands there by now.
    private func missing(in whole: String) -> (range: NSRange, text: String)? {
        let was = Array((base as String).utf16), mine = Array(field.textStorage.string.utf16), now = Array(whole.utf16)
        let (head, tail) = Self.shared(was, mine)
        guard now.count >= head + tail, now[..<head] == was[..<head], now[(now.count - tail)...] == was[(was.count - tail)...] else {
            // Somebody else has written in the meantime. Before or behind that place what was typed still belongs where it was.
            let other = Self.shared(was, now), typed = String(decoding: mine[head..<(mine.count - tail)], as: UTF16.self), gone = was.count - tail - head
            guard gone > 0 || !typed.isEmpty else { return nil }
            if head + gone <= other.0 { return (NSRange(location: head, length: gone), typed) }
            guard head >= was.count - other.1 else { return nil }
            return (NSRange(location: head + now.count - was.count, length: gone), typed)
        }
        let there = now[head..<(now.count - tail)], typed = mine[head..<(mine.count - tail)]
        guard there != typed, there == was[head..<(was.count - tail)] || typed.starts(with: there) else { return nil }
        return (NSRange(location: head, length: there.count), String(decoding: typed, as: UTF16.self))
    }

    /// The page can't be changed any more. What was on its way then is said above the text, to be copied from there.
    private func keep(_ text: String) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        doc.kept = doc.kept.map { $0 + "\n" + text } ?? text
        DispatchQueue.main.async { [weak self] in self?.describe() }
    }

    /// Writes it once more, as if it were typed now.
    private func rewrite(_ range: NSRange, _ text: String) {
        let storage = field.textStorage
        guard field.isEditable, range.upperBound <= storage.length else { return }
        var look = field.typingAttributes
        if storage.length > 0 { look = storage.attributes(at: min(range.location, storage.length - 1), effectiveRange: nil).filter { $0.key != .attachment } }
        storage.replaceCharacters(in: range, with: NSAttributedString(string: text, attributes: look))
        field.selectedRange = NSRange(location: range.location + (text as NSString).length, length: 0)
        flush()
    }

    /// Between two changes at once, a place keeps its line: by the block it stood in, then by what stayed the same there.
    private static func carried(_ at: Int, _ old: [UInt16], _ ids: [String], _ new: [UInt16], _ starts: [Int], _ lines: [PageLine]) -> Int? {
        let ends = old.indices.filter { old[$0] == 10 }
        guard ends.count == ids.count, let row = ends.firstIndex(where: { $0 >= at }), let next = lines.firstIndex(where: { $0.id == ids[row] }) else { return nil }
        let from = row == 0 ? 0 : ends[row - 1] + 1
        let was = Array(old[from..<ends[row]]), now = Array(new[starts[next]..<(starts[next + 1] - 1)])
        let (head, tail) = shared(was, now), place = at - from
        return starts[next] + (place <= head ? place : place >= was.count - tail ? place + now.count - was.count : min(place, now.count - tail))
    }

    private static func line(at place: Int, _ starts: [Int]) -> Int {
        var low = 0, high = max(0, starts.count - 2)
        while low < high {
            let middle = (low + high + 1) / 2
            if starts[middle] <= place { low = middle } else { high = middle - 1 }
        }
        return low
    }

    /// Block and stretch say everything about how a character looks, so only they are compared.
    private static func same(_ storage: NSTextStorage, _ place: NSRange, _ want: NSAttributedString) -> Bool {
        guard place.upperBound <= storage.length else { return false }
        for at in 0..<place.length {
            guard storage.attribute(.run, at: place.location + at, effectiveRange: nil) as? String == want.attribute(.run, at: at, effectiveRange: nil) as? String,
                  storage.attribute(.block, at: place.location + at, effectiveRange: nil) as? BlockStyle == want.attribute(.block, at: at, effectiveRange: nil) as? BlockStyle else { return false }
        }
        return true
    }

    private func load(_ source: String, tries: Int = 5) {
        guard PagePictures.shared.held(source) == nil else { return }
        PagePictures.shared.load(source, from: store, again: tries < 5) { [weak self] image in
            guard let self else { return }
            guard image != nil else {
                // The network may come back while the page is open.
                guard tries > 0 else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
                    guard let self, self.view.window != nil, self.doc.lines.contains(where: { $0.thing?.image == source }) else { return }
                    self.load(source, tries: tries - 1)
                }
                return
            }
            // The room was a guess. Now that the picture is there, its line is laid out again.
            self.lay { thing, _ in thing.image == source }
        }
    }

    /// Lays out the lines of these blocks again, because they need another room than before.
    private func lay(_ hit: (PageLine.Thing, String?) -> Bool) {
        let storage = field.textStorage, was = applying
        storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
            guard let card = value as? BlockAttachment, hit(card.thing, (storage.attribute(.block, at: range.location, effectiveRange: nil) as? BlockStyle)?.look.id) else { return }
            applying = true
            storage.beginEditing()
            storage.edited(.editedAttributes, range: range, changeInLength: 0)
            storage.endEditing()
            applying = was
        }
    }

    // MARK: Caret

    func textViewDidChangeSelection(_ view: UITextView) {
        tables.mark()
        peers.tell()
        guard !applying, pending == nil else { return }
        let was = known, at = field.selectedRange, text = field.textStorage.string as NSString
        // Not while letters stand here that the workspace has not heard of.
        if known === was, text.length == known.length { stood = at.location }
        // Behind the last break nothing is written yet. If the last line is empty, it is the one that is meant.
        if at.length == 0, at.location == text.length, at.location > 0, at.location == 1 || text.character(at: at.location - 2) == 10 {
            field.selectedRange = NSRange(location: at.location - 1, length: 0)
            return
        }
        marks = nil
        field.follow()
        // A tap into the text wants to write there.
        if at != sent { turning(false) }
        if !doc.suggest.isEmpty && at != sent || calling && at != rest { edit(["op": "close"]) }
        settle()
    }

    /// The block at the caret, and how the text before it looks.
    private func style() -> (block: BlockStyle, run: RunStyle)? {
        let storage = field.textStorage, at = field.selectedRange
        guard at.location < storage.length, let block = storage.attribute(.block, at: at.location, effectiveRange: nil) as? BlockStyle else { return nil }
        // With a selection its first letter counts, otherwise the letter before the caret, if it is one of this line.
        let from = at.length > 0 ? at.location : at.location > 0 && (storage.string as NSString).character(at: at.location - 1) != 10 ? at.location - 1 : at.location
        return (block, RunStyle(word: storage.attribute(.run, at: from, effectiveRange: nil) as? String ?? ""))
    }

    /// What is typed next looks like the text before it, but never becomes part of a link. The bar shows what is on.
    private func settle() {
        let now = style()
        var on: Set<PageBar.Tool> = []
        if let now {
            var next = now.run
            if !next.link.isEmpty || next.atom { next.link = ""; next.atom = false }
            if let marks { next.marks = marks }
            field.typingAttributes = PageInk.attributes(now.block, next)
            for mark in next.marks { on.insert(.mark(String(mark))) }
            if now.block.look.kind == "todo" { on.insert(.todo) }
            if let panel = field.inputView as? TurnPanel { on.insert(.turn); panel.show(kind: now.block.look.kind) }
            let code = now.block.look.kind == "code"
            let wanted: UITextAutocorrectionType = code ? .no : .default
            if field.autocorrectionType != wanted {
                field.autocorrectionType = wanted
                field.smartQuotesType = code ? .no : .default
                field.autocapitalizationType = code ? .none : .sentences
                if field.isFirstResponder { field.reloadInputViews() }
            }
        } else { field.typingAttributes = PageInk.plain }
        bar.mark(on)
    }

    func textViewDidBeginEditing(_ view: UITextView) { peers.tell() }

    func textViewDidEndEditing(_ view: UITextView) {
        flush()
        peers.tell()
        field.follow()
        turning(false)
        if calling || !doc.suggest.isEmpty { edit(["op": "close"]) }
    }

    // MARK: Commands

    private func use(_ tool: PageBar.Tool) {
        switch tool {
        case .insert, .mention:
            // What they offer is filtered by typing.
            turning(false)
            let at = field.selectedRange.location, text = field.textStorage.string as NSString
            let sign = tool == .insert ? "/" : "@"
            let free = at == 0 || at > text.length || [10, 32, 40, 0x2028].contains(Int(text.character(at: at - 1)))
            if !free { field.insertText(" ") }
            field.insertText(sign)
        case .todo: edit(on: "turn", ["type": style()?.block.look.kind == "todo" ? "text" : "todo"])
        case .mark(let mark): format(mark)
        case .link: link()
        case .outdent: indent("outdent")
        case .indent: indent("indent")
        case .up: edit(on: "up")
        case .down: edit(on: "down")
        case .undo: edit(["op": "undo"])
        case .redo: edit(["op": "redo"])
        case .close: self.view.endEditing(true)
        case .turn: turning(field.inputView == nil)
        case .color, .more: break
        }
    }

    /// "Turn into" takes the place of the keyboard, so the line stays in sight. After a choice the keyboard is back.
    private func turning(_ on: Bool) {
        guard on != (field.inputView != nil) else { return }
        field.inputView = on ? TurnPanel(kind: style()?.block.look.kind ?? "text", window: view.window) { [weak self] type in
            self?.edit(on: "turn", ["type": type])
            self?.turning(false)
        } : nil
        if field.isFirstResponder { field.reloadInputViews() }
        settle()
    }

    func format(_ mark: String) {
        if field.selectedRange.length > 0 { edit(on: "format", ["key": mark]); return }
        flush()
        let now = marks ?? style()?.run.marks ?? ""
        marks = now.contains(mark) ? now.replacingOccurrences(of: mark, with: "") : now + mark
        settle()
    }

    func indent(_ op: String) { edit(on: op) }

    func history(_ op: String) { edit(["op": op]) }

    private func color(_ name: String) {
        if field.selectedRange.length > 0 { edit(on: "format", ["key": "color", "value": name.isEmpty ? false as Any : name]) } else { edit(on: "color", name.isEmpty ? [:] : ["color": name]) }
    }

    /// Backspace before the first letter: a heading becomes text first, then the caret goes up to the title.
    func backspaceAtStart() {
        // What stands in the field counts, not what the workspace said last: a letter may have been typed since.
        let text = field.textStorage.string as NSString, kind = style()?.block.look.kind
        if let kind, kind != "text", kind != "thing" { edit(on: "turn", ["type": "text"]); return }
        if kind == "text", text.length > 1, text.character(at: 0) == 10 { edit(on: "delete", ["empty": true]) }
        header.title.becomeFirstResponder()
        header.title.selectedRange = NSRange(location: (header.title.text as NSString).length, length: 0)
    }

    private func link() {
        let at = field.selectedRange
        guard at.length > 0 else { Haptics.shared.play(.warning); return }
        link(at, (field.textStorage.string as NSString).substring(with: at), touched(in: at), style()?.run.link ?? "")
    }

    /// `at` said `words` in the blocks `ids` when the question came up. `typed`: what was written before, `wrong`: it was no address.
    private func link(_ at: NSRange, _ words: String, _ ids: [String], _ old: String, typed: String? = nil, wrong: Bool = false) {
        let ask = UIAlertController(title: "Link", message: !wrong ? nil : "Enter a web address or an email address.", preferredStyle: .alert)
        ask.addTextField { input in
            input.placeholder = "https://"
            input.text = typed ?? old
            input.keyboardType = .URL
            input.autocapitalizationType = .none
            input.autocorrectionType = .no
            input.clearButtonMode = .whileEditing
        }
        let set = { [weak self] (address: String) in
            guard let self else { return }
            self.field.becomeFirstResponder()
            // The page may have changed while the question stood there. Other words don't get the link, nor the same ones elsewhere.
            let text = self.field.textStorage.string as NSString
            guard at.upperBound <= text.length, text.substring(with: at) == words, self.touched(in: at) == ids else { Haptics.shared.play(.error); return }
            self.field.selectedRange = at
            self.edit(["op": "format", "from": at.location, "to": at.upperBound, "key": "link", "value": address.isEmpty ? false as Any : address])
        }
        ask.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.field.becomeFirstResponder() })
        if !old.isEmpty { ask.addAction(UIAlertAction(title: "Remove link", style: .destructive) { _ in set("") }) }
        ask.addAction(UIAlertAction(title: "Done", style: .default) { [weak self, weak ask] _ in
            guard let self else { return }
            let next = (ask?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if next == old { self.field.becomeFirstResponder(); return }
            if next.isEmpty { set(""); return }
            // The workspace knows what is meant: "example.org:8080" has a port, "ann@example.org" is a mail.
            self.store.call("page", "link", [next], seat: self.doc.id) { [weak self] value in
                guard let self, self.view.window != nil else { return }
                if let address = value as? String { set(address) } else { Haptics.shared.play(.warning); self.link(at, words, ids, old, typed: next, wrong: true) }
            }
        })
        ask.returns(with: view.window) { [weak self] typed in
            guard let self, self.view.window != nil, self.presentedViewController == nil else { return }
            self.link(at, words, ids, old, typed: typed, wrong: wrong)
        }
        present(ask, animated: true)
    }

    // MARK: Clipboard

    static let blocks = "application/x-based-blocks"

    func copyOut(cut: Bool) {
        let at = field.selectedRange
        guard at.length > 0 else { return }
        flush()
        let words = (field.textStorage.string as NSString).substring(with: at), last = doc.last, ids = touched(in: at)
        let plain = words.replacingOccurrences(of: "\u{2028}", with: "\n").replacingOccurrences(of: "\u{FFFC}", with: "")
        Self.copies += 1
        let mine = Self.copies, board = UIPasteboard.general.changeCount
        store.call("page", "copy", [at.location, at.upperBound, shown, doc.feed], seat: doc.id) { [weak self] value in
            // Something else was copied in the meantime.
            guard mine == Self.copies, UIPasteboard.general.changeCount == board else { return }
            let copy = value as? [String: Any]
            var item: [String: Any] = ["public.utf8-plain-text": copy?["text"] as? String ?? plain]
            if let based = copy?["based"] as? String { item[Self.blocks] = Data(based.utf8) }
            UIPasteboard.general.items = [item]
            // Typed or moved on since: something else stands there now. It stays, and is only copied.
            guard cut, copy != nil, let self, self.field.isEditable, self.field.selectedRange == at, self.doc.last == last, self.pending == nil, self.field.markedTextRange == nil else { return }
            let text = self.field.textStorage.string as NSString
            guard at.upperBound <= text.length, text.substring(with: at) == words, self.touched(in: at) == ids else { return }
            // `only`: the workspace looks once more whether exactly this still stands there.
            // `stamp`: the same for the cards and tables in it.
            var edit: [String: Any] = ["op": "text", "from": at.location, "to": at.upperBound, "insert": "", "only": words]
            if let stamp = copy?["stamp"] { edit["stamp"] = stamp }
            self.edit(edit)
        }
    }

    /// The blocks a selection touches.
    private func touched(in range: NSRange) -> [String] {
        let storage = field.textStorage
        var ids: [String] = []
        guard range.upperBound <= storage.length else { return ids }
        storage.enumerateAttribute(.block, in: range) { value, _, _ in
            if let id = (value as? BlockStyle)?.look.id, ids.last != id { ids.append(id) }
        }
        return ids
    }

    func pasteIn(plain: Bool) {
        let board = UIPasteboard.general, at = field.selectedRange
        // A picture or a card alone has no words.
        guard board.hasStrings || board.contains(pasteboardTypes: [Self.blocks]) else { return }
        let text = board.string ?? ""
        // Only what can be pasted may take the place of the selection. Without format that is words alone.
        guard !text.isEmpty || !plain && board.contains(pasteboardTypes: [Self.blocks]) else { Haptics.shared.play(.warning); return }
        var edit: [String: Any] = ["op": "paste", "from": at.location, "to": at.upperBound, "text": text]
        if plain { edit["plain"] = true } else {
            if let html = board.data(forPasteboardType: "public.html").flatMap({ String(data: $0, encoding: .utf8) }) { edit["html"] = html }
            if let based = board.data(forPasteboardType: Self.blocks).flatMap({ String(data: $0, encoding: .utf8) }) { edit["based"] = based }
        }
        self.edit(edit)
    }

    // MARK: Taps on what is not text

    private enum Target { case check(String), fold(String), open(String) }

    private func target(at point: CGPoint) -> Target? {
        guard let layout = field.textLayoutManager, !field.isTaken(point) else { return nil }
        let inside = CGPoint(x: point.x - field.textContainerInset.left, y: point.y - field.textContainerInset.top)
        guard let line = layout.textLayoutFragment(for: inside) as? BlockFragment else { return nil }
        let look = line.style.look, words = line.words, y = inside.y - line.layoutFragmentFrame.minY
        guard y >= words.top - 8, y <= words.bottom + 8 else { return nil }
        let mark = inside.x < line.style.indent && inside.x > line.style.indent - max(44, line.style.lead + 16)
        if mark, look.kind == "todo" { return .check(look.id) }
        if mark, look.kind == "toggle" || look.folds { return .fold(look.id) }
        if let link = look.thing?.link { return .open(link) }
        guard look.thing == nil, let spot = field.closestPosition(to: point) else { return nil }
        let storage = field.textStorage, at = field.offset(from: field.beginningOfDocument, to: spot)
        for index in [at, at - 1] where index >= 0 && index < storage.length {
            let run = RunStyle(word: storage.attribute(.run, at: index, effectiveRange: nil) as? String ?? "")
            // A mention always leads there. A link in the text does while nobody writes, otherwise the tap places the caret.
            guard !run.link.isEmpty, run.atom || !field.isFirstResponder,
                  let from = field.position(from: field.beginningOfDocument, offset: index), let to = field.position(from: from, offset: 1), let range = field.textRange(from: from, to: to),
                  field.firstRect(for: range).insetBy(dx: -4, dy: -6).contains(point) else { continue }
            return .open(run.link)
        }
        return nil
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool { gesture !== press || target(at: touch.location(in: field)) != nil }

    /// The caret waits until it is clear that the tap means the circle, the chevron or the link.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        gesture === press && other is UITapGestureRecognizer
    }

    @objc private func pressed(_ gesture: UITapGestureRecognizer) {
        if let hit = target(at: gesture.location(in: field)) { press(hit) }
    }

    private func press(_ target: Target) {
        switch target {
        case .check(let id):
            guard field.isEditable else { return }
            let on = doc.lines.first { $0.id == id }?.on == true
            Haptics.shared.play(on ? .light : .medium)
            edit(["op": "check", "id": id, "on": !on])
        case .fold(let id):
            Haptics.shared.play(.soft)
            // Who only reads unfolds for themselves. The page does not change, so this is no edit.
            if field.isEditable { edit(["op": "fold", "id": id, "on": doc.lines.first { $0.id == id }?.on != true]) } else { store.act(.page, seat: doc.id, "fold", id) }
        case .open(let link):
            Haptics.shared.play(.soft)
            lead(to: link)
        }
    }

    /// The text is one element for VoiceOver, so what is drawn beside it is offered by name: what a tap on it would do now.
    func deeds() -> [UIAccessibilityCustomAction] {
        guard let layout = field.textLayoutManager, let seen = layout.textViewportLayoutController.viewportRange else { return [] }
        var hits: [(target: Target, name: String)] = []
        layout.enumerateTextLayoutFragments(from: seen.location, options: []) { fragment in
            guard fragment.rangeInElement.location.compare(seen.endLocation) == .orderedAscending else { return false }
            guard let look = (fragment as? BlockFragment)?.style.look else { return true }
            let words = String((self.doc.lines.first { $0.id == look.id }?.text ?? "").prefix(60))
            if look.kind == "todo", self.field.isEditable { hits.append((.check(look.id), (look.on ? "Mark as not done: " : "Mark as done: ") + words)) }
            else if look.kind == "toggle" || look.folds { hits.append((.fold(look.id), (look.on ? "Close: " : "Open: ") + words)) }
            return true
        }
        return hits.map { hit in UIAccessibilityCustomAction(name: hit.name) { [weak self] _ in self?.press(hit.target); return self != nil } }
    }

    private func lead(to link: String) {
        view.endWriting()
        if link.hasPrefix("based:") { store.act(.page, seat: doc.id, "open", link) } else if let url = URL(string: link), ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased()) { UIApplication.shared.open(url) }
    }

    // MARK: Drawing

    nonisolated func textLayoutManager(_ manager: NSTextLayoutManager, textLayoutFragmentFor location: any NSTextLocation, in element: NSTextElement) -> NSTextLayoutFragment {
        let made = BlockFragment(textElement: element, range: element.elementRange)
        if let text = (element as? NSTextParagraph)?.attributedString, text.length > 0, let style = text.attribute(.block, at: 0, effectiveRange: nil) as? BlockStyle { made.style = style }
        return made
    }
}
