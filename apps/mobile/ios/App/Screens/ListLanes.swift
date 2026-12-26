// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A lane of a board. Each of its columns carries the id of its cell, and "add", "move" and "more" take that for a group
/// (packages/database-ui/src/layouts/SystemLanes.ts).
struct LaneModel: Decodable, Equatable, Identifiable {
    let id: String; let title: String; let state: String?; let count: Int; let open: Bool; let sections: [SectionModel]
}

// MARK: Board with lanes

extension ListScreen {
    /// Lanes below each other, the same columns in each. All of them move sideways together under the one row of names,
    /// so a column stays where it is from lane to lane.
    func laneBoard(_ list: ListModel, _ lanes: [LaneModel]) -> some View {
        VStack(spacing: 0) {
            top(list)
            if entry == Self.top, let create = list.create {
                entryField(create, group: list.sections.first?.id ?? "")
                    .padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            if let empty = list.empty, entry == nil {
                EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "rectangle.split.3x1").frame(maxHeight: .infinity)
            } else {
                GeometryReader { room in laneGrid(list, lanes, seen: room.size.width) }
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    private func laneGrid(_ list: ListModel, _ lanes: [LaneModel], seen: CGFloat) -> some View {
        let wide = min(340, seen * 0.82), gap: CGFloat = 12, count = CGFloat(max(1, list.sections.count))
        let width = max(seen, count * (wide + gap) - gap + 32)
        let told = lanes.flatMap(\.sections).reduce(0) { $0 + $1.rows.count }
        return ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: gap) { ForEach(list.sections) { laneColumn($0).frame(width: wide, alignment: .leading) } }
                    .padding(.horizontal, 16)
                Divider()
                ScrollView(.vertical) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(lanes) { lane in
                            GroupBar(title: lane.title, state: lane.state, count: lane.count, open: lane.open) { store.act(.list, seat: list.seat, "toggle", lane.id) }
                                .frame(width: seen).modifier(Pinned())
                            if lane.open { laneRow(list, lane, wide: wide, gap: gap) }
                        }
                        if list.more == true {
                            ProgressView().frame(width: seen, height: 44).modifier(Pinned())
                                .id("more-\(lanes.count)-\(told)")
                                .onAppear { store.act(.list, seat: list.seat, "more") }
                        }
                    }
                    .padding(.bottom, 72)
                }
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await store.refresh(.list) }
            }
            .frame(width: width, alignment: .leading)
        }
        .scrollTargetBehavior(ColumnSteps(step: wide + gap))
        .scrollIndicators(.hidden)
    }

    private func laneColumn(_ section: SectionModel) -> some View {
        HStack(spacing: 6) {
            if let state = section.state { GroupMark(state: state) }
            Text(section.title ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
            Text(String(section.count ?? 0)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
        }
        .padding(.horizontal, 12).frame(minHeight: 44)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }

    private func laneRow(_ list: ListModel, _ lane: LaneModel, wide: CGFloat, gap: CGFloat) -> some View {
        HStack(alignment: .top, spacing: gap) {
            ForEach(lane.sections) { laneCell(list, lane, $0).frame(width: wide) }
        }
        // Every cell is as high as the fullest one: the empty ones are places to put a card down.
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 16).padding(.bottom, 16)
    }

    private func laneCell(_ list: ListModel, _ lane: LaneModel, _ section: SectionModel) -> some View {
        let rest = (section.count ?? 0) - section.rows.count, name = "\(section.title ?? ""), \(lane.title)"
        return VStack(spacing: 8) {
            ForEach(store.rows(section.rows)) { laneCard(list, $0, in: section) }
            if rest > 0 {
                Button { Haptics.shared.play(.soft); store.act(.list, seat: list.seat, "more", section.id) } label: { laneButton("\(rest) more", "chevron.down") }
                    .accessibilityLabel("\(rest) more in \(name)").accessibilityIdentifier("lane-more")
            }
            if let create = list.create {
                if entry == section.id {
                    entryField(create, group: section.id).padding(12).background(Palette.card, in: Self.card)
                } else {
                    Button { Haptics.shared.play(.soft); write(in: section.id) } label: { laneButton(create.label, "plus") }
                        .accessibilityLabel("\(create.label) in \(name)").accessibilityIdentifier("lane-add")
                }
            }
        }
        .padding(8)
        .frame(maxWidth: .infinity, minHeight: 60, maxHeight: .infinity, alignment: .top)
        .background(Palette.well, in: Self.panel)
        .contentShape(Self.panel)
        .dropDestination(for: String.self) { ids, _ in dropInLane(ids, before: nil, in: section) }
        .accessibilityElement(children: .contain).accessibilityLabel(name)
    }

    private func laneButton(_ label: String, _ sign: String) -> some View {
        HStack(spacing: 8) {
            Image(sign: sign, 17)
            Text(label).font(.subheadline)
            Spacer(minLength: 0)
        }
        .foregroundStyle(Palette.quiet).padding(.horizontal, 12).frame(minHeight: 44).contentShape(Rectangle())
    }

    private func laneCard(_ list: ListModel, _ row: RowModel, in section: SectionModel) -> some View {
        CardRow(store: store, row: row)
            .background(Palette.card, in: Self.card)
            .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
            .modifier(Carried(id: list.create == nil ? nil : row.id + Self.origin + section.id))
            .dropDestination(for: String.self) { ids, _ in dropInLane(ids, before: row.id, in: section) }
    }

    /// Between a card and the cell it comes from. A card with two options stands in two columns, so its id alone would not do.
    private static var origin: String { "\u{1E}" }

    private func dropInLane(_ ids: [String], before: String?, in section: SectionModel) -> Bool {
        // Text dragged in from another app is no card of this board, several cards would arrive as one, and meanwhile the
        // board may have been locked.
        guard ids.count == 1, let list = store.lists[page], list.create != nil, let lanes = list.lanes,
              let parts = ids.first?.components(separatedBy: Self.origin), parts.count == 2 else { return false }
        let id = parts[0], from = parts[1]
        guard id != before, lanes.contains(where: { lane in lane.sections.contains { $0.id == from && $0.rows.contains { $0.id == id } } }) else { return false }
        Haptics.shared.play(.medium)
        let last = section.rows.last { $0.id != id }?.id
        store.act(.list, seat: list.seat, "move", id, before ?? last ?? "", before == nil ? "after" : "before", section.id, from)
        return true
    }
}

/// The name of a group in a layout that can be pushed sideways. A tap folds it.
struct GroupBar: View {
    let title: String
    let state: String?
    let count: Int
    let open: Bool
    let fold: () -> Void

    var body: some View {
        Button { Haptics.shared.play(.selection); fold() } label: {
            HStack(spacing: 6) {
                if let state { GroupMark(state: state) }
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.primary).lineLimit(1)
                Text(String(count)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                Spacer(minLength: 8)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.quiet)
                    .rotationEffect(.degrees(open ? 0 : -90))
            }
            .padding(.horizontal, 20).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .animation(.snappy, value: open)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
    }
}

/// Comes to rest with a column at the left edge. The columns lie in rows of their own, which iOS can't align by itself.
struct ColumnSteps: ScrollTargetBehavior {
    let step: CGFloat
    func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
        guard step > 0 else { return }
        let end = max(0, context.contentSize.width - context.containerSize.width)
        target.rect.origin.x = min(end, max(0, (target.rect.origin.x / step).rounded() * step))
    }
}
