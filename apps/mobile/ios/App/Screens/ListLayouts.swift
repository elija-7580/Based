// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

// The other shapes of a list: under a month, as cards, along the days. What is in them comes from the workspace like
// the rows of ListScreen, and a row can do the same here as there.

// MARK: Calendar

/// The month of iOS with a dot for each row of a day, three at most. Choosing a day shows its rows below.
struct MonthView: UIViewRepresentable {
    let model: ListModel.Month
    let choose: (Int) -> Void
    /// Another month is in sight, told by one of its days.
    let turn: (Int) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UICalendarView {
        let view = UICalendarView()
        view.calendar = calendar
        view.locale = Locale(identifier: "en_US")
        view.tintColor = UIColor(Palette.action)
        view.delegate = context.coordinator
        view.selectionBehavior = UICalendarSelectionSingleDate(delegate: context.coordinator)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.accessibilityIdentifier = "list-month"
        return view
    }

    func updateUIView(_ view: UICalendarView, context: Context) {
        let coordinator = context.coordinator, old = coordinator.shown
        coordinator.shown = model
        coordinator.choose = choose
        coordinator.turn = turn
        // Another first day of the week: a new calendar, and the month in sight, the day and the dots with it.
        let seen = view.visibleDateComponents, turned = old != nil && old?.weekStart != model.weekStart
        if turned {
            view.calendar = calendar
            (view.selectionBehavior as? UICalendarSelectionSingleDate)?.setSelected(parts(model.day), animated: false)
            view.setVisibleDateComponents(DateComponents(calendar: calendar, year: seen.year, month: seen.month), animated: false)
        }
        if old?.day != model.day {
            let parts = parts(model.day)
            (view.selectionBehavior as? UICalendarSelectionSingleDate)?.setSelected(parts, animated: old != nil)
            if seen.year != parts.year || seen.month != parts.month {
                view.setVisibleDateComponents(DateComponents(calendar: calendar, year: parts.year, month: parts.month), animated: old != nil)
            }
        }
        if old?.marks != model.marks || turned {
            let old = turned ? [:] : old?.marks ?? [:], days = Set(old.keys).union(model.marks.keys).filter { old[$0] != model.marks[$0] }.compactMap { Int($0) }
            view.reloadDecorations(forDateComponents: days.map(parts), animated: false)
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UICalendarView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        // iOS does not press its month together: with less height it cuts off the last week.
        let size = uiView.systemLayoutSizeFitting(CGSize(width: width, height: UIView.layoutFittingCompressedSize.height), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
        return CGSize(width: width, height: size.height)
    }

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = Locale(identifier: "en_US")
        calendar.firstWeekday = model.weekStart + 1
        return calendar
    }

    private func parts(_ day: Int) -> DateComponents {
        let parts = DayNumber.parts(day)
        return DateComponents(calendar: calendar, year: parts.year, month: parts.month, day: parts.day)
    }

    @MainActor
    final class Coordinator: NSObject, UICalendarViewDelegate, UICalendarSelectionSingleDateDelegate {
        var shown: ListModel.Month?
        var choose: (Int) -> Void = { _ in }
        var turn: (Int) -> Void = { _ in }

        func calendarView(_ calendarView: UICalendarView, decorationFor dateComponents: DateComponents) -> UICalendarView.Decoration? {
            guard let day = DayNumber.of(dateComponents), let count = shown?.marks[String(day)], count > 0 else { return nil }
            return .customView { DayDots(count: min(count, 3)) }
        }

        func calendarView(_ calendarView: UICalendarView, didChangeVisibleDateComponentsFrom previousDateComponents: DateComponents) {
            if let day = DayNumber.of(calendarView.visibleDateComponents) { turn(day) }
        }

        /// A day is always chosen: a second tap does not take it away.
        func dateSelection(_ selection: UICalendarSelectionSingleDate, canSelectDate dateComponents: DateComponents?) -> Bool { dateComponents != nil }

        func dateSelection(_ selection: UICalendarSelectionSingleDate, didSelectDate dateComponents: DateComponents?) {
            guard let dateComponents, let day = DayNumber.of(dateComponents) else { return }
            Haptics.shared.play(.selection)
            choose(day)
        }
    }
}

/// The dots of a day. iOS asks a decoration for its size, and a stack of views has none to tell.
private final class DayDots: UIView {
    private static let size: CGFloat = 5, gap: CGFloat = 3
    private let count: Int

    init(count: Int) {
        self.count = count
        super.init(frame: .zero)
        frame.size = intrinsicContentSize
        backgroundColor = .clear
        isOpaque = false
    }
    required init?(coder: NSCoder) { nil }

    override var intrinsicContentSize: CGSize { CGSize(width: CGFloat(count) * (Self.size + Self.gap) - Self.gap, height: Self.size) }
    override func sizeThatFits(_ size: CGSize) -> CGSize { intrinsicContentSize }
    override func draw(_ rect: CGRect) {
        Palette.quietColor.setFill()
        for at in 0..<count { UIBezierPath(ovalIn: CGRect(x: CGFloat(at) * (Self.size + Self.gap), y: 0, width: Self.size, height: Self.size)).fill() }
    }
}

// MARK: Gallery

/// A card with its picture, the start of its text or its sign, and the name below.
struct GalleryCard: View {
    let store: ScreenStore
    let row: RowModel
    let size: String
    @Environment(\.seat) private var seat

    var body: some View {
        Button { store.tap(.list, row, seat: seat) } label: {
            VStack(alignment: .leading, spacing: 0) {
                if let cover = row.cover { CoverView(store: store, cover: cover).id(cover.image).frame(height: size == "small" ? 88 : size == "large" ? 200 : 120) }
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if let emoji = row.lead?.emoji { Text(emoji) }
                        if row.lead?.on == true { Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.quiet).accessibilityLabel("Completed") }
                        Text(row.title).font(.body.weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                            .foregroundStyle(row.lead?.on == true ? Palette.quiet : Color.primary)
                    }
                    if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(1) }
                    if let end = row.end {
                        Text(end).font(.subheadline).monospacedDigit().lineLimit(1)
                            .foregroundStyle(row.tone == "danger" ? Palette.danger : row.tone == "needs" ? Palette.accent : Palette.quiet)
                    }
                }
                .padding(12)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, minHeight: 72, alignment: .topLeading)
        }
        .buttonStyle(PressStyle())
        .modifier(HoldMenu(store: store, part: .list, row: row))
    }
}

private struct CoverView: View {
    let store: ScreenStore
    let cover: RowModel.Cover
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Rectangle().fill(cover.color.flatMap { Palette.grounds[$0] }.map(Color.init(uiColor:)) ?? Palette.well)
            if let image {
                // The picture fills the space, it doesn't ask for its own.
                Color.clear.overlay { Image(uiImage: image).resizable().scaledToFill() }
            } else if let emoji = cover.emoji {
                Text(emoji).font(.system(size: 44))
            } else if let text = cover.text {
                Text(text).font(.footnote).foregroundStyle(Palette.quiet).multilineTextAlignment(.leading)
                    .padding(12).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .clipped()
        .accessibilityHidden(true)
        .task(id: cover.image) {
            guard let source = cover.image else { image = nil; return }
            PagePictures.shared.load(source, from: store, part: .list) { image = $0 }
        }
    }
}

// MARK: Timeline

/// Rows along the days. Names stay at the left edge while the days pass under them, so each bar keeps its name.
struct SpanChart: View {
    let store: ScreenStore
    let list: ListModel
    let axis: ListModel.Axis
    @Environment(\.seat) private var seat

    private static let now = "now"
    /// The words stand above the bar, and it makes way for them when they grow. Very large, the days stand below the name.
    @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
    @Environment(\.dynamicTypeSize) private var type
    private var bar: CGFloat { 8 + (type.isAccessibilitySize ? 50 : 28) * max(1, unit) }
    private var height: CGFloat { bar + 24 }
    private var day: CGFloat { switch axis.scale { case "day": 40; case "month": 5; case "quarter": 2; default: 20 } }
    private var width: CGFloat { CGFloat(axis.to - axis.from + 1) * day }
    private func x(_ at: Int) -> CGFloat { CGFloat(min(max(at, axis.from), axis.to + 1) - axis.from) * day }

    var body: some View {
        GeometryReader { room in
            ScrollViewReader { reader in
                ScrollView(.horizontal) {
                    VStack(alignment: .leading, spacing: 0) {
                        days
                        Divider()
                        ScrollView(.vertical) {
                            LazyVStack(alignment: .leading, spacing: 0) {
                                ForEach(list.sections) { section(list, $0, room.size.width) }
                                if list.more == true {
                                    ProgressView().frame(width: room.size.width, height: 44).modifier(Pinned())
                                        .id("more-\(list.sections.reduce(0) { $0 + $1.rows.count })").onAppear { store.act(.list, seat: seat, "more") }
                                }
                            }
                            .padding(.bottom, 72)
                        }
                        .refreshable { await store.refresh(.list) }
                    }
                    .frame(width: width, alignment: .leading)
                    .background(alignment: .topLeading) { lines }
                }
                .scrollIndicators(.hidden)
                .overlay(alignment: .bottomTrailing) {
                    Button { Haptics.shared.play(.selection); withAnimation(.snappy) { show(reader) } } label: {
                        Text("Today").font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                            .padding(.horizontal, 16).frame(minHeight: 36).background(Palette.raised, in: Capsule())
                            .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle()).padding(.trailing, 16).padding(.bottom, 12)
                    .accessibilityIdentifier("list-today")
                }
                .onAppear { show(reader) }
                .onChange(of: axis.scale) { show(reader) }
                .onChange(of: axis.from) { show(reader) }
            }
        }
    }

    private func show(_ reader: ScrollViewProxy) { reader.scrollTo(Self.now, anchor: UnitPoint(x: 0.3, y: 0)) }

    // MARK: Days

    private struct Stretch: Identifiable { let id: Int; let label: String; let width: CGFloat; let now: Bool }
    private func stretches(_ ticks: [ListModel.Tick]) -> [Stretch] {
        ticks.enumerated().map { at, tick in
            let next = at + 1 < ticks.count ? ticks[at + 1].day : axis.to + 1
            return Stretch(id: tick.day, label: tick.label, width: max(0, x(next) - x(tick.day)), now: tick.day <= axis.today && axis.today < next)
        }
    }

    private var days: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                ForEach(stretches(axis.major)) { month in
                    Text(month.label).font(.subheadline.weight(.semibold)).lineLimit(1).fixedSize()
                        .padding(.horizontal, 16).modifier(Pinned(within: month.width))
                        .frame(width: month.width, height: 28, alignment: .leading)
                }
            }
            LazyHStack(spacing: 0) {
                ForEach(stretches(axis.minor)) { step in
                    // A week is named after its first day, so the number stands there. Only a day of its own can be today.
                    let single = step.width <= day, today = step.now && single
                    Text(step.label).font(.caption.weight(today ? .bold : .regular)).monospacedDigit()
                        .foregroundStyle(today ? Palette.accent : Palette.quiet).lineLimit(1).fixedSize()
                        .padding(.leading, single ? 0 : 4)
                        .frame(width: step.width, height: 24, alignment: single ? .center : .leading)
                }
            }
            .frame(height: 24)
            // Where to go for today. An offset would not do: scrolling looks at the layout.
            HStack(spacing: 0) {
                Color.clear.frame(width: x(axis.today), height: 1)
                Color.clear.frame(width: day, height: 1).id(Self.now)
            }
        }
        // The days stand on a scale that does not grow, so their names grow only as far as they have room.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityHidden(true)
    }

    private var lines: some View {
        ZStack(alignment: .topLeading) {
            ForEach(axis.major.filter { $0.day > axis.from }) { Rectangle().fill(Palette.raised).frame(width: 1).offset(x: x($0.day)) }
            Rectangle().fill(Palette.action).frame(width: 2).padding(.top, 52).offset(x: x(axis.today) + day / 2 - 1)
        }
        .frame(maxHeight: .infinity)
        .accessibilityHidden(true)
    }

    // MARK: Rows

    @ViewBuilder private func section(_ list: ListModel, _ section: SectionModel, _ seen: CGFloat) -> some View {
        if let title = section.title {
            Button { Haptics.shared.play(.selection); store.act(.list, seat: seat, "toggle", section.id) } label: {
                HStack(spacing: 6) {
                    if let state = section.state { GroupMark(state: state) }
                    Text(title).font(.subheadline.weight(.semibold))
                    Text(String(section.count ?? section.rows.count)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                    Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.quiet).rotationEffect(.degrees(section.open == false ? -90 : 0))
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16).frame(width: seen).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).modifier(Pinned())
            .accessibilityValue(section.open == false ? "Collapsed" : "Expanded")
        }
        ForEach(store.placed(section)) { line($0.row, seen) }
    }

    /// An arrow at the edge behind which the bar lies, so a row without its bar doesn't look empty.
    private func away(_ from: CGFloat, _ to: CGFloat, _ seen: CGFloat) -> some View {
        ForEach([false, true], id: \.self) { later in
            Image(systemName: later ? "arrow.right" : "arrow.left").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet)
                .frame(width: 20, height: 14)
                .visualEffect { content, place in
                    let left = -place.frame(in: .scrollView(axis: .horizontal)).minX
                    return content.offset(x: left + (later ? seen - 32 : 12)).opacity(later ? (from >= left + seen ? 1 : 0) : (to <= left ? 1 : 0))
                }
                .padding(.top, bar)
        }
        .accessibilityHidden(true)
    }

    private func line(_ row: RowModel, _ seen: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            if let span = row.span, span.count == 2, span[1] >= axis.from, span[0] <= axis.to {
                Capsule().fill(row.lead?.on == true ? Palette.quiet.opacity(0.5) : Palette.action)
                    .frame(width: max(12, x(span[1] + 1) - x(span[0]) - 2), height: 14)
                    .offset(x: x(span[0]) + 1, y: bar)
                    .accessibilityHidden(true)
                away(x(span[0]), x(span[1] + 1), seen)
            }
            Button { store.tap(.list, row, seat: seat) } label: {
                let place = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                place {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let emoji = row.lead?.emoji { Text(emoji) }
                        Text(row.title).font(.body).lineLimit(1).strikethrough(row.lead?.on == true, color: Palette.quiet)
                            .foregroundStyle(row.lead?.on == true ? Palette.quiet : Color.primary)
                    }
                    Text(row.end ?? "No date").font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet).lineLimit(1).layoutPriority(1)
                }
                // The lines of today and of the months pass behind the words, not through them.
                .padding(.horizontal, 4).background(Palette.card)
                .padding(.horizontal, 12).padding(.top, 8)
                .frame(width: seen, height: height, alignment: .topLeading).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .modifier(HoldMenu(store: store, part: .list, row: row))
            .modifier(Pinned())
        }
        .frame(width: width, height: height, alignment: .topLeading)
    }
}

/// Stays at the left edge while what it lies in is pushed sideways, at most to the end of its own stretch.
struct Pinned: ViewModifier {
    var within: CGFloat = .infinity
    func body(content: Content) -> some View {
        content.visualEffect { [within] content, proxy in
            content.offset(x: max(0, min(-proxy.frame(in: .scrollView(axis: .horizontal)).minX, within - proxy.size.width)))
        }
    }
}
