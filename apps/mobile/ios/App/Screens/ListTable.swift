// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A column of a table and what stands in it (packages/database-ui/src/layouts/SystemTable.ts).
struct ColumnModel: Decodable, Equatable, Identifiable {
    struct Foot: Decodable, Equatable { let label: String; let text: String }
    let id: String; let label: String; let type: String
    /// In points, for text of the usual size.
    let width: Double
    /// Numbers stand on the right.
    let end: Bool?
    let foot: Foot?
}
struct CellModel: Decodable, Hashable {
    let text: String?; let pills: [PropertyModel.Pill]?; let state: String?
    /// A box; with `check` it can be ticked here.
    let on: Bool?; let check: Bool?
}

// MARK: Table

extension ListScreen {
    func table(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            top(list)
            if entry == Self.top, let create = list.create {
                entryField(create, at: Self.top)
                    .padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            if let empty = list.empty, entry == nil {
                EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "tablecells").frame(maxHeight: .infinity)
            } else {
                TableGrid(store: store, list: list) { ids, row, section in drop(ids, before: row, in: section) } tail: { section in tableEnd(list, section) }
                    .background(Palette.card, in: Self.panel).clipShape(Self.panel).padding(.horizontal, 8).padding(.bottom, 8)
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    /// The next row, at the end of its group.
    @ViewBuilder private func tableEnd(_ list: ListModel, _ section: SectionModel) -> some View {
        if let create = list.create, section.open != false {
            if entry == section.id {
                entryField(create, at: section.id).padding(.horizontal, 12).frame(minHeight: 48)
            } else if entry != Self.top {
                newButton(create, in: section.id).padding(.horizontal, 12).frame(minHeight: 48)
            }
        }
    }
}

/// Names stay at the left edge, the other columns pass beside them. The names of the columns stand still at the top.
struct TableGrid<Tail: View>: View {
    let store: ScreenStore
    let list: ListModel
    /// Something was put down before a row, or at the end of its group.
    let drop: ([String], String?, SectionModel) -> Bool
    @ViewBuilder let tail: (SectionModel) -> Tail
    @Environment(\.seat) private var seat
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1
    @ScaledMetric(relativeTo: .body) private var height: CGFloat = 54

    private var columns: [ColumnModel] { list.columns ?? [] }
    private var rest: [ColumnModel] { Array(columns.dropFirst()) }
    /// Larger text needs wider columns, but at least one of them has to stay in sight.
    private func width(_ column: ColumnModel) -> CGFloat { CGFloat(column.width) * min(1.8, max(1, scale)) }
    private func first(_ seen: CGFloat) -> CGFloat { min(seen * 0.56, max(168, columns.first.map { width($0) } ?? 0)) }

    var body: some View {
        GeometryReader { room in grid(seen: room.size.width) }
    }

    private func grid(seen: CGFloat) -> some View {
        let total = max(seen, rest.reduce(first(seen)) { $0 + width($1) })
        return ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 0) {
                head(seen)
                Divider()
                ScrollView(.vertical) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(list.sections) { section($0, seen) }
                        if list.more == true {
                            ProgressView().frame(width: seen, height: 44).modifier(Pinned())
                                .id("more-\(list.sections.reduce(0) { $0 + $1.rows.count })").onAppear { store.act(.list, seat: seat, "more") }
                        } else if columns.contains(where: { $0.foot != nil }) { foot(seen) }
                    }
                    .padding(.bottom, 72)
                }
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await store.refresh(.list) }
            }
            .frame(width: total, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .accessibilityIdentifier("list-table")
    }

    /// The first column with its edge, over which nothing else may lie.
    private func still(_ content: some View, _ seen: CGFloat) -> some View {
        content.frame(width: first(seen), alignment: .leading).frame(maxHeight: .infinity)
            .background(Palette.card)
            .overlay(alignment: .trailing) { Rectangle().fill(Palette.raised).frame(width: 1) }
            .modifier(Pinned())
            .zIndex(1)
    }

    private func head(_ seen: CGFloat) -> some View {
        HStack(spacing: 0) {
            still(label(columns.first?.label ?? "").padding(.leading, 16).padding(.trailing, 8), seen)
            ForEach(rest) { column in
                label(column.label).padding(.horizontal, 12).frame(width: width(column), alignment: column.end == true ? .trailing : .leading)
            }
        }
        .frame(height: max(36, height * 0.7))
    }

    private func label(_ text: String) -> some View {
        Text(text).font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).lineLimit(1).accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private func section(_ section: SectionModel, _ seen: CGFloat) -> some View {
        if let title = section.title {
            GroupBar(title: title, state: section.state, count: section.count ?? section.rows.count, open: section.open != false) { store.act(.list, seat: seat, "toggle", section.id) }
                .frame(width: seen).modifier(Pinned())
        }
        ForEach(store.rows(section.rows)) { row in
            line(row, in: section, seen).modifier(DropRow(last: row.id == section.rows.last?.id) { ids, after in drop(ids, after ? nil : row.id, section) })
            Divider()
        }
        tail(section).frame(width: seen, alignment: .leading).modifier(Pinned())
            .dropDestination(for: String.self) { ids, _ in drop(ids, nil, section) }
    }

    // MARK: Rows

    private func line(_ row: RowModel, in section: SectionModel, _ seen: CGFloat) -> some View {
        HStack(spacing: 0) {
            still(name(row, in: section), seen)
            ForEach(Array(zip(rest, row.cells ?? [])), id: \.0.id) { column, cell in
                field(row, column, cell).frame(width: width(column))
            }
        }
        .frame(height: max(48, height))
    }

    private func name(_ row: RowModel, in section: SectionModel) -> some View {
        HStack(spacing: 4) {
            if row.lead?.check == true {
                CheckButton(title: row.title, on: row.lead?.on == true) { store.act(.list, seat: seat, "check", row.id, $0) }
            }
            Button { store.tap(.list, row, seat: seat) } label: {
                HStack(spacing: 8) {
                    if let emoji = row.lead?.emoji { Text(emoji).accessibilityHidden(true) }
                    // Locked: how it stands, nothing to tap.
                    if let state = row.lead?.state { StateMark(state: state) }
                    Text(row.title).font(.body).lineLimit(2).multilineTextAlignment(.leading)
                        .strikethrough(row.lead?.on == true, color: Palette.quiet)
                        .foregroundStyle(row.lead?.on == true ? Palette.quiet : Color.primary)
                    Spacer(minLength: 0)
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
        }
        .padding(.leading, 16).padding(.trailing, 8)
        .modifier(HoldMenu(store: store, part: .list, row: row))
        .modifier(Carried(id: list.create == nil ? nil : row.id + ListScreen.origin + section.id))
    }

    @ViewBuilder private func field(_ row: RowModel, _ column: ColumnModel, _ cell: CellModel) -> some View {
        if cell.check == true {
            Button { Haptics.shared.play(.selection); store.act(.list, seat: seat, "cell", row.id, column.id, cell.on != true) } label: { room(CheckBox(on: cell.on == true), column) }
                .buttonStyle(PressStyle())
                .accessibilityLabel("\(column.label), \(row.title)").accessibilityValue(cell.on == true ? "On" : "Off")
        } else {
            Button { store.tap(.list, row, seat: seat) } label: { room(value(cell), column) }
                .buttonStyle(PressStyle())
                .accessibilityLabel("\(column.label), \(row.title)").accessibilityValue(cell.on.map { $0 ? "On" : "Off" } ?? cell.text ?? cell.pills?.map(\.label).joined(separator: ", ") ?? "Empty")
                // Another value is another cell: dragged into another group, the row went on showing the one it came from.
                .id(cell)
        }
    }

    private func room(_ content: some View, _ column: ColumnModel) -> some View {
        content.padding(.horizontal, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: column.end == true ? .trailing : .leading).contentShape(Rectangle())
    }

    @ViewBuilder private func value(_ cell: CellModel) -> some View {
        if let on = cell.on { Image(sign: on ? "checkmark" : "minus", 17).foregroundStyle(Palette.quiet) }
        else if let pills = cell.pills, let pill = pills.first {
            HStack(spacing: 6) {
                PillView(pill: pill)
                if pills.count > 1 { Text("+\(pills.count - 1)").font(.footnote).monospacedDigit().foregroundStyle(Palette.quiet) }
            }
        } else if let state = cell.state {
            HStack(spacing: 6) { GroupMark(state: state); Text(cell.text ?? "").font(.subheadline).lineLimit(1) }.foregroundStyle(Color.primary)
        } else {
            Text(cell.text ?? "").font(.subheadline).monospacedDigit().foregroundStyle(Color.primary).lineLimit(2).multilineTextAlignment(.leading)
        }
    }

    // MARK: Below the rows

    private func foot(_ seen: CGFloat) -> some View {
        HStack(spacing: 0) {
            still(sum(columns.first).padding(.leading, 16).padding(.trailing, 8), seen)
            ForEach(rest) { column in
                sum(column).padding(.horizontal, 12).frame(width: width(column), alignment: column.end == true ? .trailing : .leading)
            }
        }
        .frame(height: max(44, height))
    }

    private func sum(_ column: ColumnModel?) -> some View {
        // In a narrow column the value stands below its name.
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 6) { total(column) }
            VStack(alignment: column?.end == true ? .trailing : .leading, spacing: 0) { total(column) }
        }
        .font(.footnote).lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityHidden(column?.foot == nil)
    }

    @ViewBuilder private func total(_ column: ColumnModel?) -> some View {
        if let foot = column?.foot {
            Text(foot.label).foregroundStyle(Palette.quiet)
            Text(foot.text).fontWeight(.medium).foregroundStyle(Color.primary).monospacedDigit()
        }
    }
}
