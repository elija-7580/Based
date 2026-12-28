// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Charts
import CoreImage
import SwiftUI

/// Every area without a screen of its own: agents, settings, connections, Drive, people. The workspace reads what the
/// area holds (apps/web/src/mobile/nativeMirror.ts), and it is drawn here with the elements of iOS. A tap goes back with
/// the id of the element it means.
struct PanelModel: Decodable, Equatable {
    struct Empty: Decodable, Equatable { let title: String; let text: String; let symbol: String?; let button: String?; let press: String?; let other: String?; let pressOther: String? }
    let page: String; let title: String; let detail: String?; let loading: Bool?
    let tabs: FormModel.Tabs?; let search: FormModel.Search?; let tools: [FormModel.Item]?
    let sections: [FormModel.Part]; let empty: Empty?
}

struct PanelScreen: View {
    let store: ScreenStore
    let page: String
    @State private var searches = false
    @FocusState private var focus: String?

    var body: some View {
        List {
            if let panel = store.panels[page] {
                Section {
                    ScreenTitle(title: panel.title, detail: panel.detail) { controls(panel) }
                    if let tabs = panel.tabs { TabLine(tabs: tabs.choices, free: tabs.free == true) { store.act(.panel, "set", tabs.id, $0) }.plainRow(top: 10) }
                    if searches, let search = panel.search { ScreenSearch(store: store, part: .panel, prompt: search.placeholder, field: search.id, value: search.value, starts: search.value.isEmpty).plainRow(top: 4) }
                }
                if panel.loading == true { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden) }
                ForEach(panel.sections) { part in
                    FormSection(store: store, part: .panel, model: part, focus: $focus, leads: page.hasPrefix("settings")) { item in
                        Haptics.shared.play(item.role == "danger" ? .light : .soft)
                        focus = nil
                        store.act(.panel, "press", item.id)
                    }
                }
                if let empty = panel.empty {
                    Section {
                        EmptyScreen(model: EmptyModel(title: empty.title, text: empty.text, symbol: empty.symbol, button: empty.button), symbol: searches ? "magnifyingglass" : "tray", figure: figure,
                                    other: second(empty)) {
                            if let press = empty.press { store.act(.panel, "press", press) }
                        }
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }
        .screenList()
        .environment(\.firm, !store.swipesRows("panel:" + page))
        .scrollDismissesKeyboard(.interactively)
        // A name or an amount turns into a field where it stands: the hand writes on.
        .onChange(of: writes) { _, field in if let field { focus = field } }
        .modifier(KeepsFocus(focus: focus, rows: store.panels[page]?.sections.flatMap(\.items).map(\.id) ?? [], opens: opens) { if $0 == writes { focus = $0 } })
        // A list that comes up filtered says by what.
        .onChange(of: store.panels[page] != nil, initial: true) { if store.panels[page]?.search?.value.isEmpty == false { searches = true } }
        .accessibilityIdentifier("panel-\(page)")
    }

    /// A form opened between the groups, perhaps above what is being read (Astra F129): where it begins.
    private var opens: String? { (store.panels[page]?.sections.first { $0.form == true && !$0.items.isEmpty }?.items).flatMap { ($0.first { $0.focus == true } ?? $0.first)?.id } }
    private var writes: String? { store.panels[page]?.sections.lazy.flatMap(\.items).first { $0.focus == true }?.id }

    private func second(_ empty: PanelModel.Empty) -> (label: String, press: () -> Void)? {
        guard let label = empty.other, let id = empty.pressOther else { return nil }
        return (label: label, press: { store.act(.panel, "press", id) })
    }

    /// Nothing here yet: who stands there says what belongs here.
    private var figure: (name: String, tone: String) {
        switch page {
        case "team": ("run", "peach")
        case "connections": ("plug", "lilac")
        case "projects": ("build", "peach")
        case "customers": ("crew", "sky")
        default: ("safe", "mint")
        }
    }

    /// Search and what changes the view, beside the title as in every list.
    private func controls(_ panel: PanelModel) -> some View {
        HStack(spacing: 0) {
            if let search = panel.search {
                Button {
                    Haptics.shared.play(.soft)
                    searches.toggle()
                    if !searches { if let id = search.id { store.act(.panel, "search", "", id) } else { store.act(.panel, "search", "") } }
                } label: { ControlSymbol(name: searches ? "xmark" : "text.magnifyingglass") }
                    .accessibilityLabel(searches ? "Close search" : search.placeholder).accessibilityIdentifier("panel-search")
            }
            if let tools = panel.tools, !tools.isEmpty {
                Menu { ForEach(tools) { tool($0).disabled($0.disabled == true) } } label: { ControlSymbol(name: "line.3.horizontal.decrease") }
                    .accessibilityLabel("View options").accessibilityIdentifier("panel-options")
            }
        }
        .buttonStyle(.borderless).tint(.primary)
    }

    @ViewBuilder private func tool(_ item: FormModel.Item) -> some View {
        switch item.kind {
        case "toggle": Toggle(item.label, isOn: Binding(get: { item.on == true }, set: { Haptics.shared.play(.selection); store.act(.panel, "set", item.id, $0) }))
        case "menu":
            Menu { MenuItems(items: item.items ?? []) { store.act(.panel, "pick", item.id, $0, $1) } } label: {
                Text(item.label)
                if let value = item.value { Text(value) }
            }
        default:
            Picker(selection: Binding(get: { item.value ?? "" }, set: { Haptics.shared.play(.selection); store.act(.panel, "set", item.id, $0) })) {
                ForEach(item.choices ?? []) { Text($0.label).tag($0.id) }
            } label: {
                Text(item.label)
                Text(item.choices?.first { $0.id == item.value }?.label ?? "")
            }
            .pickerStyle(.menu)
        }
    }
}

/// One group of a screen or a sheet: its name, its fields and rows, and below what there is to say about it.
struct FormSection: View {
    let store: ScreenStore
    var part = ScreenStore.Part.form
    let model: FormModel.Part
    let focus: FocusState<String?>.Binding
    var busy = false
    /// Rows that lead somewhere say so with an arrow, as in Settings.
    var leads = false
    let press: (FormModel.Item) -> Void
    @Environment(\.seat) private var seat
    @Environment(\.inSight) private var inSight

    var body: some View {
        Section {
            ForEach(model.items) { item in
                FormRow(store: store, part: part, item: item, focus: focus, press: press).disabled(item.disabled == true || busy)
                    .environment(\.rowLeads, leads)
                    .listRowBackground(Palette.card)
                    .onAppear { inSight?.ids.insert(item.id) }.onDisappear { inSight?.ids.remove(item.id) }
            }
        } header: {
            if let fold = model.fold { header(fold).disabled(busy) } else { SectionTitle(title: model.title) }
        } footer: {
            if let note = model.note { Text(note).font(.footnote).foregroundStyle(Palette.quiet).padding(.leading, -12) }
        }
    }

    private func header(_ fold: String) -> some View {
        Button { Haptics.shared.play(.selection); store.act(part, seat: seat, "press", fold) } label: {
            HStack(spacing: 6) {
                Text(model.title ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet)
                if let count = model.count { Text(count).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet) }
                Spacer(minLength: 8)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.quiet).rotationEffect(.degrees(model.open == false ? -90 : 0))
            }
            .textCase(nil).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).padding(.leading, -12)
        .animation(.snappy, value: model.open)
        .accessibilityValue(model.open == false ? "Collapsed" : "Expanded")
    }
}

private struct RowLeads: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    var rowLeads: Bool { get { self[RowLeads.self] } set { self[RowLeads.self] = newValue } }
}

/// A row among fields. One that leads somewhere is a button and holds the rest in its menu; one that only says something
/// shows what can be done at its end.
struct FormLine: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    let row: RowModel
    @Environment(\.rowLeads) private var leads
    /// What the words need beside a button to read as sentences (Astra F132).
    @ScaledMetric(relativeTo: .body) private var column = 120
    /// The answer that counts among several rows.
    private var chosen: Bool { item.on == true && item.kind == "row" }

    var body: some View {
        if item.tap == true, leads {
            Button { store.tap(part, row) } label: {
                HStack(spacing: 8) {
                    RowLine(row: row, lines: 3, chosen: chosen)
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).dynamicTypeSize(...DynamicTypeSize.accessibility1).accessibilityHidden(true)
                }
            }
            .tint(.primary).accessibilityAddTraits(chosen ? .isSelected : []).modifier(HoldMenu(store: store, part: part, row: row))
        } else if item.tap == true {
            ListRow(store: store, part: part, row: row, lines: 3, chosen: chosen)
        } else if item.bold == true {
            // It explains what follows and opens nothing: said in full, or nobody reads its end (Astra F140).
            RowLine(row: row, lines: 12, chosen: chosen).fontWeight(.semibold)
        } else {
            // What a connection may read and write stands at the end of its description: never cut short.
            let words = RowLine(row: row, lines: 12, chosen: chosen)
            if let actions = row.actions, let first = actions.first {
                if actions.count == 1 {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { words.frame(minWidth: column, idealWidth: column, maxWidth: .infinity, alignment: .leading); single(first) }
                        VStack(alignment: .leading, spacing: 4) { words; single(first) }
                    }
                } else { HStack(spacing: 8) { words; more(actions) } }
            } else { words }
        }
    }

    private func single(_ action: RowModel.Action) -> some View {
        Button { store.run(action, on: row, in: part) } label: {
            Text(action.label).font(.subheadline.weight(.semibold)).lineLimit(1).fixedSize()
                .foregroundStyle(action.danger == true ? Palette.danger : Color.primary)
                .padding(.horizontal, 14).frame(minHeight: 34).background(Palette.raised, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).accessibilityLabel("\(action.label), \(row.title)")
    }

    func more(_ actions: [RowModel.Action]) -> some View {
        Menu {
            ForEach(actions) { action in
                Button(role: action.danger == true ? .destructive : nil) { store.run(action, on: row, in: part) } label: {
                    if let symbol = action.symbol { Label(action.label, sign: symbol) } else { Text(action.label) }
                }
            }
        } label: {
            Image(sign: "ellipsis").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .padding(.trailing, -12).accessibilityLabel("More for \(row.title)")
    }
}

/// The entries of a menu of Based, in a menu of iOS. An entry without words divides, one with a heading names what follows.
struct MenuItems: View {
    let items: [BarsMenuItem]
    let pick: (Int, String) -> Void
    private struct Group: Identifiable { let id: Int; let title: String; var entries: [Entry] }
    private struct Entry: Identifiable { let id: Int; let label: String; let item: BarsMenuItem }

    private var groups: [Group] {
        var all = [Group(id: -1, title: "", entries: [])]
        for (index, item) in items.enumerated() {
            if let label = item.label { all[all.count - 1].entries.append(Entry(id: index, label: label, item: item)) } else { all.append(Group(id: index, title: item.heading ?? "", entries: [])) }
        }
        return all.filter { !$0.entries.isEmpty }
    }

    var body: some View {
        ForEach(groups) { group in
            Section(group.title) { ForEach(group.entries) { row($0) } }
        }
    }

    @ViewBuilder private func row(_ entry: Entry) -> some View {
        let choose = { Haptics.shared.play(.selection); pick(entry.id, entry.label) }
        if entry.item.checked == true {
            Toggle(isOn: Binding(get: { true }, set: { _ in choose() })) { words(entry) }.disabled(entry.item.disabled == true)
        } else {
            Button(role: entry.item.danger == true ? .destructive : nil, action: choose) { words(entry) }.disabled(entry.item.disabled == true)
        }
    }

    @ViewBuilder private func words(_ entry: Entry) -> some View {
        if let symbol = entry.item.symbol { Label(entry.label, sign: symbol) } else { Text(entry.label) }
        if let detail = entry.item.detail { Text(detail) }
    }
}

/// The parts of an area, as the places at the top: capsules beside each other, only the open one has a ground.
struct TabLine: View {
    let tabs: [ChoiceModel]
    var chosen: String?
    /// None of them may be open, and a second tap on the open one closes it.
    var free = false
    /// On a card within the text of a page nothing slides: in a sliding row there, accessibility finds no place to tap (testTalk, 27.12.2026).
    var wraps = false
    let choose: (String) -> Void
    private var on: String { chosen ?? tabs.first { $0.on == true }?.id ?? (free ? "" : tabs.first?.id ?? "") }
    private static let shut = "-"

    var body: some View {
        // The workspace opens and closes with the same tap, so what is told is always the tab the hand meant.
        Answer(value: on) { choose(free && $0.hasPrefix(Self.shut) ? String($0.dropFirst(Self.shut.count)) : $0) } content: { said in
            // Only what doesn't fit slides.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 2) { capsules(said) }.padding(.horizontal, 4)
                if wraps { Flow(spacing: 2) { capsules(said) }.padding(.horizontal, 4) } else { sliding(said) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tabs")
    }

    private func capsules(_ said: Binding<String>) -> some View {
        ForEach(tabs) { tab in
            Button { said.wrappedValue = free && said.wrappedValue == tab.id ? Self.shut + tab.id : tab.id } label: {
                Text(tab.label).font(.subheadline.weight(.medium)).lineLimit(1).padding(.horizontal, 14).frame(minHeight: 34)
                    .foregroundStyle(said.wrappedValue == tab.id ? Color.primary : Palette.quiet)
                    .background { if said.wrappedValue == tab.id { Capsule().fill(Color(uiColor: Palette.chosenColor)).shadow(color: .black.opacity(0.06), radius: 6, y: 2) } }
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).id(tab.id).accessibilityAddTraits(said.wrappedValue == tab.id ? .isSelected : [])
        }
    }

    private func sliding(_ said: Binding<String>) -> some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                // The row is cut to the round corners of its group. Without room they take a piece of the first capsule.
                HStack(spacing: 2) { capsules(said) }.padding(.horizontal, 4)
            }
            .scrollIndicators(.hidden).scrollClipDisabled()
            .onAppear { reader.scrollTo(on, anchor: .center) }
            .onChange(of: said.wrappedValue) { _, new in withAnimation(.snappy) { reader.scrollTo(new, anchor: .center) } }
        }
    }
}

/// Bars per day or group, read from what the chart of the workspace says about itself.
struct FormChart: View {
    let label: String
    let points: [FormModel.Point]
    /// The first, the middle and the last name. All of them would stand on each other.
    private var names: [String] { (points.count <= 5 ? Array(points.indices) : [0, points.count / 2, points.count - 1]).map { String($0) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(label).font(.subheadline).foregroundStyle(Palette.quiet)
            // Each bar has its own place: two of the same name would stand on each other.
            Chart(Array(points.enumerated()), id: \.offset) { at, point in
                BarMark(x: .value("Day", String(at)), y: .value(label, point.value)).foregroundStyle(Palette.action).cornerRadius(3)
                    .accessibilityLabel(point.label).accessibilityValue(point.value.formatted())
            }
            .chartXAxis { AxisMarks(values: names) { mark in
                AxisValueLabel { if let at = mark.as(String.self).flatMap({ Int($0) }), points.indices.contains(at) { Text(points[at].label).foregroundStyle(Palette.quiet) } }
            } }
            .chartYAxis { AxisMarks(values: .automatic(desiredCount: 3)) { AxisGridLine().foregroundStyle(Palette.raised); AxisValueLabel().foregroundStyle(Palette.quiet) } }
            .frame(height: 160)
        }
        .padding(.vertical, 8)
    }
}

extension View {
    /// A control between the groups of a list, without a card of its own.
    func plainRow(top: CGFloat = 0) -> some View {
        listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: top, leading: 0, bottom: 0, trailing: 0))
    }
}

/// A code for the camera of another device, drawn here from what it says. Black on white in the dark as well: many cameras
/// read nothing else. Its content goes nowhere, and no file is made of it.
struct CodePicture: View {
    let text: String
    let label: String
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white)
            if let image { Image(uiImage: image).interpolation(.none).resizable().scaledToFit().padding(16) }
        }
        .frame(width: 240, height: 240)
        .frame(maxWidth: .infinity).padding(.vertical, 4)
        .onChange(of: text, initial: true) { image = Self.draw(text) }
        .accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityAddTraits(.isImage).accessibilityIdentifier("qr-code")
    }

    private static func draw(_ text: String) -> UIImage? {
        guard !text.isEmpty, let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let made = filter.outputImage, let picture = CIContext().createCGImage(made, from: made.extent) else { return nil }
        return UIImage(cgImage: picture)
    }
}
