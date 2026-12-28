// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Home: what waits for a decision first, then what you were at, the agents and their answers, today and the places.
/// Its name stands in the capsule above, so it begins with the day.
struct HomeScreen: View {
    let store: ScreenStore
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        List {
            if let home = store.home {
                Section {
                    Text(home.date).font(.subheadline).foregroundStyle(Palette.quiet).accessibilityAddTraits(.isHeader).accessibilityIdentifier("home-date")
                        .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                }
                if let note = home.note {
                    Section { Label(note, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).listRowBackground(Palette.card) }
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
                    else if section.tiles == true { tiles(section) }
                    else if !rows.isEmpty {
                        Section { ForEach(rows) { ListRow(store: store, part: .home, row: $0) } } header: { SectionTitle(title: section.title) }
                    }
                }
            }
        }
        .screenList()
        .environment(\.firm, !store.swipesRows("home"))
        .refreshable { await store.refresh(.home) }
    }

    /// Places in two columns: a whole list of them would push everything else away. With very large text a name needs the
    /// whole width.
    private func tiles(_ section: SectionModel) -> some View {
        Section {
            LazyVGrid(columns: type.isAccessibilitySize ? [GridItem(.flexible())] : [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                ForEach(section.rows) { PlaceTile(row: $0) { row in store.tap(.home, row) } }
            }
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
        } header: { SectionTitle(title: section.title) }
    }

    /// Cards to push sideways, edge to edge.
    private func shelf(_ section: SectionModel) -> some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) { ForEach(section.rows) { JumpCard(row: $0) { row in store.tap(.home, row) } } }
                    // All as high as the highest.
                    .fixedSize(horizontal: false, vertical: true)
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

/// What you were at: its colour above, its sign half on it, the name below.
private struct JumpCard: View {
    let row: RowModel
    let open: (RowModel) -> Void
    @ScaledMetric(relativeTo: .body) private var width = 148.0
    private static let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
    var body: some View {
        Button { open(row) } label: {
            VStack(alignment: .leading, spacing: 0) {
                Palette.desk(row.cover?.color).frame(height: 58)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title).font(.body.weight(.medium)).foregroundStyle(.primary).multilineTextAlignment(.leading).lineLimit(2)
                    Text(row.end ?? " ").font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1)
                }
                .padding(.horizontal, 14).padding(.top, 26).padding(.bottom, 13)
            }
            .overlay(alignment: .topLeading) {
                LeadView(lead: row.lead).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 40, height: 40).background(Palette.card, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                    .padding(.leading, 11).padding(.top, 36)
            }
            // Never wider than the screen: the next one looks in from the side.
            .frame(width: min(width, 264), alignment: .leading).frame(maxHeight: .infinity, alignment: .top)
            .background(Palette.card).clipShape(Self.shape).contentShape(Self.shape)
            .shadow(color: .black.opacity(0.05), radius: 8, y: 3)
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
    }
}

private struct PlaceTile: View {
    let row: RowModel
    let open: (RowModel) -> Void
    @Environment(\.dynamicTypeSize) private var type
    var body: some View {
        Button { open(row) } label: {
            HStack(spacing: 10) {
                LeadView(lead: row.lead)
                Text(row.title).font(.body).foregroundStyle(.primary).multilineTextAlignment(.leading).lineLimit(type.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.85)
                Spacer(minLength: 0)
                if let end = row.end { Text(end).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet) }
            }
            .padding(.horizontal, 14).frame(minHeight: 56)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .combine)
    }
}
