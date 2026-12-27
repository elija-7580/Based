// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// Holds the steps of the first start, one above the other. It lies over the bars and the workspace, because the first
/// question comes before there are any. Steps slide like the screens of iOS, and the finger pulls them the same way.
final class StartStage: UIViewController, UIGestureRecognizerDelegate {
    private let store: ScreenStore
    private var hosts: [String: UIHostingController<StartScreen>] = [:]
    /// The steps as they were told last. It says which way one slides.
    private var order: [String] = []
    private var at: String?
    private var slide: UIViewPropertyAnimator?
    /// The step the finger is pulling in, and from which side: -1 the one before, 1 the next.
    private var pulling: (id: String, by: Int)?
    /// The step the finger has left already, until the workspace has followed.
    private var ahead: String?
    /// Counts these ways, so the end of an older wait doesn't end a newer one.
    private var trips = 0
    private lazy var pan: UIPanGestureRecognizer = {
        let made = UIPanGestureRecognizer(target: self, action: #selector(pull))
        made.maximumNumberOfTouches = 1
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
        view.clipsToBounds = true
        view.accessibilityViewIsModal = true
        view.addGestureRecognizer(pan)
    }

    // MARK: Which step

    func show(_ model: StartModel) {
        let ids = model.steps.map(\.id)
        defer { order = ids }
        for step in model.steps { hosts[step.id]?.overrideUserInterfaceStyle = step.isAllDesk ? .light : .unspecified }
        if let ahead {
            // Still the step the finger came from: that was said before the workspace heard of it. Busy it won't follow, and
            // any other step is its answer.
            if model.at == ahead, store.startSteps[ahead]?.busy != true { return }
            self.ahead = nil
        }
        // A finger that is just pulling decides first.
        guard pulling == nil else { return }
        go(to: model.at, ids)
        if slide == nil { store.forgetSteps(but: at) }
    }

    /// The step beside the open one, while one may go there: the workspace is at the open one too, and it isn't busy.
    private func beside(_ by: Int) -> String? {
        guard let at, store.start?.at == at, let step = store.startSteps[at], step.busy != true else { return nil }
        return by < 0 ? step.back : step.next
    }

    private func go(to next: String, _ ids: [String]) {
        guard next != at else { return }
        if let slide {
            slide.stopAnimation(true)
            self.slide = nil
            rest()
        }
        guard let host = host(next) else { return }
        let old = at.flatMap { hosts[$0] }, by = direction(from: at, to: next, ids)
        at = next
        old?.view.endEditing(true)
        guard let old, !UIAccessibility.isReduceMotionEnabled, view.window != nil else { rest(); return }
        stack(from: old.view, to: host.view, by)
        place(0, from: old.view, to: host.view, by)
        run(from: old.view, to: host.view, by, part: 1, time: 0.38) { [weak self] in self?.rest() }
    }

    /// Forward unless the step stood before the open one, now or a moment ago.
    private func direction(from old: String?, to next: String, _ ids: [String]) -> Int {
        guard let old else { return 1 }
        for list in [ids, order] {
            if let a = list.firstIndex(of: old), let b = list.firstIndex(of: next) { return b < a ? -1 : 1 }
        }
        return 1
    }

    /// Only the open step, at its place. The others are made anew when they are needed.
    private func rest() {
        for (id, host) in hosts where id != at {
            hosts[id] = nil
            host.willMove(toParent: nil)
            host.view.removeFromSuperview()
            host.removeFromParent()
        }
        store.forgetSteps(but: at)
        guard let at, let host = hosts[at] else { return }
        host.view.transform = .identity
        // The screen may have been turned on the way.
        host.view.frame = view.bounds
        host.view.accessibilityElementsHidden = false
        UIAccessibility.post(notification: .screenChanged, argument: host.view)
    }

    private func host(_ id: String) -> UIHostingController<StartScreen>? {
        if let held = hosts[id] { return held }
        guard let step = store.startSteps[id] else { return nil }
        let made = UIHostingController(rootView: StartScreen(store: store, id: id))
        hosts[id] = made
        // The keyboard and the menus of a field follow its table, which is light.
        made.overrideUserInterfaceStyle = step.isAllDesk ? .light : .unspecified
        addChild(made)
        made.view.backgroundColor = step.isAllDesk ? Palette.desks[step.tone] ?? Palette.groundColor : Palette.groundColor
        made.view.frame = view.bounds
        made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(made.view)
        made.didMove(toParent: self)
        return made
    }

    // MARK: Sliding

    /// The step further on always lies above.
    private func stack(from old: UIView, to next: UIView, _ by: Int) {
        view.bringSubviewToFront(by > 0 ? next : old)
        old.accessibilityElementsHidden = true
    }

    /// `part` of the way: 0 shows the old step, 1 the next one. The one below moves a little, as in every app of iOS.
    private func place(_ part: CGFloat, from old: UIView, to next: UIView, _ by: Int) {
        let width = view.bounds.width
        if by > 0 {
            next.transform = CGAffineTransform(translationX: width * (1 - part), y: 0)
            old.transform = CGAffineTransform(translationX: -width * 0.3 * part, y: 0)
        } else {
            old.transform = CGAffineTransform(translationX: width * part, y: 0)
            next.transform = CGAffineTransform(translationX: -width * 0.3 * (1 - part), y: 0)
        }
    }

    private func run(from old: UIView, to next: UIView, _ by: Int, part: CGFloat, time: TimeInterval, done: @escaping () -> Void) {
        guard !UIAccessibility.isReduceMotionEnabled else { done(); return }
        let run = UIViewPropertyAnimator(duration: time, dampingRatio: 1) { [weak self] in self?.place(part, from: old, to: next, by) }
        run.addCompletion { [weak self] _ in
            self?.slide = nil
            done()
        }
        slide = run
        run.startAnimation()
    }

    // MARK: The finger

    /// Back from the edge wherever there is a step before. In the tour, where nothing else moves sideways, from anywhere
    /// and in both directions, as in the workspace.
    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === pan else { return true }
        guard slide == nil, ahead == nil, let step = at.flatMap({ store.startSteps[$0] }) else { return false }
        let speed = pan.velocity(in: view)
        guard abs(speed.x) > abs(speed.y) * 1.2 else { return false }
        let start = pan.location(in: view).x - pan.translation(in: view).x
        return speed.x > 0 ? beside(-1) != nil && (step.place != nil || start < 28) : beside(1) != nil && step.place != nil
    }

    /// What rolls below waits until it is clear that the finger doesn't go sideways.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        gesture === pan && other is UIPanGestureRecognizer
    }

    @objc private func pull(_ gesture: UIPanGestureRecognizer) {
        if gesture.state == .began { take(gesture.velocity(in: view).x > 0 ? -1 : 1) }
        guard let pulling, let at, let old = hosts[at]?.view, let next = hosts[pulling.id]?.view else { return }
        let width = max(view.bounds.width, 1), x = gesture.translation(in: view).x
        let part = min(1, max(0, pulling.by < 0 ? x / width : -x / width))
        switch gesture.state {
        case .began, .changed: place(part, from: old, to: next, pulling.by)
        case .ended, .cancelled, .failed:
            let speed = gesture.velocity(in: view).x * (pulling.by < 0 ? 1 : -1)
            let wants = gesture.state == .ended && (part > 0.4 && speed > -100 || speed > 500)
            // Meanwhile the workspace may have gone on, or be busy with this step.
            let goes = wants && beside(pulling.by) == pulling.id
            if goes {
                Haptics.shared.play(.soft)
                // Only now: who lets go again keeps the keyboard and the place in the field.
                view.endEditing(true)
            }
            run(from: old, to: next, pulling.by, part: goes ? 1 : 0, time: max(0.15, 0.38 * Double(goes ? 1 - part : part))) { [weak self] in
                self?.landed(on: goes ? pulling.id : nil)
            }
        default: break
        }
    }

    private func take(_ by: Int) {
        guard let id = beside(by), let old = at.flatMap({ hosts[$0]?.view }), let next = host(id)?.view else { return }
        pulling = (id, by)
        stack(from: old, to: next, by)
        place(0, from: old, to: next, by)
        next.layoutIfNeeded()
    }

    private func landed(on id: String?) {
        let by = pulling?.by
        pulling = nil
        // It went to this very step by itself.
        if let id, store.start?.at == id { at = id }
        // While the step slid home the workspace may have gone on, or become busy with the one the finger came from.
        let goes = by != nil && beside(by ?? 0) == id
        if let id, let from = at, goes {
            at = id
            ahead = from
            trips += 1
            let trip = trips
            store.act(.start, seat: from, "go", id)
            // The workspace may have stayed. Then its step comes back.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                guard let self, self.ahead != nil, self.trips == trip else { return }
                self.ahead = nil
                self.follow()
            }
        }
        rest()
        if !goes || id == nil { follow() }
    }

    /// To where the workspace is, in case it went on while the finger was busy.
    private func follow() {
        guard let model = store.start else { return }
        go(to: model.at, model.steps.map(\.id))
    }

    /// VoiceOver: two fingers drawn as a Z lead back.
    override func accessibilityPerformEscape() -> Bool {
        guard slide == nil, pulling == nil, ahead == nil, let at, let back = beside(-1) else { return false }
        store.act(.start, seat: at, "go", back)
        return true
    }
}
