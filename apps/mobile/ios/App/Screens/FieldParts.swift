// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// "+" at a field one writes in, in a conversation as in Ask Based: what may go along with the next message.
struct FieldMenu: View {
    let items: [ChoiceModel]
    let name: String
    let pick: (_ item: String, _ choice: String?) -> Void

    var body: some View {
        Menu {
            ForEach(items) { item in
                Group {
                    if let choices = item.choices {
                        Menu {
                            ForEach(choices) { choice in
                                Button { Haptics.shared.play(.selection); pick(item.id, choice.id) } label: {
                                    if choice.on == true { Label(choice.label, sign: "checkmark") } else { Text(choice.label) }
                                }
                            }
                        } label: {
                            Label(item.label, sign: item.symbol ?? "circle")
                            if let now = choices.first(where: { $0.on == true }) { Text(now.label) }
                        }
                    } else { Button { Haptics.shared.play(.soft); pick(item.id, nil) } label: { Label(item.label, sign: item.symbol ?? "circle") } }
                }
                .disabled(item.disabled == true)
            }
        } label: {
            Image(sign: "plus").font(.body.weight(.medium)).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .tint(.primary)
        .padding(.leading, -10)
        .accessibilityLabel("Add and options").accessibilityIdentifier(name)
    }
}

/// What goes along with the next message, above its text. A tap takes it away.
struct FieldChips: View {
    let chips: [ChoiceModel]
    let drop: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(chips) { chip in
                    Button { Haptics.shared.play(.light); drop(chip.id) } label: {
                        HStack(spacing: 6) { Text(chip.label).lineLimit(1); Image(systemName: "xmark").font(.caption2.weight(.bold)).foregroundStyle(Palette.quiet) }
                            .font(.subheadline).padding(.horizontal, 12).frame(height: 32).background(Palette.raised, in: Capsule()).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle()).accessibilityLabel("Remove \(chip.label)")
                }
            }
        }
    }
}
