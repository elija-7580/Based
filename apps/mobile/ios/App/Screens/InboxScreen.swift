// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The inbox: swipe to finish or open, hold for both, a request opens as a sheet.
struct InboxScreen: View {
    let store: ScreenStore

    var body: some View {
        List {
            if let inbox = store.inbox {
                Section {
                    ScreenTitle(title: inbox.title) { filter(inbox) }
                    if inbox.views.count > 1 { views(inbox) }
                }
                if let empty = inbox.empty { Section { EmptyScreen(model: empty, symbol: "tray") } }
                ForEach(inbox.sections) { section in
                    let rows = store.rows(section.rows)
                    if !rows.isEmpty {
                        Section { ForEach(rows) { ListRow(store: store, part: .inbox, row: $0, lines: 2) } } header: { SectionTitle(title: section.title) }
                    }
                }
            }
        }
        .screenList()
        .refreshable { await store.refresh(.inbox) }
    }

    private func views(_ inbox: InboxModel) -> some View {
        Picker("Show", selection: Binding(get: { inbox.view }, set: { Haptics.shared.play(.selection); store.act(.inbox, "view", $0) })) {
            ForEach(inbox.views) { Text($0.label).tag($0.id) }
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 10, leading: 0, bottom: 0, trailing: 0))
    }

    @ViewBuilder private func filter(_ inbox: InboxModel) -> some View {
        if let filters = inbox.filters, let first = filters.first {
            let chosen = inbox.filter ?? first.id
            Menu {
                Picker("Filter", selection: Binding(get: { chosen }, set: { Haptics.shared.play(.selection); store.act(.inbox, "filter", $0) })) {
                    ForEach(filters) { Text($0.label).tag($0.id) }
                }
            } label: {
                Image(systemName: chosen == first.id ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    .font(.title2).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .tint(.primary)
            .accessibilityLabel("Filter")
            .accessibilityValue(filters.first { $0.id == chosen }?.label ?? "")
        }
    }
}
