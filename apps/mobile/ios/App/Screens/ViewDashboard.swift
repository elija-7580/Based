// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A dashboard: its widgets one below the other, each a card with a chart, a number or the first rows. The whole view of
/// a widget is a screen of its own, which the workspace opens (packages/database-ui/src/layouts/SystemViews.tsx).
struct DashboardModel: Decodable, Equatable {
    struct Widget: Decodable, Equatable, Identifiable {
        let id: String; let title: String; let symbol: String?; let detail: String?
        /// In place of what it would show.
        let note: String?; let chart: ChartModel?; let rows: [RowModel]?
        /// It has a whole view to open, and that one more rows than stand here ("Show all 120").
        let open: Bool?; let more: String?
    }
    let widgets: [Widget]
}

struct WidgetSections: View {
    let store: ScreenStore
    let dashboard: DashboardModel

    var body: some View { ForEach(dashboard.widgets) { WidgetCard(store: store, widget: $0) } }
}

private struct WidgetCard: View {
    let store: ScreenStore
    let widget: DashboardModel.Widget
    @Environment(\.seat) private var seat

    var body: some View {
        Section {
            head
            if let chart = widget.chart { plot(chart) }
            if let note = widget.note { Text(note).font(.subheadline).foregroundStyle(Palette.quiet).listRowBackground(Palette.card) }
            ForEach(store.rows(widget.rows ?? [])) { ListRow(store: store, part: .list, row: $0) }
            if let label = widget.more { more(label) }
        }
    }

    private func enter() {
        Haptics.shared.play(.soft)
        store.act(.list, seat: seat, "widget", widget.id)
    }

    @ViewBuilder private var head: some View {
        if widget.open != true { name(false).listRowBackground(Palette.card) } else {
            Button(action: enter) { name(true) }
                .tint(.primary).listRowBackground(Palette.card).listRowSeparator(widget.chart == nil ? .automatic : .hidden)
                .accessibilityHint("Opens the whole view").accessibilityIdentifier("widget-\(widget.title)")
        }
    }

    private func name(_ opens: Bool) -> some View {
        HStack(spacing: 10) {
            if let symbol = widget.symbol { SignView(name: symbol, size: 20).foregroundStyle(Palette.quiet) }
            VStack(alignment: .leading, spacing: 2) {
                Text(widget.title).font(.headline).foregroundStyle(Color.primary).multilineTextAlignment(.leading)
                if let detail = widget.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
            }
            Spacer(minLength: 8)
            if opens { Image(sign: "chevron.right", 16).foregroundStyle(Palette.quiet).accessibilityHidden(true) }
        }
        .frame(minHeight: 28).contentShape(Rectangle())
    }

    private func plot(_ chart: ChartModel) -> some View {
        Button(action: enter) {
            VStack(alignment: .leading, spacing: 8) {
                ChartPlot(title: widget.title, chart: chart)
                if let caption = chart.caption { Text(caption).font(.footnote).foregroundStyle(Palette.quiet).multilineTextAlignment(.leading) }
                if let note = chart.note { Text(note).font(.footnote).foregroundStyle(Palette.quiet).multilineTextAlignment(.leading) }
            }
            .padding(.bottom, 4).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).listRowBackground(Palette.card)
    }

    private func more(_ label: String) -> some View {
        Button(action: enter) { Text(label).font(.subheadline.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
            .tint(Palette.accent).foregroundStyle(Palette.accent).listRowBackground(Palette.card)
    }
}
