// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import os
import UIKit
import WebKit

/// What the workspace says about its bars (apps/web/src/mobile/nativeBars.ts). iOS draws them.
struct BarsState: Decodable, Equatable {
    struct Tab: Decodable, Equatable { let id: String; let label: String; let symbol: String; let badge: Int? }
    struct Action: Decodable, Equatable {
        let id: String; let label: String; let symbol: String?
        let menu: Bool?; let on: Bool?; let disabled: Bool?
        /// It makes something new and stands at the bottom right.
        let create: Bool?
    }
    struct Recording: Decodable, Equatable { let label: String; let time: String?; let action: String?; let live: Bool }
    let tabs: [Tab]
    let tab: String
    let title: String
    let subtitle: String?
    let showsTitle: Bool
    let back: String?
    let actions: [Action]
    let covered: Bool
    /// Something lies above the screen already, but it isn't clear yet who draws it. Until then no tap counts.
    let settles: Bool?
    let ask: String?
    let speak: String?
    /// A typed note goes to the inbox too: the microphone offers it when held.
    let types: Bool?
    let recording: Recording?
    let look: String
    /// Settings > Phone > Haptics is off.
    let still: Bool?
    /// False: Settings > Phone > Swipe gestures is off. Then the capsules and the edges take no swipe either.
    let swipes: Bool?
    /// The screen SwiftUI draws (Screens/ScreenStage.swift). Without one the workspace fills the page.
    let screen: String?
    /// What the workspace still shows above such a screen and needs a tap: a hint with "Undo", a waiting recording.
    let islands: [BarsRect]?
    /// The first start and its tour fill the screen: no bars.
    let plain: Bool?
    /// Several rows are being chosen: their own bar stands where the row at the bottom would be.
    let picks: Bool?
    /// Its sign at the top left opens the other places.
    let workspace: String?
    /// The start of a tab. There the capsules stand at the top, one level deeper it is the way back.
    let root: Bool?
    /// Something new can be made (menu "create").
    let creates: Bool?
    /// The workspace on this device: what was begun belongs to it (BegunTexts).
    let room: String?
}

struct BarsMenuItem: Decodable, Equatable {
    let label: String?; let symbol: String?; let detail: String?; let heading: String?
    let checked: Bool?; let disabled: Bool?; let danger: Bool?

    /// Sections come from separators (an item without any text) and headings, as in every iOS menu.
    @MainActor static func menu(_ items: [BarsMenuItem], pick: @escaping (Int) -> Void) -> [UIMenuElement] {
        var sections: [(title: String, items: [UIMenuElement])] = [("", [])]
        for (index, item) in items.enumerated() {
            guard let label = item.label else {
                sections.append((item.heading ?? "", []))
                continue
            }
            var attributes: UIMenuElement.Attributes = []
            if item.disabled == true { attributes.insert(.disabled) }
            if item.danger == true { attributes.insert(.destructive) }
            sections[sections.count - 1].items.append(UIAction(
                title: label, subtitle: item.detail, image: item.symbol.flatMap { Sign.image($0) },
                attributes: attributes, state: item.checked == true ? .on : .off) { _ in pick(index) })
        }
        let filled = sections.filter { !$0.items.isEmpty }
        if filled.count == 1, filled[0].title.isEmpty { return filled[0].items }
        return filled.map { UIMenu(title: $0.title, options: .displayInline, children: $0.items) }
    }
}

struct BarsConfirm: Decodable { let title: String; let message: String; let action: String; let danger: Bool }
struct BarsRect: Decodable, Equatable { let x: Double; let y: Double; let width: Double; let height: Double }

/// The one page below the bars. The web view moves in with viewIsAppearing: by then the page is in the window and WebKit
/// never sees itself hidden, which would pause a running recording.
final class BarsPage: UIViewController {
    var appear: ((BarsPage) -> Void)?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.groundColor
    }
    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        appear?(self)
    }
}

/// "Ask Based…" with the microphone, or the running recording. It stands in the middle of the bottom row.
final class AskAccessory: UIView {
    var ask: (() -> Void)?
    var speak: ((String) -> Void)?
    var stop: (() -> Void)?
    private let field = UIButton(type: .system)
    private let mic = UIButton(type: .system)
    private let dot = UIView()
    private let status = UILabel()
    private let time = UILabel()
    private let end = UIButton(type: .system)
    private let idle = UIStackView()
    private let live = UIStackView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        var look = UIButton.Configuration.plain()
        look.baseForegroundColor = .secondaryLabel
        look.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 8)
        look.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { old in
            var new = old
            // Bigger, the words would not fit between the round buttons.
            new.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17), maximumPointSize: 23)
            return new
        }
        field.configuration = look
        field.configuration?.titleLineBreakMode = .byTruncatingTail
        field.contentHorizontalAlignment = .leading
        field.accessibilityIdentifier = "native-ask"
        field.addAction(UIAction { [weak self] _ in self?.ask?() }, for: .touchUpInside)
        var round = UIButton.Configuration.plain()
        round.image = Sign.image("mic", 24)
        round.baseForegroundColor = .label
        mic.configuration = round
        mic.accessibilityIdentifier = "native-speak"
        mic.addAction(UIAction { [weak self] _ in self?.speak?("voice") }, for: .touchUpInside)
        idle.addArrangedSubview(field)
        idle.addArrangedSubview(mic)

        dot.backgroundColor = .systemRed
        dot.layer.cornerRadius = 5
        status.font = .preferredFont(forTextStyle: .body)
        time.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedDigitSystemFont(ofSize: 17, weight: .semibold))
        for label in [status, time] { label.adjustsFontForContentSizeCategory = true }
        time.setContentHuggingPriority(.defaultLow, for: .horizontal)
        // Between the round buttons there is little room: the words give way, never the button.
        status.adjustsFontSizeToFitWidth = true
        status.minimumScaleFactor = 0.75
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        end.configuration = .borderless()
        end.configuration?.titleLineBreakMode = .byTruncatingTail
        end.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 10)
        end.setContentCompressionResistancePriority(.required, for: .horizontal)
        end.accessibilityIdentifier = "native-recording-action"
        end.addAction(UIAction { [weak self] _ in self?.stop?() }, for: .touchUpInside)
        end.setContentHuggingPriority(.required, for: .horizontal)
        for part in [dot, status, time, end] { live.addArrangedSubview(part) }
        live.spacing = 10
        live.alignment = .center
        live.isLayoutMarginsRelativeArrangement = true
        // The room below the row for the line of iOS is not part of it, or the words would stand too high.
        live.insetsLayoutMarginsFromSafeArea = false
        live.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 6)
        for row in [idle, live] {
            row.translatesAutoresizingMaskIntoConstraints = false
            addSubview(row)
            NSLayoutConstraint.activate([
                row.leadingAnchor.constraint(equalTo: leadingAnchor), row.trailingAnchor.constraint(equalTo: trailingAnchor),
                row.topAnchor.constraint(equalTo: topAnchor), row.bottomAnchor.constraint(equalTo: bottomAnchor)
            ])
        }
        NSLayoutConstraint.activate([
            dot.widthAnchor.constraint(equalToConstant: 10), dot.heightAnchor.constraint(equalToConstant: 10),
            mic.widthAnchor.constraint(equalToConstant: 56), end.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
    }

    required init?(coder: NSCoder) { nil }

    /// Large type leaves no room for "Recording" beside its time. Then it goes whole: the red dot, the time and Stop say
    /// it, and "Re…" says nothing (Astra F133).
    override func layoutSubviews() {
        super.layoutSubviews()
        guard !live.isHidden, bounds.width > 0, let words = status.text, let font = status.font else { return }
        let others = [time, end].filter { !$0.isHidden }.reduce(CGFloat(0)) { $0 + ceil($1.intrinsicContentSize.width) + live.spacing }
        let room = bounds.width - 24 - 10 - live.spacing - others
        let hides = !time.isHidden && ceil((words as NSString).size(withAttributes: [.font: font]).width) * status.minimumScaleFactor > room
        if status.isHidden != hides { status.isHidden = hides }
    }

    /// Hold for the typed note. The tap keeps recording at once.
    private lazy var kinds = UIMenu(children: [
        UIAction(title: "Record an idea", image: Sign.image("mic")) { [weak self] _ in self?.speak?("voice") },
        UIAction(title: "Type an idea", image: Sign.image("square.and.pencil")) { [weak self] _ in self?.speak?("text") }
    ])

    func show(_ state: BarsState) {
        // Only when it changes: a menu given anew closes the open one.
        if (mic.menu != nil) != (state.types == true) { mic.menu = state.types == true ? kinds : nil }
        field.configuration?.title = state.ask
        field.isHidden = state.ask == nil
        mic.isHidden = state.speak == nil
        mic.accessibilityLabel = state.speak
        idle.isHidden = state.recording != nil
        live.isHidden = state.recording == nil
        guard let recording = state.recording else { return }
        status.text = recording.label
        time.text = recording.time
        time.isHidden = recording.time == nil
        time.accessibilityLabel = recording.time.map { "\(recording.label), \($0)" }
        setNeedsLayout()
        dot.backgroundColor = recording.live ? .systemRed : .tertiaryLabel
        end.isHidden = recording.action == nil
        end.configuration?.title = recording.action
        end.configuration?.baseForegroundColor = recording.live ? .systemRed : .label
    }
}

/// The place of the search in the bar. Like the capsules it takes all the room, here beside "Cancel": iOS gives a field
/// that stands there by itself only a small spot in the middle.
private final class SearchPlace: UIView {
    init(_ field: UIView) {
        super.init(frame: .zero)
        field.translatesAutoresizingMaskIntoConstraints = false
        addSubview(field)
        NSLayoutConstraint.activate([
            field.leadingAnchor.constraint(equalTo: leadingAnchor), field.trailingAnchor.constraint(equalTo: trailingAnchor),
            field.centerYAnchor.constraint(equalTo: centerYAnchor), field.heightAnchor.constraint(equalToConstant: 40)
        ])
    }

    required init?(coder: NSCoder) { nil }

    override var intrinsicContentSize: CGSize { CGSize(width: UIView.layoutFittingExpandedSize.width, height: 44) }

    /// The field is drawn a little lower than its place. A finger just above or below means it, too.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let field = subviews.first, bounds.contains(point) else { return super.hitTest(point, with: event) }
        return super.hitTest(CGPoint(x: point.x, y: min(max(point.y, field.frame.minY), field.frame.maxY - 1)), with: event)
    }
}

private final class BarTitle: UILabel {
    init() {
        super.init(frame: .zero)
        font = UIFontMetrics(forTextStyle: .headline).scaledFont(for: .systemFont(ofSize: 17, weight: .semibold), maximumPointSize: 22)
        adjustsFontForContentSizeCategory = true
        textAlignment = .center
        lineBreakMode = .byTruncatingTail
        accessibilityTraits = .header
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    }

    required init?(coder: NSCoder) { nil }
}

private final class SearchField: UISearchTextField {
    /// Outside of a search bar iOS calls this a plain text field.
    override var accessibilityTraits: UIAccessibilityTraits {
        get { super.accessibilityTraits.union(.searchField) }
        set { super.accessibilityTraits = newValue }
    }
}

/// Everything around the content on iPhone: the capsules or the way back at the top, one row at the bottom. The bar is that
/// of iOS (Liquid Glass on 26, flat before), what stands in it has the signs and colours of Based.
final class BarsController: UINavigationController, UIScrollViewDelegate {
    private let browser: BasedWebView
    private let store: ScreenStore
    private let stage: ScreenStage
    private let send: (String, [Any]) -> Void
    private let ask: (String, [Any], @escaping (Any?) -> Void) -> Void
    /// The workspace has sent something new: a database may look different now.
    func redrawn() {
        stage.redrawn()
        // A conversation names itself, and its name may have come just now.
        if let state, state.root != true, store.heading(state.screen) != nil { fill(from: state) }
    }
    private let page = BarsPage()
    private let capsules = CapsuleRow()
    private let row = BottomRow()
    /// The row stands below the screen that is open, or was open when the search came up.
    private var stands = false
    private let field = SearchField()
    private lazy var place = SearchPlace(field)
    /// The title as a view of its own: after the wide search, iOS 26 sets a plain title beside the way back, not in the middle.
    private let name = BarTitle()
    private var state: BarsState?
    private var pinned: NSKeyValueObservation?
    private var ground: NSLayoutConstraint?
    /// A tap on the clock scrolls to the top. iOS offers it to the one scroll view that asks for it, and the workspace
    /// scrolls inside its page, so an empty one behind it takes the tap and passes it on. It lies behind the page, not
    /// inside it: UIKit takes the first scroll view of a page for its content and ties bars and safe area to it.
    private let clock = UIScrollView()
    /// A tab just tapped. Until the workspace has gone there, an older state must not lead back.
    private var heading: String?
    /// The tab whose screen was seen last.
    private var seat: String?
    /// The screen each place began with when it was last open.
    private var places: [String: String] = [:]
    private var left: (screen: String, tab: String, at: Date)?

    init(browser: BasedWebView, store: ScreenStore, send: @escaping (String, [Any]) -> Void, ask: @escaping (String, [Any], @escaping (Any?) -> Void) -> Void) {
        self.browser = browser
        self.store = store
        stage = ScreenStage(store: store)
        self.send = send
        self.ask = ask
        super.init(nibName: nil, bundle: nil)
        page.appear = { [weak self] _ in self?.adopt() }
        stage.changed = { [weak self] in self?.follow() }
        stage.beside = { [weak self] in self?.step($0) }
        stage.neighbor = { [weak self] by in self?.place(by).map { id in ScreenStage.Place(screen: self?.places[id]) } }
        capsules.choose = { [weak self] in self?.choose($0) }
        capsules.workspace.menu = menu("places")
        row.search.addAction(UIAction { [weak self] _ in
            Haptics.shared.play(.soft)
            self?.send("tab", ["search"])
            // As in `choose`: a tap that arrived here and led nowhere must not look like one that never came.
            let was = self?.state?.screen
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                if let state = self?.state, state.screen == was, was != "search" { NativeBars.log.fault("A tap on the search led nowhere") }
            }
        }, for: .touchUpInside)
        row.create.menu = menu("create")
        row.create.addAction(UIAction { [weak self] _ in
            guard let id = self?.row.makes else { return }
            Haptics.shared.play(.soft)
            self?.send("press", [id])
        }, for: .touchUpInside)
        row.accessory.ask = { [weak self] in Haptics.shared.play(.soft); self?.send("ask", []) }
        row.accessory.speak = { [weak self] kind in self?.send("speak", [kind]) }
        row.accessory.stop = { [weak self] in self?.send("recording", []) }
        field.placeholder = "Search"
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.returnKeyType = .search
        field.addAction(UIAction { [weak self] _ in self?.typed() }, for: .editingChanged)
        field.addAction(UIAction { [weak self] _ in self?.store.act(.search, "go") }, for: .primaryActionTriggered)
        setViewControllers([page], animated: false)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        browser.scrollView.scrollsToTop = false
        // iOS 26 fades a scroll view out below the bars. The workspace would turn transparent there and show the screen
        // of SwiftUI it covers. It draws its own edge (phone/native.css).
        if #available(iOS 26, *) {
            browser.scrollView.topEdgeEffect.isHidden = true
            browser.scrollView.bottomEdgeEffect.isHidden = true
        }
        // Nor does the bar lay a ground or a line of its own over the content, as it does with "Reduce Transparency" for one.
        let clear = UINavigationBarAppearance()
        clear.configureWithTransparentBackground()
        navigationBar.standardAppearance = clear
        navigationBar.scrollEdgeAppearance = clear
        navigationBar.compactAppearance = clear
        clock.delegate = self
        clock.isAccessibilityElement = false
        clock.showsVerticalScrollIndicator = false
        clock.contentInsetAdjustmentBehavior = .never
        view.insertSubview(clock, at: 0)
        row.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(row)
        let bottom = row.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ground = bottom
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            row.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16), bottom
        ])
        for direction in [UISwipeGestureRecognizer.Direction.left, .right] {
            let swipe = UISwipeGestureRecognizer(target: self, action: #selector(swiped))
            swipe.direction = direction
            navigationBar.addGestureRecognizer(swipe)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        view.bringSubviewToFront(row)
        settle()
        guard clock.frame != view.bounds else { return }
        clock.frame = view.bounds
        clock.contentSize = CGSize(width: 1, height: view.bounds.height + 1)
        clock.contentOffset.y = 1
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        settle()
    }

    /// The row hangs a little into the room of the home indicator, and the content ends above it.
    private func settle() {
        let safe = view.safeAreaInsets.bottom, lift = max(safe - 10, 10)
        if ground?.constant != -lift { ground?.constant = -lift }
        // The search takes the row away for a moment only. The list below keeps its room, or it would lose its place at the
        // end; the search itself uses the whole height.
        let searches = state?.screen == "search"
        if !searches { stands = !row.isHidden }
        let room = stands ? lift + BottomRow.height + 8 - safe : 0
        stage.free(searches && row.isHidden ? room : 0)
        if page.additionalSafeAreaInsets.bottom != room { page.additionalSafeAreaInsets.bottom = room }
    }

    func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
        send("top", [])
        return false
    }

    func show(_ next: BarsState) {
        let old = state
        state = next
        Haptics.shared.enabled = next.still != true
        if heading == next.tab { heading = nil }
        if let screen = next.screen { store.mark(screen, root: next.root == true) }
        // Home to a list and back is a step, another tab lies beside. What the workspace draws itself, it also moves itself.
        // Between two screens the workspace may have none for a moment, while it reads what the next one shows.
        if let old, let screen = old.screen, next.screen == nil { left = (screen, old.tab, .now) }
        let before = old?.screen ?? left.flatMap { $0.tab == next.tab && -$0.at.timeIntervalSinceNow < 0.35 ? $0.screen : nil }
        let moves = next.screen != "search" && before != "search"
        let step = before == nil || old?.tab != next.tab || !moves ? 0
            : ScreenStage.isDeep(next.screen) && next.root != true ? 1 : ScreenStage.isDeep(before) ? -1 : 0
        var beside = 0
        if next.screen != nil, next.screen != "search" {
            if moves, next.root == true, let seat, seat != next.tab, let from = index(of: seat), let to = index(of: next.tab) { beside = to > from ? 1 : -1 }
            seat = next.tab
            if next.root == true { places[next.tab] = next.screen }
        }
        // The search lies above the screen it was opened from. Its way back closes it, and leads nowhere else.
        if next.screen == "search" { stage.back = { [weak self] in self?.store.act(.search, "close") } }
        else if next.screen != nil, next.root != true, let id = next.back { stage.back = { [weak self] in self?.send("press", [id]) } } else { stage.back = nil }
        stage.swipes = next.swipes != false
        stage.rests = next.root != true || next.screen == "search"
        stage.show(next.screen, step: step, beside: beside)
        if next.screen == nil || next.covered { stage.view.endWriting() }
        browser.gives = next.screen != nil && !next.covered
        browser.settles = next.settles == true
        // Enlarged on a page of its own, the workspace would lay its hints beside the places it tells.
        if browser.gives, browser.scrollView.zoomScale != 1 { browser.scrollView.setZoomScale(1, animated: false) }
        browser.islands = (next.islands ?? []).map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height).insetBy(dx: -4, dy: -4) }
        if old?.screen == "search", next.screen != "search" { endSearch() }
        fill(from: old)
        row.show(next)
        settle()
        cover(next.covered || next.plain == true, was: old.map { $0.covered || $0.plain == true } ?? false)
        follow()
    }

    private func index(of id: String) -> Int? { state?.tabs.firstIndex { $0.id == id } }

    // MARK: Places

    /// The workspace decides where it goes. A second tap on the open capsule leads to its top.
    private func choose(_ id: String) {
        guard let state else { return }
        Haptics.shared.play(.selection)
        if id == state.tab, state.screen != nil { stage.toTop() }
        heading = id
        showCapsules()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, self.heading == id else { return }
            self.heading = nil
            self.showCapsules()
        }
        send("tab", [id])
        let was = state.tab
        guard was != id else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            // Otherwise a tap that arrived here and led nowhere looks the same as one that never came.
            if self?.state?.tab == was, self?.heading == nil { NativeBars.log.fault("A tap on a place led nowhere") }
        }
    }

    /// The place beside the open one: a swipe over the capsules, or across the screen.
    private func place(_ by: Int) -> String? {
        guard let state, state.root == true, state.swipes != false, state.screen != "search", !state.covered, let at = index(of: heading ?? state.tab), state.tabs.indices.contains(at + by) else { return nil }
        return state.tabs[at + by].id
    }

    private func step(_ by: Int) { if let id = place(by) { choose(id) } }

    @objc private func swiped(_ gesture: UISwipeGestureRecognizer) { step(gesture.direction == .left ? 1 : -1) }

    private func showCapsules() {
        guard let state else { return }
        capsules.show(state.tabs, open: heading ?? state.tab, workspace: state.workspace)
    }

    private func adopt() {
        guard browser.superview !== page.view else { return }
        page.addChild(stage)
        stage.view.frame = page.view.bounds
        stage.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        page.view.insertSubview(stage.view, at: 0)
        stage.didMove(toParent: page)
        browser.translatesAutoresizingMaskIntoConstraints = false
        page.view.addSubview(browser)
        NSLayoutConstraint.activate([
            browser.topAnchor.constraint(equalTo: page.view.topAnchor), browser.bottomAnchor.constraint(equalTo: page.view.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: page.view.leadingAnchor), browser.trailingAnchor.constraint(equalTo: page.view.trailingAnchor)
        ])
        follow()
    }

    /// Ties the bars and the tap on the clock to the list that is seen: that of SwiftUI, or the workspace, which passes
    /// the tap on. Under a sheet the bars are gone; tied to a list, the page would keep their room.
    private func follow() {
        guard let state else { return }
        let native = state.screen != nil && !state.covered
        let list = native ? stage.list : nil
        page.setContentScrollView(list ?? browser.scrollView)
        if #available(iOS 26, *) {
            // The screens bring their own upper edge (ScreenEdge). At the bottom only the three buttons float over the list: the
            // edge of iOS is a solid strip with a line on some devices, and cuts off what lies below.
            list?.topEdgeEffect.isHidden = true
            list?.bottomEdgeEffect.isHidden = true
        }
        stage.list?.scrollsToTop = native
        clock.scrollsToTop = !native
        fill(from: state)
    }

    // MARK: Search

    private func typed() {
        let text = field.text ?? ""
        guard text != asked else { return }
        asked = text
        store.act(.search, "query", text)
    }
    private var asked = ""

    private func endSearch() {
        asked = ""
        field.text = nil
        field.resignFirstResponder()
    }

    // MARK: Navigation bar

    private func fill(from old: BarsState?) {
        guard let state else { return }
        let item = page.navigationItem
        item.largeTitleDisplayMode = .never
        if state.screen == "search" {
            guard item.titleView !== place else { return }
            place.isHidden = false
            item.titleView = place
            item.leftBarButtonItem = nil
            let cancel = UIBarButtonItem(primaryAction: UIAction(title: "Cancel") { [weak self] _ in Haptics.shared.play(.soft); self?.store.act(.search, "close") })
            cancel.tintColor = .label
            cancel.accessibilityIdentifier = "search-cancel"
            item.rightBarButtonItems = [cancel]
            DispatchQueue.main.async { [weak self] in self?.field.becomeFirstResponder() }
            return
        }
        let root = state.root == true, searched = item.titleView === place
        if root { showCapsules() }
        let head: UIView = root ? capsules : name, turned = searched || item.titleView !== head
        if turned { item.titleView = head }
        // iOS may keep the view it was given and show it again beside a later title.
        if searched { place.isHidden = true }
        let title = !root && (state.screen == nil ? state.showsTitle : stage.scrolled || ScreenStage.isChat(state.screen) || state.screen == "graph" || ScreenStage.isBoard(state.screen)) ? store.heading(state.screen) ?? state.title : ""
        if name.text != title {
            // iOS measures a title view when it is given: one that was empty then would stay without width.
            let empty = name.text?.isEmpty != false
            name.text = title
            name.sizeToFit()
            if !root, empty || searched { item.titleView = nil; item.titleView = name }
        } else if searched, !root, !title.isEmpty {
            // The same words as before the search: the bar gave them no width when it took them back (Astra F136).
            name.sizeToFit()
            item.titleView = nil
            item.titleView = name
        }
        if old == nil || turned || old?.back != state.back || old?.root != state.root { item.leftBarButtonItem = root ? nil : way(state.back) }
        if old == nil || turned || old?.actions != state.actions || old?.screen != state.screen {
            // What makes something new stands below, except beside a conversation, which has no row.
            let actions = state.actions.filter { $0.create != true || ScreenStage.isChat(state.screen) }
            item.rightBarButtonItems = actions.reversed().map(button)
        }
    }

    /// One step back; held, all the way home. A place opened from the menu has no step before it, there it is the house.
    private func way(_ back: String?) -> UIBarButtonItem {
        let home = UIAction(title: "Home", image: Sign.image("house")) { [weak self] _ in Haptics.shared.play(.soft); self?.send("tab", ["home"]) }
        let made: UIBarButtonItem
        if let back {
            made = UIBarButtonItem(primaryAction: UIAction(title: "", image: Sign.image("chevron.backward", 24)) { [weak self] _ in Haptics.shared.play(.soft); self?.send("press", [back]) }, menu: UIMenu(children: [home]))
        } else {
            made = UIBarButtonItem(primaryAction: UIAction(title: "", image: Sign.image("house", 24)) { [weak self] _ in Haptics.shared.play(.soft); self?.send("tab", ["home"]) })
        }
        made.accessibilityLabel = back == nil ? "Home" : "Back"
        made.accessibilityIdentifier = "native-back"
        made.tintColor = .label
        return made
    }

    /// Asked when it opens: the workspace knows what applies right now.
    private func menu(_ id: String) -> UIMenu {
        UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { done([]); return }
            self.ask("menu", [id]) { [weak self] value in
                var items = BarsMenuItem.menu(Self.decode([BarsMenuItem].self, value) ?? []) { self?.send("pick", [id, $0]) }
                // At the largest text four of the five entries fill the menu of a small phone exactly, and nothing says that it
                // rolls (#681). The one with a second line is taller: in second place it pushes another entry across the edge.
                if id == "create", self?.traitCollection.preferredContentSizeCategory.isAccessibilityCategory == true,
                   let tall = items.lastIndex(where: { ($0 as? UIAction)?.subtitle != nil }), tall > 1 {
                    items.insert(items.remove(at: tall), at: 1)
                }
                done(items)
            }
        }])
    }

    private func button(_ action: BarsState.Action) -> UIBarButtonItem {
        let image = action.symbol.flatMap { Sign.image($0, 24) }
        let made: UIBarButtonItem
        if action.menu == true {
            made = UIBarButtonItem(title: image == nil ? action.label : nil, image: image, menu: menu(action.id))
        } else {
            made = UIBarButtonItem(primaryAction: UIAction(title: image == nil ? action.label : "", image: image) { [weak self] _ in
                Haptics.shared.play(.soft)
                self?.send("press", [action.id])
            })
        }
        made.accessibilityLabel = action.label
        made.accessibilityIdentifier = "native-" + action.label
        made.isEnabled = action.disabled != true
        made.tintColor = .label
        if action.on == true {
            made.accessibilityTraits = [.button, .selected]
            // A filled sign shows it already.
            made.isSelected = action.symbol?.hasSuffix(".fill") != true
        }
        return made
    }

    nonisolated static func decode<T: Decodable>(_ type: T.Type, _ value: Any?) -> T? {
        guard let value, JSONSerialization.isValidJSONObject(value), let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    // MARK: Sheets

    /// A sheet of the workspace takes the whole screen, as a sheet from iOS would.
    private func cover(_ covered: Bool, was: Bool) {
        guard covered != was else { return }
        setNavigationBarHidden(covered, animated: false)
        // The keyboard would push the whole page up, content behind the sheet through the clock included. The sheet
        // finds its place above the keyboard by itself, so the page stays where it is.
        pinned = !covered ? nil : browser.scrollView.observe(\.contentOffset, options: [.initial, .new]) { scroll, _ in
            if scroll.contentOffset.y > 0, scroll.zoomScale <= scroll.minimumZoomScale { scroll.contentOffset.y = 0 }
        }
    }
}

/// Opens a menu of iOS at a control inside the workspace and says what was chosen.
final class MenuAnchor: UIButton {
    private var finish: ((Int) -> Void)?

    func open(_ items: [BarsMenuItem], done: @escaping (Int) -> Void) {
        finish = done
        showsMenuAsPrimaryAction = true
        accessibilityElementsHidden = true
        menu = UIMenu(children: BarsMenuItem.menu(items) { [weak self] in self?.end($0) })
        if #available(iOS 17.4, *) { performPrimaryAction() } else { end(-1) }
    }

    private func end(_ index: Int) {
        finish?(index)
        finish = nil
        removeFromSuperview()
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
                                         animator: (any UIContextMenuInteractionAnimating)?) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        // The chosen action runs around the same time; only a menu closed without one ends here.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in self?.end(-1) }
    }
}

/// The bridge. Same rule as NativeInbox: only the bundled main frame may talk to it.
final class NativeBars: NSObject, WKScriptMessageHandlerWithReply {
    weak var host: UIViewController?
    weak var webView: BasedWebView?
    var enabled = false
    private(set) var controller: BarsController?
    /// The first start and its tour, over everything else.
    private var start: StartStage?
    private var leaving: DispatchWorkItem?
    /// Counts how often the first start came or went, so an older fade doesn't end a newer one.
    private var turns = 0
    /// Takes the taps while the first start fades: a second one on its last button would press what appears below.
    private var shield: UIView?
    /// The workspace shows a sheet of its own. The start steps aside for it.
    private var covered = false
    /// The search lies below the web view, which is clear there. The page of an artifact would lie above its results.
    private var searches = false
    /// The bars have a place to go with. During the first start they are there, but empty.
    private(set) var isPlaced = false
    /// The first start is on the screen. It is light, so the clock on it is dark.
    var isStarting: Bool { start != nil && leaving == nil && !covered }
    /// Something new stands on the screen, or has left it.
    var changed: (() -> Void)?
    private let store = ScreenStore()
    private lazy var sheets = ScreenSheets(store: store) { [weak self] in self?.free() }

    private lazy var artifact = ArtifactFrame(store: store)

    override init() {
        super.init()
        store.bridge = { [weak self] part, seat, name, values, done in
            guard let self else { done?(nil); return }
            if let seat {
                run("return await window.basedScreens?.from(part, seat, name, ...values) ?? null", ["part": part, "seat": seat, "name": name, "values": values], then: done)
            } else {
                run("return await window.basedScreens?.act(part, name, ...values) ?? null", ["part": part, "name": name, "values": values], then: done)
            }
        }
    }

    /// The page starts anew: what it said before no longer has anyone who answers. Its bars go too, and with them what was
    /// searched and who gets the taps, until the new page asks for its own. It may be one without any.
    func pageReset() {
        pages += 1
        remove()
        store.reset(anew: true)
        store.endStart()
        covered = false
        searches = false
        isPlaced = false
        // Whoever waits for the sign-in is gone with the page.
        SignInWindow.shared.close()
        sheets.update()
        lay()
        begin()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard enabled, message.webView === webView, message.frameInfo.isMainFrame, origin.protocol == "http",
              origin.host == AppRoutes.host, origin.port == Int(AppRoutes.port),
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            reply(nil, "Invalid request.")
            return
        }
        switch op {
        case "bars":
            if body["state"] == nil || body["state"] is NSNull { remove() } else {
                // Only the workspace takes its bars away. What can't be read leaves those that stand there, and it hears of it.
                guard let state = BarsController.decode(BarsState.self, body["state"]), !state.tabs.isEmpty else { reply(nil, "Unreadable bars."); return }
                // On the root, so the status bar, alerts and menus follow a look chosen in Settings. Otherwise iOS decides.
                host?.overrideUserInterfaceStyle = state.look == "dark" ? .dark : state.look == "light" ? .light : .unspecified
                BegunTexts.room = state.room
                install().show(state)
                covered = state.covered
                searches = state.screen == "search"
                lay()
                isPlaced = state.plain != true
            }
            begin()
            reply(true, nil)
        case "part":
            guard let part = body["part"] as? String, store.take(part, body["model"]) else { reply(nil, "Unreadable part."); return }
            // Only a section of a page that is still open: gone for good, not covered by the next screen.
            if body["model"] is NSNull, let page = body["page"] as? String { store.drop(part, of: page) }
            sheets.update()
            if part == ScreenStore.Part.frame.rawValue { lay() }
            self.controller?.redrawn()
            if part == ScreenStore.Part.start.rawValue { begin() }
            reply(true, nil)
        case "open":
            // The workspace can't open windows here. Which address may leave the app it has checked (shell/support.ts).
            guard let text = body["url"] as? String, let url = URL(string: text), url.scheme?.lowercased() == "https" else { reply(false, nil); return }
            UIApplication.shared.open(url) { opened in reply(opened, nil) }
        case "menu":
            guard let items = BarsController.decode([BarsMenuItem].self, body["items"]),
                  let at = BarsController.decode(BarsRect.self, body["at"]), let webView else { reply(-1, nil); return }
            choose(items, at: at, in: webView) { reply($0, nil) }
        case "confirm":
            guard let ask = BarsController.decode(BarsConfirm.self, body["ask"]) else { reply(false, nil); return }
            confirm(ask) { reply($0, nil) }
        case "signin":
            // Without an address the workspace is done with the page. The answer to the first call comes once it is closed.
            guard let text = body["url"] as? String else { SignInWindow.shared.close(); reply(true, nil); return }
            SignInWindow.shared.open(text, over: webView?.window) { reply($0, nil) }
        case "print":
            guard let html = body["html"] as? String else { reply(false, nil); return }
            PrintSheet.shared.print(html, title: body["title"] as? String ?? "", ended: { reply($0, nil) })
        default: reply(nil, "Unknown request.")
        }
    }

    private func confirm(_ ask: BarsConfirm, again: Bool = false, _ done: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: ask.title, message: ask.message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false) })
        alert.addAction(UIAlertAction(title: ask.action, style: ask.danger ? .destructive : .default) { _ in done(true) })
        whenFree { [weak self] top in
            guard let top else { done(false); return }
            if ask.danger, !again { Haptics.shared.play(.warning) }
            alert.returns(with: top.view.window) { _ in
                if let self { self.confirm(ask, again: true, done) } else { done(false) }
            }
            top.present(alert, animated: !again)
        }
    }

    private func top(_ from: UIViewController) -> UIViewController {
        var at = from
        while let next = at.presentedViewController, !next.isBeingDismissed { at = next }
        return at
    }

    /// Who can show something now. Nil while a sheet is still coming or going: iOS refuses the next one then without a word.
    private func free() -> UIViewController? {
        guard let host else { return nil }
        let at = top(host)
        return at.presentedViewController == nil && !at.isBeingPresented && at.viewIfLoaded?.window != nil ? at : nil
    }

    /// Counts the pages the web view has loaded.
    private var pages = 0

    /// Waits a moment for that. Nil if nobody could, so that whoever asked gets an answer in any case.
    private func whenFree(_ tries: Int = 30, _ run: @escaping (UIViewController?) -> Void) {
        if let at = free() { run(at); return }
        guard tries > 0 else { run(nil); return }
        let page = pages
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            // Whoever asked is gone with the page: its question doesn't belong above the next one.
            guard let self, self.pages == page else { run(nil); return }
            self.whenFree(tries - 1, run)
        }
    }

    private func choose(_ items: [BarsMenuItem], at: BarsRect, in webView: WKWebView, done: @escaping (Int) -> Void) {
        // The page counts in its own points. On an iPad with large text they are larger (BasedViewController.grow).
        let zoom = webView.scrollView.zoomScale
        let rect = CGRect(x: at.x * zoom, y: at.y * zoom, width: max(at.width * zoom, 1), height: max(at.height * zoom, 1))
        guard #available(iOS 17.4, *) else {
            // Before 17.4 no app can open a menu by itself; the action sheet is the element for that.
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            for (index, item) in items.enumerated() {
                guard let label = item.label else { continue }
                // It has no second line and no tick, so both stand in the one it has.
                let title = (item.checked == true ? "✓ " : "") + label + (item.detail.map { " · " + $0 } ?? "")
                let action = UIAlertAction(title: title, style: item.danger == true ? .destructive : .default) { _ in done(index) }
                action.isEnabled = item.disabled != true
                sheet.addAction(action)
            }
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(-1) })
            sheet.popoverPresentationController?.sourceView = webView
            sheet.popoverPresentationController?.sourceRect = rect
            whenFree { top in
                guard let top else { done(-1); return }
                top.present(sheet, animated: true)
            }
            return
        }
        webView.endEditing(true)
        let anchor = MenuAnchor(frame: rect)
        webView.addSubview(anchor)
        anchor.open(items, done: done)
    }

    private func call(_ name: String, _ values: [Any], then: ((Any?) -> Void)? = nil) {
        run("if (!window.basedBars) throw new Error('No bars'); return await window.basedBars[name]?.(...values) ?? null", ["name": name, "values": values], then: then)
    }

    fileprivate static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "bridge")

    private func run(_ script: String, _ values: [String: Any], then: ((Any?) -> Void)?) {
        guard enabled, let webView else { then?(nil); return }
        webView.callAsyncJavaScript(script, arguments: values, in: nil, in: .page) { result in
            switch result {
            case .success(let value): then?(value)
            case .failure(let error):
                // Otherwise a tap that never arrived leaves no trace. Only its name and the number of the error: what was written stays private.
                let error = error as NSError, name = values["name"] as? String ?? ""
                Self.log.fault("\(name, privacy: .public) did not reach the workspace: \(error.domain, privacy: .public) \(error.code)")
                then?(nil)
            }
        }
    }

    private func install() -> BarsController {
        if let controller { return controller }
        let made = BarsController(browser: webView!, store: store, send: { [weak self] in self?.call($0, $1) },
                                  ask: { [weak self] in self?.call($0, $1, then: $2) })
        controller = made
        guard let host else { return made }
        host.addChild(made)
        made.view.frame = host.view.bounds
        made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.view.addSubview(made.view)
        made.didMove(toParent: host)
        return made
    }

    /// The page of an open artifact lies in the workspace, at the place kept for it there.
    private func lay() { artifact.update(in: webView, covered: covered || searches) }

    /// Shows the first start above everything that lies there, or lets it go.
    private func begin() {
        defer { changed?() }
        guard let host else { return }
        if let model = store.start {
            leaving?.cancel()
            leaving = nil
            unshield()
            turns += 1
            let made = start ?? StartStage(store: store)
            if start == nil {
                start = made
                host.addChild(made)
                made.view.frame = host.view.bounds
                made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                made.view.alpha = 0
                host.view.addSubview(made.view)
                made.didMove(toParent: host)
            }
            host.view.bringSubviewToFront(made.view)
            made.show(model)
            made.view.isUserInteractionEnabled = !covered
            made.view.accessibilityElementsHidden = covered
            let look: CGFloat = covered ? 0 : 1
            if made.view.alpha != look { UIView.animate(withDuration: 0.2) { made.view.alpha = look } }
            StartMemory.tone = model.steps.first { $0.id == model.at }?.tone
        } else if let made = start, leaving == nil {
            StartMemory.tone = nil
            made.view.isUserInteractionEnabled = false
            if !covered {
                let plate = UIView(frame: host.view.bounds)
                plate.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                host.view.addSubview(plate)
                shield = plate
            }
            turns += 1
            let turn = turns
            // What lies below is being drawn for the first time. A moment later it stands there complete.
            let work = DispatchWorkItem { [weak self] in
                UIView.animate(withDuration: 0.25, animations: { made.view.alpha = 0 }) { _ in if self?.turns == turn { self?.end(made) } }
            }
            leaving = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
        }
    }

    private func unshield() {
        shield?.removeFromSuperview()
        shield = nil
    }

    /// Unless the next one has begun meanwhile.
    private func end(_ made: StartStage) {
        guard store.start == nil, start === made else { return }
        start = nil
        leaving = nil
        unshield()
        made.willMove(toParent: nil)
        made.view.removeFromSuperview()
        made.removeFromParent()
        store.forgetStart()
        changed?()
    }

    /// Without bars (iPad, a shared link, a reload) the workspace fills the screen itself.
    func remove() {
        covered = false
        searches = false
        isPlaced = false
        guard let made = controller, let host, let webView else { return }
        controller = nil
        store.reset()
        sheets.update()
        lay()
        webView.gives = false
        webView.islands = []
        webView.translatesAutoresizingMaskIntoConstraints = false
        host.view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: host.view.topAnchor), webView.bottomAnchor.constraint(equalTo: host.view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: host.view.leadingAnchor), webView.trailingAnchor.constraint(equalTo: host.view.trailingAnchor)
        ])
        made.willMove(toParent: nil)
        made.view.removeFromSuperview()
        made.removeFromParent()
    }
}
