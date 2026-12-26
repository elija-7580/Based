// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Why a page can only be read, and the way out: Trash, lock, import, shared. The workspace says what applies and checks
/// every tap again (apps/web/src/mobile/pageNotes.ts).
struct PageNotes: View {
    let notes: [NoteModel]
    let press: (_ note: String, _ button: String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(notes) { note in card(note) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("page-notes")
    }

    private func card(_ note: NoteModel) -> some View {
        NoteCard(note: note) { button in press(note.id, button.id) }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(Palette.well, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}
