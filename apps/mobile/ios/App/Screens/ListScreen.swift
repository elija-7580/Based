// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The list of a database, tasks among them: tick off, swipe, hold, drag, write the next one.
/// Each list has its own screen, so it stays where it was when a page above it goes away.
struct ListScreen: View {
    let store: ScreenStore
    let page: String

    @State private var words = ""
    @State var searches = false
    /// The group the field for a new row stands in. Nil while there is none.
    @State var entry: String?
    @State private var draft = ""
    /// The draft came back, because the workspace was elsewhere by then. It waits without calling the keyboard.
    @State private var waits = false
    /// Return takes the focus for a moment. That is no farewell.
    @State private var stays = false
    @FocusState private var focus: Field?
    private enum Field { case entry, search }

    private var list: ListModel? { store.lists[page] }
    var seat: String? { list?.seat }
    private var root: Bool { store.roots.contains("list:" + page) }
    /// Who stands where nothing is yet.
    private var figure: (name: String, tone: String)? {
        switch page {
        case "tasks": ("build", "peach")
        case "mail": ("crew", "sky")
        case "chats": ("call", "sky")
        case "library": ("move", "lilac")
        case "runs": ("run", "mint")
        default: nil
        }
    }

    var body: some View {
        content
            .safeAreaInset(edge: .bottom, spacing: 0) { if let picks = list?.picks { PickBar(store: store, picks: picks) } }
            .overlay(alignment: .bottom) { note }
            .animation(.snappy, value: list?.note)
            .sheet(item: Binding(get: { store.dating?.page == page ? store.dating : nil }, set: { if $0 == nil { store.dating = nil } })) { DaySheet(store: store, asked: $0) }
            .onChange(of: list?.create?.rev) { old, new in
                // The first state is no wish: only a number that moves on opens the field.
                if let old, let new, new > old { write(in: Self.top) }
            }
            .onChange(of: focus) { old, new in if old == .entry, new == nil, !stays { close() } }
            // Coming back, the workspace shows everything again: the field must not claim otherwise.
            .onChange(of: list?.searching) { _, new in if new != true, focus != .search { closeSearch() } }
            // Last, so that the bar below and the sheet have it too.
            .environment(\.seat, list?.seat)
    }

    @ViewBuilder private var content: some View {
        if let list {
            switch list.layout {
            case .board: if let lanes = list.lanes { laneBoard(list, lanes) } else { board(list) }
            case .gallery: gallery(list)
            case .timeline: timeline(list)
            case .table: table(list)
            case .map: if let map = list.map { places(list, map) } else { rows }
            case .form: if let form = list.form { QuestionScreen(store: store, page: page, form: form) { head(list); notes(list) }.id(list.seat) } else { rows }
            case .calendar, .chart, .dashboard, nil: rows
            }
        } else { rows }
    }

    /// The month fills the screen. Once a day is chosen, its rows come into sight below it.
    private var rows: some View {
        ScrollViewReader { reader in
            listing.onChange(of: list?.month?.day) { old, day in
                guard old != nil, day != nil, let list, let shown = list.sections.first else { return }
                // Without "New" (locked, or its field is open) the last row ends the day.
                let end = list.create != nil && entry != shown.id ? Self.dayEnd : shown.rows.last?.id
                if let end { withAnimation(.snappy) { reader.scrollTo(end, anchor: .bottom) } }
            }
            // The rows of a value stand below the chart, maybe far below. As little as brings the first of them into sight.
            .onChange(of: list?.chart?.picked?.id) {
                guard let first = list?.chart?.picked?.rows.first?.id else { return }
                withAnimation(.snappy) { reader.scrollTo(first) }
            }
        }
    }

    private var listing: some View {
        List {
            if let list {
                head(list)
                notes(list)
                if let month = list.month {
                    Section {
                        MonthView(model: month) { store.act(.list, seat: list.seat, "day", $0) } turn: { store.act(.list, seat: list.seat, "month", $0) }
                            .listRowBackground(Palette.card).listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 8, trailing: 8))
                    }
                }
                if entry == Self.top, let create = list.create { Section { entryField(create, group: list.sections.first { $0.title != nil }?.id ?? "") } }
                if let empty = list.empty, entry == nil { Section { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "checkmark.circle", figure: figure) { closeSearch(); store.act(.list, seat: list.seat, "clear") } } }
                if let chart = list.chart { ChartSections(store: store, title: list.title, chart: chart) }
                if let dashboard = list.dashboard { WidgetSections(store: store, dashboard: dashboard) }
                ForEach(list.sections) { section(list, $0) }
                if list.more == true {
                    ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .id("more-\(list.sections.reduce(list.chart?.picked?.rows.count ?? 0) { $0 + $1.rows.count })")
                        .onAppear { store.act(.list, seat: list.seat, "more") }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }
        .screenList()
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await store.refresh(.list) }
    }

    // MARK: Head

    /// Why this can only be read, and the way out of it.
    @ViewBuilder private func notes(_ list: ListModel) -> some View {
        if let notes = list.notes, !notes.isEmpty { Section { ForEach(notes) { reason(list, $0).listRowBackground(Palette.card) } } }
    }

    private func reason(_ list: ListModel, _ note: NoteModel) -> some View {
        NoteCard(note: note) { store.act(.list, seat: list.seat, "button", note.id, $0.id) }
    }

    private func head(_ list: ListModel) -> some View {
        Section {
            if !root { ScreenTitle(title: list.title, detail: list.detail, icon: list.icon) }
            if hasControls(list) { controls(list).plainRow() }
            if searches { searchField.plainRow(top: 4) }
        }
    }

    @ViewBuilder private func scope(_ list: ListModel) -> some View {
        if let scopes = list.scopes, let first = scopes.first {
            let chosen = list.scope ?? first.id, name = list.scopeLabel ?? "Project", symbol = list.scopeSymbol ?? "folder"
            Menu {
                Picker(name, selection: Binding(get: { chosen }, set: { Haptics.shared.play(.selection); store.act(.list, seat: list.seat, "scope", $0) })) {
                    ForEach(scopes) { Text($0.label).tag($0.id) }
                }
            } label: {
                ControlSymbol(name: symbol, on: chosen != first.id)
            }
            .buttonStyle(.borderless).tint(.primary)
            .accessibilityLabel(name).accessibilityValue(scopes.first { $0.id == chosen }?.label ?? "")
        }
    }

    /// At the start of a place there is no title, the open capsule has said its name: a list without any choice says how much there is.
    private func hasControls(_ list: ListModel) -> Bool { root || !list.views.isEmpty || (list.tabs?.count ?? 0) > 1 || list.scopes?.isEmpty == false }

    private func controls(_ list: ListModel) -> some View {
        let nameless = list.views.isEmpty && (list.tabs?.count ?? 0) < 2
        return ScreenControls(store: store, part: .list, note: root && nameless ? list.detail ?? "" : nil, tabs: list.tabs ?? [], tab: list.tab, views: list.views, tools: list.tools,
                              find: list.views.isEmpty || list.form != nil || list.dashboard != nil ? nil : "Search this list", searches: searches) {
            if searches { closeSearch(); store.act(.list, seat: list.seat, "search", "") } else { searches = true; focus = .search }
        } extra: { scope(list) }
    }

    private func closeSearch() { words = ""; searches = false; if focus == .search { focus = nil } }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(sign: "magnifyingglass").foregroundStyle(Palette.quiet)
            TextField("Search this list", text: $words).focused($focus, equals: .search)
                .submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
        }
        .padding(.horizontal, 12).frame(minHeight: 44).background(Palette.raised, in: Capsule())
        .onChange(of: words) { store.act(.list, seat: seat, "search", words) }
    }

    // MARK: Rows

    @ViewBuilder private func section(_ list: ListModel, _ section: SectionModel) -> some View {
        let rows = store.rows(section.rows)
        if section.faces == true { FaceShelf(title: section.title, rows: rows) { store.tap(.list, $0, seat: list.seat) } }
        else if section.title != nil || !rows.isEmpty {
            Section {
                ForEach(rows) { row in
                    if let picks = list.picks { PickRow(store: store, row: row, on: picks.ids.contains(row.id), letter: page == "mail") } else { ListRow(store: store, part: .list, row: row, letter: page == "mail") }
                }
                    .onMove(perform: list.sortable == true ? { move(rows, from: $0, to: $1, in: section.id) } : nil)
                if let create = list.create, section.open != false {
                    if entry == section.id { entryField(create, group: section.id) } else if entry != Self.top { newButton(create, in: section.id).id(list.month != nil && section.id == list.sections.first?.id ? Self.dayEnd : "new-" + section.id) }
                }
            } header: {
                if let month = list.month, section.id == list.sections.first?.id { dayHeader(section, month) } else if let title = section.title {
                    // Dates of a mailbox only divide it: nothing to count, nothing to fold.
                    if section.open == nil, section.count == nil { SectionTitle(title: title) } else { header(title, section) }
                }
            }
        }
    }

    /// The chosen day of a calendar. It doesn't fold, it leads back to today.
    private func dayHeader(_ section: SectionModel, _ month: ListModel.Month) -> some View {
        HStack(spacing: 6) {
            Text(section.title ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(Color.primary)
            Text(String(section.count ?? section.rows.count)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
            Spacer(minLength: 8)
            if month.day != month.today {
                Button("Today") { Haptics.shared.play(.selection); store.act(.list, seat: seat, "day", month.today) }
                    .font(.subheadline.weight(.medium)).foregroundStyle(Palette.accent).frame(minHeight: 44).contentShape(Rectangle())
                    .buttonStyle(.plain).accessibilityIdentifier("list-today")
            }
        }
        .textCase(nil).frame(minHeight: 44).padding(.leading, -12)
    }

    private func header(_ title: String, _ section: SectionModel) -> some View {
        Button {
            Haptics.shared.play(.selection)
            store.act(.list, seat: seat, "toggle", section.id)
        } label: {
            HStack(spacing: 6) {
                if let state = section.state { GroupMark(state: state) }
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                Text(String(section.count ?? section.rows.count)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                Spacer(minLength: 8)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.quiet)
                    .rotationEffect(.degrees(section.open == false ? -90 : 0))
            }
            .textCase(nil).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).padding(.leading, -12)
        .animation(.snappy, value: section.open)
        .accessibilityValue(section.open == false ? "Collapsed" : "Expanded")
    }

    private func move(_ rows: [RowModel], from: IndexSet, to: Int, in group: String) {
        guard let at = from.first, rows.indices.contains(at) else { return }
        // `to` counts the places before the row leaves its own.
        let before = to < rows.count ? rows[to] : nil
        guard before?.id != rows[at].id, let next = before ?? rows.last, next.id != rows[at].id else { return }
        Haptics.shared.play(.medium)
        store.act(.list, seat: seat, "move", rows[at].id, next.id, before == nil ? "after" : "before", group)
    }

    // MARK: Board

    /// Title and controls where they are no rows of a list of iOS.
    func top(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            if !root { ScreenTitle(title: list.title, detail: list.detail, icon: list.icon).padding(.horizontal, 4) }
            if hasControls(list) { controls(list) }
            if searches { searchField.padding(.top, 4) }
            ForEach(list.notes ?? []) { reason(list, $0).padding(12).background(Palette.card, in: Self.card).padding(.top, 8) }
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    /// Columns side by side, the next one looks in from the edge. A card held can be carried to another column.
    private func board(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            top(list)
            GeometryReader { room in
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: 12) {
                        ForEach(list.sections) { column(list, $0).frame(width: min(340, room.size.width * 0.82)) }
                    }
                    .scrollTargetLayout()
                }
                .contentMargins(.horizontal, 16, for: .scrollContent)
                .scrollTargetBehavior(.viewAligned)
                .scrollIndicators(.hidden)
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    private func column(_ list: ListModel, _ section: SectionModel) -> some View {
        let first = list.sections.first?.id == section.id
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                if let state = section.state { GroupMark(state: state) }
                Text(section.title ?? "").font(.subheadline.weight(.semibold))
                Text(String(section.count ?? section.rows.count)).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                Spacer(minLength: 8)
                if let create = list.create {
                    Button { Haptics.shared.play(.soft); write(in: section.id) } label: {
                        Image(sign: "plus").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .accessibilityLabel("\(create.label) in \(section.title ?? "")")
                }
            }
            .padding(.leading, 12).frame(minHeight: 44).accessibilityElement(children: .contain)
            ScrollView {
                LazyVStack(spacing: 8) {
                    if let create = list.create, entry == section.id || entry == Self.top && first {
                        entryField(create, group: section.id).padding(12).background(Palette.card, in: Self.card)
                    }
                    ForEach(store.rows(section.rows)) { card(list, $0, in: section) }
                    if let count = section.count, count > section.rows.count {
                        Color.clear.frame(height: 1).id("more-\(section.rows.count)").onAppear { store.act(.list, seat: list.seat, "more") }
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await store.refresh(.list) }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Palette.well, in: Self.panel)
        .dropDestination(for: String.self) { ids, _ in drop(ids, before: nil, in: section) }
        .padding(.bottom, 8)
    }

    // MARK: Gallery and timeline

    private func gallery(_ list: ListModel) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                top(list)
                if entry == Self.top, let create = list.create {
                    entryField(create, group: list.sections.first { $0.title != nil }?.id ?? "").padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
                }
                if let empty = list.empty, entry == nil { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "square.grid.2x2").padding(.top, 48) }
                ForEach(list.sections) { section in
                    if let title = section.title { header(title, section).padding(.leading, 32).padding(.trailing, 20) }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: list.cards == "large" ? 1 : 2), spacing: 12) {
                        ForEach(store.rows(section.rows)) { row in
                            GalleryCard(store: store, row: row, size: list.cards ?? "medium")
                                .background(Palette.card).clipShape(Self.card)
                                .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
                                .modifier(Carried(id: list.create == nil ? nil : row.id))
                                .dropDestination(for: String.self) { ids, _ in drop(ids, before: row.id, in: section) }
                        }
                    }
                    .padding(.horizontal, 16).padding(.bottom, 20)
                }
                if list.more == true {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 44)
                        .id("more-\(list.sections.reduce(0) { $0 + $1.rows.count })").onAppear { store.act(.list, seat: list.seat, "more") }
                }
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await store.refresh(.list) }
    }

    @ViewBuilder private func timeline(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            top(list)
            if entry == Self.top, let create = list.create {
                entryField(create, group: list.sections.first { $0.title != nil }?.id ?? "").padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            if let empty = list.empty, entry == nil { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "chart.bar.xaxis").frame(maxHeight: .infinity) } else if let axis = list.axis {
                SpanChart(store: store, list: list, axis: axis).background(Palette.card, in: Self.panel).clipShape(Self.panel).padding(.horizontal, 8).padding(.bottom, 8)
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    static let card = RoundedRectangle(cornerRadius: 14, style: .continuous)
    static let panel = RoundedRectangle(cornerRadius: 20, style: .continuous)

    private func places(_ list: ListModel, _ map: PlacesModel) -> some View {
        VStack(spacing: 0) {
            top(list)
            if entry == Self.top, let create = list.create {
                entryField(create, group: "").padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            PlaceMap(store: store, model: map).id(list.seat).clipShape(Self.panel).padding(.horizontal, 8).padding(.bottom, 8)
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    private func card(_ list: ListModel, _ row: RowModel, in section: SectionModel) -> some View {
        CardRow(store: store, row: row)
            .background(Palette.card, in: Self.card)
            .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
            .modifier(Carried(id: list.create == nil ? nil : row.id))
            .dropDestination(for: String.self) { ids, _ in drop(ids, before: row.id, in: section) }
    }

    func drop(_ ids: [String], before: String?, in section: SectionModel) -> Bool {
        // Text dragged in from another app is no row of this list, several rows would arrive as one, and meanwhile the list
        // may have been locked.
        guard ids.count == 1, let id = ids.first, id != before, list?.create != nil, list?.sections.contains(where: { $0.rows.contains { $0.id == id } }) == true else { return false }
        Haptics.shared.play(.medium)
        let last = section.rows.last { $0.id != id }?.id
        store.act(.list, seat: seat, "move", id, before ?? last ?? "", before == nil ? "after" : "before", section.id)
        return true
    }

    // MARK: A new row

    static let top = "\u{0}"
    /// The last row of the chosen day in a calendar.
    private static let dayEnd = "day-end"

    func newButton(_ create: ListModel.Create, in group: String) -> some View {
        Button { Haptics.shared.play(.soft); write(in: group) } label: {
            HStack(spacing: 12) {
                SignView(name: "plus").frame(width: 28, height: 28)
                Text(create.label).font(.body)
                Spacer(minLength: 0)
            }
            .foregroundStyle(Palette.quiet).contentShape(Rectangle())
        }
        .listRowBackground(Palette.card)
    }

    func entryField(_ create: ListModel.Create, group: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "circle.dashed").font(.title3).foregroundStyle(Palette.quiet).frame(width: 28, height: 28).accessibilityHidden(true)
            TextField(create.label, text: $draft).focused($focus, equals: .entry).submitLabel(.next)
                .accessibilityIdentifier("list-entry")
                .onSubmit { add(to: group) }
        }
        .listRowBackground(Palette.card)
        .onAppear { if !waits { focus = .entry } }
    }

    func write(in group: String) {
        guard entry != group else { focus = .entry; return }
        if !waits { draft = "" }
        waits = false
        withAnimation(.snappy) { entry = group }
    }

    /// Return keeps the field open for the next one; empty, it closes it.
    private func add(to group: String) {
        let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { close(); return }
        Haptics.shared.play(.light)
        send(title, to: group, top: entry == Self.top)
        draft = ""
        waits = false
        stays = true
        focus = .entry
        Task {
            try? await Task.sleep(for: .milliseconds(120))
            if entry != nil { focus = .entry }
            stays = false
        }
    }

    /// Whoever taps elsewhere has not thrown away what was written.
    private func close() {
        guard let group = entry else { return }
        let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        // Another view may stand here by now, without that group.
        let top = group == Self.top || !holds(group)
        draft = ""
        waits = false
        withAnimation(.snappy) { entry = nil }
        if !title.isEmpty { send(title, to: top ? (list?.sections.first { $0.title != nil }?.id ?? "") : group, top: top) }
    }

    private func holds(_ group: String) -> Bool {
        guard let list else { return false }
        return list.sections.contains { $0.id == group } || (list.lanes ?? []).contains { lane in lane.sections.contains { $0.id == group } }
    }

    /// What did not arrive goes back into the field: one may have left the list with the words still in it.
    private func send(_ title: String, to group: String, top: Bool) {
        store.call(ScreenStore.Part.list.rawValue, "add", [title, group, top], seat: seat) { value in
            guard value as? Bool != true else { return }
            if entry == nil {
                waits = true
                entry = top ? Self.top : group
            }
            draft = [title, draft].filter { !$0.isEmpty }.joined(separator: " ")
        }
    }

    // MARK: Undo

    @ViewBuilder private var note: some View {
        if let note = list?.note {
            HStack(spacing: 12) {
                Text(note.text).font(.subheadline.weight(.medium))
                Button(note.button) { store.undo(seat: seat) }
                    .font(.subheadline.weight(.semibold)).frame(minHeight: 44).contentShape(Rectangle())
            }
            .foregroundStyle(.primary).tint(.primary)
            .padding(.leading, 20).padding(.trailing, 16)
            .modifier(FloatLook())
            .padding(.horizontal, 16).padding(.bottom, 12)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
}

/// A card of the board: the row of the list with a little more room.
struct CardRow: View {
    let store: ScreenStore
    let row: RowModel
    @Environment(\.seat) private var seat
    var body: some View {
        HStack(spacing: 4) {
            if row.lead?.check == true {
                CheckButton(title: row.title, on: row.lead?.on == true) { store.act(.list, seat: seat, "check", row.id, $0) }
            }
            Button { store.tap(.list, row, seat: seat) } label: {
                RowLine(row: row, lines: 2, showsLead: row.lead?.check != true).padding(.vertical, 12)
            }
            .buttonStyle(PressStyle())
        }
        .padding(.horizontal, 12)
        .modifier(HoldMenu(store: store, part: .list, row: row))
    }
}

/// Lets a card be carried away, unless the list may only be read.
struct Carried: ViewModifier {
    let id: String?
    func body(content: Content) -> some View {
        if let id { content.draggable(id) } else { content }
    }
}

/// The day of a row: three days close by, no day, or one from the calendar. One tap decides and closes.
private struct DaySheet: View {
    let store: ScreenStore
    let asked: ScreenStore.Dating
    @State private var day: Date
    @Environment(\.dismiss) private var dismiss

    init(store: ScreenStore, asked: ScreenStore.Dating) {
        self.store = store
        self.asked = asked
        _day = State(initialValue: Self.date(asked.action.day) ?? .now)
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    quick("Today", "star", 0)
                    quick("Tomorrow", "sunrise", 1)
                    quick("Next week", "calendar.badge.clock", Self.toMonday)
                    if asked.action.day?.isEmpty == false {
                        Button { choose("") } label: { Label("No date", sign: "xmark.circle") }.tint(.primary)
                    }
                }
                .listRowBackground(Palette.card)
                Section {
                    DatePicker(asked.action.label, selection: Binding(get: { day }, set: { day = $0; choose(Self.text($0)) }), displayedComponents: .date)
                        .datePickerStyle(.graphical).tint(Palette.action)
                }
                .listRowBackground(Palette.card)
            }
            .screenList()
            .navigationTitle(asked.action.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", sign: "xmark") { dismiss() }.tint(.primary) } }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    private func quick(_ label: String, _ symbol: String, _ days: Int) -> some View {
        let to = Calendar.current.date(byAdding: .day, value: days, to: .now) ?? .now
        return Button { choose(Self.text(to)) } label: {
            HStack {
                Label(label, sign: symbol)
                Spacer(minLength: 8)
                Text(to.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).locale(Locale(identifier: "en_US")))).foregroundStyle(Palette.quiet)
            }
            .contentShape(Rectangle())
        }
        .tint(.primary)
    }

    private func choose(_ day: String) {
        Haptics.shared.play(.selection)
        store.act(.list, seat: asked.seat, "action", asked.row.id, asked.action.id, day)
        dismiss()
    }

    /// Days until the next Monday, a week when today is one.
    private static var toMonday: Int {
        let days = (9 - Calendar(identifier: .gregorian).component(.weekday, from: .now)) % 7
        return days == 0 ? 7 : days
    }

    /// A day is a day: the same three numbers here and in the workspace, whatever calendar the iPhone shows.
    private static func text(_ date: Date) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private static func date(_ text: String?) -> Date? {
        let parts = (text ?? "").split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar(identifier: .gregorian).date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }
}
