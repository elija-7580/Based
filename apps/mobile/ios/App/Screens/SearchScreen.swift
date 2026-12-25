// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Results under the search field in the bar (NativeBars.swift). The workspace searches, this list shows.
struct SearchScreen: View {
    let store: ScreenStore

    var body: some View {
        List {
            if let search = store.search {
                if !search.chips.isEmpty { Section { chips(search.chips) }.modifier(EdgeToEdge()) }
                ForEach(search.sections) { section in
                    Section { ForEach(section.rows) { ListRow(store: store, part: .search, row: $0) } } header: { SectionTitle(title: section.title) }
                }
                if let status = search.status {
                    Section {
                        HStack(spacing: 10) {
                            if search.retry != true { ProgressView() }
                            Text(status).foregroundStyle(Palette.quiet)
                            if search.retry == true { Spacer(); Button("Retry") { Haptics.shared.play(.soft); store.act(.search, "retry") }.buttonStyle(.borderless) }
                        }
                        .font(.subheadline).listRowBackground(Color.clear).listRowSeparator(.hidden)
                    }
                }
                if let empty = search.empty { Section { EmptyScreen(model: empty, symbol: "magnifyingglass") } }
            }
        }
        .screenList()
        .scrollDismissesKeyboard(.immediately)
    }

    private func chips(_ chips: [ChoiceModel]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(chips) { chip in
                    let on = chip.on == true
                    Button { Haptics.shared.play(.selection); store.act(.search, "chip", chip.id) } label: {
                        Text(chip.label).font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(minHeight: 36)
                            .foregroundStyle(on ? Palette.ground : Color.primary)
                            .background(on ? Color.primary : Palette.card, in: Capsule())
                            .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
        .contentMargins(.horizontal, EdgeToEdge.margin, for: .scrollContent)
        .scrollClipDisabled()
        .listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}
