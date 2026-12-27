// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A row while several are being chosen: a tap chooses it, nothing else happens to it.
struct PickRow: View {
    let store: ScreenStore
    let row: RowModel
    let on: Bool
    var letter = false
    @Environment(\.seat) private var seat

    var body: some View {
        Button { Haptics.shared.play(.selection); store.act(.list, seat: seat, "pick", row.id) } label: {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title2)
                    .foregroundStyle(on ? Palette.action : Palette.quiet).frame(width: 28).accessibilityHidden(true)
                if letter { LetterLine(row: row).padding(.leading, 8) } else { RowLine(row: row) }
            }
            .contentShape(Rectangle())
        }
        .tint(.primary)
        .listRowBackground(Palette.card)
        .accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier("pick-row")
    }
}

/// How many are chosen, and what can be done with them.
struct PickBar: View {
    let store: ScreenStore
    let picks: ListModel.Picks
    @Environment(\.seat) private var seat

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 16) {
                Text(picks.title).font(.subheadline.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7).accessibilityIdentifier("pick-title")
                Spacer(minLength: 0)
                if let all = picks.all {
                    Button(all) { Haptics.shared.play(.selection); store.act(.list, seat: seat, "pickAll") }
                        .font(.subheadline.weight(.medium)).lineLimit(1).frame(minHeight: 48).contentShape(Rectangle())
                }
                Button(picks.done) { Haptics.shared.play(.soft); store.act(.list, seat: seat, "pickDone") }
                    .font(.subheadline.weight(.semibold)).lineLimit(1).frame(minHeight: 48).contentShape(Rectangle()).accessibilityIdentifier("pick-done")
            }
            .padding(.horizontal, 20)
            .modifier(FloatLook())
            HStack(spacing: 0) {
                ForEach(picks.buttons) { button in entry(button).frame(maxWidth: .infinity) }
            }
            .padding(.horizontal, 8)
            .modifier(FloatLook())
            .disabled(picks.ids.isEmpty)
            .opacity(picks.ids.isEmpty ? 0.5 : 1)
        }
        .buttonStyle(.borderless).tint(.primary)
        .padding(.horizontal, 16).padding(.vertical, 8)
    }

    @ViewBuilder private func entry(_ button: RowModel.Action) -> some View {
        if let choices = button.choices {
            Menu {
                ForEach(choices) { choice in
                    Button(choice.label) { run(button, choice.id) }
                }
            } label: { sign(button) }
                .accessibilityLabel(button.label).accessibilityIdentifier("pick-" + button.id)
        } else {
            Button { run(button, "") } label: { sign(button) }
                .accessibilityLabel(button.label).accessibilityIdentifier("pick-" + button.id)
        }
    }

    private func sign(_ button: RowModel.Action) -> some View {
        Image(sign: button.symbol ?? "circle").font(.title3).foregroundStyle(button.danger == true ? Palette.danger : Color.primary)
            .frame(minWidth: 48, minHeight: 48).contentShape(Rectangle())
    }

    /// The rows go along as they were counted here: if others are chosen by then, nothing happens to them.
    private func run(_ button: RowModel.Action, _ choice: String) {
        Haptics.shared.play(button.danger == true ? .medium : .light)
        store.act(.list, seat: seat, "picked", button.id, choice, picks.ids)
    }
}
