// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The calendar as the workspace describes it (apps/web/src/mobile/NativeCalendar.tsx). Days count from 1970
/// (DayNumber), times are minutes of the day.
struct CalendarModel: Decodable, Equatable {
    struct Day: Decodable, Equatable, Identifiable {
        let day: Int; let label: String
        /// All day and due.
        let whole: [RowModel]; let rows: [RowModel]
        var id: Int { day }
    }
    enum Layout: String, Decodable { case day, days, month, list }
    let title: String; let layout: Layout; let views: [ChoiceModel]; let tools: [ChoiceModel]
    /// Days that are loaded: the first, and the one after the last. Outside of them nothing there does not mean free.
    let range: [Int]?
    let day: Int; let today: Int; let weekStart: Int; let columns: Int; let zoom: Double; let work: [Int]?; let open: Int
    /// Only days that hold something.
    let days: [Day]; let marks: [String: Int]
    let searching: Bool?; let more: Bool?; let create: Bool?; let note: ListModel.Note?; let empty: EmptyModel?

    func on(_ day: Int) -> Day? { days.first { $0.day == day } }
    func knows(_ day: Int) -> Bool { range.map { $0.count == 2 && day >= $0[0] && day < $0[1] } ?? true }
    /// 0 is Sunday; the first of January 1970 was a Thursday.
    static func weekday(_ day: Int) -> Int { ((day + 4) % 7 + 7) % 7 }
    func week(of day: Int) -> Int { day - (Self.weekday(day) - weekStart + 7) % 7 }
}

/// A day or several beside each other, a month, a list. A tap opens an event as a sheet, a held one can be dragged, and
/// holding a free place begins a new one there.
struct CalendarScreen: View {
    @Environment(\.dynamicTypeSize) private var type
    let store: ScreenStore
    @State private var searches = false
    @State private var typed = ""
    /// The first letter asks for months instead of weeks. Until they are there the workspace describes nothing, and
    /// without this the field would go with the rest.
    @State private var last: CalendarModel?

    private var model: CalendarModel? { store.calendar ?? (searches ? last : nil) }

    var body: some View {
        Group {
            if let model {
                // Results are a list, whatever stood there before. The field must live through that change: a second one
                // in the list would begin empty while the finger still types into the first.
                VStack(spacing: 0) {
                    if searches {
                        VStack(spacing: 0) {
                            controls(model)
                            search.padding(.top, 4)
                        }
                        .padding(.horizontal, 16).padding(.bottom, 8)
                    }
                    switch model.layout {
                    case .day, .days: grid(model)
                    case .month, .list: rows(model)
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        // Coming back, the workspace shows everything again: the field must not claim otherwise. Emptied by hand it stays,
        // and the answer to that may arrive while the next word is already begun. Whoever is still typing keeps the field.
        .onChange(of: store.calendar, initial: true) { _, new in if let new { last = new } }
        .task(id: "\(store.calendar == nil) \(store.calendar?.searching == true) \(typed)") {
            guard searches, !typed.isEmpty, let now = store.calendar, now.searching != true else { return }
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { searches = false }
        }
        .onChange(of: searches) { typed = "" }
    }

    // MARK: Head

    @ViewBuilder private func controls(_ model: CalendarModel) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            head(model)
            if below { today(model) }
        }
    }

    private func head(_ model: CalendarModel) -> some View {
        ScreenControls(store: store, part: .calendar, name: model.searching == true ? "Results" : model.title, short: model.searching == true ? nil : DayName.short(model.title), views: model.views, tools: model.tools, find: "Search events", searches: searches) {
            searches.toggle()
            if !searches { store.act(.calendar, "search", "") }
        } extra: { if !below { today(model) } }
    }

    private var below: Bool { type >= .xxxLarge }

    /// With very large text it stands on a line of its own, or the month beside it would be cut off.
    @ViewBuilder private func today(_ model: CalendarModel) -> some View {
        if model.day != model.today, model.searching != true {
            Button { Haptics.shared.play(.selection); store.act(.calendar, "day", model.today) } label: { Text("Today").modifier(PillLook()) }
                .buttonStyle(.borderless).tint(.primary)
                .accessibilityIdentifier("calendar-today")
        }
    }

    private var search: some View { ScreenSearch(store: store, part: .calendar, prompt: "Title, guest or location") { typed = $0 } }

    @ViewBuilder private func note(_ model: CalendarModel) -> some View {
        if let note = model.note {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle").foregroundStyle(Palette.quiet)
                Text(note.text).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                Button(note.button) { Haptics.shared.play(.soft); store.act(.calendar, "note") }.font(.subheadline.weight(.semibold)).buttonStyle(.borderless).tint(.primary).frame(minHeight: 44)
            }
        }
    }

    // MARK: Days

    private func grid(_ model: CalendarModel) -> some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                if !searches { controls(model) }
                note(model)
            }
            .padding(.horizontal, 16)
            if let empty = model.empty { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "calendar") { store.act(.calendar, "clear") }.frame(maxHeight: .infinity) } else {
                // The columns are as wide as the screen allows: beyond this size a number would only be cut ("2…"). The list has room for every size.
                VStack(spacing: 0) {
                    if model.layout == .day { WeekStrip(store: store, model: model).padding(.horizontal, 8).padding(.bottom, 8) }
                    HourGrid(store: store, model: model, count: model.layout == .day ? 1 : max(2, model.columns)).id(model.layout == .day ? 1 : model.columns)
                }
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
        }
    }

    // MARK: Month and list

    private func rows(_ model: CalendarModel) -> some View {
        List {
            if !searches { Section { controls(model).plainRow() } }
            if model.note != nil { Section { note(model).listRowBackground(Palette.card) } }
            if let empty = model.empty { Section { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "calendar") { store.act(.calendar, "clear") } } } else {
                if model.layout == .month { month(model) } else {
                    ForEach(model.days) { day in Section { entries(day) } header: { header(day.label, today: day.day == model.today) } }
                }
                if model.more == true {
                    ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .id("more-\(model.days.count)-\(model.range?.last ?? 0)").onAppear { store.act(.calendar, "more") }
                }
            }
        }
        .screenList()
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await store.refresh(.calendar) }
    }

    @ViewBuilder private func month(_ model: CalendarModel) -> some View {
        Section {
            MonthView(model: ListModel.Month(day: model.day, today: model.today, weekStart: model.weekStart, marks: model.marks)) { store.act(.calendar, "day", $0) } turn: { store.act(.calendar, "month", $0) }
                .listRowBackground(Palette.card).listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 8, trailing: 8))
        }
        let day = model.on(model.day)
        Section {
            if let day { entries(day) } else { Text(model.knows(model.day) ? "No events" : "Loading…").foregroundStyle(Palette.quiet).listRowBackground(Palette.card) }
        } header: { header(day?.label ?? DayName.long(model.day, today: model.today), today: model.day == model.today) }
    }

    private func entries(_ day: CalendarModel.Day) -> some View {
        ForEach(store.rows(day.whole + day.rows)) { ListRow(store: store, part: .calendar, row: $0, lines: 2) }
    }

    private func header(_ label: String, today: Bool) -> some View {
        Text(label).font(.subheadline.weight(.semibold)).foregroundStyle(today ? Palette.accent : Color.primary).textCase(nil).padding(.leading, -12)
    }
}

/// Names of days that hold nothing: the workspace only describes the others.
enum DayName {
    private static let format: DateFormatter = {
        let format = DateFormatter()
        format.calendar = DayNumber.calendar
        format.timeZone = .gmt
        format.locale = Locale(identifier: "en_GB")
        return format
    }()
    private static func text(_ day: Int, _ look: String) -> String {
        format.dateFormat = look
        return format.string(from: Date(timeIntervalSince1970: Double(day) * 86_400))
    }
    static func long(_ day: Int, today: Int) -> String { (day == today ? "Today · " : day == today + 1 ? "Tomorrow · " : day == today - 1 ? "Yesterday · " : "") + text(day, "EEE, d MMM") }
    static func spoken(_ day: Int) -> String { text(day, "EEEE, d MMMM") }
    static func name(_ day: Int) -> String { text(day, "EEE") }
    static func number(_ day: Int) -> String { text(day, "d") }
    /// "Dec 2026" for "December 2026".
    static func short(_ month: String) -> String { month.split(separator: " ").map { $0.prefix(1).allSatisfy(\.isLetter) ? $0.prefix(3) : $0 }.joined(separator: " ") }
    static func clock(_ minute: Int) -> String { String(format: "%02d:%02d", minute / 60, minute % 60) }
}

/// The week of the chosen day. Pushed sideways, it shows the week before or after.
private struct WeekStrip: View {
    let store: ScreenStore
    let model: CalendarModel
    @State private var forward = true

    var body: some View {
        let first = model.week(of: model.day)
        HStack(spacing: 0) {
            ForEach(first..<first + 7, id: \.self) { day in cell(day) }
        }
        .id(first)
        .transition(.push(from: forward ? .trailing : .leading))
        .frame(maxWidth: .infinity)
        .clipped()
        .animation(.snappy, value: first)
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 24).onEnded { drag in
            guard abs(drag.translation.width) > 40, abs(drag.translation.width) > abs(drag.translation.height) * 1.5 else { return }
            Haptics.shared.play(.selection)
            store.act(.calendar, "day", model.day + (drag.translation.width < 0 ? 7 : -7))
        })
        .onChange(of: model.day) { old, new in forward = new > old }
    }

    private func cell(_ day: Int) -> some View {
        let chosen = day == model.day, today = day == model.today, weekend = [0, 6].contains(CalendarModel.weekday(day)), count = model.marks[String(day)] ?? 0
        return Button {
            guard !chosen else { return }
            Haptics.shared.play(.selection)
            store.act(.calendar, "day", day)
        } label: {
            VStack(spacing: 4) {
                Text(String(DayName.name(day).prefix(1))).font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet)
                Text(DayName.number(day)).font(.title3.weight(chosen || today ? .semibold : .regular)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                    .foregroundStyle(chosen ? (today ? Color.white : Palette.ground) : today ? Palette.accent : weekend ? Palette.quiet : Color.primary)
                    .frame(width: 38, height: 38).background(chosen ? (today ? Palette.action : Color.primary) : .clear, in: Circle())
                Circle().fill(Palette.quiet).frame(width: 5, height: 5).opacity(count > 0 ? 1 : 0)
            }
            .frame(maxWidth: .infinity).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(DayName.spoken(day)).accessibilityValue(count == 0 ? (model.knows(day) ? "Nothing planned" : "Not loaded yet") : count == 1 ? "1 item" : "\(count) items")
        .accessibilityAddTraits(chosen ? AccessibilityTraits([.isButton, .isSelected]) : .isButton)
    }
}
