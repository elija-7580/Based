// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// The surface of the graph. An empty scroll view gives it the pushing, pinching and bouncing of iOS. Below it lies the
/// last picture (GraphPainter), larger than the screen: while the finger moves, only that picture and the names on it are
/// moved, and a new one is painted beside the main thread. So a graph of thousands of pages stays as smooth as a small one.
final class GraphField: UIView, UIScrollViewDelegate, UIGestureRecognizerDelegate, UIContextMenuInteractionDelegate {
    /// Tells the workspace what was tapped.
    var act: (_ name: String, _ values: [Any]) -> Void = { _, _ in }
    /// Asks it what a page can do.
    var menu: (_ id: String, _ done: @escaping ([RowModel.Action]) -> Void) -> Void = { _, done in done([]) }

    private struct Name { let label: UILabel; let tag: GraphTag }
    /// `aim` is the page it goes to.
    private struct Flight { let from: GraphView; let to: GraphView; let begin: CFTimeInterval; let aim: String? }

    private let scroll = UIScrollView()
    /// As large as the net at zoom 1. It is never drawn, the scroll view only needs something to zoom.
    private let pad = UIView()
    private let sheet = UIImageView()
    private let names = UIView()
    private let painter = GraphPainter()

    private var net: GraphNet?
    /// A new net does not take the place of the one under the finger.
    private var waiting: GraphNet?
    private var drains = false
    private var world = CGRect(x: 0, y: 0, width: 1, height: 1)
    private var pickedID: String?
    /// Only what lies around this page is shown.
    private var round: String?
    private var marks: GraphModel.Marks?
    private var ink: GraphInk?
    /// Changes with everything that needs another picture at the same place.
    private var look = 0
    private var shown: GraphPicture?
    private var labels: [String: Name] = [:]
    private var painting = false

    /// Nobody has moved the graph yet: whatever comes, all of it is shown.
    private var fits = true
    private var fitted = 0
    private var asked = 0
    private var beat = 0
    /// Goes to the middle as soon as the net holds it.
    private var goal: String?
    /// What lies over the lower edge: the bottom row and the card.
    private var covered: CGFloat = 0
    private var held = CGSize.zero
    private var moves = false
    /// The card grew while the graph was on its way: look again whether it lies on its page.
    private var keeps = false
    private var quiet = false
    private var flight: Flight?
    private var clock: CADisplayLink?
    private var last: (id: String, at: CGPoint, time: CFTimeInterval, view: GraphView)?
    private lazy var once = UITapGestureRecognizer(target: self, action: #selector(tapped))
    private lazy var twice = UITapGestureRecognizer(target: self, action: #selector(tappedTwice))
    private lazy var apart = UITapGestureRecognizer(target: self, action: #selector(tappedApart))

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        backgroundColor = Palette.groundColor
        sheet.isUserInteractionEnabled = false
        names.isUserInteractionEnabled = false
        scroll.delegate = self
        scroll.backgroundColor = .clear
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.scrollsToTop = false
        if #available(iOS 26, *) {
            scroll.topEdgeEffect.isHidden = true
            scroll.bottomEdgeEffect.isHidden = true
        }
        scroll.addSubview(pad)
        for view in [sheet, names, scroll] as [UIView] { addSubview(view) }
        twice.numberOfTapsRequired = 2
        twice.delegate = self
        once.delegate = self
        apart.numberOfTouchesRequired = 2
        for tap in [once, twice, apart] { scroll.addGestureRecognizer(tap) }
        scroll.addInteraction(UIContextMenuInteraction(delegate: self))
        isAccessibilityElement = false
        accessibilityContainerType = .list
        accessibilityLabel = "Graph"
        accessibilityIdentifier = "graph-field"
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self, UITraitDisplayScale.self]) { (field: GraphField, _: UITraitCollection) in field.recolour() }
    }

    required init?(coder: NSCoder) { nil }

    // MARK: What the workspace says

    /// `asked` counts the taps on "Fit".
    func show(_ next: GraphNet, _ model: GraphModel, covered: CGFloat, asked: Int) {
        var changed = false
        let chosen = model.selected?.id
        if chosen != pickedID { pickedID = chosen; changed = true }
        if model.around?.id != round { round = model.around?.id; spots = nil }
        if model.search?.marks != marks { marks = model.search?.marks; changed = true }
        if changed {
            look += 1
            spots = nil
        }
        let uncovers = covered != self.covered
        self.covered = covered
        // Less room for all of it: then it has to become smaller than before.
        if uncovers, net != nil, bounds.width > 0 { scroll.minimumZoomScale = min(scroll.minimumZoomScale, whole().k * 0.7) }
        if next === net { waiting = nil } else if scroll.isTracking || scroll.isZooming { waiting = next; drain() } else { take(next) }
        if model.fit > fitted { fitted = model.fit; begin(fit: true) }
        if asked != self.asked { self.asked = asked; begin(fit: true) }
        if let focus = model.focus, focus.rev > beat { beat = focus.rev; goal = focus.id }
        if !reach(), changed || uncovers { keep() }
        sync()
        // The list has another beginning now: VoiceOver goes on at the page that was chosen.
        if changed, pickedID != nil, UIAccessibility.isVoiceOverRunning { UIAccessibility.post(notification: .layoutChanged, argument: accessibilityElements?.first) }
    }

    private func take(_ next: GraphNet) {
        waiting = nil
        let before: GraphView? = net == nil ? nil : view, way = flight
        net = next
        look += 1
        spots = nil
        // A single page has no extent, and something without one can't be zoomed.
        world = next.bounds.insetBy(dx: -160, dy: -160)
        guard bounds.width > 0 else { return }
        measure()
        if fits { move(to: whole()) } else if let before {
            jump(to: before)
            // On its way to a page that lies somewhere else now.
            if let way, let aim = way.aim, let node = next.places[aim] { move(to: .at(way.to.k, next.points[node], on: middle), aim: aim) }
        }
    }

    private func begin(fit: Bool) {
        fits = fit
        goal = nil
        if fit, net != nil, bounds.width > 0 { move(to: whole()) }
    }

    /// True when a page moves to the middle.
    @discardableResult private func reach() -> Bool {
        guard let goal, let net, let node = net.places[goal], bounds.width > 0 else { return false }
        self.goal = nil
        fits = false
        move(to: .at(max(view.k, 1.1), net.points[node], on: middle), aim: goal)
        return true
    }

    /// The middle of what the card leaves free.
    private var middle: CGPoint { CGPoint(x: bounds.midX, y: max(60, (bounds.height - covered) / 2)) }

    /// The card must not lie on the page it speaks about.
    private func keep() {
        guard flight == nil else { keeps = true; return }
        guard let net, let pickedID, let node = net.places[pickedID], bounds.width > 0, !scroll.isTracking else { return }
        let now = view, at = now.place(net.points[node])
        let free = CGRect(x: 36, y: 36, width: max(1, bounds.width - 72), height: max(1, bounds.height - covered - 100))
        let x = min(max(at.x, free.minX), free.maxX), y = min(max(at.y, free.minY), free.maxY)
        guard abs(x - at.x) > 1 || abs(y - at.y) > 1 else { return }
        move(to: GraphView(k: now.k, x: now.x + x - at.x, y: now.y + y - at.y))
    }

    private func recolour() {
        ink = nil
        look += 1
        for name in labels.values { dress(name.label, name.tag) }
        sync()
    }

    private var colours: GraphInk {
        if let ink { return ink }
        let made = GraphInk(traitCollection)
        ink = made
        return made
    }

    // MARK: Place

    private var view: GraphView {
        let k = scroll.zoomScale
        return GraphView(k: k, x: -world.minX * k - scroll.contentOffset.x, y: -world.minY * k - scroll.contentOffset.y)
    }

    private func jump(to next: GraphView) {
        quiet = true
        let k = min(max(next.k, scroll.minimumZoomScale), scroll.maximumZoomScale)
        // Not as close or as far as asked for: at least the middle is the same.
        let centre = CGPoint(x: bounds.midX, y: bounds.midY), place: GraphView = k == next.k ? next : .at(k, next.source(centre), on: centre)
        scroll.zoomScale = k
        scroll.contentOffset = CGPoint(x: -world.minX * k - place.x, y: -world.minY * k - place.y)
        quiet = false
        sync()
    }

    /// All pages in what the card leaves free.
    private func whole() -> GraphView {
        guard let net else { return view }
        let side: CGFloat = 40, width = max(1, bounds.width - side * 2), height = max(1, bounds.height - covered - side * 2 - 24)
        let k = min(2.2, width / max(1, net.bounds.width), height / max(1, net.bounds.height))
        return .at(k, CGPoint(x: net.bounds.midX, y: net.bounds.midY), on: CGPoint(x: bounds.midX, y: side + height / 2))
    }

    /// Size and limits of the scroll view for this net. The place on the screen is set afterwards.
    private func measure() {
        quiet = true
        scroll.frame = bounds
        names.frame = bounds
        // Every page can be pushed to the middle.
        scroll.contentInset = UIEdgeInsets(top: bounds.height / 2, left: bounds.width / 2, bottom: bounds.height / 2, right: bounds.width / 2)
        scroll.minimumZoomScale = 0.0001
        scroll.maximumZoomScale = 5
        scroll.zoomScale = 1
        pad.frame = CGRect(origin: .zero, size: world.size)
        scroll.contentSize = world.size
        scroll.minimumZoomScale = min(0.4, whole().k * 0.7)
        quiet = false
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != held, bounds.width > 0, bounds.height > 0 else { return }
        let old = held, before: GraphView? = old == .zero || net == nil ? nil : view
        held = bounds.size
        guard net != nil else { return }
        // Still on its way to a page: from here it sets out again.
        if goal == nil { goal = flight?.aim }
        halt()
        measure()
        if fits { jump(to: whole()) } else if let before {
            // The middle stays the middle.
            jump(to: GraphView(k: before.k, x: before.x + (bounds.width - old.width) / 2, y: before.y + (bounds.height - old.height) / 2))
        }
        reach()
        spots = nil
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { halt() } else { recolour() }
    }

    // MARK: On its way

    private func move(to next: GraphView, aim: String? = nil) {
        halt()
        guard shown != nil, window != nil, !UIAccessibility.isReduceMotionEnabled else { jump(to: next); return }
        // Otherwise it would roll on below.
        scroll.setContentOffset(scroll.contentOffset, animated: false)
        moves = true
        flight = Flight(from: view, to: next, begin: CACurrentMediaTime(), aim: aim)
        let made = CADisplayLink(target: self, selector: #selector(step))
        made.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        made.add(to: .main, forMode: .common)
        clock = made
    }

    @objc private func step(_ link: CADisplayLink) {
        guard let flight else { halt(); return }
        let time: Double = min(1, max(0, (CACurrentMediaTime() - flight.begin) / 0.38))
        let ease = CGFloat(1 - pow(1 - time, 3))
        if time >= 1 {
            let again = keeps
            halt()
            jump(to: flight.to)
            if again { keep() }
            return
        }
        let from = flight.from, to = flight.to, centre = CGPoint(x: bounds.midX, y: bounds.midY)
        let k: CGFloat = from.k * pow(to.k / from.k, ease)
        // With 1/k the point under the finger stays where it is while the graph comes closer.
        let far: CGFloat = 1 / from.k - 1 / to.k, gone: CGFloat = 1 / from.k - 1 / k
        let part: CGFloat = abs(to.k / from.k - 1) < 0.001 ? ease : gone / far
        let a = from.source(centre), b = to.source(centre)
        let point = CGPoint(x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part)
        jump(to: .at(k, point, on: centre))
    }

    private func halt() {
        clock?.invalidate()
        clock = nil
        flight = nil
        moves = false
        keeps = false
    }

    // MARK: Picture

    private var scale: CGFloat { max(1, min(3, traitCollection.displayScale)) }

    /// Moves what is there, and asks for the next picture when this one no longer fits.
    private func sync() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let now = view
        if let shown {
            let frame = Self.rect(of: shown.shot, in: now)
            sheet.frame = frame
            for name in labels.values { put(name, shown.shot.net, now) }
        }
        if needs(now) { paint(now) }
    }

    private static func rect(of shot: GraphShot, in now: GraphView) -> CGRect {
        let by: CGFloat = now.k / shot.view.k
        let x: CGFloat = (shot.area.minX - shot.view.x) * by + now.x, y: CGFloat = (shot.area.minY - shot.view.y) * by + now.y
        return CGRect(x: x, y: y, width: shot.area.width * by, height: shot.area.height * by)
    }

    private func put(_ name: Name, _ net: GraphNet, _ now: GraphView) { name.label.frame = box(name, net, now) }

    private func box(_ name: Name, _ net: GraphNet, _ now: GraphView) -> CGRect {
        let at = now.place(net.points[name.tag.node]), size = name.tag.size, scale = self.scale
        // On whole pixels, or the letters blur.
        let x = ((at.x + name.tag.offset.width - size.width / 2) * scale).rounded() / scale
        let y = ((at.y + name.tag.offset.height - size.height / 2) * scale).rounded() / scale
        return CGRect(x: x, y: y, width: size.width, height: size.height)
    }

    private func needs(_ now: GraphView) -> Bool {
        guard let shown else { return true }
        let shot = shown.shot
        if shot.look != look || shot.net !== net || abs(now.k / shot.view.k - 1) > 0.001 { return true }
        if !moves, shot.scale < scale { return true }
        // The names were set for another place, and may stand across the edge now.
        if !moves, shot.still != bounds || abs(now.x - shot.view.x) > 0.5 || abs(now.y - shot.view.y) > 0.5 { return true }
        return !Self.rect(of: shot, in: now).insetBy(dx: 24, dy: 24).contains(bounds)
    }

    private func paint(_ now: GraphView) {
        guard !painting, let net, window != nil else { return }
        painting = true
        // What was found in another net says nothing about this one: nothing steps back until both fit.
        let marks: [Int]? = self.marks.flatMap { $0.rev == net.rev ? $0.at : nil }
        // On the way a little coarser: that is not seen, and the next picture comes twice as fast.
        // Always wider than the edge `needs` asks for, or a low field would be painted again and again.
        let area = bounds.insetBy(dx: -max(40, bounds.width * 0.3), dy: -max(40, bounds.height * 0.22)), picked = pickedID.flatMap { net.places[$0] }
        let shot = GraphShot(net: net, view: now, area: area, still: moves ? nil : bounds, scale: moves ? min(2, scale) : scale, look: look, picked: picked, marks: marks, ink: colours)
        painter.draw(shot) { [weak self] picture in self?.take(picture) }
    }

    private func take(_ picture: GraphPicture) {
        painting = false
        let turns = shown.map { $0.shot.look != picture.shot.look || $0.shot.net !== picture.shot.net } ?? true
        if turns, !UIAccessibility.isReduceMotionEnabled {
            let fade = CATransition()
            fade.type = .fade
            fade.duration = 0.18
            sheet.layer.add(fade, forKey: "fade")
        }
        shown = picture
        sheet.image = picture.image
        name(picture)
        sync()
    }

    private func name(_ picture: GraphPicture) {
        let net = picture.shot.net, still = UIAccessibility.isReduceMotionEnabled
        var next: [String: Name] = [:]
        for tag in picture.tags {
            let id = net.ids[tag.node]
            if let old = labels.removeValue(forKey: id) {
                if old.tag.text != tag.text || old.tag.strong != tag.strong { dress(old.label, tag) }
                next[id] = Name(label: old.label, tag: tag)
            } else {
                let label = UILabel()
                label.textAlignment = .center
                label.lineBreakMode = .byTruncatingTail
                label.layer.cornerRadius = 5
                dress(label, tag)
                names.addSubview(label)
                next[id] = Name(label: label, tag: tag)
                if still { continue }
                label.alpha = 0
                UIView.animate(withDuration: 0.12, delay: 0, options: .allowUserInteraction) { label.alpha = 1 }
            }
        }
        for name in labels.values {
            if still { name.label.removeFromSuperview(); continue }
            UIView.animate(withDuration: 0.12, delay: 0, options: .allowUserInteraction) { name.label.alpha = 0 } completion: { _ in name.label.removeFromSuperview() }
        }
        labels = next
    }

    private func dress(_ label: UILabel, _ tag: GraphTag) {
        let ink = colours
        label.text = tag.text
        label.font = tag.strong ? ink.strong : ink.font
        label.textColor = tag.strong ? ink.ink : ink.ink.withAlphaComponent(0.8)
        label.layer.backgroundColor = ink.ground.withAlphaComponent(0.88).cgColor
    }

    // MARK: Finger

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { pad }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { if !quiet { sync() } }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { if !quiet { sync() } }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { grab() }
    func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) { grab() }

    private func grab() {
        halt()
        fits = false
        goal = nil
        last = nil
        moves = true
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if !decelerate { rest() } }
    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { rest() }
    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) { rest() }

    /// The hand is gone: the fine picture, and a net that came in the meantime. A moment later, because within the call
    /// the scroll view still says that it is being moved.
    private func rest() {
        DispatchQueue.main.async { [weak self] in self?.calm() }
    }

    private func calm() {
        guard flight == nil, !scroll.isTracking, !scroll.isDecelerating else { return }
        moves = false
        if let waiting {
            take(waiting)
            // Asked for while only this net held it.
            if !reach() { keep() }
        }
        sync()
    }

    /// A finger that only lay on the graph leaves without a word from the scroll view, so the net that waits looks itself.
    private func drain() {
        guard waiting != nil, !drains else { return }
        drains = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self else { return }
            self.drains = false
            self.calm()
            self.drain()
        }
    }

    /// The page at a point. A finger is wide: in the crowd the nearest one counts, and a name belongs to its page.
    /// It is looked for in the picture: a net counts only once it can be seen.
    /// `seen`: how the graph stood when the finger aimed.
    private func page(at point: CGPoint, in seen: GraphView? = nil) -> String? {
        guard let net = shown?.shot.net else { return nil }
        let now = seen ?? view, grow = now.dots
        let names: [String: CGRect] = labels.mapValues { box($0, net, now) }
        // Letters under the finger say what is meant, however close the circle of another page is.
        if let name = names.first(where: { $0.value.contains(point) }) { return name.key }
        var best: Int?, nearest = CGFloat.greatestFiniteMagnitude
        for node in net.points.indices {
            let at = now.place(net.points[node]), x = at.x - point.x, y = at.y - point.y
            guard abs(x) < 60, abs(y) < 60 else { continue }
            let away = (x * x + y * y).squareRoot() - net.sizes[node] * grow
            if away < nearest { nearest = away; best = node }
        }
        if nearest < 10, let best { return net.ids[best] }
        if let name = names.first(where: { $0.value.insetBy(dx: -4, dy: -6).contains(point) }) { return name.key }
        return nearest < 24 ? best.map { net.ids[$0] } : nil
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: self), now = CACurrentMediaTime()
        // The first tap may have moved the page out from under the finger, so the second one counts where the page stood
        // then. If another one stood there, that one is meant.
        if let last, now - last.time < 0.45, hypot(last.at.x - point.x, last.at.y - point.y) < 30 {
            let hit = page(at: point, in: last.view) ?? last.id
            if hit == last.id { self.last = nil } else { self.last = (hit, point, now, view) }
            choose(hit)
        } else if let id = page(at: point) {
            last = (id, point, now, view)
            choose(id)
        } else {
            last = nil
            guard pickedID != nil else { return }
            Haptics.shared.play(.selection)
            act("tap", [""])
        }
    }

    /// The first tap chooses, the second one opens: which it is, the workspace knows.
    fileprivate func choose(_ id: String) {
        Haptics.shared.play(id == pickedID ? .soft : .selection)
        act("tap", [id])
    }

    @objc private func tappedTwice(_ gesture: UITapGestureRecognizer) { zoom(2.2, at: gesture.location(in: self)) }
    @objc private func tappedApart(_ gesture: UITapGestureRecognizer) { zoom(1 / 2.2, at: gesture.location(in: self)) }

    private func zoom(_ by: CGFloat, at point: CGPoint) {
        guard net != nil else { return }
        let now = view, k = min(max(now.k * by, scroll.minimumZoomScale), scroll.maximumZoomScale)
        fits = false
        goal = nil
        move(to: .at(k, now.source(point), on: point))
    }

    /// Twice on a page opens it, twice beside one comes closer.
    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === twice else { return super.gestureRecognizerShouldBegin(gesture) }
        if let last, CACurrentMediaTime() - last.time < 0.6 { return false }
        return page(at: gesture.location(in: self)) == nil
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        gesture === once && other === twice || gesture === twice && other === once
    }

    // MARK: Hold

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let id = page(at: interaction.location(in: self)) else { return nil }
        return UIContextMenuConfiguration(identifier: id as NSString, previewProvider: nil) { [weak self] _ in
            UIMenu(children: [UIDeferredMenuElement.uncached { done in
                guard let self else { done([]); return }
                self.menu(id) { [weak self] actions in done(actions.compactMap { self?.entry($0, id) }) }
            }])
        }
    }

    private func entry(_ action: RowModel.Action, _ id: String) -> UIMenuElement {
        let look: UIMenuElement.Attributes = action.danger == true ? [.destructive] : []
        return UIAction(title: action.label, image: action.symbol.flatMap { Sign.image($0) }, attributes: look) { [weak self] _ in
            Haptics.shared.play(action.danger == true ? .light : .soft)
            self?.act("action", [id, action.id])
        }
    }

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                highlightPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? { preview(identifier) }
    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                dismissalPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? { preview(identifier) }

    /// Only the name rises. Without this the whole graph would.
    private func preview(_ identifier: any NSCopying) -> UITargetedPreview? {
        guard let net, let id = identifier as? String, let node = net.places[id] else { return nil }
        let label = UILabel()
        label.text = net.titles[node]
        label.font = .preferredFont(forTextStyle: .headline)
        label.textAlignment = .center
        let wish = label.sizeThatFits(CGSize(width: 240, height: 60))
        let size = CGSize(width: min(240, ceil(wish.width)) + 28, height: ceil(wish.height) + 20)
        let card = UIView(frame: CGRect(origin: .zero, size: size))
        label.frame = card.bounds.insetBy(dx: 14, dy: 10)
        card.addSubview(label)
        let parameters = UIPreviewParameters()
        parameters.backgroundColor = Palette.chosenColor
        parameters.visiblePath = UIBezierPath(roundedRect: card.bounds, cornerRadius: 14)
        let at = view.place(net.points[node])
        let side: CGFloat = size.width / 2 + 8, right: CGFloat = max(side, bounds.width - side), low: CGFloat = max(40, bounds.height - 40)
        let spot = CGPoint(x: min(max(at.x, side), right), y: min(max(at.y, 40), low))
        return UITargetedPreview(view: card, parameters: parameters, target: UIPreviewTarget(container: self, center: spot))
    }

    // MARK: VoiceOver

    private static let spoken = 80
    private var spots: [GraphSpot]?

    /// A graph can't be read out, a list of its pages can: the chosen one and what it is linked to, what the search found,
    /// or the most connected ones. The search leads to all others.
    override var accessibilityElements: [Any]? {
        get {
            if let spots { return spots }
            guard let net else { return nil }
            var nodes: [Int] = Array(net.ids.indices.prefix(Self.spoken))
            if let picked = pickedID.flatMap({ net.places[$0] }) { nodes = [picked] + net.near[picked].sorted().prefix(Self.spoken - 1) }
            else if let marks, marks.rev == net.rev { nodes = Array(marks.at.sorted().prefix(Self.spoken)).filter { net.ids.indices.contains($0) } }
            let made = nodes.map { GraphSpot(self, net, $0, chosen: net.ids[$0] == pickedID, centre: net.ids[$0] == round) }
            spots = made
            return made
        }
        set {}
    }

    /// Where a page is on the screen. One outside stands at the edge, so that it can be reached.
    fileprivate func spot(of node: Int, in net: GraphNet) -> CGRect {
        guard net === self.net, bounds.width > 44, bounds.height > 44 else { return .zero }
        let at = view.place(net.points[node])
        let x = min(max(at.x, 22), bounds.width - 22), y = min(max(at.y, 22), bounds.height - 22)
        return CGRect(x: x - 22, y: y - 22, width: 44, height: 44)
    }

    fileprivate func bring(_ node: Int, in net: GraphNet) {
        guard net === self.net, bounds.width > 0, !scroll.isTracking else { return }
        let now = view, at = now.place(net.points[node])
        let free = CGRect(x: 0, y: 0, width: bounds.width, height: max(1, bounds.height - covered)).insetBy(dx: 30, dy: 30)
        guard !free.contains(at) else { return }
        // Otherwise a move under way would carry it out again.
        halt()
        fits = false
        jump(to: .at(now.k, net.points[node], on: middle))
    }
}

/// One page of the graph for VoiceOver.
private final class GraphSpot: UIAccessibilityElement {
    private weak var field: GraphField?
    private let net: GraphNet
    private let node: Int

    init(_ field: GraphField, _ net: GraphNet, _ node: Int, chosen: Bool, centre: Bool) {
        self.field = field
        self.net = net
        self.node = node
        super.init(accessibilityContainer: field)
        let kind = net.databases.contains(node) ? "Database" : net.kinds[node] == 0 ? "Row" : net.kinds[node] == 2 ? "Top-level page" : "Page", links = net.near[node].count
        accessibilityLabel = net.titles[node]
        let more = net.more[node], grouped = more == 0 ? "" : more == 1 ? ", 1 sub-page grouped" : ", \(more) sub-pages grouped"
        accessibilityValue = "\(kind), \(links == 1 ? "1 link" : "\(links) links")\(grouped)"
        accessibilityHint = chosen ? "Opens the page" : "Shows its links"
        accessibilityTraits = chosen ? [.button, .selected] : .button
        accessibilityIdentifier = "graph-page"
        accessibilityCustomActions = [
            UIAccessibilityCustomAction(name: "Open") { [weak self] _ in self?.act("open") ?? false },
            UIAccessibilityCustomAction(name: centre ? "Show whole graph" : "Show neighbourhood") { [weak self] _ in self?.act("around") ?? false }
        ]
    }

    private func act(_ name: String) -> Bool {
        guard let field else { return false }
        field.act("action", [net.ids[node], name])
        return true
    }

    /// Asked each time: the graph moves below the list.
    override var accessibilityFrame: CGRect {
        get { field.map { UIAccessibility.convertToScreenCoordinates($0.spot(of: node, in: net), in: $0) } ?? .zero }
        set {}
    }

    override func accessibilityActivate() -> Bool {
        guard let field else { return false }
        field.choose(net.ids[node])
        return true
    }

    override func accessibilityElementDidBecomeFocused() { field?.bring(node, in: net) }
}
