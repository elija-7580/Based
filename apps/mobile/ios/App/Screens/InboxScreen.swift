// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#if os(iOS)
import SwiftUI

/// The inbox: hold a row to finish or open it, a request opens as a sheet. Sideways lies the next place.
struct InboxScreen: View {
    let store: ScreenStore
    @State private var review: InboxReviewPosition?
    /// The list the review was started from.
    @State private var begun: InboxReviewList?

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
                if inbox.view == "needsYou" {
                    let cards = inbox.sections.filter { $0.id != "filing" }.flatMap { store.rows($0.rows) }
                    if let first = cards.first {
                        Section {
                            Button("Review one by one") {
                                begun = list
                                review = InboxReviewPosition(cards.map(\.id), first.id)
                            }
                        }
                    }
                }
                rows(inbox)
            }
        }
        .screenList()
        .environment(\.firm, !store.swipesRows("inbox"))
        .refreshable { await store.refresh(.inbox) }
        // Keep the original List mounted at its scroll position, but outside hit testing and VoiceOver.
        .opacity(review == nil ? 1 : 0)
        .allowsHitTesting(review == nil)
        .accessibilityHidden(review != nil)
        .overlay {
            if let review, let inbox = store.inbox, inbox.view == "needsYou", list == begun {
                let cards = inbox.sections.filter { $0.id != "filing" }.flatMap { store.rows($0.rows) }
                List { decision(inbox, cards, review) }
                    .screenList()
                    .refreshable { await store.refresh(.inbox) }
            }
        }
        // Another view or filter shows other decisions: back to the list. Without an inbox (on its way) nothing is known yet.
        .onChange(of: list) { _, now in
            if let now, now != begun { review = nil }
        }
    }

    private var list: InboxReviewList? { store.inbox.map { InboxReviewList(view: $0.view, filter: $0.filter) } }

    @ViewBuilder private func rows(_ inbox: InboxModel) -> some View {
        if let empty = inbox.empty { Section { EmptyScreen(model: empty, symbol: "tray", figure: ("crew", "sun")) } }
        ForEach(inbox.sections) { section in
            let rows = store.rows(section.rows)
            if !rows.isEmpty {
                Section { ForEach(rows) { ListRow(store: store, part: .inbox, row: $0, lines: 2) } } header: { SectionTitle(title: section.title) }
            }
        }
    }

    /// The existing sheet owns the decision and its guard. Moving between cards sends no action.
    @ViewBuilder private func decision(_ inbox: InboxModel, _ cards: [RowModel], _ cursor: InboxReviewPosition) -> some View {
        let ids = cards.map(\.id)
        Section {
            Button("Back to list") { review = nil }
            if let index = cursor.index(in: ids) {
                let row = cards[index]
                let read = InboxReviewCard(id: row.id, project: row.project, title: row.title, detail: row.detail)
                VStack(alignment: .leading, spacing: 8) {
                    if let project = row.project { Text(project).font(.subheadline).foregroundStyle(Palette.quiet) }
                    Text(row.title).font(.headline)
                    if let detail = row.detail { Text(detail) }
                    Text("\(index + 1) of \(cards.count)").font(.footnote).foregroundStyle(Palette.quiet)
                }
                .accessibilityElement(children: .combine)
                Button("Review details") {
                    guard self.review?.id == row.id, inbox.view == "needsYou", list == begun,
                          store.inbox?.sections.contains(where: { store.rows($0.rows).contains(row) }) == true else { return }
                    store.tap(.inbox, row)
                }
                .id(InboxReviewButton(place: .details, read: read))
                if cards.count > 1 {
                    HStack {
                        Button("Previous") { review = InboxReviewPosition(ids, ids[(index + ids.count - 1) % ids.count]) }
                        Spacer()
                        Button("Skip") { review = InboxReviewPosition(ids, ids[(index + 1) % ids.count]) }
                    }
                    .buttonStyle(.borderless)
                    .id(InboxReviewButton(place: .navigation, read: read))
                }
            } else {
                Text("No more decisions in this list.")
            }
        }
        .onChange(of: ids) { _, current in
            if let index = cursor.index(in: current), current[index] != cursor.id {
                review = InboxReviewPosition(current, current[index])
            }
        }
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

#endif

/// Which decisions a list holds. The workspace names no filter while nothing waits and every project is shown
/// (NotificationsScreen.tsx), so none and “all” are the same list, and losing a project's filter is a change.
struct InboxReviewList: Equatable {
    static let everything = "all"
    let view: String
    let filter: String

    init(view: String, filter: String?) {
        self.view = view
        self.filter = filter ?? Self.everything
    }
}

/// What one reads before deciding.
struct InboxReviewCard: Hashable { let id: String; let project: String?; let title: String; let detail: String? }

/// A button belongs to the words above it. When they change, also under the same id, it is a new button: a finger still held on
/// the old one has lost it and decides nothing.
struct InboxReviewButton: Hashable {
    enum Place { case details, navigation }
    let place: Place
    let read: InboxReviewCard
}

/// Keep the question under the finger when a higher-priority one arrives. After a reply prefer
/// the original successor, even if several other devices finished their questions in between.
struct InboxReviewPosition {
    let id: String
    private let successors: [String]

    init(_ ids: [String], _ id: String) {
        self.id = id
        let split = ids.firstIndex(of: id).map { $0 + 1 } ?? 0
        successors = Array(ids.dropFirst(split)) + Array(ids.prefix(split))
    }

    func index(in ids: [String]) -> Int? {
        if let index = ids.firstIndex(of: id) { return index }
        let remaining = Set(ids)
        if let next = successors.first(where: { remaining.contains($0) }) { return ids.firstIndex(of: next) }
        return ids.indices.first
    }
}
