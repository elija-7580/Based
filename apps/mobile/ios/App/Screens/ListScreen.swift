// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The list of a database, tasks among them: tick off, swipe, hold, drag, write the next one.
/// Each list has its own screen, so it stays where it was when a page above it goes away.
struct ListScreen: View {
    let store: ScreenStore
    let page: String

    @State private var words = ""
    @State private var searches = false
    /// The group the field for a new row stands in. Nil while there is none.
    @State private var entry: String?
    @State private var draft = ""
    /// Return takes the focus for a moment. That is no farewell.
    @State private var stays = false
    @FocusState private var focus: Field?
    private enum Field { case entry, search }

    private var list: ListModel? { store.lists[page] }

    var body: some View {
        content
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
    }

    @ViewBuilder private var content: some View {
        if let list {
            switch list.layout {
            case .board: board(list)
            case .gallery: gallery(list)
            case .timeline: timeline(list)
            case .calendar, nil: rows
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
        }
    }

    private var listing: some View {
        List {
            if let list {
                Section {
                    ScreenTitle(title: list.title, detail: list.detail, icon: list.icon) { scope(list) }
                    if let tabs = list.tabs { tabPicker(tabs, list.tab) }
                    if !list.views.isEmpty { controls(list) }
                    if searches { searchField }
                }
                if let notes = list.notes, !notes.isEmpty {
                    Section { ForEach(notes) { note in NoteCard(note: note) { store.act(.list, "button", note.id, $0.id) }.listRowBackground(Palette.card) } }
                }
                if let month = list.month {
                    Section {
                        MonthView(model: month) { store.act(.list, "day", $0) } turn: { store.act(.list, "month", $0) }
                            .listRowBackground(Palette.card).listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 8, trailing: 8))
                    }
                }
                if entry == Self.top, let create = list.create { Section { entryField(create, group: list.sections.first { $0.title != nil }?.id ?? "") } }
                if let empty = list.empty, entry == nil { Section { EmptyScreen(model: empty, symbol: searches ? "magnifyingglass" : "checkmark.circle") { closeSearch(); store.act(.list, "clear") } } }
                ForEach(list.sections) { section(list, $0) }
                if list.more == true {
                    ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .id("more-\(list.sections.reduce(0) { $0 + $1.rows.count })")
                        .onAppear { store.act(.list, "more") }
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

    @ViewBuilder private func scope(_ list: ListModel) -> some View {
        if let scopes = list.scopes, let first = scopes.first {
            let chosen = list.scope ?? first.id, name = list.scopeLabel ?? "Project", symbol = list.scopeSymbol ?? "folder"
            Menu {
                Picker(name, selection: Binding(get: { chosen }, set: { Haptics.shared.play(.selection); store.act(.list, "scope", $0) })) {
                    ForEach(scopes) { Text($0.label).tag($0.id) }
                }
            } label: {
                Image(systemName: chosen == first.id ? symbol : symbol + ".fill")
                    .font(.title3).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.borderless).tint(.primary)
            .accessibilityLabel(name).accessibilityValue(scopes.first { $0.id == chosen }?.label ?? "")
        }
    }

    private func tabPicker(_ tabs: [ChoiceModel], _ tab: String?) -> some View {
        Picker("Show", selection: Binding(get: { tab ?? tabs[0].id }, set: { Haptics.shared.play(.selection); store.act(.list, "tab", $0) })) {
            ForEach(tabs) { Text($0.label).tag($0.id) }
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 10, leading: 0, bottom: 0, trailing: 0))
    }

    /// The view on the left, what changes it on the right.
    private func controls(_ list: ListModel) -> some View {
        let current = list.views.first { $0.on == true }
        let active = list.tools.contains { $0.on == true }
        return HStack(spacing: 4) {
            Menu {
                Picker("View", selection: Binding(get: { current?.id ?? "" }, set: { Haptics.shared.play(.selection); store.act(.list, "view", $0) })) {
                    ForEach(list.views) { Label($0.label, systemImage: $0.symbol ?? "list.bullet").tag($0.id) }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: current?.symbol ?? "list.bullet")
                    Text(current?.label ?? "View").lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet)
                }
                .font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                .padding(.horizontal, 14).frame(minHeight: 36)
                .background(Palette.raised, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("View").accessibilityValue(current?.label ?? "").accessibilityIdentifier("list-view")
            Spacer(minLength: 8)
            Button {
                if searches { closeSearch(); store.act(.list, "search", "") } else { searches = true; focus = .search }
            } label: { symbol(searches ? "xmark" : "magnifyingglass") }
                .accessibilityLabel(searches ? "Close search" : "Search this list")
            Menu {
                ForEach(list.tools) { tool in
                    if let choices = tool.choices { pick(tool, from: choices) } else { Button { Haptics.shared.play(.soft); store.act(.list, "tool", tool.id) } label: {
                        Label(tool.label, systemImage: tool.symbol ?? "circle")
                        if tool.on == true { Text("On") }
                    } }
                }
            } label: { symbol(active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle") }
                .accessibilityLabel("View options").accessibilityIdentifier("list-options")
        }
        .buttonStyle(.borderless).tint(.primary)
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 0, trailing: 0))
    }

    /// A tool with a few answers asks for them right in the menu.
    private func pick(_ tool: ChoiceModel, from choices: [ChoiceModel]) -> some View {
        let chosen = choices.first { $0.on == true }
        return Picker(selection: Binding(get: { chosen?.id ?? "" }, set: { Haptics.shared.play(.selection); store.act(.list, "tool", tool.id, $0) })) {
            ForEach(choices) { Text($0.label).tag($0.id) }
        } label: {
            Label(tool.label, systemImage: tool.symbol ?? "circle")
            Text(chosen?.label ?? "")
        }
        .pickerStyle(.menu)
    }

    private func closeSearch() { words = ""; searches = false; if focus == .search { focus = nil } }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name).font(.title3).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
            .contentTransition(.symbolEffect(.replace))
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Palette.quiet)
            TextField("Search this list", text: $words).focused($focus, equals: .search)
                .submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
        }
        .padding(.horizontal, 12).frame(minHeight: 44).background(Palette.raised, in: Capsule())
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 0, trailing: 0))
        .onChange(of: words) { store.act(.list, "search", words) }
    }

    // MARK: Rows

    @ViewBuilder private func section(_ list: ListModel, _ section: SectionModel) -> some View {
        let rows = store.rows(section.rows)
        if section.title != nil || !rows.isEmpty {
            Section {
                ForEach(rows) { ListRow(store: store, part: .list, row: $0, letter: page == "mail") }
                    .onMove(perform: list.sortable == true ? { move(rows, from: $0, to: $1, in: section.id) } : nil)
                if let create = list.create, section.open != false {
                    if entry == section.id { entryField(create, group: section.id) } else { newButton(create, in: section.id).id(list.month != nil && section.id == list.sections.first?.id ? Self.dayEnd : "new-" + section.id) }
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
                Button("Today") { Haptics.shared.play(.selection); store.act(.list, "day", month.today) }
                    .font(.subheadline.weight(.medium)).foregroundStyle(Palette.action).frame(minHeight: 44).contentShape(Rectangle())
                    .buttonStyle(.plain).accessibilityIdentifier("list-today")
            }
        }
        .textCase(nil).frame(minHeight: 44).padding(.leading, -12)
    }

    private func header(_ title: String, _ section: SectionModel) -> some View {
        Button {
            Haptics.shared.play(.selection)
            store.act(.list, "toggle", section.id)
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
        store.act(.list, "move", rows[at].id, next.id, before == nil ? "after" : "before", group)
    }

    // MARK: Board

    /// Title and controls where they are no rows of a list of iOS.
    private func top(_ list: ListModel) -> some View {
        VStack(spacing: 0) {
            ScreenTitle(title: list.title, detail: list.detail, icon: list.icon) { scope(list) }.padding(.horizontal, 4)
            if let tabs = list.tabs { tabPicker(tabs, list.tab).padding(.top, 10) }
            controls(list).padding(.top, 4)
            if searches { searchField.padding(.top, 4) }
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
                        Image(systemName: "plus").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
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
                        Color.clear.frame(height: 1).id("more-\(section.rows.count)").onAppear { store.act(.list, "more") }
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
                        .id("more-\(list.sections.reduce(0) { $0 + $1.rows.count })").onAppear { store.act(.list, "more") }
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

    private static let card = RoundedRectangle(cornerRadius: 14, style: .continuous)
    private static let panel = RoundedRectangle(cornerRadius: 20, style: .continuous)

    private func card(_ list: ListModel, _ row: RowModel, in section: SectionModel) -> some View {
        CardRow(store: store, row: row)
            .background(Palette.card, in: Self.card)
            .contentShape(.dragPreview, Self.card).contentShape(.contextMenuPreview, Self.card)
            .modifier(Carried(id: list.create == nil ? nil : row.id))
            .dropDestination(for: String.self) { ids, _ in drop(ids, before: row.id, in: section) }
    }

    private func drop(_ ids: [String], before: String?, in section: SectionModel) -> Bool {
        // Text dragged in from another app is no row of this list.
        guard let id = ids.first, id != before, list?.sections.contains(where: { $0.rows.contains { $0.id == id } }) == true else { return false }
        Haptics.shared.play(.medium)
        let last = section.rows.last { $0.id != id }?.id
        store.act(.list, "move", id, before ?? last ?? "", before == nil ? "after" : "before", section.id)
        return true
    }

    // MARK: A new row

    private static let top = "\u{0}"
    /// The last row of the chosen day in a calendar.
    private static let dayEnd = "day-end"

    private func newButton(_ create: ListModel.Create, in group: String) -> some View {
        Button { Haptics.shared.play(.soft); write(in: group) } label: {
            HStack(spacing: 12) {
                Image(systemName: "plus").font(.body.weight(.medium)).frame(width: 28, height: 28)
                Text(create.label).font(.body)
                Spacer(minLength: 0)
            }
            .foregroundStyle(Palette.quiet).contentShape(Rectangle())
        }
        .listRowBackground(Palette.card)
    }

    private func entryField(_ create: ListModel.Create, group: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "circle.dashed").font(.title3).foregroundStyle(Palette.quiet).frame(width: 28, height: 28).accessibilityHidden(true)
            TextField(create.label, text: $draft).focused($focus, equals: .entry).submitLabel(.next)
                .accessibilityIdentifier("list-entry")
                .onSubmit { add(to: group) }
        }
        .listRowBackground(Palette.card)
        .onAppear { focus = .entry }
    }

    private func write(in group: String) {
        guard entry != group else { focus = .entry; return }
        draft = ""
        withAnimation(.snappy) { entry = group }
    }

    /// Return keeps the field open for the next one; empty, it closes it.
    private func add(to group: String) {
        let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { close(); return }
        Haptics.shared.play(.light)
        store.act(.list, "add", title, group, entry == Self.top)
        draft = ""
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
        if !title.isEmpty { store.act(.list, "add", title, group == Self.top ? (list?.sections.first { $0.title != nil }?.id ?? "") : group, group == Self.top) }
        draft = ""
        withAnimation(.snappy) { entry = nil }
    }

    // MARK: Undo

    @ViewBuilder private var note: some View {
        if let note = list?.note {
            HStack(spacing: 12) {
                Text(note.text).font(.subheadline.weight(.medium))
                Spacer(minLength: 8)
                Button(note.button) { store.undo() }
                    .font(.subheadline.weight(.semibold)).frame(minHeight: 44).contentShape(Rectangle())
            }
            .foregroundStyle(Color(uiColor: .systemBackground)).tint(Color(uiColor: .systemBackground))
            .padding(.leading, 20).padding(.trailing, 16)
            .background(Color.primary, in: Capsule())
            .padding(.horizontal, 16).padding(.bottom, 12)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
}

/// A card of the board: the row of the list with a little more room.
private struct CardRow: View {
    let store: ScreenStore
    let row: RowModel
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            if row.lead?.check == true {
                CheckButton(title: row.title, on: row.lead?.on == true) { store.act(.list, "check", row.id, $0) }
            }
            Button { store.tap(.list, row) } label: {
                RowLine(row: row, lines: 2, showsLead: row.lead?.check != true).padding(.vertical, 12)
            }
            .buttonStyle(PressStyle())
        }
        .padding(.horizontal, 12)
        .modifier(HoldMenu(store: store, part: .list, row: row))
    }
}

/// Lets a card be carried away, unless the list may only be read.
private struct Carried: ViewModifier {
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
                        Button { choose("") } label: { Label("No date", systemImage: "xmark.circle") }.tint(.primary)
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
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() }.tint(.primary) } }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }

    private func quick(_ label: String, _ symbol: String, _ days: Int) -> some View {
        let to = Calendar.current.date(byAdding: .day, value: days, to: .now) ?? .now
        return Button { choose(Self.text(to)) } label: {
            HStack {
                Label(label, systemImage: symbol)
                Spacer(minLength: 8)
                Text(to.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).locale(Locale(identifier: "en_US")))).foregroundStyle(Palette.quiet)
            }
            .contentShape(Rectangle())
        }
        .tint(.primary)
    }

    private func choose(_ day: String) {
        Haptics.shared.play(.selection)
        store.act(.list, "action", asked.row.id, asked.action.id, day)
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
