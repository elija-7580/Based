// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Something written for a new row that has not arrived: where it was to go, in which view of the list, and when.
struct UnsentRow: Codable, Equatable { let title: String; let place: String; let seat: String?; let at: Date }

/// The list of a database, tasks among them: tick off, swipe (not at the start of a place), hold, drag, write the next one.
/// Each list has its own screen, so it stays where it was when a page above it goes away.
struct ListScreen: View {
    let store: ScreenStore
    let page: String

    @State private var words = ""
    @State var searches = false
    /// The group the field for a new row stands in. Nil while there is none.
    @State var entry: String?
    @State private var draft = ""
    /// The view of the list the field was opened in. By the time it closes, another one may stand here.
    @State private var opened: String?
    /// What stands in the field came back, because the workspace did not take it. It waits without calling the keyboard,
    /// and in the store until it is on its way again.
    @State private var returned: UnsentRow?
    /// The last title that was refused while the next one was being written.
    @State private var refused: String?
    /// Calls the keyboard back to the field that is open already.
    @State private var calls = 0
    /// Counts what Return has sent off from the field at the top.
    @State private var added = 0
    @FocusState private var focus: Field?
    private enum Field { case search }

    private var list: ListModel? { store.lists[page] }
    var seat: String? { list?.seat }
    private var root: Bool { store.roots.contains("list:" + page) }
    private var count: Int { list?.sections.reduce(0) { $0 + $1.rows.count } ?? 0 }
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
            .onChange(of: seat) { moved() }
            // Its group was folded or is gone, or the list was locked: the field goes, the words don't.
            .onChange(of: stands) { _, now in if !now { close() } }
            .onChange(of: list?.create != nil) { offer() }
            .onAppear { offer() }
            // Coming back, the workspace shows everything again: the field must not claim otherwise.
            .onChange(of: list?.searching) { _, new in if new != true, focus != .search { closeSearch() } }
            // A field nobody has written in yet doesn't wait behind a form for the next view.
            .onChange(of: list.map(findable) == true) { _, now in if !now, list != nil, words.isEmpty { closeSearch() } }
            // Last, so that the bar below and the sheet have it too.
            .environment(\.seat, list?.seat)
            .environment(\.firm, !store.swipesRows("list:" + page))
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
            listing.modifier(EntryInSight(entry: entry, calls: calls, added: added, rows: count, reader: reader)).onChange(of: list?.month?.day) { old, day in
                guard old != nil, day != nil, let list, let shown = list.sections.first else { return }
                // Without "New" (locked, or its field is open here or at the top) the last row ends the day.
                let end = list.create != nil && entry != shown.id && entry != Self.top ? Self.dayEnd : shown.rows.last?.id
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
                if entry == Self.top, let create = list.create { Section { entryField(create, at: Self.top).id(Self.top) } }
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
            if searches, findable(list) { searchField.plainRow(top: 4) }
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

    /// Forms and dashboards have no rows of their own to look through.
    private func findable(_ list: ListModel) -> Bool { !list.views.isEmpty && list.form == nil && list.dashboard == nil }

    private func controls(_ list: ListModel) -> some View {
        let nameless = list.views.isEmpty && (list.tabs?.count ?? 0) < 2
        return ScreenControls(store: store, part: .list, note: root && nameless ? list.detail ?? "" : nil, tabs: list.tabs ?? [], tab: list.tab, views: list.views, tools: list.tools,
                              find: findable(list) ? "Search this list" : nil, searches: searches) {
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
                    if let picks = list.picks { PickRow(store: store, row: row, on: picks.ids.contains(row.id), letter: page == "mail") } else { ListRow(store: store, part: .list, row: row, lines: 2, letter: page == "mail") }
                }
                    .onMove(perform: list.sortable == true ? { move(rows, from: $0, to: $1, in: section.id) } : nil)
                if let create = list.create, section.open != false {
                    if entry == section.id { entryField(create, at: section.id) } else if entry != Self.top { newButton(create, in: section.id).id(list.month != nil && section.id == list.sections.first?.id ? Self.dayEnd : "new-" + section.id) }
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
            Text(section.title ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet)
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
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet)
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
        store.act(.list, seat: seat, "move", rows[at].id, next.id, before == nil ? "after" : "before", group, group)
    }

    // MARK: Board

    /// Title and controls where they are no rows of a list of iOS.
    func top(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            if !root { ScreenTitle(title: list.title, detail: list.detail, icon: list.icon).padding(.horizontal, 4) }
            if hasControls(list) { controls(list) }
            if searches, findable(list) { searchField.padding(.top, 4) }
            ForEach(list.notes ?? []) { reason(list, $0).padding(12).background(Palette.card, in: Self.card).padding(.top, 8) }
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    /// Columns side by side, the next one looks in from the edge. A card held can be carried to another column.
    private func board(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            top(list)
            // Above the columns: in one of them it could be out of sight, and then no keyboard comes.
            if entry == Self.top, let create = list.create {
                entryField(create, at: Self.top).padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            // Empty columns are places to write and to put down. Only a search that found nothing says so instead.
            if let empty = list.empty, entry == nil, list.searching == true || list.sections.isEmpty {
                EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "rectangle.split.3x1").frame(maxHeight: .infinity)
            } else {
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
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    private func column(_ list: ListModel, _ section: SectionModel) -> some View {
        VStack(alignment: .leading, spacing: 0) {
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
            // Not among the cards: the column may have been pushed up.
            if let create = list.create, entry == section.id {
                entryField(create, at: section.id).padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 8).padding(.bottom, 8)
            }
            ScrollView {
                LazyVStack(spacing: 8) {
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
        ScrollViewReader { reader in cards(list).modifier(EntryInSight(entry: entry, calls: calls, added: added, rows: count, reader: reader)) }
    }

    private func cards(_ list: ListModel) -> some View {
        let wide = list.cards == "large"
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                top(list)
                if entry == Self.top, let create = list.create {
                    entryField(create, at: Self.top).padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12).id(Self.top)
                }
                if let empty = list.empty, entry == nil { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "square.grid.2x2").padding(.top, 48) }
                ForEach(list.sections) { section in
                    if let title = section.title { header(title, section).padding(.leading, 32).padding(.trailing, 20) }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: wide ? 1 : 2), spacing: 12) {
                        ForEach(store.rows(section.rows)) { row in
                            GalleryCard(store: store, row: row, size: list.cards ?? "medium")
                                .background(Palette.card).clipShape(Self.card)
                                .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
                                .modifier(Carried(id: list.create == nil ? nil : row.id + Self.origin + section.id))
                                .modifier(DropRow(last: row.id == section.rows.last?.id, across: !wide) { ids, after in drop(ids, before: after ? nil : row.id, in: section) })
                        }
                    }
                    // A group without cards is a place to put one down as well.
                    .frame(minHeight: section.title != nil && section.open != false ? 44 : 0).contentShape(Rectangle())
                    .dropDestination(for: String.self) { ids, _ in drop(ids, before: nil, in: section) }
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
                entryField(create, at: Self.top).padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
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
                entryField(create, at: Self.top).padding(12).background(Palette.card, in: Self.card).padding(.horizontal, 16).padding(.bottom, 12)
            }
            if let empty = list.empty, entry == nil, list.searching == true, map.pins.isEmpty, map.none.count == 0 {
                EmptyScreen(model: empty, symbol: "magnifyingglass").frame(maxHeight: .infinity)
            } else {
                PlaceMap(store: store, model: map).id(list.seat).clipShape(Self.panel).padding(.horizontal, 8).padding(.bottom, 8)
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .buttonStyle(.borderless)
    }

    private func card(_ list: ListModel, _ row: RowModel, in section: SectionModel) -> some View {
        CardRow(store: store, row: row)
            .background(Palette.card, in: Self.card)
            .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
            .modifier(Carried(id: list.create == nil ? nil : row.id + Self.origin + section.id))
            .dropDestination(for: String.self) { ids, _ in drop(ids, before: row.id, in: section) }
    }

    /// Between a row and the group it comes from. A row with two options stands in two groups, so its id alone would not do.
    static let origin = "\u{1E}"

    func drop(_ ids: [String], before: String?, in section: SectionModel) -> Bool {
        // Text dragged in from another app is no row of this list, several rows would arrive as one, and meanwhile the list
        // may have been locked.
        guard ids.count == 1, list?.create != nil, let parts = ids.first?.components(separatedBy: Self.origin), parts.count == 2 else { return false }
        let id = parts[0], from = parts[1]
        guard id != before, list?.sections.contains(where: { $0.id == from && $0.rows.contains { $0.id == id } }) == true else { return false }
        Haptics.shared.play(.medium)
        let last = section.rows.last { $0.id != id }?.id
        store.act(.list, seat: seat, "move", id, before ?? last ?? "", before == nil ? "after" : "before", section.id, from)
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

    /// `field` is the group the field stands in, or `top` above all of them. Not where its row goes: that depends on the list.
    func entryField(_ create: ListModel.Create, at field: String) -> some View {
        // Another group may have the field by the time this one has lost the keyboard.
        let words = Binding<String>(get: { entry == field ? draft : "" }, set: { if entry == field { draft = $0; remember() } })
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 12) {
                Image(systemName: "circle.dashed").font(.title3).foregroundStyle(Palette.quiet).frame(width: 28, height: 28).accessibilityHidden(true)
                EntryField(hint: create.label, text: words, id: "list-entry", opens: returned == nil, calls: calls, entered: { if entry == field { add($0) } }, left: { if entry == field { close() } })
            }
            if entry == field, let refused {
                Text("“\(refused)” wasn’t added. It comes back here when you’re done.").font(.footnote).foregroundStyle(Palette.danger)
                    .padding(.leading, 40).accessibilityIdentifier("list-refused")
            }
        }
        .listRowBackground(Palette.card)
    }

    func write(in group: String) {
        guard entry != group else { calls += 1; return }
        // What stands in the other group still belongs there.
        let back = returned, note = take()
        opened = seat
        refused = nil
        withAnimation(.snappy) { entry = group }
        // One that came back untouched waits on: nobody has asked for a second try.
        if let note { if note == back { park(note) } else { hand(note) } }
    }

    /// Return keeps the field open for the next one; empty, it closes it.
    private func add(_ words: String) {
        guard let note = take(words) else { close(); return }
        Haptics.shared.play(.light)
        if entry == Self.top { added += 1 }
        hand(note)
    }

    /// Whoever taps elsewhere has not thrown away what was written.
    private func close() {
        guard entry != nil else { return }
        refused = nil
        let back = returned, note = take()
        withAnimation(.snappy) { entry = nil }
        // As in `write(in:)`: untouched, it waits on.
        if let note { if note == back { park(note) } else { hand(note) } }
        offer()
    }

    /// Another view of the list stands here now. What was written for the one before must not land in this one by itself.
    private func moved() {
        guard let group = entry, opened != seat else { return }
        let note = take()
        if note == nil, group == Self.top || shows(group) { opened = seat; return }
        withAnimation(.snappy) { entry = nil }
        if let note { park(note) } else { offer() }
    }

    /// Empties the field. `words` is what Return has taken out of it already.
    private func take(_ words: String? = nil) -> UnsentRow? {
        let title = (words ?? draft).trimmingCharacters(in: .whitespacesAndNewlines), held = returned
        draft = ""
        returned = nil
        if let held { unsent.removeAll { $0 == held } } else { remember() }
        guard let entry, !title.isEmpty else { return nil }
        // Untouched it still belongs where it was written, even if the field had to stand somewhere else.
        if words == nil, let held, held.title == title { return held }
        return UnsentRow(title: title, place: entry, seat: opened, at: held?.at ?? .now)
    }

    /// On its way to the group it was written in, never to another one. What does not arrive waits for a second try.
    private func hand(_ note: UnsentRow) {
        let top = note.place == Self.top
        guard note.seat == seat, top || holds(note.place) else { park(note); return }
        let group = top ? (list?.sections.first { $0.title != nil }?.id ?? "") : note.place
        store.call(ScreenStore.Part.list.rawValue, "add", [note.title, group, top], seat: note.seat) { value in
            guard value as? Bool != true else { return }
            Haptics.shared.play(.error)
            // The field is taken: said beneath it, until the title can come back.
            if entry != nil { refused = note.title }
            park(note)
        }
    }

    private var unsent: [UnsentRow] {
        get { store.unsent[page] ?? [] }
        nonmutating set { store.unsent[page] = newValue; remember() }
    }

    /// The app may end while a title stands in the field. Then it comes back with those that wait.
    private func remember() {
        let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        var rows = unsent
        if let entry, !title.isEmpty {
            rows.removeAll { $0 == returned }
            rows.append(UnsentRow(title: title, place: entry, seat: opened, at: returned?.at ?? .now))
        }
        BegunTexts.keep(BegunTexts(rows: rows), of: "list:" + page)
    }

    /// Each one waits for itself, in the order they were written: two titles never become one.
    private func park(_ note: UnsentRow) {
        unsent = (unsent + [note]).sorted { $0.at < $1.at }
        offer()
    }

    /// The first one that waits goes back into the field: in its group, or above the list if that is gone.
    private func offer() {
        if store.unsent[page] == nil, BegunTexts.room != nil { store.unsent[page] = BegunTexts.of("list:" + page).rows }
        guard entry == nil, list?.create != nil, let note = unsent.first else { return }
        draft = note.title
        returned = note
        opened = seat
        withAnimation(.snappy) { entry = note.seat == seat && shows(note.place) ? note.place : Self.top }
    }

    /// The open field has its place on the screen.
    private var stands: Bool { entry.map { list?.create != nil && ($0 == Self.top || shows($0)) } ?? true }

    private func holds(_ group: String) -> Bool {
        guard let list else { return false }
        return list.sections.contains { $0.id == group } || (list.lanes ?? []).contains { lane in lane.sections.contains { $0.id == group } }
    }

    /// Its group is there and unfolded. The columns of a board don't fold.
    private func shows(_ group: String) -> Bool {
        guard let list else { return false }
        return list.sections.contains { $0.id == group && (list.layout == .board || $0.open != false && ($0.title != nil || !$0.rows.isEmpty)) } || (list.lanes ?? []).contains { lane in lane.open && lane.sections.contains { $0.id == group } }
    }

    // MARK: Undo

    @ViewBuilder private var note: some View {
        if let note = list?.note {
            HStack(spacing: 12) {
                Text(note.text).font(.subheadline.weight(.medium))
                Button(note.button) { store.undo(note.id, seat: seat) }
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

/// Takes what is put down on a row: it goes before that row. On the far half of the last one it goes behind it, there is no
/// other place for the end of a group.
struct DropRow: ViewModifier {
    let last: Bool
    /// Rows beside each other: the far half is the right one.
    var across = false
    let drop: ([String], Bool) -> Bool
    @State private var size = CGSize.zero

    func body(content: Content) -> some View {
        content
            .background {
                GeometryReader { room in
                    Color.clear.onAppear { size = room.size }.onChange(of: room.size) { _, now in size = now }
                }
            }
            .dropDestination(for: String.self) { ids, at in
                drop(ids, last && size != .zero && (across ? at.x > size.width / 2 : at.y > size.height / 2))
            }
    }
}

/// Brings the field at the top of a list into sight when it is called for further down. Out of sight iOS doesn't even make it.
/// The row that Return has made can push it away too, and with it the keyboard for the next one.
private struct EntryInSight: ViewModifier {
    let entry: String?
    let calls: Int
    let added: Int
    let rows: Int
    let reader: ScrollViewProxy
    /// A row is on its way. Those that load while someone scrolls don't call the list back.
    @State private var waits = false

    func body(content: Content) -> some View {
        content
            .onChange(of: entry) { _, now in if now == ListScreen.top { show() } }
            .onChange(of: calls) { if entry == ListScreen.top { show() } }
            .onChange(of: added) { waits = true }
            .onChange(of: rows) {
                if waits, entry == ListScreen.top { show() }
                waits = false
            }
    }

    private func show() { DispatchQueue.main.async { withAnimation(.snappy) { reader.scrollTo(ListScreen.top) } } }
}

/// The day of a row: three days close by, no day, or one from the calendar. One tap decides and closes.
private struct DaySheet: View {
    let store: ScreenStore
    let asked: ScreenStore.Dating
    @State private var day: Date
    /// Moves on at midnight, for the days beside the names.
    @State private var now = Date.now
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
                    quick("Today", "star") { _ in 0 }
                    quick("Tomorrow", "sunrise") { _ in 1 }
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
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)) { _ in DispatchQueue.main.async { now = .now } }
    }

    /// `days` from today. A sheet may stay open past midnight, so what counts is the day of the tap.
    private func quick(_ label: String, _ symbol: String, _ days: @escaping (Date) -> Int) -> some View {
        let day = { (from: Date) in Calendar.current.date(byAdding: .day, value: days(from), to: from) ?? from }, to = day(now)
        return Button { choose(Self.text(day(.now))) } label: {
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
    private static func toMonday(_ from: Date) -> Int {
        let days = (9 - Calendar(identifier: .gregorian).component(.weekday, from: from)) % 7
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
