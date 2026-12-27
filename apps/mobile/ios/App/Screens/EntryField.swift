// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Lets a button beside the field do what Return does, in the same moment: the field hands over and is empty again before
/// the next letter can arrive.
@MainActor final class EntryKey {
    fileprivate weak var field: UITextField?
    func press() {
        guard let field else { return }
        field.unmarkText()
        _ = field.delegate?.textFieldShouldReturn?(field)
    }
}

/// A line for one thing after the other: Return hands over what stands there and leaves an empty field with the keyboard
/// still on it. A TextField of SwiftUI gives up the keyboard on Return and is emptied a moment later: letters typed in between are gone.
struct EntryField: UIViewRepresentable {
    let hint: String
    @Binding var text: String
    let id: String
    var label = ""
    var style: UIFont.TextStyle = .body
    var key: UIReturnKeyType = .next
    /// Takes the keyboard when it appears.
    var opens = true
    /// Each new number calls the keyboard again.
    var calls = 0
    /// The button that does the same as Return.
    var button: EntryKey?
    /// Return, with what stood there. The field is empty by then.
    let entered: (String) -> Void
    /// The keyboard has gone elsewhere.
    var left: () -> Void = {}

    func makeCoordinator() -> Hand { Hand(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = OpeningField()
        field.opens = opens
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Hand.changed), for: .editingChanged)
        field.font = .preferredFont(forTextStyle: style)
        field.adjustsFontForContentSizeCategory = true
        field.placeholder = hint
        field.returnKeyType = key
        field.text = text
        button?.field = field
        field.accessibilityIdentifier = id
        field.accessibilityLabel = label.isEmpty ? hint : label
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.setContentHuggingPriority(.required, for: .vertical)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        let hand = context.coordinator, called = hand.owner.calls != calls
        hand.owner = self
        button?.field = field
        // Only what someone else has changed is written into the field, never an echo of what was typed.
        if hand.told != text { hand.told = text; field.text = text }
        if called { DispatchQueue.main.async { field.becomeFirstResponder() } }
    }

    static func dismantleUIView(_ field: UITextField, coordinator: Hand) { field.delegate = nil }

    @MainActor final class Hand: NSObject, UITextFieldDelegate {
        var owner: EntryField
        /// What field and workspace agreed on last.
        var told: String

        init(_ owner: EntryField) {
            self.owner = owner
            told = owner.text
        }

        @objc func changed(_ field: UITextField) { tell(field.text ?? "") }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            let said = field.text ?? ""
            field.text = ""
            tell("")
            owner.entered(said)
            return false
        }

        func textFieldDidEndEditing(_ field: UITextField) { owner.left() }

        private func tell(_ text: String) {
            told = text
            owner.text = text
        }
    }
}

/// Calls the keyboard once it stands in a window: before that iOS refuses.
private final class OpeningField: UITextField {
    var opens = false

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard opens, window != nil else { return }
        opens = false
        DispatchQueue.main.async { [weak self] in self?.becomeFirstResponder() }
    }
}
