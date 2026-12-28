// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// The surface of a whiteboard. As in the graph an empty scroll view gives it the pushing, pinching and rolling of iOS, and
/// below lies the last picture (BoardPainter), larger than the screen. A stroke appears at once as a line of its own; what
/// becomes of it, and of every other touch, the workspace decides (apps/web/src/mobile/boardFeed.ts).
final class BoardField: UIView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    private struct Flight { let from: BoardSight; let to: BoardSight; let begin: CFTimeInterval }
    private struct Tap { let at: CGPoint; let time: CFTimeInterval; let sight: BoardSight; var did: String?; var twice = false }
    /// `shift` lies between the finger and the handle it has taken.
    private struct Drag { let start: CGPoint; let shift: CGVector; let grab: Bool; var begun: Bool }
    private struct Way { let path: CGPath; var at: BoardSight? }
    private struct Word { let phase: String; var points: [Double]; let sight: BoardSight; let grab: Bool }

    private let store: ScreenStore
    private let doc: BoardDoc
    private let scroll = UIScrollView()
    /// The whole world of a board, never drawn: the scroll view only needs something to move.
    private let pad = UIView()
    private let sheet = UIImageView()
    /// Strokes the picture doesn't have yet, and above them selection and handles.
    private let lines = UIView()
    private let marks = UIView()
    private let painter = BoardPainter()
    private let touch = BoardTouch(target: nil, action: nil)
    private static let half: CGFloat = 100_000

    private var model: BoardModel?
    /// What lies over the lower edge: tools and the bottom row.
    private var covered: CGFloat = 0
    private var held = CGSize.zero
    /// The last place the workspace sent this screen to. 0: it hasn't said where the board begins.
    private var looked = 0
    private var blind = false
    /// Counts the greetings: only the last one waits for its answer.
    private var greeting = 0

    /// Changes with everything that needs another picture at the same place.
    private var look = 0
    private var spoilt: BoardDoc.Change?
    private var shown: BoardPicture?
    private var painting = false
    private var pictures: [String: UIImage] = [:]
    private var sources: Set<String> = []
    private var loading: [String: Date] = [:]

    private var moves = false
    private var quiet = false
    private var flight: Flight?
    private var clock: CADisplayLink?

    private var last: Tap?
    /// A Pencil was seen: from then on it draws, and the finger pushes the board.
    private var pencils = false
    private var stroke: BoardStroke?
    /// Its line so far, in places of the board.
    private var course = BoardCourse()
    /// When the finger began to draw or to erase.
    private var strokeBegan: CFTimeInterval = 0
    /// Where the finger last stood still while drawing, and the shape its line would become.
    private var anchor = CGPoint.zero
    private var hold: DispatchWorkItem?
    private var hint: CGPath?
    private var strokes: [String: CAShapeLayer] = [:]
    /// The lines of strokes that have ended, in places of the board, and where it stood when they were last laid out.
    private var ways: [String: Way] = [:]
    /// Strokes the workspace has taken over. Their line goes with the first picture that has them.
    private var leaving: [String: Int] = [:]
    private var drag: Drag?
    private var trail: [CGPoint] = []
    private var words: [Word] = []
    private var speaking = false
    private var spoken = 0

    private let frameLine = CAShapeLayer()
    private let grips = CAShapeLayer()
    private let marquee = CAShapeLayer()
    private let link = CAShapeLayer()
    private let ends = CAShapeLayer()
    private let lasso = CAShapeLayer()
    private let preview = CAShapeLayer()

    private var writer: BoardWriter?
    /// So much of the lower edge lies under the keyboard.
    private var keys: CGFloat = 0
    /// Covers everything but the frame being shown.
    private let beside = CAShapeLayer()
    private lazy var once = UITapGestureRecognizer(target: self, action: #selector(tapped))

    init(store: ScreenStore, doc: BoardDoc) {
        self.store = store
        self.doc = doc
        super.init(frame: .zero)
        clipsToBounds = true
        backgroundColor = Palette.groundColor
        for view in [sheet, lines, marks] as [UIView] { view.isUserInteractionEnabled = false }
        scroll.delegate = self
        scroll.backgroundColor = .clear
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.scrollsToTop = false
        scroll.delaysContentTouches = false
        if #available(iOS 26, *) {
            scroll.topEdgeEffect.isHidden = true
            scroll.bottomEdgeEffect.isHidden = true
        }
        pad.frame = CGRect(x: 0, y: 0, width: Self.half * 2, height: Self.half * 2)
        scroll.addSubview(pad)
        scroll.contentSize = pad.frame.size
        scroll.minimumZoomScale = BoardSight.farthest
        scroll.maximumZoomScale = BoardSight.closest
        for view in [sheet, lines, marks, scroll] as [UIView] { addSubview(view) }
        for layer in [marquee, link, ends, lasso, preview, frameLine, grips] {
            layer.fillColor = nil
            layer.lineCap = .round
            layer.lineJoin = .round
            marks.layer.addSublayer(layer)
        }
        beside.fillRule = .evenOdd
        marks.layer.addSublayer(beside)
        once.delegate = self
        touch.delegate = self
        scroll.addGestureRecognizer(once)
        scroll.addGestureRecognizer(touch)
        touch.takes = { [weak self] in self?.takes($0) ?? false }
        touch.moved = { [weak self] in self?.follow($0, $1) }
        touch.ended = { [weak self] in self?.lift($0) }
        touch.broke = { [weak self] in self?.breakOff(taken: $0) }
        isAccessibilityElement = false
        accessibilityContainerType = .list
        accessibilityLabel = "Whiteboard"
        accessibilityIdentifier = "board-field"
        doc.changed = { [weak self] in self?.redrawn($0) }
        doc.began = { [weak self] in self?.greet() }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(rests), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(sleeps), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(wakes), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboard), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboard), name: UIResponder.keyboardWillHideNotification, object: nil)
        registerForTraitChanges([UITraitDisplayScale.self]) { (field: BoardField, _: UITraitCollection) in field.redrawn(.all) }
        if doc.whole { redrawn(.all) }
    }

    required init?(coder: NSCoder) { nil }

    // MARK: What the workspace says

    func show(_ next: BoardModel, covered: CGFloat) {
        let old = model, uncovers = covered != self.covered
        model = next
        self.covered = covered
        if old?.tool != next.tool || old?.hand != next.hand || old?.present != next.present || old?.readOnly != next.readOnly { arrange() }
        if (old?.present == nil) != (next.present == nil) { spots = nil }
        // Nothing can be changed from here on: what the finger has begun ends.
        if next.readOnly == true && old?.readOnly != true || next.present != nil && old?.present == nil { touch.letGo() }
        // The text closes first: while it is open the board doesn't move.
        if next.edit == nil, writer != nil { write(nil) }
        if let look = next.look {
            if look.rev != looked { go(look) } else if uncovers { report() }
        } else if looked != 0 || old == nil {
            looked = 0
            greet()
        }
        if next.edit?.key != writer?.edit.key { write(next.edit) }
    }

    /// The first word of this screen: how much room there is. The workspace answers with the place to show.
    private func greet() {
        send()
        guard bounds.width > 0, model != nil, model?.look == nil else { return }
        blind = false
        askPlace()
    }

    /// Asks where the board begins, until the workspace has said it: before that no finger does anything here.
    private func askPlace() {
        // `true`: from the beginning, even if the workspace has said it before. Then that never arrived.
        if !blind || isSeen { tell("camera", [camera(sight), true]) }
        greeting += 1
        let turn = greeting
        // Without an answer the board is still shown, from its corner.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, self.looked == 0, self.greeting == turn else { return }
            if !self.blind {
                self.blind = true
                self.sync()
            }
            if self.window != nil { self.askPlace() }
        }
    }

    private func report() {
        guard looked != 0, bounds.width > 0 else { return }
        tell("camera", [camera(sight)])
    }

    /// Only to this board: if another one lies there by now, nothing happens.
    private func tell(_ name: String, _ values: [Any], _ done: ((Any?) -> Void)? = nil) { store.call(ScreenStore.Part.board.rawValue, name, values, seat: doc.id, done) }

    private func camera(_ sight: BoardSight) -> [Double] {
        [Double(sight.x), Double(sight.y), Double(sight.k), Double(bounds.width), Double(max(120, bounds.height - covered))]
    }

    private func go(_ look: BoardModel.Look) {
        // Before the first layout there is no place to go to: `layoutSubviews` asks again.
        guard bounds.width > 0 else { return }
        let first = looked == 0, next = BoardSight(x: CGFloat(look.x), y: CGFloat(look.y), k: CGFloat(look.zoom))
        looked = look.rev
        if first {
            halt()
            jump(to: next)
            arrive()
            return
        }
        // The hand that moves the board knows better.
        guard !scroll.isTracking, writer == nil else { report(); return }
        move(to: next)
    }

    private func redrawn(_ change: BoardDoc.Change?) {
        if let change {
            look += 1
            spoil(change)
            spots = nil
            if case .all = change {
                backgroundColor = doc.inks["bg"] ?? Palette.groundColor
                // Their colour may be another one.
                for id in ways.keys { ways[id]?.at = nil }
                if let writer { writer.dye(doc.inks[writer.edit.ink] ?? .label) }
            }
        }
        let waiting = Set(doc.strokes.map(\.id))
        for id in strokes.keys where !waiting.contains(id) && leaving[id] == nil && id != stroke?.id { leaving[id] = look }
        sync()
    }

    private func spoil(_ change: BoardDoc.Change) {
        if case .some(.part(let old)) = spoilt, case .part(let new) = change { spoilt = .part(old.union(new)) } else if spoilt == nil { spoilt = change } else { spoilt = .all }
    }

    // MARK: Place

    private var sight: BoardSight {
        let k = max(scroll.zoomScale, 0.0001)
        return BoardSight(x: scroll.contentOffset.x / k - Self.half, y: scroll.contentOffset.y / k - Self.half, k: k)
    }

    private func jump(to next: BoardSight) {
        quiet = true
        let k = min(max(next.k, BoardSight.farthest), BoardSight.closest)
        scroll.zoomScale = k
        scroll.contentOffset = CGPoint(x: (next.x + Self.half) * k, y: (next.y + Self.half) * k)
        quiet = false
        sync()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != held, bounds.width > 0, bounds.height > 0 else { return }
        let old = held, before = sight
        held = bounds.size
        halt()
        for view in [scroll, lines, marks] as [UIView] { view.frame = bounds }
        if old == .zero {
            jump(to: BoardSight(x: 0, y: 0, k: 1))
            if let look = model?.look { go(look) } else { greet() }
            // It came before there was room for it.
            if writer == nil, let edit = model?.edit { write(edit) }
        } else {
            // The middle stays the middle.
            let middle = before.source(CGPoint(x: old.width / 2, y: old.height / 2))
            jump(to: .at(before.k, middle, on: CGPoint(x: bounds.midX, y: bounds.midY)))
            report()
        }
        spots = nil
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { halt(); return }
        sync()
        if looked == 0, model != nil, bounds.width > 0 { greet() }
    }

    // MARK: On its way

    private func move(to next: BoardSight) {
        halt()
        guard shown != nil, window != nil, !UIAccessibility.isReduceMotionEnabled else { jump(to: next); arrive(); seek(); return }
        // Otherwise it would roll on below.
        scroll.setContentOffset(scroll.contentOffset, animated: false)
        moves = true
        flight = Flight(from: sight, to: next, begin: CACurrentMediaTime())
        let made = CADisplayLink(target: self, selector: #selector(step))
        made.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        made.add(to: .main, forMode: .common)
        clock = made
    }

    @objc private func step(_ clock: CADisplayLink) {
        guard let flight else { halt(); return }
        let time: Double = min(1, max(0, (CACurrentMediaTime() - flight.begin) / 0.38))
        let ease = CGFloat(1 - pow(1 - time, 3))
        if time >= 1 {
            halt()
            jump(to: flight.to)
            arrive()
            seek()
            return
        }
        let from = flight.from, to = flight.to, centre = CGPoint(x: bounds.midX, y: bounds.midY)
        let k: CGFloat = from.k * pow(to.k / from.k, ease)
        // With 1/k the point in the middle moves evenly while the board comes closer.
        let far: CGFloat = 1 / from.k - 1 / to.k, gone: CGFloat = 1 / from.k - 1 / k
        let part: CGFloat = abs(to.k / from.k - 1) < 0.001 ? ease : gone / far
        let a = from.source(centre), b = to.source(centre)
        jump(to: .at(k, CGPoint(x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part), on: centre))
    }

    private func arrive() {
        spots = nil
        report()
    }

    private func halt() {
        clock?.invalidate()
        clock = nil
        flight = nil
        moves = false
    }

    // MARK: Picture

    private var scale: CGFloat { max(1, min(3, traitCollection.displayScale)) }

    /// Moves what is there, and asks for the next picture when this one no longer fits.
    private func sync() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let now = sight
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let shown { sheet.frame = Self.rect(of: shown.shot, in: now) }
        for stroke in doc.strokes { draw(stroke, now) }
        if let stroke { draw(stroke, course.path, now) }
        mark(now)
        veil(now)
        writer?.place(now)
        CATransaction.commit()
        if needs(now) { paint(now) }
    }

    /// While frames are shown, only the frame is there: what lies beside it on the board would distract.
    private func veil(_ now: BoardSight) {
        guard let frame = model?.present?.frame, frame.width > 0 else { beside.path = nil; return }
        let path = CGMutablePath(), hole = now.place(frame), round = min(12, hole.width / 2, hole.height / 2)
        path.addRect(bounds)
        path.addRoundedRect(in: hole, cornerWidth: round, cornerHeight: round)
        beside.path = path
        beside.fillColor = Palette.groundColor.resolvedColor(with: traitCollection).cgColor
    }

    private static func rect(of shot: BoardShot, in now: BoardSight) -> CGRect { now.place(shot.sight.source(shot.area)) }

    /// So much of the picture has to be left over at each side, or the next one is asked for.
    private static let rim: CGFloat = 24

    private func fits(_ shot: BoardShot, _ now: BoardSight) -> Bool {
        abs(now.k / shot.sight.k - 1) < 0.001 && Self.rect(of: shot, in: now).insetBy(dx: Self.rim, dy: Self.rim).contains(bounds)
    }

    private func needs(_ now: BoardSight) -> Bool {
        guard doc.whole, looked != 0 || blind else { return false }
        guard let shown else { return true }
        return shown.shot.look != look || !fits(shown.shot, now) || !moves && shown.shot.scale < scale
    }

    private func paint(_ now: BoardSight) {
        guard !painting, window != nil else { return }
        painting = true
        // On a small field a share of it would be less than the rim, and no picture would ever fit.
        var sight = now, area = bounds.insetBy(dx: -max(Self.rim * 2, bounds.width * 0.3), dy: -max(Self.rim * 2, bounds.height * 0.22))
        // On the way a little coarser: that is not seen, and the next picture comes twice as fast.
        var scale = moves ? min(2, self.scale) : self.scale
        var part: CGRect?
        // One object has changed: the rest of the picture stays.
        if let shot = shown?.shot, case .some(.part(let rect)) = spoilt, fits(shot, now), shot.scale >= scale {
            sight = shot.sight
            area = shot.area
            scale = shot.scale
            part = Self.whole(sight.place(rect), area, scale)
        }
        spoilt = nil
        let shot = BoardShot(items: doc.list, sight: sight, area: area, scale: scale, look: look, inks: doc.inks.mapValues(\.cgColor), dark: doc.dark, background: doc.background, pictures: pictures)
        let added = part != nil
        painter.draw(shot, last: added ? shown?.image : nil, spoilt: part) { [weak self] picture in self?.take(picture, added: added) }
    }

    /// On whole pixels of the picture, or its edge would show.
    private static func whole(_ rect: CGRect, _ area: CGRect, _ scale: CGFloat) -> CGRect {
        let left = ((rect.minX - area.minX - 2) * scale).rounded(.down) / scale, right = ((rect.maxX - area.minX + 2) * scale).rounded(.up) / scale
        let top = ((rect.minY - area.minY - 2) * scale).rounded(.down) / scale, bottom = ((rect.maxY - area.minY + 2) * scale).rounded(.up) / scale
        return CGRect(x: area.minX + left, y: area.minY + top, width: right - left, height: bottom - top)
    }

    private func take(_ picture: BoardPicture, added: Bool) {
        painting = false
        shown = picture
        sheet.image = picture.image
        sources = added ? sources.union(picture.sources) : picture.sources
        pictures = pictures.filter { sources.contains($0.key) }
        for source in picture.sources where pictures[source] == nil { load(source) }
        for (id, due) in leaving where picture.shot.look >= due {
            leaving[id] = nil
            wipe(id)
        }
        sync()
    }

    private func load(_ source: String) {
        // PagePictures doesn't answer at all for a while after a miss.
        if let asked = loading[source], -asked.timeIntervalSinceNow < 31 { return }
        loading[source] = Date()
        // While the board lies still nothing else would ask for a picture that didn't come.
        DispatchQueue.main.asyncAfter(deadline: .now() + 32) { [weak self] in
            guard let self, self.window != nil, self.sources.contains(source), self.pictures[source] == nil else { return }
            self.load(source)
        }
        PagePictures.shared.load(source, from: store, part: .board) { [weak self] image in
            guard let self, let image else { return }
            self.loading[source] = nil
            guard self.sources.contains(source) else { return }
            self.pictures[source] = image
            self.redrawn(.all)
        }
    }

    // MARK: Over the board

    private func ink(_ name: String) -> CGColor { (doc.inks[name] ?? UIColor.label).cgColor }

    private func mark(_ now: BoardSight) {
        let over = doc.over, select = ink("select")
        let frame = over.selection.map { now.place($0) }
        frameLine.isHidden = frame == nil
        grips.isHidden = frame == nil || !over.handles
        if let frame {
            let outer = frame.insetBy(dx: -Self.gap, dy: -Self.gap)
            frameLine.path = UIBezierPath(roundedRect: outer, cornerRadius: 6).cgPath
            frameLine.strokeColor = select
            frameLine.lineWidth = 1.5
            if over.handles {
                let dots = CGMutablePath()
                for point in Self.handles(frame, out: Self.gap) { dots.addRoundedRect(in: CGRect(x: point.x - 5.5, y: point.y - 5.5, width: 11, height: 11), cornerWidth: 3, cornerHeight: 3) }
                grips.path = dots
                grips.fillColor = ink("bg")
                grips.strokeColor = select
                grips.lineWidth = 1.5
            }
        }
        marquee.isHidden = over.marquee == nil
        if let area = over.marquee {
            marquee.path = CGPath(rect: now.place(area), transform: nil)
            marquee.fillColor = ink("selectFill")
            marquee.strokeColor = select
            marquee.lineWidth = 1
        }
        link.isHidden = over.link == nil
        ends.isHidden = over.link == nil
        if let line = over.link {
            let from = now.place(line.from), to = line.target.map { now.place($0) }
            let way = CGMutablePath(), boxes = CGMutablePath()
            way.move(to: CGPoint(x: from.midX, y: from.midY))
            way.addLine(to: to.map { CGPoint(x: $0.midX, y: $0.midY) } ?? now.place(line.to))
            for box in [from, to].compactMap({ $0 }) { boxes.addPath(UIBezierPath(roundedRect: box.insetBy(dx: -3, dy: -3), cornerRadius: 8).cgPath) }
            link.path = way
            link.strokeColor = ink("border")
            link.lineWidth = 1.8
            ends.path = boxes
            ends.strokeColor = select
            ends.lineWidth = 1.5
        }
        lasso.isHidden = trail.count < 2
        if trail.count > 1 {
            let way = CGMutablePath()
            way.addLines(between: trail)
            lasso.path = way
            lasso.fillColor = ink("selectFill").copy(alpha: 0.35)
            lasso.strokeColor = ink("muted")
            lasso.lineWidth = 1.8
            lasso.lineDashPattern = [5, 5]
        }
        preview.isHidden = hint == nil
        if let hint {
            preview.path = Self.moved(hint, now)
            preview.strokeColor = select
            preview.lineWidth = 2
            preview.lineDashPattern = [6, 5]
        }
    }

    /// So far the line around the selection stands off from it.
    private static let gap: CGFloat = 2

    /// Corners first. A small selection has only those, or they would lie on each other. `out`: as they are drawn.
    private static func handles(_ selection: CGRect, out: CGFloat = 0) -> [CGPoint] {
        let frame = selection.insetBy(dx: -out, dy: -out)
        let corners = [CGPoint(x: frame.minX, y: frame.minY), CGPoint(x: frame.maxX, y: frame.minY), CGPoint(x: frame.maxX, y: frame.maxY), CGPoint(x: frame.minX, y: frame.maxY)]
        guard min(selection.width, selection.height) >= 32 else { return corners }
        return corners + [CGPoint(x: frame.midX, y: frame.minY), CGPoint(x: frame.maxX, y: frame.midY), CGPoint(x: frame.midX, y: frame.maxY), CGPoint(x: frame.minX, y: frame.midY)]
    }

    private static func moved(_ path: CGPath, _ now: BoardSight) -> CGPath {
        var way = CGAffineTransform(a: now.k, b: 0, c: 0, d: now.k, tx: -now.x * now.k, ty: -now.y * now.k)
        return path.copy(using: &way) ?? path
    }

    private func line(of id: String) -> CAShapeLayer {
        if let known = strokes[id] { return known }
        let made = CAShapeLayer()
        made.fillColor = nil
        made.lineCap = .round
        made.lineJoin = .round
        lines.layer.addSublayer(made)
        strokes[id] = made
        return made
    }

    private func wipe(_ id: String) {
        strokes.removeValue(forKey: id)?.removeFromSuperlayer()
        ways[id] = nil
    }

    /// One that has ended changes no more: it is only laid out again when the board has moved.
    private func draw(_ stroke: BoardStroke, _ now: BoardSight) {
        if let way = ways[stroke.id], way.at == now { return }
        let path = ways[stroke.id]?.path ?? stroke.path
        ways[stroke.id] = Way(path: path, at: now)
        draw(stroke, path, now)
    }

    private func draw(_ stroke: BoardStroke, _ path: CGPath, _ now: BoardSight) {
        let layer = line(of: stroke.id)
        layer.strokeColor = ink(stroke.ink)
        layer.lineWidth = max(1, stroke.size * now.k)
        layer.opacity = hint != nil && stroke.id == self.stroke?.id ? 0.3 : stroke.tool == "highlighter" ? 0.8 : 1
        layer.path = Self.moved(path, now)
    }

    // MARK: Finger

    /// What one finger does, for the tool at hand.
    private func arrange() {
        let hand = model?.hand ?? .tap, works = hand == .draw || hand == .drag, presents = model?.present != nil
        let pan = scroll.panGestureRecognizer
        pan.minimumNumberOfTouches = works && !pushes ? 2 : 1
        let direct = NSNumber(value: UITouch.TouchType.direct.rawValue), pointer = NSNumber(value: UITouch.TouchType.indirectPointer.rawValue), pencil = NSNumber(value: UITouch.TouchType.pencil.rawValue)
        pan.allowedTouchTypes = works ? [direct, pointer] : [direct, pointer, pencil]
        pan.isEnabled = !presents
        scroll.pinchGestureRecognizer?.isEnabled = !presents
        once.isEnabled = !works
        last = nil
    }

    /// With a Pencil at hand the finger pushes the board while drawing. New objects are still drawn out with it.
    private var pushes: Bool { pencils && (model?.hand == .draw || ["eraser", "lasso"].contains(model?.tool ?? "")) }

    private func takes(_ touch: UITouch) -> Bool {
        // Nor before all of it is there: the finger would change what nobody sees yet.
        guard let model, model.present == nil, model.readOnly != true, model.edit == nil, looked != 0, doc.whole, !doc.renews else { return false }
        let point = touch.preciseLocation(in: self), pencil = touch.type == .pencil
        if pencil, !pencils {
            pencils = true
            arrange()
        }
        switch model.hand {
        case .move: return false
        case .draw:
            guard pencil || !pushes, let pen = model.pen else { return false }
            stop()
            begin(pen, model.tool, point, pencil)
            add(touch)
            sync()
            return true
        case .drag:
            guard pencil || !pushes else { return false }
            stop()
            strokeBegan = CACurrentMediaTime()
            drag = Drag(start: point, shift: .zero, grab: false, begun: true)
            trail = model.tool == "lasso" ? [point] : []
            say("down", [point])
            return true
        case .tap:
            guard model.tool == "select", doc.over.handles, let frame = doc.over.selection.map({ sight.place($0) }) else { return false }
            let inside = frame.contains(point), wide: CGFloat = inside ? min(22, min(frame.width, frame.height) / 5) : 22
            let near = Self.handles(frame).min { hypot($0.x - point.x, $0.y - point.y) < hypot($1.x - point.x, $1.y - point.y) }
            if let near, hypot(near.x - point.x, near.y - point.y) <= wide {
                drag = Drag(start: near, shift: CGVector(dx: near.x - point.x, dy: near.y - point.y), grab: false, begun: false)
            } else if inside { drag = Drag(start: point, shift: .zero, grab: true, begun: false) } else { return false }
            stop()
            scroll.panGestureRecognizer.isEnabled = false
            return true
        }
    }

    /// Whatever still moves stands still under the finger.
    private func stop() {
        halt()
        scroll.setContentOffset(scroll.contentOffset, animated: false)
    }

    private func follow(_ touch: UITouch, _ event: UIEvent) {
        let all = event.coalescedTouches(for: touch) ?? [touch]
        if stroke != nil {
            for one in all { add(one) }
            sync()
            return
        }
        guard var drag else { return }
        let points = all.map { place($0, drag) }
        guard let now = points.last else { return }
        if !drag.begun {
            guard hypot(now.x - drag.start.x, now.y - drag.start.y) > 8 else { return }
            drag.begun = true
            self.drag = drag
            // It is no tap any more, however short it stays.
            once.isEnabled = false
            once.isEnabled = true
            last = nil
            Haptics.shared.play(.soft)
            say("down", [drag.start], grab: drag.grab)
        }
        if !trail.isEmpty {
            trail += points
            sync()
        }
        say("move", points, grab: drag.grab)
    }

    private func place(_ touch: UITouch, _ drag: Drag) -> CGPoint {
        let point = touch.preciseLocation(in: self)
        return CGPoint(x: point.x + drag.shift.dx, y: point.y + drag.shift.dy)
    }

    private func lift(_ touch: UITouch) {
        if stroke != nil {
            add(touch)
            finish()
            return
        }
        guard let drag else { return }
        if drag.begun { say("up", [place(touch, drag)], grab: drag.grab) }
        putDown()
    }

    /// A second finger came, or iOS took the touch. What was drawn for more than a moment was meant.
    private func breakOff(taken: Bool) {
        if let stroke {
            if taken || CACurrentMediaTime() - strokeBegan > 0.25 || length(stroke) > 24 / sight.k { finish() } else { discard() }
            return
        }
        guard let drag else { return }
        // What the eraser has touched by then is gone, unless the finger was the first of two.
        if drag.begun {
            if model?.tool == "eraser", CACurrentMediaTime() - strokeBegan > 0.25, let last = lastPoint { say("up", [last], grab: false) } else { say("cancel", []) }
        }
        putDown()
    }

    private func putDown() {
        drag = nil
        trail = []
        lastPoint = nil
        scroll.panGestureRecognizer.isEnabled = model?.present == nil
        sync()
    }

    // MARK: Stroke

    private func begin(_ pen: BoardModel.Pen, _ tool: String, _ point: CGPoint, _ pencil: Bool) {
        let size = pen.widths.first { $0.id == pen.width }?.size ?? 2.6
        stroke = BoardStroke(id: UUID().uuidString.lowercased(), tool: tool, color: pen.color, ink: pen.ink, width: pen.width, size: CGFloat(size), zoom: sight.k, pen: pencil)
        course = BoardCourse()
        strokeBegan = CACurrentMediaTime()
        anchor = point
        hint = nil
        waits()
    }

    private func add(_ touch: UITouch) {
        let point = touch.preciseLocation(in: self), at = sight.source(point), x = Self.short(at.x), y = Self.short(at.y)
        let press = touch.maximumPossibleForce > 0 ? Double(touch.force / touch.maximumPossibleForce) : 0
        // Read in place: while a second one holds the points, each that comes copies them all.
        guard let count = stroke?.points.count, let pen = stroke?.pen else { return }
        let weight: Double = pen ? max(0.02, press) : 0.5
        if count >= 3, stroke?.points[count - 3] == x, stroke?.points[count - 2] == y {
            // A dot is as thick as its firmest moment.
            if let before = stroke?.points[count - 1], weight > before { stroke?.points[count - 1] = weight }
            return
        }
        stroke?.points.append(contentsOf: [x, y, weight])
        course.add(CGPoint(x: x, y: y))
        guard hypot(point.x - anchor.x, point.y - anchor.y) > 4 else { return }
        anchor = point
        hint = nil
        waits()
    }

    private static func short(_ value: CGFloat) -> Double { (Double(value) * 1000).rounded() / 1000 }

    private func length(_ stroke: BoardStroke) -> CGFloat {
        let box = stroke.path.boundingBoxOfPath
        return box.isNull ? 0 : hypot(box.width, box.height)
    }

    /// Held still at the end, a line becomes straight and a loop a shape. Which one, the workspace says.
    private func waits() {
        hold?.cancel()
        guard model?.pen?.snap == true, let id = stroke?.id else { return }
        let next = DispatchWorkItem { [weak self] in
            guard let self, let stroke = self.stroke, stroke.id == id, stroke.points.count > 9 else { return }
            let place = self.anchor
            self.tell("shape", [stroke.points]) { [weak self] value in
                guard let self, self.stroke?.id == id, self.anchor == place, let found = value as? [String: Any], let at = BoardDoc.rect(found["at"]) else { return }
                self.hint = Self.shape(found["kind"] as? String ?? "", at)
                Haptics.shared.play(.soft)
                self.sync()
            }
        }
        hold = next
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: next)
    }

    /// For a line `at` holds its two ends.
    private static func shape(_ kind: String, _ at: CGRect) -> CGPath {
        if kind == "oval" { return CGPath(ellipseIn: at, transform: nil) }
        guard kind == "line" else { return UIBezierPath(roundedRect: at, cornerRadius: 10).cgPath }
        let made = CGMutablePath()
        made.move(to: at.origin)
        // Not maxX: a line may lead to the left, and a rectangle would turn itself around.
        made.addLine(to: CGPoint(x: at.size.width, y: at.size.height))
        return made
    }

    private func finish() {
        hold?.cancel()
        guard var done = stroke else { return }
        done.held = hint != nil
        stroke = nil
        hint = nil
        doc.keep(done)
        sync()
        send(done)
    }

    private func discard() {
        hold?.cancel()
        hint = nil
        if let id = stroke?.id { wipe(id) }
        stroke = nil
        sync()
    }

    /// Everything not yet answered once more. The workspace knows each stroke by its id and lays none down twice.
    private func send() { for stroke in doc.strokes { send(stroke) } }

    private func send(_ stroke: BoardStroke) {
        let count = doc.ask(stroke.id), errand = BoardErrand(), id = stroke.id
        let value: [String: Any] = ["id": id, "page": doc.id, "tool": stroke.tool, "color": stroke.color, "width": stroke.width, "zoom": Double(stroke.zoom), "points": stroke.points, "pen": stroke.pen, "held": stroke.held]
        tell("stroke", [value]) { [weak self, doc = self.doc] answer in
            errand.end()
            guard doc.isAsked(id, count), doc.strokes.contains(where: { $0.id == id }) else { return }
            // It lies there and comes as an object, which then takes its place. Until then the line stays.
            if answer as? Bool == true { self?.send(id, count, in: 2); return }
            let refused = answer as? Bool == false
            guard refused || answer as? String == "undone" else { self?.send(id, count, in: 3); return }
            doc.drop(id, refused: true)
            if refused { Haptics.shared.play(.warning) }
            self?.redrawn(nil)
            self?.clear()
        }
        // No answer at all: neither a yes nor a no.
        send(id, count, in: 12)
    }

    /// Asks again, unless that has happened in the meantime.
    private func send(_ id: String, _ count: Int, in time: Double) {
        DispatchQueue.main.asyncAfter(deadline: .now() + time) { [weak self] in
            guard let self, self.window != nil, self.doc.isAsked(id, count), let still = self.doc.strokes.first(where: { $0.id == id }) else { return }
            // Below another screen nobody would answer.
            if self.isSeen { self.send(still) } else { self.send(id, count, in: time) }
        }
    }

    private var isSeen: Bool {
        var next: UIView? = self
        while let view = next {
            if view.isHidden { return false }
            next = view.superview
        }
        return window != nil
    }

    /// Lines nobody waits for any more, when no new picture will come.
    private func clear() {
        guard !painting, shown?.shot.look == look else { return }
        for id in leaving.keys { wipe(id) }
        leaving = [:]
    }

    @objc private func rests() { touch.letGo() }
    @objc private func sleeps() { hand(over: false) }
    @objc private func wakes() { send() }

    // MARK: Drag

    private var lastPoint: CGPoint?

    /// One word at a time: while the workspace moves an object, the places that come meanwhile are gathered.
    private func say(_ phase: String, _ points: [CGPoint], grab: Bool = false) {
        lastPoint = points.last ?? lastPoint
        let flat = points.flatMap { [Self.short($0.x), Self.short($0.y)] }
        if phase == "cancel" {
            // Only this drag is taken back: the end of the one before may still wait here.
            if let start = words.lastIndex(where: { $0.phase == "down" }) { words.removeSubrange(start...); return }
            words = []
        }
        if phase == "move", let end = words.indices.last, words[end].phase == "move" { words[end].points += flat } else { words.append(Word(phase: phase, points: flat, sight: sight, grab: grab)) }
        speak()
    }

    private func speak() {
        guard !speaking, !words.isEmpty else { return }
        speaking = true
        spoken += 1
        let word = words.removeFirst(), turn = spoken
        tell("touch", [word.phase, word.points, camera(word.sight), word.grab]) { [weak self] in self?.heard(turn, $0 as? Bool == true) }
        // The next drag must not wait forever for an answer that got lost.
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.heard(turn, true) }
    }

    private func heard(_ turn: Int, _ arrived: Bool) {
        guard speaking, spoken == turn else { return }
        speaking = false
        // The board is no longer there. What is left of this drag has nowhere to go.
        if !arrived { while let next = words.first, next.phase != "down" { words.removeFirst() } }
        speak()
    }

    // MARK: Tap

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: self), now = CACurrentMediaTime()
        // Beside the text it is done.
        if writer != nil { hand(over: false); return }
        guard looked != 0, !doc.renews else { return }
        // Pushed or zoomed in between, something else lies there: that is a first tap again.
        if var first = last, now - first.time < 0.35, first.sight == sight, hypot(first.at.x - point.x, first.at.y - point.y) < 24, model?.present == nil {
            // The answer to the first tap may still be on its way.
            if first.did == nil {
                first.twice = true
                last = first
            } else {
                last = nil
                again(first)
            }
            return
        }
        last = Tap(at: point, time: now, sight: sight)
        choose(point) { [weak self] did in
            guard let self, var first = self.last, first.time == now else { return }
            first.did = did
            self.last = first
            guard first.twice else { return }
            self.last = nil
            self.again(first)
        }
    }

    fileprivate func choose(_ point: CGPoint, twice: Bool = false, _ done: ((String) -> Void)? = nil) {
        tell("tap", [Double(point.x), Double(point.y), camera(sight), twice]) { value in
            let did = value as? String ?? ""
            if did == "chosen" || did == "open" { Haptics.shared.play(.selection) } else if did == "done" { Haptics.shared.play(.light) }
            done?(did)
        }
    }

    /// Twice on an object writes in it, twice beside one comes closer, or shows all of the board.
    private func again(_ first: Tap) {
        // The answer took a while: by now something else may lie under that place.
        guard first.sight == sight else { return }
        if first.did == "chosen" { choose(first.at, twice: true); return }
        guard first.did == "empty" else { return }
        let now = sight
        if abs(now.k - 1) < 0.05 { tell("fit", []) } else { move(to: .at(1, now.source(first.at), on: first.at)) }
    }

    // MARK: Scroll view

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { pad }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { if !quiet { sync() } }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { if !quiet { sync() } }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { grab() }
    func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) { grab() }

    private func grab() {
        halt()
        moves = true
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if !decelerate { settle() } }
    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle() }
    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) { settle() }

    /// The hand is gone: the fine picture. A moment later, because within the call the scroll view still says that it moves.
    private func settle() {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.flight == nil, !self.scroll.isTracking, !self.scroll.isDecelerating else { return }
            self.moves = false
            self.sync()
            self.arrive()
        }
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        (gesture === touch || other === touch) && !(gesture is UIScreenEdgePanGestureRecognizer) && !(other is UIScreenEdgePanGestureRecognizer)
    }

    // MARK: Writing

    private func write(_ edit: BoardModel.Edit?) {
        if let old = writer {
            writer = nil
            // It closes without anybody having heard of these words, or they came after the text was handed over.
            let text = old.text ?? ""
            if text != old.known {
                let errand = BoardErrand()
                tell("rest", [old.edit.key, text, old.high]) { _ in errand.end() }
            }
            old.put(away: edit != nil)
        }
        spots = nil
        guard let edit, bounds.width > 0 else { sync(); return }
        halt()
        let k = near(edit), made = BoardWriter(edit, k: k, ink: doc.inks[edit.ink] ?? .label)
        made.typed = { [weak self] made in self?.tell("draft", [made.edit.key, made.text ?? "", made.high]) }
        made.done = { [weak self] made, next in if self?.writer === made { self?.hand(over: next) } }
        writer = made
        addSubview(made)
        sync()
        made.becomeFirstResponder()
        made.selectedRange = NSRange(location: (edit.text as NSString).length, length: 0)
        made.moved = { [weak self] made in if self?.writer === made { self?.seek() } }
        // Above the keyboard, and large enough to be read.
        let frame = edit.frame, half = bounds.height * 0.5, now = sight, box = now.place(frame)
        let calm = CGRect(x: 0, y: 8, width: bounds.width, height: half)
        if abs(now.k - k) < 0.001, calm.contains(box) { seek(); return }
        let free = (bounds.width - frame.width * k) / 2
        // One wider than the screen begins at its edge, where the first words stand.
        let spot = CGPoint(x: edit.center == true ? free : max(16, free), y: max(24, (half - frame.height * k) / 2))
        move(to: .at(k, frame.origin, on: spot))
    }

    @objc private func keyboard(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let window else { return }
        let hides = note.name == UIResponder.keyboardWillHideNotification
        keys = hides ? 0 : max(0, bounds.maxY - convert(window.convert(frame, from: window.screen.coordinateSpace), from: window).minY)
        if !hides { seek() }
    }

    /// A long text grows down below the keyboard: the board moves just as far as brings the place to write back into sight.
    private func seek() {
        guard let writer, flight == nil, !scroll.isTracking, !scroll.isDecelerating, let place = writer.selectedTextRange?.end else { return }
        let caret = convert(writer.caretRect(for: place), from: writer), low = bounds.height - keys - 12
        guard caret.minX.isFinite, caret.minY.isFinite, caret.maxY.isFinite, low > 24 else { return }
        var way: CGFloat = 0, side: CGFloat = 0
        // Of a very large letter the upper end is to be seen.
        if caret.minY < 8 { way = caret.minY - 8 } else if caret.maxY > low { way = min(caret.maxY - low, caret.minY - 8) }
        // A field wider than the screen: the place to write runs out of it at the side as well (Astra S7-001).
        if caret.minX < 16 { side = caret.minX - 16 } else if caret.maxX > bounds.width - 16 { side = caret.maxX - bounds.width + 16 }
        guard abs(way) > 0.5 || abs(side) > 0.5 else { return }
        scroll.contentOffset = CGPoint(x: scroll.contentOffset.x + side, y: scroll.contentOffset.y + way)
        arrive()
    }

    /// Close enough to be read, and as far as the letters allow it no wider than the screen.
    private func near(_ edit: BoardModel.Edit) -> CGFloat {
        let now = sight.k, letters = 16 / CGFloat(max(1, edit.size)), wide = (bounds.width - 32) / max(1, edit.frame.width)
        let close = max(now, min(letters, wide))
        return min(BoardSight.closest, max(min(close, wide), min(now, letters)))
    }

    /// Hands the text over. The field stays until the workspace says that nobody writes any more.
    private func hand(over next: Bool) {
        guard let writer, !writer.isHanded else { return }
        writer.isHanded = true
        let errand = BoardErrand(), text = writer.text ?? ""
        tell("write", [writer.edit.key, text, writer.high, next]) { [weak self, weak writer] answer in
            errand.end()
            guard let self, let writer, self.writer === writer else { return }
            // Nobody answered: what was written stays in the field.
            guard let taken = answer as? Bool else { writer.isHanded = false; return }
            if taken { writer.known = text } else { self.write(nil) }
        }
        // While it is handed over nothing can be written in it. Without an answer it opens again.
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self, weak writer] in
            if let writer, self?.writer === writer { writer.isHanded = false }
        }
    }

    // MARK: VoiceOver

    private static let named = 80
    private var spots: [BoardSpot]?

    /// The objects on the screen from top to bottom, then the others.
    override var accessibilityElements: [Any]? {
        get {
            if let writer { return [writer] }
            if let spots { return spots }
            let now = sight, seen = now.source(bounds)
            let before: (BoardItem, BoardItem) -> Bool = { a, b in a.frame.minY == b.frame.minY ? a.frame.minX < b.frame.minX : a.frame.minY < b.frame.minY }
            let here = doc.list.filter { $0.frame.intersects(seen) }.sorted(by: before)
            // While frames are presented only the one on the screen is there to be read (Astra S7-002).
            let there = here.count < Self.named && model?.present == nil ? doc.list.filter { !$0.frame.intersects(seen) }.sorted(by: before) : []
            // Whatever is on the screen can be reached, the others only as far as they fill the list.
            let made = (here + there.prefix(max(0, Self.named - here.count))).map { BoardSpot(self, $0) }
            spots = made
            return made
        }
        set {}
    }

    /// Where an object is on the screen. One outside stands at the edge, so that it can be reached.
    fileprivate func spot(of item: BoardItem) -> CGRect {
        guard bounds.width > 44, bounds.height > 44 else { return .zero }
        let box = sight.place(item.frame), seen = box.intersection(bounds), middle = seen.isNull ? box : seen
        let wide = seen.isNull ? 44 : max(44, seen.width), high = seen.isNull ? 44 : max(44, seen.height)
        let x = min(max(middle.midX, wide / 2), bounds.width - wide / 2), y = min(max(middle.midY, high / 2), bounds.height - high / 2)
        return CGRect(x: x - wide / 2, y: y - high / 2, width: wide, height: high)
    }

    fileprivate func bring(_ item: BoardItem) {
        guard bounds.width > 0, !scroll.isTracking, looked != 0, model?.present == nil else { return }
        let now = sight, free = CGRect(x: 0, y: 0, width: bounds.width, height: max(1, bounds.height - covered)), middle = CGPoint(x: item.frame.midX, y: item.frame.midY)
        guard !free.contains(now.place(middle)) else { return }
        let kept = spots
        jump(to: .at(now.k, middle, on: CGPoint(x: free.midX, y: free.midY)))
        report()
        // The list must not change below the finger that reads it.
        spots = kept
    }

    fileprivate func press(_ item: BoardItem) {
        guard !doc.renews else { return }
        bring(item)
        // The object itself: at its middle another one may lie above it.
        if let model, model.present == nil, model.readOnly == true || model.tool == "select" {
            tell("pick", [item.id]) { if $0 as? String == "chosen" { Haptics.shared.play(.selection) } }
            return
        }
        choose(sight.place(CGPoint(x: item.frame.midX, y: item.frame.midY)))
    }
}

/// Time to finish when the app goes to the background: a stroke or a text is on its way to the workspace.
@MainActor
private final class BoardErrand {
    private var task = UIBackgroundTaskIdentifier.invalid

    init() {
        task = UIApplication.shared.beginBackgroundTask(withName: "Whiteboard") { [self] in MainActor.assumeIsolated { end() } }
    }

    func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}

/// The text of one object while it is written, exactly where it stands. It is laid out for one zoom and only scaled after
/// that, so the lines don't break anew while the board moves.
final class BoardWriter: UITextView, UITextViewDelegate {
    let edit: BoardModel.Edit
    var typed: (BoardWriter) -> Void = { _ in }
    /// True: the next note right away.
    var done: (BoardWriter, Bool) -> Void = { _, _ in }
    /// The place to write is another one.
    var moved: (BoardWriter) -> Void = { _ in }
    var isHanded = false
    /// What the workspace has for sure.
    var known: String
    private let k: CGFloat
    private var ink: UIColor
    /// UIKit puts the room between lines below each one, the picture half of it above.
    private var lead: CGFloat = 0

    init(_ edit: BoardModel.Edit, k: CGFloat, ink: UIColor) {
        self.edit = edit
        known = edit.text
        self.k = k
        self.ink = ink
        super.init(frame: .zero, textContainer: nil)
        let weight: UIFont.Weight = edit.weight >= 600 ? .semibold : edit.weight >= 500 ? .medium : .regular
        let letters = UIFont.systemFont(ofSize: CGFloat(edit.size) * k, weight: weight), shape = NSMutableParagraphStyle()
        shape.lineSpacing = max(0, CGFloat(edit.size * edit.leading) * k - letters.lineHeight)
        lead = shape.lineSpacing / 2
        shape.alignment = edit.center == true ? .center : .natural
        let look: [NSAttributedString.Key: Any] = [.font: letters, .foregroundColor: ink, .paragraphStyle: shape]
        attributedText = NSAttributedString(string: edit.text, attributes: look)
        typingAttributes = look
        backgroundColor = .clear
        isScrollEnabled = false
        clipsToBounds = false
        textContainer.lineFragmentPadding = 0
        returnKeyType = edit.single == true ? .done : .default
        layer.anchorPoint = .zero
        delegate = self
        accessibilityLabel = edit.kind == "note" ? "Sticky note" : "Text"
        accessibilityIdentifier = "board-writer"
        inputAccessoryView = bar()
        fit()
    }

    required init?(coder: NSCoder) { nil }

    /// Light or dark has changed: only the colour, the words and the place to write stay.
    func dye(_ next: UIColor) {
        guard next != ink else { return }
        ink = next
        textStorage.addAttribute(.foregroundColor, value: next, range: NSRange(location: 0, length: textStorage.length))
        typingAttributes[.foregroundColor] = next
    }

    /// Its height on the board, with the space around the words.
    var high: Double { Double((words + CGFloat(edit.pad) * k * 2) / k) }

    /// Height of the words alone.
    private var words: CGFloat {
        let room = max(20, CGFloat(edit.frame.width) * k), inset = textContainerInset
        return max(0, sizeThatFits(CGSize(width: room, height: .greatestFiniteMagnitude)).height - inset.top - inset.bottom)
    }

    private func fit() {
        let side = CGFloat(edit.pad) * k, wide = max(20, edit.frame.width * k), tall = edit.frame.height * k
        textContainerInset = UIEdgeInsets(top: side, left: side, bottom: side, right: side)
        let text = words, top = edit.center == true ? max(side, (tall - text) / 2) : side + lead
        textContainerInset = UIEdgeInsets(top: top, left: side, bottom: side, right: side)
        bounds = CGRect(x: 0, y: 0, width: wide, height: max(tall, text + top + side))
    }

    func place(_ now: BoardSight) {
        let scale = now.k / k
        transform = CGAffineTransform(scaleX: scale, y: scale)
        center = now.place(edit.frame.origin)
    }

    private func bar() -> UIView {
        let made = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 48))
        let space = UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil)
        // Not `.done`: iOS 26 fills that one with the tint and writes on it in white, in dark white on white.
        let end = UIBarButtonItem(title: "Done", style: .plain, target: self, action: #selector(finished))
        end.setTitleTextAttributes([.font: UIFont.preferredFont(forTextStyle: .headline)], for: .normal)
        let more = UIBarButtonItem(title: "Next note", style: .plain, target: self, action: #selector(another))
        end.accessibilityIdentifier = "board-done"
        more.accessibilityIdentifier = "board-next"
        made.items = edit.next == true ? [more, space, end] : [space, end]
        made.tintColor = .label
        made.sizeToFit()
        return made
    }

    @objc private func finished() { done(self, false) }
    @objc private func another() { done(self, true) }

    /// The picture with the new text follows in a moment. Until then the words stay. `next`: another field takes the keyboard.
    func put(away next: Bool) {
        delegate = nil
        isHanded = true
        isUserInteractionEnabled = false
        if !next { resignFirstResponder() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { self.removeFromSuperview() }
    }

    func textViewDidChange(_ textView: UITextView) {
        fit()
        typed(self)
        moved(self)
    }

    func textViewDidChangeSelection(_ textView: UITextView) { moved(self) }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        // Handed over already: a letter more would be lost.
        if isHanded { return false }
        guard edit.single == true, text.rangeOfCharacter(from: .newlines) != nil else { return true }
        if text == "\n" { done(self, false); return false }
        // Pasted in one piece: its lines become one.
        let flat = text.components(separatedBy: .newlines).filter { !$0.isEmpty }.joined(separator: " ")
        selectedRange = range
        insertText(flat)
        return false
    }

    func textViewDidEndEditing(_ textView: UITextView) { done(self, false) }
}

/// One object for VoiceOver.
private final class BoardSpot: UIAccessibilityElement {
    private weak var field: BoardField?
    private let item: BoardItem

    init(_ field: BoardField, _ item: BoardItem) {
        self.field = field
        self.item = item
        super.init(accessibilityContainer: field)
        accessibilityLabel = item.label
        accessibilityTraits = .button
        accessibilityIdentifier = "board-object"
    }

    /// Asked each time: the board moves below the list.
    override var accessibilityFrame: CGRect {
        get { field.map { UIAccessibility.convertToScreenCoordinates($0.spot(of: item), in: $0) } ?? .zero }
        set {}
    }

    override func accessibilityActivate() -> Bool {
        guard let field else { return false }
        field.press(item)
        return true
    }

    override func accessibilityElementDidBecomeFocused() { field?.bring(item) }
}
