// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The microphone under a field of a form (apps/web/src/mobile/nativeForm.ts, `dictate`). It only writes into the field:
/// nothing is saved or sent by speaking, and whatever the hand writes ends it.
struct FormDictation: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let enabled: Bool
    @Binding var text: String
    /// Whether the hand is in this field. Otherwise the words go to its end.
    let writing: Bool
    @State private var dictation = Dictation()
    /// The form whose “Save” waits until the last word stands in the field, and so does every button that `waits`.
    @State private var held: String?
    @Environment(\.seat) private var seat

    var body: some View {
        HStack(spacing: 8) {
            DictateFault(dictation: dictation)
            Spacer(minLength: 0)
            DictateButton(dictation: dictation, store: store, part: part.rawValue, seat: seat, enabled: enabled, text: $text, writing: writing)
        }
        .onChange(of: text) { _, new in dictation.changed(new) }
        .onChange(of: dictation.open) { _, open in hold(open) }
        // Another form, or none: words still on their way belong nowhere.
        .onDisappear { dictation.stop(); hold(false) }
    }

    private func hold(_ busy: Bool) {
        if busy, held == nil, let seat {
            held = seat
            store.wait(in: seat)
        } else if !busy, let seat = held {
            held = nil
            store.arrived(in: seat)
        }
    }
}
