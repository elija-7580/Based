// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// Holds the screens drawn by SwiftUI. It lies behind the web view, which is transparent there: a page, a sheet or a
/// hint of the workspace covers it, and a page pushed aside uncovers the screen it came from.
final class ScreenStage: UIViewController {
    private let store: ScreenStore
    private var hosts: [String: UIViewController] = [:]
    private var watch: NSKeyValueObservation?
    private(set) weak var list: UIScrollView?
    /// The screen drawn last. It stays while the workspace shows a page of its own above.
    private(set) var screen: String?
    /// The one below the search: closing it uncovers Home or the inbox again.
    private var base: String?
    /// True once the large title has gone under the bar.
    private(set) var scrolled = false
    var changed: (() -> Void)?

    init(store: ScreenStore) {
        self.store = store
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.groundColor
    }

    func show(_ name: String?) {
        guard let name = name ?? (screen == "search" ? base : nil) else { return }
        if name != "search" { base = name }
        guard name != screen, let host = hosts[name] ?? make(name) else { return }
        screen = name
        for (id, other) in hosts { other.view.isHidden = id != name }
        view.bringSubviewToFront(host.view)
        follow()
    }

    private func make(_ name: String) -> UIViewController? {
        let made: UIViewController
        switch name {
        case "home": made = UIHostingController(rootView: HomeScreen(store: store))
        case "inbox": made = UIHostingController(rootView: InboxScreen(store: store))
        case "search": made = UIHostingController(rootView: SearchScreen(store: store))
        default: return nil
        }
        hosts[name] = made
        addChild(made)
        made.view.backgroundColor = .clear
        made.view.frame = view.bounds
        made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(made.view)
        made.didMove(toParent: self)
        return made
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        follow()
    }

    /// SwiftUI makes its list when it draws, so the first look may come too early.
    private func follow() {
        guard let screen, let host = hosts[screen] else { return }
        let found = Self.list(in: host.view)
        guard found !== list || found == nil else { return }
        list = found
        watch = found?.observe(\.contentOffset, options: [.initial, .new]) { [weak self] scroll, _ in self?.moved(scroll) }
        if found == nil { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.follow() } }
        changed?()
    }

    private func moved(_ scroll: UIScrollView) {
        let next = scroll.contentOffset.y + scroll.adjustedContentInset.top > 44
        guard next != scrolled else { return }
        scrolled = next
        changed?()
    }

    private static func list(in view: UIView) -> UIScrollView? {
        if let found = view as? UICollectionView { return found }
        for child in view.subviews { if let found = list(in: child) { return found } }
        return nil
    }

    func toTop() {
        guard let list else { return }
        list.setContentOffset(CGPoint(x: 0, y: -list.adjustedContentInset.top), animated: !UIAccessibility.isReduceMotionEnabled)
    }
}

/// The two sheets of iOS: "Ask Based" and a request of the inbox. They open and close with what the workspace says; pulled
/// down by hand, they tell it.
@MainActor
final class ScreenSheets: NSObject, UIAdaptivePresentationControllerDelegate {
    private enum Kind { case ask, request }
    private let store: ScreenStore
    private let top: () -> UIViewController?
    private var shown: (kind: Kind, sheet: UIViewController)?
    private var closing = false

    init(store: ScreenStore, top: @escaping () -> UIViewController?) {
        self.store = store
        self.top = top
    }

    func update() {
        let wanted: Kind? = store.ask != nil ? .ask : store.request != nil ? .request : nil
        if let shown {
            if shown.kind == wanted {
                if shown.kind == .ask, store.ask?.answer.isEmpty == false { grow(shown.sheet) }
                return
            }
            guard !closing else { return }
            closing = true
            shown.sheet.dismiss(animated: true) { [weak self] in
                self?.shown = nil
                self?.closing = false
                self?.grown = false
                self?.update()
            }
            return
        }
        guard let wanted, let top = top() else { return }
        let sheet: UIViewController = wanted == .ask ? UIHostingController(rootView: AskSheet(store: store)) : UIHostingController(rootView: RequestSheet(store: store))
        sheet.modalPresentationStyle = .pageSheet
        sheet.overrideUserInterfaceStyle = top.view.window?.rootViewController?.overrideUserInterfaceStyle ?? .unspecified
        if let look = sheet.sheetPresentationController {
            // Half the screen cuts off "Deny" and "Allow", and a request is there to be decided.
            let half: UISheetPresentationController.Detent = wanted == .ask ? .medium() : .custom { $0.maximumDetentValue * 0.72 }
            look.detents = [half, .large()]
            look.prefersGrabberVisible = true
            look.prefersScrollingExpandsWhenScrolledToEdge = true
            if wanted == .ask, store.ask?.answer.isEmpty == false { look.selectedDetentIdentifier = .large }
        }
        sheet.presentationController?.delegate = self
        shown = (wanted, sheet)
        top.present(sheet, animated: true)
    }

    private func grow(_ sheet: UIViewController) {
        guard let look = sheet.sheetPresentationController, look.selectedDetentIdentifier != .large, !grown else { return }
        grown = true
        look.animateChanges { look.selectedDetentIdentifier = .large }
    }
    /// An answer opens the sheet fully once. Pulled down again, it stays where the hand left it.
    private var grown = false

    func presentationControllerDidDismiss(_ controller: UIPresentationController) {
        guard let shown else { return }
        self.shown = nil
        grown = false
        store.act(shown.kind == .ask ? .ask : .request, "close")
    }
}
