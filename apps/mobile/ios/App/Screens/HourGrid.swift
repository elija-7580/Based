// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// The hours of one day, with its week above them, or of several beside each other. Sideways it goes on to the next days: the columns of a
/// year are there already, the workspace brings what is in them as one gets near.
struct HourGrid: View {
    let store: ScreenStore
    let model: CalendarModel
    let count: Int

    @State private var shown: Int?
    /// Days told to the workspace that it has not repeated yet. Its answer to the first must not pull the second back.
    @State private var told: [Int] = []
    @State private var held: Held?
    @State private var all = false
    /// The day the columns were laid out around.
    @State private var middle: Int?

    /// What the finger holds: an event on its way, or the place of a new one.
    struct Held: Equatable {
        let row: RowModel?
        var day: Int
        var minute: Int
        let length: Int
        /// Minutes between the start of the event and the finger.
        let grip: Int
        var landed = false
        /// One hold and no other, however alike two of them are.
        let mark = UUID()
    }

    /// Where an event stands in its column. Drawing and holding both ask here: what is seen is what is held.
    static func place(_ spot: [Int], in width: CGFloat, hour: CGFloat, narrow: Bool) -> CGRect {
        let share = (width - (narrow ? 2 : 10)) / CGFloat(max(spot[3], 1))
        return CGRect(x: CGFloat(spot[2]) * share + 1, y: CGFloat(spot[0]) / 60 * hour, width: max(8, share - 2), height: height(spot[0], spot[1], hour: hour))
    }
    /// A short event still holds a line of text.
    static func height(_ from: Int, _ to: Int, hour: CGFloat) -> CGFloat { max(22, CGFloat(to - from) / 60 * hour - 1) }

    private static let gutter: CGFloat = 50
    private var hour: CGFloat { 60 * CGFloat(min(max(model.zoom, 0.5), 3)) }
    private var first: Int { shown ?? model.day }
    /// Half a year to each side, and they stay as they are while the finger goes through them. When they moved along with the
    /// chosen day, a swipe from Saturday to Sunday pushed the week away below its own glide: that chose the next day, which
    /// pushed again, and it ended five weeks further on.
    private var days: Range<Int> { let week = model.week(of: middle ?? model.day); return week - 26 * 7..<week + 27 * 7 }

    var body: some View {
        VStack(spacing: 0) {
            if count == 1 { WeekStrip(model: model, day: first, choose: go).padding(.horizontal, 8).padding(.bottom, 8) }
            card
        }
    }

    private var card: some View {
        VStack(spacing: 0) {
            if count > 1 { names }
            whole
            Divider()
            ScrollViewReader { reader in
                ScrollView(.vertical) {
                    HStack(alignment: .top, spacing: 0) {
                        hours
                        columns
                    }
                    .padding(.top, 10).padding(.bottom, 24)
                }
                .refreshable { await store.refresh(.calendar) }
                .onAppear {
                    if shown == nil { middle = model.day; shown = model.day }
                    // The grid has its height only after the first layout. The hour stands across its line, so a little room stays above.
                    DispatchQueue.main.async { reader.scrollTo(model.open / 60, anchor: UnitPoint(x: 0.5, y: 0.03)) }
                }
            }
        }
        // A card like those of Home, down to the edge of the screen.
        .padding(.top, 6)
        .background { UnevenRoundedRectangle(topLeadingRadius: 22, topTrailingRadius: 22, style: .continuous).fill(Palette.card).ignoresSafeArea(edges: .bottom) }
        .onChange(of: shown) { _, new in
            // Compared with the last wish, not with what the workspace has answered so far: back again is a wish too.
            guard let new, new != told.last ?? model.day else { return }
            Haptics.shared.play(.selection)
            told.append(new)
            // The time runs only once the workspace is done with the wish: a busy one may take longer, and until then the
            // hours would jump to the day before and forward again.
            store.call("calendar", "day", [new]) { _ in Task { @MainActor in
                try? await Task.sleep(for: .seconds(3))
                told.removeAll { $0 == new }
                // Two wishes answered as one leave no answer to the last. Then what the workspace shows counts.
                if told.isEmpty, let day = store.calendar?.day, day != shown { withAnimation(.snappy) { shown = day } }
                // Close to the end of the columns, and the finger rests: they are laid out again around this day.
                if told.isEmpty, shown == new, new < days.lowerBound + 21 || new >= days.upperBound - 21 { around(new) }
            } }
        }
        .onChange(of: model.day) { _, new in
            if let at = told.firstIndex(of: new) { told.removeFirst(at + 1); return }
            // Chosen elsewhere, with "Today" for one: that is newer than what is still on its way from here.
            told = []
            guard new != shown else { return }
            if days.contains(new) { withAnimation(.snappy) { shown = new }; return }
            // Further away than the columns reach: they are laid out again around it.
            around(new)
        }
        .onChange(of: model.days) { if held?.landed == true { held = nil } }
    }

    /// The hours are at a tapped day at once, before the workspace answers and without a glide: a swipe right after the tap
    /// began at the day before, or in between, and then it did not count from the day just tapped (#609).
    private func go(_ day: Int) {
        if days.contains(day) { shown = day } else { around(day) }
    }

    private func around(_ day: Int) {
        middle = day
        shown = nil
        DispatchQueue.main.async { shown = day }
    }

    // MARK: Above the hours

    private var visible: [Int] { Array(first..<first + count) }

    /// Where the columns are too narrow for larger text, the names of the days get shorter, and then go. The number stays.
    private var names: some View {
        ViewThatFits(in: .horizontal) { heads(3); heads(1); heads(0) }.frame(height: 40)
    }

    private func heads(_ letters: Int) -> some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: Self.gutter, height: 1)
            ForEach(visible, id: \.self) { day in
                let today = day == model.today
                HStack(spacing: letters > 1 ? 6 : 3) {
                    if letters > 0 { Text(DayName.name(day).prefix(letters > 1 ? 20 : 1)).foregroundStyle(today ? Palette.accent : Palette.quiet) }
                    Text(DayName.number(day)).fontWeight(.semibold).monospacedDigit().foregroundStyle(today ? Color.white : Color.primary)
                        .padding(.horizontal, today ? 7 : 0).frame(minHeight: 26).background(today ? Palette.action : .clear, in: Capsule())
                        .layoutPriority(1)
                }
                .font(.subheadline).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore).accessibilityLabel(DayName.spoken(day)).accessibilityAddTraits(.isHeader)
            }
        }
    }

    /// All day and due. Two lines are always there, the rest unfolds.
    @ViewBuilder private var whole: some View {
        let lists = visible.map { day in (day: day, rows: store.rows(model.on(day)?.whole ?? [])) }
        let most = lists.map(\.rows.count).max() ?? 0
        if most > 0 {
            HStack(alignment: .top, spacing: 0) {
                Group {
                    if most > 2 {
                        Button { Haptics.shared.play(.selection); withAnimation(.snappy) { all.toggle() } } label: {
                            Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.quiet).rotationEffect(.degrees(all ? 180 : 0))
                                .frame(width: Self.gutter, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle()).accessibilityLabel(all ? "Show less" : "Show all \(most)")
                    } else { Color.clear.frame(width: Self.gutter, height: 1) }
                }
                if all, most > 4 {
                    // The hours keep their room, however much stands above them. Half a line in sight says that it goes on.
                    ScrollView(.vertical) { wholeDays(lists) }.frame(height: (count > 1 ? 30 : 44) * 4.5)
                } else { wholeDays(lists) }
            }
            .padding(.vertical, 6)
        }
    }

    private func wholeDays(_ lists: [(day: Int, rows: [RowModel])]) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(lists, id: \.day) { list in
                VStack(spacing: 0) {
                    ForEach(all ? list.rows : Array(list.rows.prefix(2))) { WholeRow(store: store, row: $0, narrow: count > 1) }
                    if !all, list.rows.count > 2 { Text("\(list.rows.count - 2) more").font(.caption).foregroundStyle(Palette.quiet).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 6) }
                }
                .padding(.trailing, count > 1 ? 2 : 12).frame(maxWidth: .infinity, alignment: .top)
            }
        }
    }

    // MARK: Hours

    private var hours: some View {
        VStack(spacing: 0) {
            ForEach(0..<24, id: \.self) { at in
                Text(at == 0 ? "" : DayName.clock(at * 60)).font(.caption2).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6).foregroundStyle(Palette.quiet)
                    .offset(y: -7).frame(width: Self.gutter, height: hour, alignment: .top).id(at)
            }
        }
        .accessibilityHidden(true)
    }

    private var columns: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 0) {
                ForEach(days, id: \.self) { day in
                    DayColumn(store: store, model: model, day: day, hour: hour, narrow: count > 1, held: held?.day == day || held?.row.map { row in model.on(day)?.rows.contains(row) == true } == true ? held : nil)
                        .containerRelativeFrame(.horizontal, count: count, span: 1, spacing: 0)
                }
            }
            .scrollTargetLayout()
            .background { HoldCatcher(days: days.count, began: began, moved: moved, ended: ended) }
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $shown, anchor: .leading)
        .scrollDisabled(held != nil)
        .id(middle)
        .frame(height: 24 * hour)
    }

    // MARK: Holding

    /// Where the finger is: the day, the minute, and the point in the column of that day, which is `width` wide.
    private func place(_ point: CGPoint, _ size: CGSize) -> (day: Int, minute: Int, point: CGPoint, width: CGFloat)? {
        let width = size.width / CGFloat(days.count)
        guard width > 0 else { return nil }
        let at = min(max(Int(point.x / width), 0), days.count - 1)
        return (days.lowerBound + at, Int(point.y / hour * 60), CGPoint(x: point.x - width * CGFloat(at), y: point.y), width)
    }

    private func began(_ point: CGPoint, _ size: CGSize) -> Bool {
        guard let at = place(point, size) else { return false }
        let hit = store.rows(model.on(at.day)?.rows ?? []).last { row in
            guard let spot = row.spot, spot.count == 4 else { return false }
            return Self.place(spot, in: at.width, hour: hour, narrow: count > 1).contains(at.point)
        }
        if let hit {
            guard hit.moves == true, let spot = hit.spot else { return false }
            held = Held(row: hit, day: at.day, minute: spot[0], length: spot[1] - spot[0], grip: at.minute - spot[0])
        } else {
            guard model.create == true else { return false }
            let start = max(0, min(at.minute / 30 * 30, 23 * 60 + 30))
            held = Held(row: nil, day: at.day, minute: start, length: 60, grip: at.minute - start)
        }
        Haptics.shared.play(.medium)
        return true
    }

    private func moved(_ point: CGPoint, _ size: CGSize) {
        guard var next = held, !next.landed, let at = place(point, size) else { return }
        // An event goes in steps from its own start: 10:07 becomes 10:22, and moved to another day only it stays 10:07.
        let from = next.row?.spot?.first ?? 0
        let start = from + Int((Double(at.minute - next.grip - from) / 15).rounded()) * 15
        next.minute = min(max(start, 0), max(from, 24 * 60 - 15))
        next.day = at.day
        guard next != held else { return }
        Haptics.shared.play(.selection)
        held = next
    }

    private func ended(_ kept: Bool) {
        guard let now = held, !now.landed else { return }
        guard kept else { held = nil; return }
        if let row = now.row {
            // Changed or gone while the finger held it: what another hand did is not written over.
            let day = model.days.first { $0.rows.contains { $0.id == row.id && $0.moves == true && $0.spot?.prefix(2) == row.spot?.prefix(2) } }?.day
            guard let day, row.spot?.first != now.minute || day != now.day else { held = nil; return }
            store.act(.calendar, "move", row.id, now.day, now.minute)
        } else { store.act(.calendar, "create", now.day, now.minute) }
        Haptics.shared.play(.light)
        // It stays where it was let go until the workspace has moved it, but never for long.
        held?.landed = true
        Task { try? await Task.sleep(for: .seconds(2)); if let held, held.landed, held.mark == now.mark { withAnimation(.snappy) { self.held = nil } } }
    }
}

/// One day: its hours, what is in them, and the line of now.
private struct DayColumn: View {
    let store: ScreenStore
    let model: CalendarModel
    let day: Int
    let hour: CGFloat
    let narrow: Bool
    let held: HourGrid.Held?

    var body: some View {
        GeometryReader { room in
            ZStack(alignment: .topLeading) {
                ground
                // The line runs behind the events: across a title it reads as crossed out. The dot stays in front.
                if day == model.today { now(line: true) }
                ForEach(store.rows(model.on(day)?.rows ?? [])) { row in
                    if let spot = row.spot, spot.count == 4 {
                        let place = HourGrid.place(spot, in: room.size.width, hour: hour, narrow: narrow)
                        Button { store.tap(.calendar, row) } label: { EventBlock(row: row, height: place.height, narrow: narrow || spot[3] > 1, slim: place.width < 44) }
                            .buttonStyle(PressStyle())
                            .frame(width: place.width, height: place.height)
                            // What can't be dragged says on holding what else can be done with it.
                            .modifier(StillMenu(store: store, row: row))
                            .opacity(held?.row?.id == row.id ? 0.35 : 1)
                            .offset(x: place.minX, y: place.minY)
                    }
                }
                if let held, held.day == day { ghost(held).frame(width: room.size.width - (narrow ? 2 : 10), height: HourGrid.height(held.minute, held.minute + held.length, hour: hour)).offset(x: 1, y: y(held.minute)) }
                if day == model.today { now(line: false) }
            }
        }
        .frame(height: 24 * hour)
        .accessibilityElement(children: .contain).accessibilityLabel(DayName.spoken(day))
    }

    private func y(_ minute: Int) -> CGFloat { CGFloat(minute) / 60 * hour }

    private var ground: some View {
        Canvas { context, size in
            if let work = model.work, work.count == 2 {
                let off = CalendarModel.weekday(day) % 6 == 0 ? [(0, 24)] : [(0, work[0]), (work[1], 24)]
                for (from, to) in off where to > from { context.fill(Path(CGRect(x: 0, y: y(from * 60), width: size.width, height: y((to - from) * 60))), with: .color(Palette.ground.opacity(0.7))) }
            }
            for at in 0...24 { context.fill(Path(CGRect(x: 0, y: min(y(at * 60), size.height - 0.5), width: size.width, height: 0.5)), with: .color(Palette.raised)) }
            if narrow { context.fill(Path(CGRect(x: 0, y: 0, width: 0.5, height: size.height)), with: .color(Palette.raised)) }
        }
        .accessibilityHidden(true)
    }

    private func now(line drawn: Bool) -> some View {
        TimelineView(.everyMinute) { line in
            let parts = Calendar(identifier: .gregorian).dateComponents([.hour, .minute], from: line.date)
            HStack(spacing: 0) {
                Circle().fill(Palette.danger).frame(width: 8, height: 8).opacity(drawn ? 0 : 1)
                Rectangle().fill(Palette.danger).frame(height: 1.5).opacity(drawn ? 1 : 0)
            }
            // It ends where the events end, or a red stub would look out beside them.
            .padding(.trailing, narrow ? 3 : 11)
            .offset(y: y((parts.hour ?? 0) * 60 + (parts.minute ?? 0)) - 4)
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    /// Past midnight it says so, as the form does that opens next.
    private static func end(_ minute: Int) -> String { minute > 1440 ? DayName.clock(minute - 1440) + " next day" : DayName.clock(minute) }

    private func ghost(_ held: HourGrid.Held) -> some View {
        let ink = Color(uiColor: Palette.inks[held.row?.tint ?? "blue"] ?? Palette.quietColor)
        return VStack(alignment: .leading, spacing: 2) {
            Text(held.row?.title ?? "New event").font(.footnote.weight(.semibold)).lineLimit(1)
            Text("\(DayName.clock(held.minute)) – \(Self.end(held.minute + held.length))").font(.caption).monospacedDigit().lineLimit(1)
        }
        .foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(ink, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
        .allowsHitTesting(false).accessibilityHidden(true)
    }
}

/// The menu of an event that stays where it is. One that moves is taken by the hold itself.
private struct StillMenu: ViewModifier {
    let store: ScreenStore
    let row: RowModel
    @ViewBuilder func body(content: Content) -> some View {
        if row.moves == true { content } else { content.modifier(HoldMenu(store: store, part: .calendar, row: row)) }
    }
}

/// An event in the hours: the colour of its calendar, its name, and with room its time and place.
private struct EventBlock: View {
    let row: RowModel
    let height: CGFloat
    let narrow: Bool
    /// Room for a word and no more: the hours at the side say when.
    let slim: Bool
    private static let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)

    var body: some View {
        let ink = Color(uiColor: Palette.inks[row.tint ?? ""] ?? Palette.quietColor)
        HStack(spacing: 0) {
            Rectangle().fill(row.clash == true ? Palette.danger : ink).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                if slim {
                    // Three beside each other in one of five days: the name begins and is cut at the edge. Broken into lines it fell apart into letters.
                    Text(row.title).font(.caption2.weight(.semibold)).lineLimit(1).fixedSize().frame(minWidth: 0, maxWidth: .infinity, alignment: .leading).clipped()
                } else {
                    Text(row.title).font(narrow ? .caption.weight(.semibold) : .footnote.weight(.semibold)).lineLimit(narrow && height > 54 ? 3 : 1)
                }
                if height > 38, !slim {
                    Text([narrow ? row.end : row.end.map { $0 + (row.until.map { " – " + $0 } ?? "") }, narrow ? nil : row.detail].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).monospacedDigit().foregroundStyle(Palette.quiet).lineLimit(height > 70 ? 2 : 1)
                }
            }
            .padding(.horizontal, slim ? 2 : narrow ? 4 : 8).padding(.vertical, height < 26 ? 2 : 4)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(row.free == true ? Palette.card : Color(uiColor: Palette.grounds[row.tint ?? ""] ?? Palette.wellColor))
        .clipShape(Self.shape)
        .overlay { if row.free == true { Self.shape.strokeBorder(ink.opacity(0.5), lineWidth: 1) } }
        .contentShape(Rectangle())
        .foregroundStyle(.primary)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([row.title, row.end.map { $0 + (row.until.map { " to " + $0 } ?? "") }, row.detail].compactMap { $0 }.joined(separator: ", "))
        .accessibilityValue(row.free == true ? "Free" : "")
        .accessibilityAddTraits(.isButton)
    }
}

/// All day, or a task that is due. The circle finishes it.
private struct WholeRow: View {
    let store: ScreenStore
    let row: RowModel
    let narrow: Bool

    var body: some View {
        HStack(spacing: 0) {
            if row.lead?.check == true, !narrow, row.actions?.contains(where: { $0.leaves == true }) == true {
                CheckButton(title: row.title) { store.act(.calendar, "check", row.id, $0) }.padding(.leading, 4)
            }
            Button { store.tap(.calendar, row) } label: {
                HStack(spacing: 6) {
                    if row.lead != nil, narrow { Image(systemName: "circle").font(.caption2).foregroundStyle(Palette.quiet) }
                    Text(row.title).font(narrow ? .caption.weight(.medium) : .footnote.weight(.medium)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    if !narrow, let end = row.end, row.lead != nil { Text(end).font(.caption).monospacedDigit().foregroundStyle(row.tone == "danger" ? Palette.danger : Palette.quiet) }
                }
                .padding(.horizontal, narrow ? 5 : 10).frame(minHeight: narrow ? 26 : 36)
                .background(Color(uiColor: row.tint.flatMap { Palette.grounds[$0] } ?? Palette.wellColor), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                .frame(minHeight: narrow ? 30 : 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).accessibilityValue(row.free == true ? "Free" : "")
        }
        .modifier(HoldMenu(store: store, part: .calendar, row: row))
    }
}

/// Holds and drags inside a scroll view. A recognizer of UIKit on the scroll view itself: until it speaks, scrolling is
/// untouched, and once it does, nothing else moves.
private struct HoldCatcher: UIViewRepresentable {
    let days: Int
    let began: (CGPoint, CGSize) -> Bool
    let moved: (CGPoint, CGSize) -> Void
    let ended: (Bool) -> Void

    func makeUIView(context: Context) -> Pad { Pad() }
    func updateUIView(_ pad: Pad, context: Context) { pad.days = days; pad.began = began; pad.moved = moved; pad.ended = ended }

    final class Pad: UIView, UIGestureRecognizerDelegate {
        var days = 1
        var began: (CGPoint, CGSize) -> Bool = { _, _ in false }
        var moved: (CGPoint, CGSize) -> Void = { _, _ in }
        var ended: (Bool) -> Void = { _ in }
        private var active = false
        private var down = CGPoint.zero
        private var dragged = false
        /// Less than this is a finger that lies still, and nothing may change its time.
        private static let slack: CGFloat = 8
        private let beside = NSHashTable<UIGestureRecognizer>.weakObjects()
        private var watch: NSKeyValueObservation?
        private var settling: Task<Void, Never>?
        private lazy var hold: UILongPressGestureRecognizer = {
            let made = UILongPressGestureRecognizer(target: self, action: #selector(held))
            made.minimumPressDuration = 0.35
            made.delegate = self
            return made
        }()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            hold.view?.removeGestureRecognizer(hold)
            watch = nil
            settling?.cancel()
            guard window != nil else { return }
            var at = superview
            while let view = at, !(view is UIScrollView) { at = view.superview }
            guard let scroll = at as? UIScrollView else { return }
            scroll.addGestureRecognizer(hold)
            watch = scroll.observe(\.contentOffset) { [weak self] scroll, _ in MainActor.assumeIsolated { self?.settle(scroll) } }
        }

        /// The button of an event speaks at once and would keep the hold from ever starting. So both may, and once the
        /// hold has begun the button is let go: it must not open what is being moved. Scrolling gives way by itself.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            guard !(other is UIPanGestureRecognizer), !(other.view is UIWindow) else { return false }
            beside.add(other)
            return true
        }

        private func letGo() {
            for other in beside.allObjects where other.isEnabled { other.isEnabled = false; other.isEnabled = true }
            beside.removeAllObjects()
        }

        /// The event is held where the finger came down, not where it has got to when the hold starts.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            down = touch.location(in: self)
            return true
        }

        /// VoiceOver brings an event into view without caring for the days: the columns then stand between two of them.
        /// Once nothing moves any more, they go to the nearest.
        private func settle(_ scroll: UIScrollView) {
            settling?.cancel()
            settling = Task { [weak self, weak scroll] in
                try? await Task.sleep(for: .milliseconds(200))
                guard !Task.isCancelled, let self, let scroll, !scroll.isTracking, !scroll.isDragging, !scroll.isDecelerating else { return }
                let width = self.bounds.width / CGFloat(max(self.days, 1))
                guard width > 1 else { return }
                let near = (scroll.contentOffset.x / width).rounded() * width
                if abs(near - scroll.contentOffset.x) > 1 { scroll.setContentOffset(CGPoint(x: near, y: scroll.contentOffset.y), animated: false) }
            }
        }

        @objc private func held(_ gesture: UILongPressGestureRecognizer) {
            let point = gesture.location(in: self)
            switch gesture.state {
            case .began:
                active = began(down, bounds.size)
                dragged = false
                if active { letGo() }
            case .changed:
                guard active else { return }
                if hypot(point.x - down.x, point.y - down.y) > Self.slack { dragged = true }
                if dragged { moved(point, bounds.size) }
            case .ended: if active { active = false; ended(true) }
            case .cancelled, .failed: if active { active = false; ended(false) }
            default: break
            }
        }
    }
}
