// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

@MainActor
protocol PageFieldHost: AnyObject {
    func backspaceAtStart()
    func format(_ mark: String)
    func indent(_ op: String)
    func copyOut(cut: Bool)
    func pasteIn(plain: Bool)
    func history(_ op: String)
    func laidOut()
    /// What VoiceOver can do with the circles and chevrons on the screen.
    func deeds() -> [UIAccessibilityCustomAction]
}

extension UIView {
    /// Puts the keyboard away. A field that ends hands it to the text view it stands in: the title of a page gave it to the
    /// text, and the keyboard stayed over the next screen. So the one around it is asked as well.
    func endWriting() {
        endEditing(true)
        endEditing(true)
    }
}

/// The text of a page. Selection, dictation, autocorrection and the loupe are those of iOS; what has a meaning for the
/// blocks (undo, the clipboard, Tab) goes to the workspace.
final class PageField: UITextView {
    weak var host: PageFieldHost?
    var bar: UIView?
    /// What stands above and below the text and must not place the caret when it is touched.
    var frames: [UIView] = []
    /// The cards in the text (PageThings).
    var cards: [UIView] = []
    /// The tables on the screen: a tap there belongs to a cell.
    var tables: [UIView] = []
    func isTaken(_ point: CGPoint) -> Bool { (frames + tables + cards).contains { !$0.isHidden && $0.frame.contains(point) } }
    private lazy var history: PageHistory = {
        let made = PageHistory()
        made.turn = { [weak self] in self?.host?.history($0) }
        return made
    }()

    override var inputAccessoryView: UIView? { get { isEditable ? bar : nil } set { bar = newValue } }
    override var undoManager: UndoManager? { isEditable ? history : nil }

    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get { (super.accessibilityCustomActions ?? []) + (host?.deeds() ?? []) }
        set { super.accessibilityCustomActions = newValue }
    }

    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        if !(gesture is UIPanGestureRecognizer), isTaken(gesture.location(in: self)) { return false }
        return super.gestureRecognizerShouldBegin(gesture)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        host?.laidOut()
    }

    // MARK: The line that is being written

    /// Where the caret stood when it was last looked at. Nil while nobody writes.
    private var caret: CGRect?
    /// Room above and below it. The bar at the top fades what comes close to it, so it takes more.
    private static let sky: CGFloat = 24, air: CGFloat = 8

    /// iOS counts the room below the text as part of its last line. Links, comments and the list of suggestions make that
    /// room high, and it would roll the line itself out of sight, under the bar at the top.
    private func held(_ to: CGPoint) -> CGPoint {
        guard let caret, isFirstResponder, !isTracking, !isDragging, !isDecelerating else { return to }
        let most = max(-adjustedContentInset.top, caret.minY - adjustedContentInset.top - Self.sky)
        // Who has rolled away by hand stays there.
        guard to.y > most, contentOffset.y <= most else { return to }
        let least = caret.maxY + Self.air - bounds.height + adjustedContentInset.bottom
        return CGPoint(x: to.x, y: max(contentOffset.y, min(least, most)))
    }
    override var contentOffset: CGPoint { get { super.contentOffset } set { super.contentOffset = held(newValue) } }
    override func setContentOffset(_ to: CGPoint, animated: Bool) { super.setContentOffset(held(to), animated: animated) }

    /// Looks where the caret is now and rolls no further than it takes to see it. In the next turn: by then iOS has laid
    /// out what was typed.
    func follow() { DispatchQueue.main.async { [weak self] in self?.look() } }
    private func look() {
        caret = nil
        guard isFirstResponder, isEditable, selectedRange.length == 0, let end = selectedTextRange?.end else { return }
        let now = caretRect(for: end)
        guard now.minY.isFinite, now.height.isFinite, now.height > 0 else { return }
        caret = now
        let top = adjustedContentInset.top, least = now.maxY + Self.air - bounds.height + adjustedContentInset.bottom, most = max(-top, now.minY - top - Self.sky)
        guard !isTracking, !isDragging, !isDecelerating, contentOffset.y > most || contentOffset.y < least else { return }
        super.setContentOffset(CGPoint(x: contentOffset.x, y: min(most, max(least, contentOffset.y))), animated: true)
    }

    override func deleteBackward() {
        if selectedRange == NSRange(location: 0, length: 0) { host?.backspaceAtStart() } else { super.deleteBackward() }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        switch action {
        case #selector(toggleBoldface(_:)), #selector(toggleItalics(_:)), #selector(toggleUnderline(_:)): return isEditable && selectedRange.length > 0
        case #selector(pasteAndMatchStyle(_:)): return isEditable && UIPasteboard.general.hasStrings
        case #selector(paste(_:)): return isEditable && (UIPasteboard.general.hasStrings || UIPasteboard.general.contains(pasteboardTypes: [PageScreen.blocks]))
        default: return super.canPerformAction(action, withSender: sender)
        }
    }

    override func toggleBoldface(_ sender: Any?) { host?.format("b") }
    override func toggleItalics(_ sender: Any?) { host?.format("i") }
    override func toggleUnderline(_ sender: Any?) { host?.format("u") }
    override func copy(_ sender: Any?) { host?.copyOut(cut: false) }
    override func cut(_ sender: Any?) { host?.copyOut(cut: true) }
    override func paste(_ sender: Any?) { host?.pasteIn(plain: false) }
    override func pasteAndMatchStyle(_ sender: Any?) { host?.pasteIn(plain: true) }

    override var keyCommands: [UIKeyCommand]? {
        guard isEditable else { return super.keyCommands }
        let own = [
            UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(tabbed)), UIKeyCommand(input: "\t", modifierFlags: .shift, action: #selector(untabbed)),
            UIKeyCommand(input: "\r", modifierFlags: .shift, action: #selector(broke)),
            UIKeyCommand(input: "b", modifierFlags: .command, action: #selector(toggleBoldface(_:))), UIKeyCommand(input: "i", modifierFlags: .command, action: #selector(toggleItalics(_:))),
            UIKeyCommand(input: "u", modifierFlags: .command, action: #selector(toggleUnderline(_:)))
        ]
        for command in own { command.wantsPriorityOverSystemBehavior = true }
        return own + (super.keyCommands ?? [])
    }
    @objc private func tabbed() { host?.indent("indent") }
    @objc private func untabbed() { host?.indent("outdent") }
    /// A new line inside the same block.
    @objc private func broke() { insertText("\u{2028}") }
}

/// The workspace remembers every step, also those of other places. The text view must not keep a second memory.
final class PageHistory: UndoManager {
    var turn: ((String) -> Void)?
    override init() {
        super.init()
        disableUndoRegistration()
    }
    override var canUndo: Bool { true }
    override var canRedo: Bool { true }
    override func undo() { turn?("undo") }
    override func redo() { turn?("redo") }
    override func undoNestedGroup() { turn?("undo") }
}

/// A field that opens the emoji keyboard, for the icon of a page.
final class EmojiField: UITextField, UITextFieldDelegate {
    var picked: ((String) -> Void)?
    override var textInputContextIdentifier: String? { "based-emoji" }
    override var textInputMode: UITextInputMode? { UITextInputMode.activeInputModes.first { $0.primaryLanguage == "emoji" } ?? super.textInputMode }

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        alpha = 0.02
        tintColor = .clear
        isAccessibilityElement = false
    }
    required init?(coder: NSCoder) { nil }

    func textField(_ field: UITextField, shouldChangeCharactersIn range: NSRange, replacementString text: String) -> Bool {
        guard let first = text.first, first.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || $0.value == 0xFE0F }) else { return false }
        picked?(String(first))
        resignFirstResponder()
        return false
    }
}

/// The title of a page is one line, wherever the words come from. The breaks go before iOS puts the words in: refusing
/// them afterwards and writing something else leaves iOS with a wrong memory for undo, and that ends the app (#681).
final class TitleField: UITextView, UITextPasteDelegate {
    /// The lines as one. Nil if there is no break in the words.
    static func line(_ words: String) -> String? {
        // Not only "\n": lines from Windows end in "\r\n", which Swift counts as one other character.
        guard words.contains(where: \.isNewline) else { return nil }
        return words.split(whereSeparator: \.isNewline).joined(separator: " ")
    }

    /// Set from outside, so nothing that undo remembers is there any more.
    override var text: String! {
        get { super.text }
        set {
            super.text = newValue
            undoManager?.removeAllActions()
        }
    }

    /// Dictation and other keyboards. A single "\n" is the Return key.
    override func insertText(_ words: String) {
        guard words != "\n", let line = Self.line(words) else { return super.insertText(words) }
        if !line.isEmpty { super.insertText(line) }
    }
    /// Text replacement, corrections and suggestions.
    override func replace(_ range: UITextRange, withText words: String) {
        super.replace(range, withText: Self.line(words) ?? words)
    }

    /// Everything that is pasted or dropped, from the menu, the keyboard or another app.
    func textPasteConfigurationSupporting(_ field: UITextPasteConfigurationSupporting, transform item: UITextPasteItem) {
        guard item.itemProvider.canLoadObject(ofClass: NSString.self) else { return item.setDefaultResult() }
        _ = item.itemProvider.loadObject(ofClass: NSString.self) { words, _ in
            let words = words as? String
            DispatchQueue.main.async {
                guard let words, let line = Self.line(words) else { return item.setDefaultResult() }
                if line.isEmpty { item.setNoResult() } else { item.setResult(string: line) }
            }
        }
    }
}

/// Cover, icon, title and the quiet line below it.
final class PageHeader: UIView, UITextViewDelegate {
    var renamed: ((String) -> Void)?
    /// Return in the title: what stood behind the caret goes on in the text.
    var left: ((String) -> Void)?
    /// Whether the text below can take what Return sends there. Until then the title stays whole.
    var ready: (() -> Bool)?
    var iconPicked: ((String) -> Void)?
    var resized: (() -> Void)?
    let title = TitleField()
    private let hint = UILabel()
    private let detail = UILabel()
    private let cover = UIImageView()
    private let icon = UIButton(type: .system)
    private let emoji = EmojiField()
    private var model: PageModel?
    /// The title written here that the workspace has not confirmed yet.
    private var said: String?
    /// The workspace didn’t take this title. It stays here until it does, or until it is given up.
    var unsaved: String?
    /// The part of the cover that lies under the clock and the bar.
    var above: CGFloat = 0 { didSet { if above != oldValue { setNeedsLayout() } } }
    var margin: CGFloat = 20
    private var editable: Bool { model?.readOnly != true }

    override init(frame: CGRect) {
        super.init(frame: frame)
        cover.contentMode = .scaleAspectFill
        cover.clipsToBounds = true
        cover.backgroundColor = Palette.wellColor
        title.delegate = self
        title.pasteDelegate = title
        title.isScrollEnabled = false
        title.backgroundColor = .clear
        title.textContainerInset = .zero
        title.textContainer.lineFragmentPadding = 0
        title.returnKeyType = .next
        title.adjustsFontForContentSizeCategory = false
        // Otherwise the bar of the text, in which the header lies, would stand above this keyboard too.
        title.inputAccessoryView = UIView()
        emoji.inputAccessoryView = UIView()
        title.accessibilityIdentifier = "page-title"
        title.accessibilityLabel = "Title"
        hint.text = "Untitled"
        hint.textColor = Palette.quietColor
        hint.isAccessibilityElement = false
        detail.textColor = Palette.quietColor
        detail.numberOfLines = 0
        icon.accessibilityLabel = "Change icon"
        icon.accessibilityIdentifier = "page-icon"
        icon.contentHorizontalAlignment = .leading
        emoji.picked = { [weak self] in self?.iconPicked?($0) }
        for view in [cover, emoji, icon, hint, title, detail] { addSubview(view) }
        fonts()
    }
    required init?(coder: NSCoder) { nil }

    func fonts() {
        title.font = UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: .systemFont(ofSize: 32, weight: .bold))
        hint.font = title.font
        detail.font = .preferredFont(forTextStyle: .subheadline)
    }

    func show(_ next: PageModel, store: ScreenStore) {
        let old = model
        model = next
        if next.title == said { said = nil }
        title.isEditable = next.readOnly != true
        // Who is writing sees what they write; the answers come later than the next key.
        // What was written and has no answer yet stays, too: it may still be refused.
        if !title.isFirstResponder, said == nil, title.text != unsaved ?? next.title { title.text = unsaved ?? next.title }
        detail.text = next.detail
        if old?.cover != next.cover {
            cover.image = nil
            if let source = next.cover { PagePictures.shared.load(source, from: store) { [weak self] in if self?.model?.cover == source { self?.cover.image = $0 } } }
        }
        if old?.iconImage != next.iconImage, let source = next.iconImage {
            PagePictures.shared.load(source, from: store) { [weak self] image in
                guard let self, self.model?.iconImage == source else { return }
                self.icon.setImage(image?.preparingThumbnail(of: CGSize(width: 144, height: 144))?.withRenderingMode(.alwaysOriginal), for: .normal)
                self.icon.imageView?.contentMode = .scaleAspectFit
            }
        }
        sign()
        setNeedsLayout()
        resized?()
    }

    /// The icon. Without one there is only a quiet "Add icon", and only while the title is being written.
    private func sign() {
        guard let model else { return }
        let has = model.icon != nil || model.iconImage != nil
        icon.isHidden = !has && !(editable && title.isFirstResponder)
        if model.iconImage == nil { icon.setImage(has ? nil : UIImage(systemName: "face.smiling", withConfiguration: UIImage.SymbolConfiguration(textStyle: .subheadline)), for: .normal) }
        icon.setTitle(model.iconImage != nil ? nil : model.icon ?? " Add icon", for: .normal)
        icon.titleLabel?.font = has ? .systemFont(ofSize: 52) : .preferredFont(forTextStyle: .subheadline)
        icon.tintColor = Palette.quietColor
        icon.isUserInteractionEnabled = editable
        let choose = UIAction(title: "Change icon", image: Sign.image("face.smiling")) { [weak self] _ in self?.emoji.becomeFirstResponder() }
        let remove = UIAction(title: "Remove icon", image: Sign.image("trash"), attributes: .destructive) { [weak self] _ in self?.iconPicked?("") }
        icon.menu = has ? UIMenu(children: [choose, remove]) : nil
        icon.showsMenuAsPrimaryAction = has
        icon.removeTarget(nil, action: nil, for: .touchUpInside)
        if !has { icon.addTarget(self, action: #selector(choosing), for: .touchUpInside) }
    }
    @objc private func choosing() { emoji.becomeFirstResponder() }

    /// Lays everything out for a width and says how high it is.
    func fit(_ width: CGFloat) -> CGFloat {
        let room = width - margin * 2
        var y: CGFloat = 8
        cover.isHidden = model?.cover == nil
        if !cover.isHidden {
            cover.frame = CGRect(x: 0, y: -above, width: width, height: above + 132)
            y = 132 + 16
        }
        if !icon.isHidden {
            let has = model?.icon != nil || model?.iconImage != nil
            if has, !cover.isHidden { y -= 48 }
            let words = has ? CGSize.zero : icon.intrinsicContentSize
            icon.frame = CGRect(x: margin, y: y, width: has ? 72 : min(room, max(140, ceil(words.width))), height: has ? 72 : max(44, ceil(words.height)))
            y = icon.frame.maxY + (has ? 6 : 0)
        }
        emoji.frame = CGRect(x: margin, y: y, width: 1, height: 1)
        let height = max(ceil(title.sizeThatFits(CGSize(width: room, height: .greatestFiniteMagnitude)).height), ceil(title.font?.lineHeight ?? 38))
        title.frame = CGRect(x: margin, y: y, width: room, height: height)
        hint.frame = CGRect(x: margin, y: y, width: room, height: ceil(hint.font.lineHeight))
        hint.isHidden = !title.text.isEmpty
        y += height + 4
        detail.isHidden = (detail.text ?? "").isEmpty
        if !detail.isHidden {
            detail.frame = CGRect(x: margin, y: y, width: room, height: ceil(detail.sizeThatFits(CGSize(width: room, height: .greatestFiniteMagnitude)).height))
            y = detail.frame.maxY
        }
        return y + 14
    }

    /// Where the title ends: from there on the bar shows it.
    var end: CGFloat { title.frame.maxY }

    /// "Add icon" moves the title down. That has to wait until iOS has placed the caret where the finger was.
    func textViewDidBeginEditing(_ view: UITextView) {
        DispatchQueue.main.async { [weak self] in self?.sign(); self?.resized?() }
    }
    func textViewDidEndEditing(_ view: UITextView) {
        sign()
        // Somebody else may have renamed the page meanwhile. Who only looked in here sees that now.
        if let model, unsaved == nil, title.text != model.title, said == nil || title.text.isEmpty { title.text = model.title }
        resized?()
    }
    func textViewDidChange(_ view: UITextView) {
        if view.markedTextRange == nil {
            // A way in that TitleField does not know: better no undo than a title of several lines.
            if let line = TitleField.line(view.text) { view.text = line }
            wrote(view.text)
        }
        resized?()
    }
    /// The workspace has this title now. Its answer may be here before the title itself.
    func arrived(_ text: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            guard let self, self.said == text else { return }
            self.said = nil
            if let model = self.model, !self.title.isFirstResponder, self.unsaved == nil, self.title.text != model.title { self.title.text = model.title; self.resized?() }
        }
    }

    /// Given up: what the workspace says counts again.
    func forget() {
        said = nil
        unsaved = nil
        if let model { title.text = model.title }
        resized?()
    }

    /// Not "rename": iOS has an action of that name for every view, Swift takes it for this one, and nobody answers it.
    private func wrote(_ text: String) {
        said = text
        renamed?(text)
    }
    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        // Return. Words with breaks in them are TitleField's business.
        guard text == "\n" else { return true }
        guard ready?() != false else { return false }
        let whole = view.text as NSString
        let rest = whole.substring(from: range.upperBound)
        view.text = whole.substring(to: range.location)
        wrote(view.text)
        resized?()
        left?(rest)
        return false
    }
}

/// Above the keyboard: what can be done with the text, and what "/" and "@" offer.
final class PageBar: UIView {
    enum Tool: Hashable { case insert, turn, todo, mark(String), link, color, outdent, indent, up, down, mention, undo, redo, more, close }
    var tapped: ((Tool) -> Void)?
    var colored: ((String) -> Void)?
    var picked: ((String) -> Void)?
    private var buttons: [Tool: UIButton] = [:]
    private var rows: (UIView & UIContentView)?
    private let plate = UIVisualEffectView(effect: PageBar.glass())
    private let strip = UIScrollView()
    /// Holds the tools and lets them run out at the right: there are more behind the edge.
    private let shade = UIView(), fade = CAGradientLayer()
    private let stack = UIStackView()
    private var shown: [PageSuggestion] = []
    private static let bar: CGFloat = 48

    private static func glass() -> UIVisualEffect {
        if #available(iOS 26, *) { return UIGlassEffect() }
        return UIBlurEffect(style: .systemChromeMaterial)
    }

    /// Before iOS 26 the bar is a strip across the screen, since then a floating one.
    private static var floats: Bool {
        if #available(iOS 26, *) { return true }
        return false
    }

    static let kinds: [(id: String, title: String, symbol: String)] = [
        ("text", "Text", "textformat"), ("heading1", "Heading 1", "textformat.size.larger"), ("heading2", "Heading 2", "textformat.size"), ("heading3", "Heading 3", "textformat.size.smaller"),
        ("todo", "To-do", "checklist"), ("bulletedList", "Bulleted list", "list.bullet"), ("numberedList", "Numbered list", "list.number"), ("toggle", "Toggle", "chevron.right.circle"),
        ("quote", "Quote", "text.quote"), ("callout", "Callout", "exclamationmark.bubble"), ("code", "Code", "chevron.left.forwardslash.chevron.right")
    ]

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: 320, height: Self.bar + 8))
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(plate)
        strip.showsHorizontalScrollIndicator = false
        strip.contentInset = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 28)
        fade.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        fade.startPoint = CGPoint(x: 0, y: 0.5)
        fade.endPoint = CGPoint(x: 1, y: 0.5)
        shade.layer.mask = fade
        plate.contentView.addSubview(shade)
        shade.addSubview(strip)
        strip.addSubview(stack)
        if Self.floats { plate.layer.cornerRadius = Self.bar / 2; plate.clipsToBounds = true }
        add(.insert, "plus", "Insert")
        add(.turn, "textformat.size", "Turn into")
        add(.todo, "checklist", "To-do")
        add(.mark("b"), "bold", "Bold")
        add(.mark("i"), "italic", "Italic")
        add(.mark("u"), "underline", "Underline")
        add(.mark("s"), "strikethrough", "Strikethrough")
        add(.mark("c"), "chevron.left.forwardslash.chevron.right", "Code")
        add(.link, "link", "Link")
        add(.color, "paintpalette", "Color")
        add(.outdent, "decrease.indent", "Outdent")
        add(.indent, "increase.indent", "Indent")
        add(.up, "arrow.up", "Move up")
        add(.down, "arrow.down", "Move down")
        add(.mention, "at", "Mention")
        add(.undo, "arrow.uturn.backward", "Undo")
        add(.redo, "arrow.uturn.forward", "Redo")
        add(.more, "ellipsis", "More")
        let close = button(.close, "keyboard.chevron.compact.down", "Hide keyboard")
        plate.contentView.addSubview(close)
        func palette(_ title: String, _ tail: String, _ of: [String: UIColor]) -> UIMenu {
            UIMenu(title: title, options: .displayInline, children: BlockStyle.colors.map { name in
                let dot = UIImage(systemName: tail.isEmpty ? "textformat" : "square.fill")?.withTintColor(of[name] ?? .label, renderingMode: .alwaysOriginal)
                return UIAction(title: name.capitalized, image: dot) { [weak self] _ in self?.colored?(name + tail) }
            })
        }
        buttons[.color]?.menu = UIMenu(children: [
            UIAction(title: "Default", image: Sign.image("textformat")) { [weak self] _ in self?.colored?("") },
            UIMenu(title: "Text color", children: [palette("", "", Palette.inks)]), UIMenu(title: "Background", children: [palette("", "Background", Palette.grounds)])
        ])
        // Above the keyboard a menu opens upwards, and iOS would turn it around.
        buttons[.color]?.preferredMenuElementOrder = .fixed
        buttons[.color]?.showsMenuAsPrimaryAction = true
    }
    required init?(coder: NSCoder) { nil }

    func menu(more items: [UIMenuElement]) {
        buttons[.more]?.menu = UIMenu(children: items)
        buttons[.more]?.preferredMenuElementOrder = .fixed
        buttons[.more]?.showsMenuAsPrimaryAction = true
    }

    private func button(_ tool: Tool, _ symbol: String, _ label: String) -> UIButton {
        var look = UIButton.Configuration.plain()
        look.image = UIImage(systemName: symbol)
        look.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)
        look.baseForegroundColor = .label
        look.contentInsets = .zero
        look.background.cornerRadius = 10
        look.background.backgroundInsets = NSDirectionalEdgeInsets(top: 6, leading: 3, bottom: 6, trailing: 3)
        let made = UIButton(configuration: look)
        made.accessibilityLabel = label
        made.accessibilityIdentifier = "page-" + label
        made.addAction(UIAction { [weak self] _ in Haptics.shared.play(.soft); self?.tapped?(tool) }, for: .touchUpInside)
        buttons[tool] = made
        return made
    }

    private func add(_ tool: Tool, _ symbol: String, _ label: String) {
        let made = button(tool, symbol, label)
        made.widthAnchor.constraint(equalToConstant: 46).isActive = true
        stack.addArrangedSubview(made)
    }

    /// What the text at the caret already is.
    func mark(_ on: Set<Tool>) {
        for (tool, button) in buttons {
            let now = on.contains(tool)
            guard button.isSelected != now else { continue }
            button.isSelected = now
            button.configuration?.background.backgroundColor = now ? Palette.wellColor : .clear
        }
    }

    func suggest(_ next: [PageSuggestion]) {
        guard next != shown else { return }
        shown = next
        if next.isEmpty {
            rows?.removeFromSuperview()
            rows = nil
        } else {
            let look = UIHostingConfiguration { SuggestionList(rows: next) { [weak self] in self?.picked?($0) } }.margins(.all, 0)
            if let rows { rows.configuration = look } else {
                let made = look.makeContentView()
                made.backgroundColor = .clear
                insertSubview(made, belowSubview: plate)
                rows = made
            }
        }
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    private var list: CGFloat { shown.isEmpty ? 0 : min(min(CGFloat(shown.count), 4.5) * SuggestionList.row, 240) + 8 }
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: list + Self.bar + (Self.floats ? 8 : 0)) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side: CGFloat = Self.floats ? 10 : 0, top = list
        rows?.frame = CGRect(x: 10, y: 0, width: bounds.width - 20, height: top - 8)
        plate.frame = CGRect(x: side, y: top, width: bounds.width - side * 2, height: Self.bar)
        buttons[.close]?.frame = CGRect(x: plate.bounds.width - 52, y: 0, width: 48, height: Self.bar)
        shade.frame = CGRect(x: 0, y: 0, width: plate.bounds.width - 54, height: Self.bar)
        strip.frame = shade.bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fade.frame = shade.bounds
        fade.locations = [0, NSNumber(value: Double(max(0, 1 - 28 / max(1, shade.bounds.width)))), 1]
        CATransaction.commit()
        let width = CGFloat(stack.arrangedSubviews.count) * 46
        stack.frame = CGRect(x: 0, y: 0, width: width, height: Self.bar)
        strip.contentSize = CGSize(width: width, height: Self.bar)
    }
}

/// What "/" and "@" offer.
struct SuggestionList: View {
    let rows: [PageSuggestion]
    let pick: (String) -> Void
    @Environment(\.colorScheme) private var scheme
    private static let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
    /// One line with room around it. Large text makes it higher, or the lines would run into each other.
    @MainActor static var row: CGFloat { max(48, ceil(UIFont.preferredFont(forTextStyle: .body).lineHeight) + 14) }
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(rows) { row in
                    Button { Haptics.shared.play(.soft); pick(row.id) } label: {
                        HStack(spacing: 10) {
                            LeadView(lead: row.lead)
                            Text(row.title).font(.body).lineLimit(1)
                            if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(1) }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 12).frame(height: Self.row).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityIdentifier("page-suggestion")
                }
            }
        }
        .foregroundStyle(.primary)
        .clipShape(Self.shape)
        // In light the paper below is as white as the list. In dark its surface is lighter than the page.
        .background { Self.shape.fill(Palette.panel).shadow(color: scheme == .dark ? .clear : Palette.quiet.opacity(0.3), radius: 10, y: 2) }
        .overlay(Self.shape.strokeBorder(Palette.raised, lineWidth: 1))
    }
}

/// The pages that lead here.
struct PageLinks: View {
    let title: String
    let rows: [RowModel]
    let tap: (RowModel) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Divider().padding(.bottom, 12)
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet).padding(.bottom, 4)
            ForEach(rows) { row in
                Button { tap(row) } label: { RowLine(row: row).frame(minHeight: 44) }.buttonStyle(PressStyle())
            }
        }
        .tint(.primary)
    }
}
