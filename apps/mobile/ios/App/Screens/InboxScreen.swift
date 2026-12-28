// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The inbox: hold a row to finish or open it, a request opens as a sheet. Sideways lies the next place.
struct InboxScreen: View {
    let store: ScreenStore

    var body: some View {
        List {
            if let inbox = store.inbox {
                Section {
                    HStack(spacing: 0) {
                        ShowMenu(store: store, part: .inbox, views: inbox.views.map { ChoiceModel(id: $0.id, label: $0.label, on: $0.id == inbox.view) })
                        Spacer(minLength: 8)
                        filter(inbox)
                    }
                    .buttonStyle(.borderless).tint(.primary).plainRow()
                }
                if let empty = inbox.empty { Section { EmptyScreen(model: empty, symbol: "tray", figure: ("crew", "sun")) } }
                ForEach(inbox.sections) { section in
                    let rows = store.rows(section.rows)
                    if !rows.isEmpty {
                        Section { ForEach(rows) { ListRow(store: store, part: .inbox, row: $0, lines: 2) } } header: { SectionTitle(title: section.title) }
                    }
                }
            }
        }
        .screenList()
        .environment(\.firm, !store.swipesRows("inbox"))
        .refreshable { await store.refresh(.inbox) }
    }

    @ViewBuilder private func filter(_ inbox: InboxModel) -> some View {
        if let filters = inbox.filters, let first = filters.first {
            let chosen = inbox.filter ?? first.id
            Menu {
                Picker("Filter", selection: Binding(get: { chosen }, set: { Haptics.shared.play(.selection); store.act(.inbox, "filter", $0) })) {
                    ForEach(filters) { Text($0.label).tag($0.id) }
                }
            } label: {
                ControlSymbol(name: "line.3.horizontal.decrease", on: chosen != first.id)
            }
            .buttonStyle(.borderless)
            .tint(.primary)
            .accessibilityLabel("Filter")
            .accessibilityValue(filters.first { $0.id == chosen }?.label ?? "")
        }
    }
}
