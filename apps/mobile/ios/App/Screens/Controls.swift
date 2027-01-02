// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The one line of controls: what is shown on the left, search and what changes the view on the right. No screen has a
/// second one; tabs lie in the same menu as the views.
struct ScreenControls<Extra: View>: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    var name: String?
    /// For the name where it does not fit.
    var short: String?
    /// In place of a name, where the bar has said it already.
    var note: String?
    var tabs: [ChoiceModel] = []
    var tab: String?
    let views: [ChoiceModel]
    let tools: [ChoiceModel]
    var find: String?
    var searches = false
    var search: () -> Void = {}
    @ViewBuilder var extra: Extra
    @Environment(\.dynamicTypeSize) private var type
    /// Very large text gets a line of its own for the name: beside the signs only its first letters would fit (#681).
    private var above: Bool { name != nil && type.isAccessibilitySize }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if above, let name { title(name, 0.5).fixedSize(horizontal: false, vertical: true) }
            signs
        }
        .buttonStyle(.borderless).tint(.primary)
    }

    private func title(_ name: String, _ least: CGFloat = 0.8) -> some View {
        Text(name).font(.title.bold()).lineLimit(1).minimumScaleFactor(least).accessibilityAddTraits(.isHeader).padding(.leading, 4)
    }

    private var signs: some View {
        HStack(spacing: 0) {
            if let name {
                if !above {
                    // "December 2026" beside "Today" and three signs: then "Dec 2026", never "December 2…".
                    ViewThatFits(in: .horizontal) {
                        title(name)
                        if let short { title(short).accessibilityLabel(name).accessibilityIdentifier("name-short") }
                    }
                }
            } else if let note { Text(note).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(1).padding(.leading, 4) }
            else { ShowMenu(store: store, part: part, tabs: tabs, tab: tab, views: views) }
            Spacer(minLength: 8)
            extra
            if name != nil { ShowMenu(store: store, part: part, tabs: tabs, tab: tab, views: views, small: true) }
            if let find {
                Button { Haptics.shared.play(.soft); search() } label: { ControlSymbol(name: searches ? "xmark" : "text.magnifyingglass") }
                    .accessibilityLabel(searches ? "Close search" : find).accessibilityIdentifier("\(part.rawValue)-search")
            }
            if !tools.isEmpty {
                Menu { ForEach(tools) { ToolEntry(store: store, part: part, tool: $0) } } label: { ControlSymbol(name: "line.3.horizontal.decrease", on: tools.contains { $0.on == true }) }
                    .accessibilityLabel("View options").accessibilityValue(tools.contains { $0.on == true } ? "Changed" : "").accessibilityIdentifier("\(part.rawValue)-options")
            }
        }
    }
}

/// What the screen shows: its tabs and its views in one menu. The name on it is the more special one of the two.
struct ShowMenu: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    var tabs: [ChoiceModel] = []
    var tab: String?
    let views: [ChoiceModel]
    /// Only the sign, where a name stands beside it already.
    var small = false
    @Environment(\.seat) private var seat
    @Environment(\.dynamicTypeSize) private var type

    private var view: ChoiceModel? { views.first { $0.on == true } }
    private var open: ChoiceModel? { tabs.first { $0.id == tab } ?? tabs.first }
    private var label: String {
        guard let open, tabs.count > 1 else { return view?.label ?? open?.label ?? "View" }
        return open.id == tabs.first?.id ? view?.label ?? open.label : open.label
    }

    var body: some View {
        if tabs.count > 1 || views.count > 1 {
            Menu {
                if tabs.count > 1 {
                    Picker("Show", selection: Binding(get: { open?.id ?? "" }, set: { Haptics.shared.play(.selection); store.act(part, seat: seat, "tab", $0) })) {
                        ForEach(tabs) { entry($0) }
                    }
                }
                if !views.isEmpty {
                    Picker("View", selection: Binding(get: { view?.id ?? "" }, set: { Haptics.shared.play(.selection); store.act(part, seat: seat, "view", $0) })) {
                        ForEach(views) { entry($0) }
                    }
                }
            } label: {
                if small { ControlSymbol(name: view?.symbol ?? "list.bullet") } else {
                    HStack(spacing: 7) {
                        // Very large text needs the room: the word says it without its sign.
                        if !type.isAccessibilitySize, let symbol = view?.symbol ?? open?.symbol { SignView(name: symbol, size: 18) }
                        // What is shown is read whole, on two lines if it must be.
                        Text(label).lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.leading)
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet).dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    }
                    .modifier(PillLook())
                }
            }
            .accessibilityLabel("View").accessibilityValue(label).accessibilityIdentifier("\(part.rawValue)-view")
        } else if !small, let only = view ?? open {
            Text(only.label).font(.title.bold()).lineLimit(1).padding(.leading, 4).accessibilityAddTraits(.isHeader)
        }
    }

    @ViewBuilder private func entry(_ choice: ChoiceModel) -> some View {
        if let symbol = choice.symbol { Label(choice.label, sign: symbol).tag(choice.id) } else { Text(choice.label).tag(choice.id) }
    }
}

struct PillLook: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.callout.weight(.semibold)).foregroundStyle(.primary)
            .padding(.horizontal, 14).padding(.vertical, 4).frame(minHeight: 36)
            // Round at the ends on one line, a calm corner on two.
            .background(Palette.raised, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .frame(minHeight: 44).contentShape(Rectangle())
    }
}

/// A sign to press. On, it carries a small blue dot instead of turning into another sign.
struct ControlSymbol: View {
    let name: String
    var on = false
    var body: some View {
        SignView(name: name, size: 23).foregroundStyle(.primary)
            .overlay(alignment: .topTrailing) { if on { Circle().fill(Palette.action).frame(width: 8, height: 8).offset(x: 3, y: -2) } }
            .frame(width: 44, height: 44).contentShape(Rectangle())
    }
}

/// A tool in the menu: it acts at once, asks for one of a few answers, or keeps several of them on.
private struct ToolEntry: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let tool: ChoiceModel
    @Environment(\.seat) private var seat

    var body: some View {
        if let choices = tool.choices, tool.many == true {
            Menu {
                ForEach(choices) { choice in
                    Toggle(choice.label, isOn: Binding(get: { choice.on == true }, set: { _ in Haptics.shared.play(.selection); store.act(part, seat: seat, "tool", tool.id, choice.id) }))
                }
            } label: { Label(tool.label, sign: tool.symbol ?? "circle") }
            .menuActionDismissBehavior(.disabled)
        } else if let choices = tool.choices {
            let chosen = choices.first { $0.on == true }
            Picker(selection: Binding(get: { chosen?.id ?? "\u{0}" }, set: { Haptics.shared.play(.selection); store.act(part, seat: seat, "tool", tool.id, $0) })) {
                ForEach(choices) { Text($0.label).tag($0.id) }
            } label: {
                Label(tool.label, sign: tool.symbol ?? "circle")
                Text(chosen?.label ?? "")
            }
            .pickerStyle(.menu)
        } else {
            Button { Haptics.shared.play(.soft); store.act(part, seat: seat, "tool", tool.id) } label: {
                Label(tool.label, sign: tool.symbol ?? "circle")
                if tool.on == true { Text("On") }
            }
        }
    }
}

/// The field that opens under the controls.
struct ScreenSearch: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let prompt: String
    /// Which search field of the workspace this one stands for, where there may be several.
    var field: String?
    /// What the workspace searches for right now. Without it the field begins empty and hears nothing back.
    var value: String?
    /// Takes the keyboard as soon as it stands there.
    var starts = true
    var typed: (String) -> Void = { _ in }
    @Environment(\.seat) private var seat
    @State private var words = ""
    /// What went out and has not come back yet.
    @State private var told: [String] = []
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(sign: "magnifyingglass").foregroundStyle(Palette.quiet)
            TextField(prompt, text: $words).focused($focused).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
                .accessibilityIdentifier("\(part.rawValue)-words")
        }
        .padding(.horizontal, 12).frame(minHeight: 44).background(Palette.raised, in: Capsule())
        .onAppear {
            if words.isEmpty, told.isEmpty, let value { words = value }
            focused = starts
        }
        .onChange(of: value) { _, new in
            guard let new else { return }
            // An answer to a letter of the hand, or news: the list was filtered or cleared elsewhere.
            if let at = told.firstIndex(of: new) { told.removeFirst(at + 1) } else if new != words { told = []; words = new }
        }
        // Answers may come together as one. Whoever has paused has heard them all.
        .task(id: told) {
            guard !told.isEmpty else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled, value == words { told = [] }
        }
        .onChange(of: words) {
            if let value {
                guard words != told.last ?? value else { return }
                told.append(words)
            }
            typed(words)
            if let field { store.act(part, seat: seat, "search", words, field) } else { store.act(part, seat: seat, "search", words) }
        }
    }
}
