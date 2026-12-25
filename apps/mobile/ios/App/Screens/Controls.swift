// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The line under a title: the view on the left, search and what changes the view on the right. The same everywhere.
struct ScreenControls<Extra: View>: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let views: [ChoiceModel]
    let tools: [ChoiceModel]
    let find: String
    @Binding var searches: Bool
    @ViewBuilder var extra: Extra

    private var current: ChoiceModel? { views.first { $0.on == true } }

    var body: some View {
        HStack(spacing: 4) {
            Menu {
                Picker("View", selection: Binding(get: { current?.id ?? "" }, set: { Haptics.shared.play(.selection); store.act(part, "view", $0) })) {
                    ForEach(views) { Label($0.label, systemImage: $0.symbol ?? "list.bullet").tag($0.id) }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: current?.symbol ?? "list.bullet")
                    Text(current?.label ?? "View").lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet)
                }
                .modifier(PillLook())
            }
            .accessibilityLabel("View").accessibilityValue(current?.label ?? "").accessibilityIdentifier("\(part.rawValue)-view")
            extra
            Spacer(minLength: 8)
            Button {
                Haptics.shared.play(.soft)
                searches.toggle()
                if !searches { store.act(part, "search", "") }
            } label: { ControlSymbol(name: searches ? "xmark" : "magnifyingglass") }
                .accessibilityLabel(searches ? "Close search" : find).accessibilityIdentifier("\(part.rawValue)-search")
            if !tools.isEmpty {
                Menu { ForEach(tools) { ToolEntry(store: store, part: part, tool: $0) } } label: {
                    ControlSymbol(name: tools.contains { $0.on == true } ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                }
                .accessibilityLabel("View options").accessibilityIdentifier("\(part.rawValue)-options")
            }
        }
        .buttonStyle(.borderless).tint(.primary)
    }
}

struct PillLook: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.subheadline.weight(.medium)).foregroundStyle(.primary)
            .padding(.horizontal, 14).frame(minHeight: 36).background(Palette.raised, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
    }
}

struct ControlSymbol: View {
    let name: String
    var body: some View {
        Image(systemName: name).font(.title3).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
            .contentTransition(.symbolEffect(.replace))
    }
}

/// A tool in the menu: it acts at once, asks for one of a few answers, or keeps several of them on.
private struct ToolEntry: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let tool: ChoiceModel

    var body: some View {
        if let choices = tool.choices, tool.many == true {
            Menu {
                ForEach(choices) { choice in
                    Toggle(choice.label, isOn: Binding(get: { choice.on == true }, set: { _ in Haptics.shared.play(.selection); store.act(part, "tool", tool.id, choice.id) }))
                }
            } label: { Label(tool.label, systemImage: tool.symbol ?? "circle") }
            .menuActionDismissBehavior(.disabled)
        } else if let choices = tool.choices {
            let chosen = choices.first { $0.on == true }
            Picker(selection: Binding(get: { chosen?.id ?? "\u{0}" }, set: { Haptics.shared.play(.selection); store.act(part, "tool", tool.id, $0) })) {
                ForEach(choices) { Text($0.label).tag($0.id) }
            } label: {
                Label(tool.label, systemImage: tool.symbol ?? "circle")
                Text(chosen?.label ?? "")
            }
            .pickerStyle(.menu)
        } else {
            Button { Haptics.shared.play(.soft); store.act(part, "tool", tool.id) } label: {
                Label(tool.label, systemImage: tool.symbol ?? "circle")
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
    /// Takes the keyboard as soon as it stands there.
    var starts = true
    @State private var words = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Palette.quiet)
            TextField(prompt, text: $words).focused($focused).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
                .accessibilityIdentifier("\(part.rawValue)-words")
        }
        .padding(.horizontal, 12).frame(minHeight: 44).background(Palette.raised, in: Capsule())
        .onAppear { focused = starts }
        .onChange(of: words) { store.act(part, "search", words) }
    }
}
