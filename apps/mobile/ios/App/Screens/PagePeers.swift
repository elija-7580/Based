// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// Where others are writing on this page: a line in ink, a tinted selection, and for three seconds after every move the
/// name (docs/design/elements.md, "Schreibmarken der anderen"). Only what is on the screen is drawn. In return it tells
/// the workspace where the caret here stands. All of it is live only, nothing is stored.
@MainActor
final class PagePeers {
    private unowned let field: PageField
    private unowned let doc: PageDoc
    private let said: (_ block: String?, _ from: Int, _ to: Int) -> Void
    private var marks: [String: PeerMark] = [:]
    /// The own caret as it was told last, and whether the next one is already on its way.
    private var told: (block: String, from: Int, to: Int)?
    private var telling = false
    private var stale = true

    init(field: PageField, doc: PageDoc, said: @escaping (_ block: String?, _ from: Int, _ to: Int) -> Void) {
        self.field = field
        self.doc = doc
        self.said = said
    }

    func changed() {
        let now = doc.peers ?? []
        for (id, mark) in marks where !now.contains(where: { $0.id == id }) {
            mark.leave()
            marks[id] = nil
        }
        for peer in now {
            let mark = marks[peer.id] ?? PeerMark()
            marks[peer.id] = mark
            mark.show(peer)
        }
        if doc.peers == nil { told = nil; stale = true } else if stale { stale = false; tell() }
        place()
    }

    /// The text changed. Its lines have moved, and the layout asks for the new places by itself.
    func moved() { if !marks.isEmpty { field.setNeedsLayout() } }

    func place() {
        guard !marks.isEmpty else { return }
        guard let layout = field.textLayoutManager, let shown = layout.textViewportLayoutController.viewportRange else {
            for mark in marks.values { mark.hide() }
            return
        }
        var starts: [String: Int] = [:]
        layout.enumerateTextLayoutFragments(from: shown.location, options: []) { fragment in
            guard fragment.rangeInElement.location.compare(shown.endLocation) == .orderedAscending else { return false }
            if let line = fragment as? BlockFragment, starts[line.style.look.id] == nil {
                starts[line.style.look.id] = layout.offset(from: layout.documentRange.location, to: line.rangeInElement.location)
            }
            return true
        }
        let text = field.textStorage.string as NSString
        for mark in marks.values {
            guard let peer = mark.peer, let start = starts[peer.block], start <= text.length else { mark.hide(); continue }
            let line = text.paragraphRange(for: NSRange(location: start, length: 0))
            // Behind the break at its end begins the next block.
            let ends = line.length > 0 && text.character(at: line.upperBound - 1) == 10 ? line.upperBound - 1 : line.upperBound
            let from = min(start + peer.from, ends), to = min(start + peer.to, ends)
            guard let first = field.position(from: field.beginningOfDocument, offset: from), let last = field.position(from: field.beginningOfDocument, offset: to) else { mark.hide(); continue }
            let caret = field.caretRect(for: last)
            guard caret.minY.isFinite, caret.height.isFinite, caret.height > 0 else { mark.hide(); continue }
            let chosen = from < to ? field.textRange(from: first, to: last).map { field.selectionRects(for: $0).map(\.rect).filter { $0.width > 0 && $0.height > 0 } } ?? [] : []
            mark.put(caret, chosen, in: field)
        }
    }

    /// The caret here has moved. Several changes of one moment go out as one, once the text is what it should be.
    func tell() {
        guard doc.peers != nil, !telling else { return }
        telling = true
        DispatchQueue.main.async { [weak self] in self?.send() }
    }

    private func send() {
        telling = false
        guard doc.peers != nil else { return }
        guard let now = here() else {
            if told != nil { told = nil; said(nil, 0, 0) }
            return
        }
        if let told, told == now { return }
        told = now
        said(now.block, now.from, now.to)
    }

    private func here() -> (block: String, from: Int, to: Int)? {
        let storage = field.textStorage, at = field.selectedRange
        guard field.isFirstResponder, field.isEditable, at.upperBound <= storage.length, storage.length > 0 else { return nil }
        // A selection over several blocks stands where it began.
        let line = (storage.string as NSString).paragraphRange(for: NSRange(location: at.location, length: 0))
        guard line.location < storage.length, let block = storage.attribute(.block, at: line.location, effectiveRange: nil) as? BlockStyle, !block.look.id.isEmpty else { return nil }
        let end = max(at.location, min(at.upperBound, line.upperBound - 1))
        return (block.look.id, at.location - line.location, end - line.location)
    }
}

/// One of them.
@MainActor
private final class PeerMark {
    private(set) var peer: PeerModel?
    private let caret = UIView()
    private let dot = UIView()
    private let name = PeerName()
    private var tints: [UIView] = []
    private var quiet: Task<Void, Never>?

    init() {
        caret.backgroundColor = .label
        caret.layer.cornerRadius = 1
        caret.isAccessibilityElement = false
        dot.layer.cornerRadius = 4
        dot.layer.borderWidth = 1
        for view in [caret, dot, name] { view.isUserInteractionEnabled = false }
        name.accessibilityIdentifier = "page-peer"
    }

    func show(_ next: PeerModel) {
        let old = peer
        peer = next
        let ground = Palette.desks[next.tone] ?? Palette.wellColor
        dot.backgroundColor = ground
        dot.layer.borderColor = Palette.inkColor.cgColor
        name.backgroundColor = ground
        if name.text != next.name { name.text = next.name; name.accessibilityLabel = "\(next.name) is here" }
        for view in tints { view.backgroundColor = ground }
        if old?.block != next.block || old?.from != next.from || old?.to != next.to { call() }
    }

    /// The name, until nothing has moved for three seconds. Longer it would cover the line above.
    private func call() {
        quiet?.cancel()
        fade(name: 1)
        quiet = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            self?.fade(name: 0)
        }
    }

    private func fade(name alpha: CGFloat) {
        UIView.animate(withDuration: 0.12, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) { [name, dot] in
            name.alpha = alpha
            dot.alpha = 1 - alpha
        }
    }

    func put(_ at: CGRect, _ chosen: [CGRect], in field: UIView) {
        UIView.performWithoutAnimation {
            while tints.count < chosen.count {
                let made = UIView()
                made.isUserInteractionEnabled = false
                made.alpha = 0.35
                made.layer.cornerRadius = 2
                made.backgroundColor = name.backgroundColor
                tints.append(made)
            }
            for (index, view) in tints.enumerated() {
                view.isHidden = index >= chosen.count
                if index < chosen.count { view.frame = chosen[index] }
            }
            caret.frame = CGRect(x: at.midX - 1, y: at.minY, width: 2, height: at.height)
            dot.frame = CGRect(x: at.midX - 4, y: at.minY - 6, width: 8, height: 8)
            let size = name.intrinsicContentSize, width = min(size.width, field.bounds.width - 16)
            // At the right edge it stays inside the screen.
            name.frame = CGRect(x: max(8, min(at.midX - 1, field.bounds.width - 8 - width)), y: at.minY - size.height + 2, width: width, height: size.height)
            for view in tints + [caret, dot, name] {
                if view.superview !== field { field.addSubview(view) }
            }
            for view in [caret, dot, name] { view.isHidden = false }
        }
    }

    func hide() { for view in tints + [caret, dot, name] { view.isHidden = true } }

    func leave() {
        quiet?.cancel()
        for view in tints + [caret, dot, name] { view.removeFromSuperview() }
    }
}

private final class PeerName: UILabel {
    init() {
        super.init(frame: .zero)
        font = UIFontMetrics(forTextStyle: .caption1).scaledFont(for: .systemFont(ofSize: 12, weight: .semibold), maximumPointSize: 20)
        textColor = Palette.inkColor
        textAlignment = .center
        layer.cornerRadius = 6
        clipsToBounds = true
        isAccessibilityElement = true
    }
    required init?(coder: NSCoder) { nil }
    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(width: ceil(size.width) + 16, height: ceil(size.height) + 2)
    }
}
