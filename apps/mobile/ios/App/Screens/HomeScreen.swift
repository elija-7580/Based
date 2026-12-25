// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Home: what waits for a decision first, then what you were at, answers, what runs, today and the places.
struct HomeScreen: View {
    let store: ScreenStore

    var body: some View {
        List {
            if let home = store.home {
                Section { ScreenTitle(title: home.title, detail: home.date) }
                if let note = home.note {
                    Section { Label(note, systemImage: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).listRowBackground(Palette.card) }
                }
                if let approval = store.approval {
                    Section {
                        ApprovalCard(store: store, part: .approval, model: approval).id(approval.key)
                            .padding(.vertical, 6).listRowBackground(Palette.card)
                    }
                }
                if let waiting = store.waiting { Section { ForEach(waiting.rows) { ListRow(store: store, part: .waiting, row: $0) } } }
                ForEach(home.sections) { section in
                    let rows = store.rows(section.rows)
                    if section.cards == true { shelf(section) }
                    else if !rows.isEmpty {
                        Section { ForEach(rows) { ListRow(store: store, part: .home, row: $0) } } header: { SectionTitle(title: section.title) }
                    }
                }
            }
        }
        .screenList()
        .refreshable { await store.refresh(.home) }
    }

    /// Cards to push sideways, edge to edge.
    private func shelf(_ section: SectionModel) -> some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) { ForEach(section.rows) { JumpCard(row: $0) { row in store.tap(.home, row) } } }
            }
            .contentMargins(.horizontal, EdgeToEdge.margin, for: .scrollContent)
            .scrollClipDisabled()
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        } header: { SectionTitle(title: section.title).padding(.leading, EdgeToEdge.margin) }
        .modifier(EdgeToEdge())
    }
}

private struct JumpCard: View {
    let row: RowModel
    let open: (RowModel) -> Void
    @ScaledMetric(relativeTo: .body) private var width = 142.0
    var body: some View {
        Button { open(row) } label: {
            VStack(alignment: .leading, spacing: 2) {
                LeadView(lead: row.lead).padding(.leading, -4).padding(.bottom, 6)
                Text(row.title).font(.body.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                Text(row.end ?? " ").font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1)
            }
            .padding(14)
            .frame(width: width, alignment: .leading)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
    }
}
