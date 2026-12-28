// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import OSLog
import SwiftUI
import UIKit

/// Holds the screens drawn by SwiftUI. It lies behind the web view, which is transparent there: a page, a sheet or a
/// hint of the workspace covers it, and a page pushed aside uncovers the screen it came from.
final class ScreenStage: UIViewController, UIGestureRecognizerDelegate {
    private let store: ScreenStore
    private var hosts: [String: UIViewController] = [:]
    private var watch: NSKeyValueObservation?
    private(set) weak var list: UIScrollView?
    /// The screen drawn last. It stays while the workspace shows a page of its own above.
    private(set) var screen: String? { didSet { store.open = screen } }
    /// The one below the search: closing it uncovers Home or the inbox again.
    private var base: String?
    /// True once the large title has gone under the bar.
    private(set) var scrolled = false
    var changed: (() -> Void)?
    /// Goes back where the workspace came from. Nil when there is nothing before.
    var back: (() -> Void)?
    /// Goes to the place beside this one: -1 before it, 1 after it.
    var beside: ((Int) -> Void)?
    /// Deeper than the start of a place. Only there the edges belong to the way back.
    var rests = false
    /// Off in the settings: then no edge moves anything.
    var swipes = true
    /// The screen a list was opened from, when SwiftUI drew that one too: it lies below while the finger pulls.
    private var from: [String: String] = [:]
    /// The lists and pages seen last, the newest at the end.
    private var deep: [String] = []
    private static let kept = 6
    /// Lists, pages and conversations lie deeper than Home, the inbox and the search.
    static func isDeep(_ screen: String?) -> Bool {
        guard let screen else { return false }
        return screen == "calendar" || screen == "graph" || ["list:", "page:", "thread:", "chat:", "panel:", "board:"].contains { screen.hasPrefix($0) }
    }
    static func isThread(_ screen: String?) -> Bool { screen?.hasPrefix("thread:") == true }
    static func isChat(_ screen: String?) -> Bool { screen?.hasPrefix("chat:") == true }
    static func isBoard(_ screen: String?) -> Bool { screen?.hasPrefix("board:") == true }
    private var slide: UIViewPropertyAnimator?
    /// The finger has already moved the screens, the workspace only follows.
    private var pulled = false
    private var looks = 0
    private var layout: ListModel.Layout?
    /// Where the large title of a screen ends, counted from the top of its content (`TitleMark`).
    private var titles: [String: CGFloat] = [:]
    private lazy var edge: UIScreenEdgePanGestureRecognizer = {
        let made = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(pull))
        made.edges = .left
        made.delegate = self
        return made
    }()
    private lazy var far: UIScreenEdgePanGestureRecognizer = {
        let made = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(aside))
        made.edges = .right
        made.delegate = self
        return made
    }()

    init(store: ScreenStore) {
        self.store = store
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.groundColor
        view.clipsToBounds = true
        view.addGestureRecognizer(edge)
        view.addGestureRecognizer(far)
    }

    /// `step` says how the workspace got there: 1 deeper, -1 back, 0 from a page of its own. `beside`: another place, 1 to
    /// the right of the last one and -1 to its left.
    func show(_ name: String?, step: Int = 0, beside side: Int = 0) {
        guard let name = name ?? (screen == "search" ? base : nil) else { return }
        // Closing the search uncovers what was there: it keeps its place and the way it came.
        let uncovers = screen == "search" && base == name
        if name != "search" { base = name }
        guard name != screen, let host = hosts[name] ?? make(name) else { return }
        settle()
        let old = screen.flatMap { hosts[$0] }
        old?.view.endWriting()
        // From one list back to the one it was opened from.
        let step = step > 0 && screen.flatMap({ from[$0] }) == name ? -1 : step
        // The next conversation takes the place of the last one: back leads to the same list.
        let next = Self.isThread(screen) && Self.isThread(name)
        if next { from[name] = screen.flatMap { from[$0] } } else if step > 0, let screen { from[name] = screen } else if step == 0, !uncovers { from[name] = nil }
        screen = name
        looks = 0
        host.view.isHidden = false
        if step != 0 || side != 0, !next, !pulled, let old, !UIAccessibility.isReduceMotionEnabled { move(old.view, host.view, side != 0 ? side : step, whole: side != 0) } else { rest() }
        pulled = false
        remember(name)
        follow()
        // Areas share one panel (agents and projects): opened anew it begins at its top, on the way back it stays.
        if name.hasPrefix("panel:"), step >= 0, !uncovers { settle(name, until: .now + Self.rest) }
    }

    /// Room at the bottom that the search does not leave free, though the screen below it keeps it.
    func free(_ room: CGFloat) {
        guard let host = hosts["search"], host.additionalSafeAreaInsets.bottom != -room else { return }
        host.additionalSafeAreaInsets.bottom = -room
    }

    /// Only the open screen, at its place.
    private func rest() {
        for (id, host) in hosts { host.view.isHidden = id != screen; host.view.transform = .identity; if id != screen { (host as? PageScreen)?.things.leave() } }
        if let screen, let host = hosts[screen] { view.bringSubviewToFront(host.view) }
    }

    private func settle() {
        slide?.stopAnimation(true)
        slide = nil
        rest()
    }

    /// Deeper comes in from the right, back leaves to the right, the one below moves a little (as in every app of iOS).
    /// Places lie side by side: there both move the `whole` way.
    private func move(_ old: UIView, _ next: UIView, _ step: Int, whole: Bool = false) {
        let width = view.bounds.width
        view.bringSubviewToFront(step > 0 ? next : old)
        let away = CGAffineTransform(translationX: width, y: 0), aside = CGAffineTransform(translationX: -width * (whole ? 1 : 0.3), y: 0)
        next.transform = step > 0 ? away : aside
        let run = UIViewPropertyAnimator(duration: 0.38, dampingRatio: 1) {
            next.transform = .identity
            old.transform = step > 0 ? aside : away
        }
        run.addCompletion { [weak self] _ in self?.slide = nil; self?.rest() }
        slide = run
        run.startAnimation()
    }

    /// A few lists and pages stay with their place, older ones are made anew.
    private func remember(_ name: String) {
        guard Self.isDeep(name) else { return }
        deep.removeAll { $0 == name }
        deep.append(name)
        while deep.count > Self.kept {
            let old = deep.removeFirst()
            from[old] = nil
            titles[old] = nil
            store.forget(old)
            guard let host = hosts.removeValue(forKey: old) else { continue }
            host.willMove(toParent: nil)
            host.view.removeFromSuperview()
            host.removeFromParent()
        }
    }

    // MARK: Back from the edge

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard swipes else { return false }
        if gesture === far { return !rests && slide == nil }
        let begins = gesture !== edge || (back != nil || !rests) && slide == nil
        #if DEBUG
        if !begins { Self.log.fault("Swipe refused, back \(self.back != nil), rests \(self.rests), sliding \(self.slide != nil)") }
        #endif
        return begins
    }

    #if DEBUG
    /// A swipe from the edge that led nowhere (testWalk, 28.12.2026) says why. If iOS took the finger away although nothing here
    /// changed, the test hears of it, as with a tap (`TouchWitness`).
    private static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "swipe")
    private func tell(_ gesture: UIGestureRecognizer, at x: CGFloat, goes: Bool) {
        guard !goes else { return }
        Self.log.fault("Swipe \(gesture.state == .ended ? "ended" : "cancelled", privacy: .public) at \(Int(x)) of \(Int(self.view.bounds.width))")
        guard gesture.state == .cancelled, UIApplication.shared.applicationState == .active, view.window != nil else { return }
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("com.friedrich-ulrich.based.next.finger-lost" as CFString), nil, nil, true)
    }
    #endif

    /// The list and its swipes wait for the edge.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { gesture === edge || gesture === far && !rests }

    /// From the edge at the start of a place: over to the one beside it, once the finger means it.
    @objc private func aside(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .changed, abs(gesture.translation(in: view).x) > 36 else { return }
        gesture.isEnabled = false
        gesture.isEnabled = true
        beside?(gesture === far ? 1 : -1)
    }

    /// The screen the finger began to pull.
    private var pulling: String?

    @objc private func pull(_ gesture: UIScreenEdgePanGestureRecognizer) {
        if gesture.state == .began { pulling = rests ? screen : nil }
        guard rests else { if pulling == nil { aside(gesture) }; return }
        // Another screen has come under the finger: the way back it began with isn't the way back from here.
        guard let screen, screen == pulling, let over = hosts[screen]?.view else { return }
        let width = view.bounds.width, x = max(0, gesture.translation(in: view).x)
        let below = from[screen].flatMap { hosts[$0]?.view }
        switch gesture.state {
        case .began, .changed:
            guard let below else { return }
            below.isHidden = false
            over.transform = CGAffineTransform(translationX: x, y: 0)
            below.transform = CGAffineTransform(translationX: -width * 0.3 * (1 - x / width), y: 0)
        case .ended, .cancelled, .failed:
            let goes = gesture.state == .ended && (x > width * 0.4 || gesture.velocity(in: view).x > 500)
            #if DEBUG
            tell(gesture, at: x, goes: goes)
            #endif
            guard let below else { if goes { Haptics.shared.play(.soft); back?() }; return }
            if goes { Haptics.shared.play(.soft) }
            let left = goes ? width - x : x
            let run = UIViewPropertyAnimator(duration: max(0.15, 0.38 * left / width), dampingRatio: 1) {
                over.transform = goes ? CGAffineTransform(translationX: width, y: 0) : .identity
                below.transform = goes ? .identity : CGAffineTransform(translationX: -width * 0.3, y: 0)
            }
            run.addCompletion { [weak self] _ in
                guard let self else { return }
                self.slide = nil
                guard goes, self.screen == screen else { self.rest(); return }
                self.pulled = true
                self.back?()
                // The workspace may have stayed ("Save or discard?"): the screen comes back.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                    guard let self, self.pulled else { return }
                    self.pulled = false
                    self.rest()
                }
            }
            slide = run
            run.startAnimation()
        default: break
        }
    }

    private func make(_ name: String) -> UIViewController? {
        let made: UIViewController
        switch name {
        case "home": made = UIHostingController(rootView: HomeScreen(store: store))
        case "inbox": made = UIHostingController(rootView: InboxScreen(store: store))
        case "calendar": made = UIHostingController(rootView: CalendarScreen(store: store))
        case "graph": made = UIHostingController(rootView: GraphScreen(store: store))
        case "search": made = UIHostingController(rootView: SearchScreen(store: store))
        case let list where list.hasPrefix("list:"): made = UIHostingController(rootView: ListScreen(store: store, page: String(list.dropFirst(5))))
        case let page where page.hasPrefix("page:"): made = PageScreen(store: store, page: String(page.dropFirst(5)))
        case let thread where Self.isThread(thread): made = UIHostingController(rootView: ThreadScreen(store: store, page: String(thread.dropFirst(7))))
        case let chat where Self.isChat(chat): made = UIHostingController(rootView: ChatScreen(store: store))
        case let panel where panel.hasPrefix("panel:"): made = UIHostingController(rootView: PanelScreen(store: store, page: String(panel.dropFirst(6))))
        case let board where Self.isBoard(board): made = UIHostingController(rootView: BoardScreen(store: store, doc: store.board(String(board.dropFirst(6)))))
        default: return nil
        }
        hosts[name] = made
        addChild(made)
        // While one slides over the other, each brings its own ground.
        made.view.backgroundColor = made is PageScreen ? Palette.paperColor : Palette.groundColor
        made.view.frame = view.bounds
        made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(made.view)
        ScreenEdge.add(to: made.view, color: made.view.backgroundColor ?? Palette.groundColor)
        made.didMove(toParent: self)
        return made
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        follow()
    }

    /// A database shown another way brings another list, without the screens being laid out anew.
    func redrawn() {
        let next = screen.flatMap { $0.hasPrefix("list:") ? store.lists[String($0.dropFirst(5))]?.layout : nil }
        guard next != layout else { return }
        layout = next
        looks = 0
        // The old one stays in place until SwiftUI has drawn.
        for wait in [0.05, 0.4, 1, 2.5] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in self?.follow() } }
    }

    /// SwiftUI makes its list when it draws, so the first look may come too early.
    private func follow() {
        guard let screen, let host = hosts[screen] else { return }
        let found = (host as? PageScreen)?.field ?? (Self.isThread(screen) || Self.isChat(screen) || isGallery(screen) ? Self.scroll(in: host.view) : Self.list(in: host.view))
        guard found !== list || found == nil else { return }
        list = found
        watch = found?.observe(\.contentOffset, options: [.initial, .new]) { [weak self] scroll, _ in self?.moved(scroll) }
        // A board has no list of its own: after a second nobody looks for one any more.
        looks = found == nil ? looks + 1 : 0
        // Nor may it keep the small title of the screen before, which had been scrolled.
        if found == nil { scrolled = false }
        if found == nil, looks < 10 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.follow() } }
        changed?()
    }

    /// A panel is read in steps, and its bar comes in between: its first rows ended up below the bar before anyone touched it.
    /// Until nothing new has come for a moment it stays at its top, unless a finger, the keyboard or VoiceOver moves it.
    private func settle(_ name: String, until end: Date, height: CGFloat = 0) {
        guard let host = hosts[name], !UIAccessibility.isVoiceOverRunning else { return }
        var end = end, height = height
        if let scroll = Self.list(in: host.view) {
            if scroll.isTracking || scroll.isDragging || scroll.isDecelerating || Self.isWriting(in: host.view) { return }
            let top = -scroll.adjustedContentInset.top
            if scroll.contentOffset.y > top + 0.5 { scroll.contentOffset.y = top }
            // Every step that comes in late moves the end.
            if scroll.contentSize.height != height { height = scroll.contentSize.height; end = .now + Self.rest }
        }
        guard end > .now else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self, end, height] in self?.settle(name, until: end, height: height) }
    }

    private static let rest: TimeInterval = 1.5

    private static func isWriting(in view: UIView) -> Bool { view.isFirstResponder || view.subviews.contains { isWriting(in: $0) } }

    /// Cards lie in a scroll view, not in a list. Without it the name of the database was gone once they moved.
    private func isGallery(_ name: String) -> Bool { name.hasPrefix("list:") && store.lists[String(name.dropFirst(5))]?.layout == .gallery }

    private func moved(_ scroll: UIScrollView) {
        let told = screen.flatMap { titles[$0] } ?? 44
        let next = scroll.contentOffset.y + scroll.adjustedContentInset.top > ((screen.flatMap { hosts[$0] } as? PageScreen)?.titleEnd ?? told)
        guard next != scrolled else { return }
        scrolled = next
        changed?()
    }

    /// A large title was drawn, or takes more or fewer lines than before.
    func title(_ mark: UIView) {
        var up = mark.superview
        while let at = up, !(at is UIScrollView) { up = at.superview }
        guard let scroll = up as? UIScrollView, let name = hosts.first(where: { mark.isDescendant(of: $0.value.view) })?.key else { return }
        titles[name] = mark.convert(mark.bounds, to: scroll).maxY
        guard name == screen else { return }
        // A list that came late brings its title along: from here on it is the one that moves.
        follow()
        if let list { moved(list) }
    }

    private static func list(in view: UIView) -> UIScrollView? {
        if let found = view as? UICollectionView { return found }
        for child in view.subviews { if let found = list(in: child) { return found } }
        return nil
    }

    /// A conversation is no list. The outermost scroll view is found first, those of its messages lie deeper.
    private static func scroll(in view: UIView) -> UIScrollView? {
        if let found = view as? UIScrollView { return found }
        for child in view.subviews { if let found = scroll(in: child) { return found } }
        return nil
    }

    func toTop() {
        guard let list else { return }
        list.setContentOffset(CGPoint(x: 0, y: -list.adjustedContentInset.top), animated: !UIAccessibility.isReduceMotionEnabled)
    }
}

/// The sheets of iOS: "Ask Based", a request of the inbox, a mail being written and a form. They open and close with what the workspace says; pulled
/// down by hand, they tell it.
@MainActor
final class ScreenSheets: NSObject, UIAdaptivePresentationControllerDelegate {
    private enum Kind { case ask, request, compose, form }
    private let store: ScreenStore
    private let top: () -> UIViewController?
    private var shown: (kind: Kind, sheet: UIViewController)?
    private var closing = false
    /// Pulled down by hand. Until the workspace has heard of it, the form or the mail must not come back.
    private var refused: String?
    /// The form or the mail that was there when the hand began to pull. By the time the sheet is gone it may be another one.
    private var pulled: String?
    private var waiting = false
    /// "Ask Based" or a request, pulled down by hand. Whatever the workspace says about something else until it has closed it, too, must not bring it back.
    private var left: (kind: Kind, key: String?, turn: Int)?
    private var turns = 0

    init(store: ScreenStore, top: @escaping () -> UIViewController?) {
        self.store = store
        self.top = top
    }

    func update() { update(tries: 50) }

    /// Looks again in a moment: something is still coming or going, and iOS would ignore the next step without a word.
    private func again(_ tries: Int) {
        guard tries > 0, !waiting else { return }
        waiting = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            self?.waiting = false
            self?.update(tries: tries - 1)
        }
    }

    private func update(tries: Int) {
        if let refused, store.form?.id != refused, store.compose?.id != refused { self.refused = nil }
        if left?.kind == .ask && (store.ask == nil || Self.task(left?.key) != nil && Self.task(store.ask?.key) != Self.task(left?.key)) || left?.kind == .request && store.request?.key != left?.key { left = nil }
        let asks = store.ask != nil && left?.kind != .ask, requests = store.request != nil && left?.kind != .request
        let wanted: Kind? = asks ? .ask : requests ? .request : store.compose != nil && refused != store.compose?.id ? .compose : store.form != nil && refused == nil ? .form : nil
        if let shown {
            if shown.kind == wanted {
                if shown.kind == .ask, store.ask?.answer.isEmpty == false { grow(shown.sheet) }
                if shown.kind == .form { fit(shown.sheet) }
                if shown.kind == .compose { hold(shown.sheet) }
                return
            }
            guard !closing else { return }
            guard !shown.sheet.isBeingPresented, !shown.sheet.isBeingDismissed else { again(tries); return }
            closing = true
            shown.sheet.dismiss(animated: true) { [weak self] in
                self?.shown = nil
                self?.closing = false
                self?.grown = false
                self?.update()
            }
            return
        }
        guard let wanted else { return }
        guard let top = top() else { again(tries); return }
        let sheet: UIViewController = switch wanted {
        case .ask: UIHostingController(rootView: AskSheet(store: store))
        case .request: UIHostingController(rootView: RequestSheet(store: store))
        case .compose: UIHostingController(rootView: ComposeSheet(store: store))
        case .form: UIHostingController(rootView: FormSheet(store: store))
        }
        sheet.modalPresentationStyle = .pageSheet
        sheet.overrideUserInterfaceStyle = top.view.window?.rootViewController?.overrideUserInterfaceStyle ?? .unspecified
        if let look = sheet.sheetPresentationController {
            // Half the screen cuts off "Deny" and "Allow", and a request is there to be decided.
            let half: UISheetPresentationController.Detent = wanted == .ask ? .medium() : .custom { $0.maximumDetentValue * 0.72 }
            look.detents = wanted == .compose ? [.large()] : [half, .large()]
            look.prefersGrabberVisible = wanted != .compose
            look.prefersScrollingExpandsWhenScrolledToEdge = true
            if wanted == .ask, store.ask?.answer.isEmpty == false { look.selectedDetentIdentifier = .large; grown = true }
        }
        if wanted == .form { fit(sheet, animated: false) }
        if wanted == .compose { hold(sheet) }
        sheet.presentationController?.delegate = self
        shown = (wanted, sheet)
        top.present(sheet, animated: true)
    }

    private func grow(_ sheet: UIViewController) {
        guard let look = sheet.sheetPresentationController, look.selectedDetentIdentifier != .large, !grown else { return }
        grown = true
        look.animateChanges { look.selectedDetentIdentifier = .large }
    }
    /// What is only read begins at half height, what is filled in takes the whole one. Begun work isn't pulled away.
    private func fit(_ sheet: UIViewController, animated: Bool = true) {
        guard let form = store.form, let look = sheet.sheetPresentationController else { return }
        sheet.isModalInPresentation = form.dirty == true || form.busy == true
        let half = form.half == true
        guard (look.detents.count > 1) != half || !animated else { return }
        let set = { look.detents = half ? [.medium(), .large()] : [.large()] }
        if animated { look.animateChanges(set) } else { set() }
    }

    /// What was written isn't pulled away without a question.
    private func hold(_ sheet: UIViewController) { sheet.isModalInPresentation = store.compose?.dirty == true || store.compose?.busy == true }

    func presentationControllerDidAttemptToDismiss(_ controller: UIPresentationController) {
        if shown?.kind == .compose, store.compose?.busy != true { store.leavesCompose = true }
        if shown?.kind == .form, store.form?.busy != true { store.act(.form, seat: store.form?.id, "close") }
    }

    /// An answer opens the sheet fully once. Pulled down again, it stays where the hand left it.
    private var grown = false

    func presentationControllerWillDismiss(_ controller: UIPresentationController) {
        pulled = shown?.kind == .form ? store.form?.id : shown?.kind == .compose ? store.compose?.id : shown?.kind == .request ? store.request?.key : store.ask?.key
    }

    /// Which question a state of "Ask Based" belongs to. Before the first one there is none.
    private static func task(_ key: String?) -> Substring? { key?.split(separator: ":").first }

    /// If the workspace never closes it, it comes back after a moment: then it still waits there.
    private func leave(_ kind: Kind, _ key: String?) {
        turns += 1
        let turn = turns
        left = (kind, key, turn)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self, self.left?.turn == turn else { return }
            self.left = nil
            self.update()
        }
    }

    func presentationControllerDidDismiss(_ controller: UIPresentationController) {
        guard let shown else { return }
        self.shown = nil
        grown = false
        let id = pulled
        pulled = nil
        switch shown.kind {
        // Only what was pulled down closes. If the next one has come meanwhile, it stays and comes up.
        case .ask: let key = id ?? store.ask?.key; leave(.ask, key); store.act(.ask, "close", key ?? ""); update()
        case .request: let key = id ?? store.request?.key; leave(.request, key); store.act(.request, "close", key ?? ""); update()
        case .form: refused = id ?? store.form?.id; store.act(.form, seat: refused, "close"); update(); again()
        // If the next mail has come meanwhile, it wasn't pulled down: it stays and comes up again.
        case .compose: refused = id ?? store.compose?.id; store.act(.compose, seat: refused, "close", false); update(); again()
        }
    }

    /// A form or a message that the workspace could not close is still open there. After a moment it stands here again.
    private func again() {
        let id = refused
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self, let id, self.refused == id else { return }
            self.refused = nil
            self.update()
        }
    }
}

/// What rolls away fades into the ground behind the clock and the bar, as in the workspace (phone/native.css). The edge of
/// iOS lets the words shine through, and the title in the bar then stands on top of other words.
final class ScreenEdge: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }
    private let color: UIColor

    static func add(to host: UIView, color: UIColor) {
        let edge = ScreenEdge(color: color)
        edge.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(edge)
        NSLayoutConstraint.activate([
            edge.topAnchor.constraint(equalTo: host.topAnchor), edge.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor),
            edge.leadingAnchor.constraint(equalTo: host.leadingAnchor), edge.trailingAnchor.constraint(equalTo: host.trailingAnchor)
        ])
    }

    private init(color: UIColor) {
        self.color = color
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.zPosition = 1
        (layer as? CAGradientLayer)?.locations = [0, 0.9, 1]
        paint()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (edge: ScreenEdge, _: UITraitCollection) in edge.paint() }
    }

    required init?(coder: NSCoder) { nil }

    private func paint() {
        let full = color.resolvedColor(with: traitCollection)
        (layer as? CAGradientLayer)?.colors = [full.cgColor, full.cgColor, full.withAlphaComponent(0).cgColor]
    }

    override func didMoveToWindow() { super.didMoveToWindow(); paint() }
}

extension UIAlertController {
    /// A question with a field crashes iOS while it lays itself out anew, once the text size changes to one for accessibility,
    /// and one without a field keeps its old height and cuts off a button. So it closes before that, and `again` asks anew
    /// in the new size, with what was typed so far.
    func returns(with window: UIWindow?, again: @escaping (_ typed: String?) -> Void) {
        // The window hears of the new size before anything inside it is laid out.
        window?.registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { [weak self] (_: UIWindow, _: UITraitCollection) in
            guard let self, self.presentingViewController != nil, !self.isBeingDismissed else { return }
            let typed = self.textFields?.first?.text
            // What lies below takes the new size first.
            self.dismiss(animated: false) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { again(typed) } }
        }
    }
}
