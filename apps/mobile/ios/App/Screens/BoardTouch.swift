// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The one finger, or the Pencil, that draws or drags. It never claims the touch: the board can still be pushed and pinched
/// with two fingers, and the edge of the screen still leads back. Everything is told at once, not after a first distance.
final class BoardTouch: UIGestureRecognizer {
    /// Asked with the first finger. Without a yes the touch belongs to the others.
    var takes: (UITouch) -> Bool = { _ in false }
    var moved: (UITouch, UIEvent) -> Void = { _, _ in }
    var ended: (UITouch) -> Void = { _ in }
    /// True when iOS took the touch away, false when a second finger came or the edge won.
    var broke: (Bool) -> Void = { _ in }
    private var finger: UITouch?

    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    /// The app goes to the background while the finger still lies there.
    func letGo() {
        guard finger != nil else { return }
        finger = nil
        broke(true)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesBegan(touches, with: event)
        if let finger {
            // The hand beside a Pencil lies on the screen.
            guard finger.type != .pencil else { return }
            self.finger = nil
            broke(false)
            return
        }
        guard touches.count == 1, event.touches(for: self)?.count == 1, let touch = touches.first, takes(touch) else { return }
        finger = touch
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesMoved(touches, with: event)
        if let finger, touches.contains(finger) { moved(finger, event) }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesEnded(touches, with: event)
        if let finger, touches.contains(finger) {
            self.finger = nil
            ended(finger)
        }
        finish(event)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesCancelled(touches, with: event)
        if let finger, touches.contains(finger) { letGo() }
        finish(event)
    }

    /// Ready for the next touch once no finger is left.
    private func finish(_ event: UIEvent) {
        let left = (event.touches(for: self) ?? []).filter { $0.phase != .ended && $0.phase != .cancelled }
        if left.isEmpty { state = .failed }
    }

    override func reset() {
        super.reset()
        guard finger != nil else { return }
        finger = nil
        broke(false)
    }

    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { other is UIScreenEdgePanGestureRecognizer }
}
