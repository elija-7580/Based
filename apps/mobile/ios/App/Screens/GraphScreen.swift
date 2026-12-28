// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// All pages and how they are linked. The surface moves under the finger (GraphField), a card at the bottom says what was
/// tapped, search and filters stand in the one line at the top.
struct GraphScreen: View {
    let store: ScreenStore
    @State private var searches = false
    /// The found pages hide the graph only while one is writing.
    @State private var lists = true
    @State private var fitted = 0
    @State private var card: CGFloat = 0
    /// Where the keyboard begins on the screen.
    @State private var keys = CGFloat.infinity
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.accessibilityReduceMotion) private var still
    private static let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)

    var body: some View {
        GeometryReader { room in
            VStack(spacing: 0) {
                if let model = store.graph {
                    head(model)
                    content(model, below: room.safeAreaInsets.bottom)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        // The keyboard lies over the graph instead of pushing it together.
        .ignoresSafeArea(.keyboard)
        .background(Palette.ground.ignoresSafeArea())
        // Opened anew, the workspace shows everything again: the field must not claim otherwise.
        .onChange(of: store.graph?.visit) {
            searches = false
            lists = true
        }
        .onChange(of: store.graph?.search?.words) { lists = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
            if let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect { keys = frame.minY }
        }
        .environment(\.seat, store.graph?.seat)
    }

    // MARK: Head

    private func head(_ model: GraphModel) -> some View {
        VStack(spacing: 0) {
            ScreenControls(store: store, part: .graph, tabs: model.tabs ?? [], tab: model.tab, views: model.views, tools: model.tools, find: "Find a page", searches: searches) {
                searches.toggle()
                lists = true
                if !searches { store.act(.graph, seat: store.graph?.seat, "search", "") }
            } extra: { size(model) }
            if searches {
                ScreenSearch(store: store, part: .graph, prompt: "Page title").padding(.top, 4)
                    .onSubmit {
                        // Nothing found: the words that say so stay, and there is no page to go to.
                        if store.graph?.search?.rows.isEmpty == true { return }
                        lists = false
                        store.act(.graph, seat: store.graph?.seat, "next")
                    }
            }
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    /// How much there is, as far as there is room for it.
    @ViewBuilder private func size(_ model: GraphModel) -> some View {
        if !type.isAccessibilitySize, let detail = model.detail {
            ViewThatFits(in: .horizontal) {
                Text(detail).fixedSize()
                Text(model.brief ?? detail).fixedSize()
                Color.clear.frame(width: 0, height: 0)
            }
            .font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1)
            .accessibilityElement(children: .ignore).accessibilityLabel(detail)
        }
    }

    // MARK: Graph

    @ViewBuilder private func content(_ model: GraphModel, below: CGFloat) -> some View {
        if let empty = model.empty {
            EmptyScreen(model: empty, symbol: empty.symbol ?? "point.3.connected.trianglepath.dotted", figure: empty.symbol == nil ? ("build", "lilac") : nil) { store.act(.graph, seat: store.graph?.seat, "clear") }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let net = store.net {
            ZStack(alignment: .bottom) {
                GraphCanvas(store: store, net: net, model: model, covered: below + (model.selected == nil ? 0 : card + 12), asked: fitted).ignoresSafeArea(edges: .bottom)
                foot(model)
            }
            .overlay(alignment: .top) { over(model) }
        } else {
            VStack(spacing: 12) {
                ProgressView()
                if let waits = model.waits { Text(waits).font(.subheadline).foregroundStyle(Palette.quiet) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .task {
                // The pages come by themselves. Only what got lost on the way is asked for.
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(2))
                    if !Task.isCancelled, store.net == nil { store.act(.graph, seat: store.graph?.seat, "net") }
                }
            }
        }
    }

    private func foot(_ model: GraphModel) -> some View {
        VStack(alignment: .trailing, spacing: 4) {
            HStack(alignment: .bottom, spacing: 12) {
                if let around = model.around { pill(around) } else if let hint = model.hint, model.selected == nil, !type.isAccessibilitySize { note(hint) }
                Spacer(minLength: 0)
                Button {
                    Haptics.shared.play(.selection)
                    fitted += 1
                } label: { capsule(Text("Fit")) }
                    .buttonStyle(PressStyle()).accessibilityLabel("Show the whole graph").accessibilityIdentifier("graph-fit")
            }
            if let node = model.selected { page(node).background(GeometryReader { Color.clear.preference(key: CardHeight.self, value: $0.size.height) }).transition(.opacity) }
        }
        .padding(.horizontal, 16).padding(.bottom, 12)
        .onPreferenceChange(CardHeight.self) { card = $0 }
        .animation(still ? nil : .snappy, value: model.selected == nil)
    }

    private func capsule(_ text: Text) -> some View {
        text.font(.subheadline.weight(.medium)).foregroundStyle(Color.primary).lineLimit(1)
            .padding(.horizontal, 16).frame(minHeight: 36).background(Palette.raised, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
    }

    /// What the overview leaves out.
    private func note(_ hint: String) -> some View {
        Text(hint).font(.footnote).foregroundStyle(Palette.quiet).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8).padding(.vertical, 4)
            .background(Palette.ground.opacity(0.88), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .allowsHitTesting(false)
    }

    /// Only a part of the graph is shown. One tap leads back to all of it.
    private func pill(_ around: GraphModel.Around) -> some View {
        Button {
            Haptics.shared.play(.soft)
            store.act(.graph, seat: store.graph?.seat, "whole")
        } label: {
            HStack(spacing: 8) {
                Text(around.text).font(.subheadline.weight(.medium)).foregroundStyle(Color.primary).lineLimit(1)
                Image(sign: "xmark", 14).foregroundStyle(Palette.quiet)
            }
            .padding(.horizontal, 14).frame(minHeight: 36).background(Palette.raised, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(around.button).accessibilityValue(around.text).accessibilityIdentifier("graph-around")
    }

    // MARK: Card

    private func page(_ node: GraphModel.Node) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                LeadView(lead: node.lead)
                VStack(alignment: .leading, spacing: 2) {
                    Text(node.title).font(.headline).lineLimit(2).accessibilityAddTraits(.isHeader).accessibilityIdentifier("graph-title")
                    Text(node.detail).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(2)
                    Text(node.facts).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    Haptics.shared.play(.soft)
                    store.act(.graph, seat: store.graph?.seat, "close", node.id)
                } label: { ControlSymbol(name: "xmark") }
                    .buttonStyle(PressStyle()).padding(.top, -10).padding(.trailing, -8)
                    .accessibilityLabel("Close").accessibilityIdentifier("graph-close")
            }
            if !node.links.isEmpty, !type.isAccessibilitySize { links(node) }
            buttons(node)
        }
        .padding(16)
        .background { Self.shape.fill(Palette.panel).shadow(color: scheme == .dark ? .clear : Palette.quiet.opacity(0.3), radius: 10, y: 2) }
        .overlay(Self.shape.strokeBorder(Palette.raised, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("graph-card")
    }

    /// The pages beside it. A tap goes over there.
    private func links(_ node: GraphModel.Node) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(node.links) { row in
                    Button { show(row) } label: {
                        HStack(spacing: 6) {
                            // The colour of the page, as on Home and in the card above.
                            let tone = row.lead?.tone
                            Group {
                                if let emoji = row.lead?.emoji { Text(emoji).font(.footnote) } else if let symbol = row.lead?.symbol { SignView(name: symbol, size: 16).foregroundStyle(tone == nil ? Palette.quiet : Color(uiColor: Palette.inkColor)) }
                            }
                            .frame(minWidth: 24, minHeight: 24)
                            .background { if let tone { RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Palette.desk(tone)) } }
                            Text(short(row.title)).font(.subheadline).foregroundStyle(Color.primary).lineLimit(1)
                        }
                        .padding(.leading, 8).padding(.trailing, 12).frame(minHeight: 34).background(Palette.well, in: Capsule())
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle()).accessibilityLabel(row.title).modifier(HoldMenu(store: store, part: .graph, row: row))
                }
                if let more = node.more { Text(more).font(.subheadline).foregroundStyle(Palette.quiet).padding(.horizontal, 4) }
            }
        }
        // To the edge of the card, as every shelf.
        .contentMargins(.horizontal, 16, for: .scrollContent)
        .padding(.horizontal, -16)
        .id(node.id)
    }

    private func buttons(_ node: GraphModel.Node) -> some View {
        Flow(spacing: 8) {
            ForEach(node.buttons) { button in
                Button {
                    Haptics.shared.play(.soft)
                    store.act(.graph, seat: store.graph?.seat, "action", node.id, button.id)
                } label: {
                    Text(button.label).font(.subheadline.weight(.semibold)).foregroundStyle(button.primary == true ? Color.white : Color.primary)
                        .padding(.horizontal, 18).frame(minHeight: 36).background(button.primary == true ? Palette.action : Palette.raised, in: Capsule())
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle()).disabled(button.disabled == true).opacity(button.disabled == true ? 0.4 : 1)
                .accessibilityIdentifier("graph-" + button.id)
            }
            if type.isAccessibilitySize, !node.links.isEmpty { linked(node) }
        }
    }

    /// With very large text the row of links would push the graph from the screen: there they stand in a menu.
    private func linked(_ node: GraphModel.Node) -> some View {
        Menu {
            ForEach(node.links) { row in Button(row.title) { show(row) } }
            if let more = node.more { Text(more) }
        } label: { capsule(Text("Links")) }
            .buttonStyle(PressStyle()).accessibilityIdentifier("graph-linked")
    }

    private func short(_ title: String) -> String { title.count > 28 ? String(title.prefix(27)) + "…" : title }

    private func show(_ row: RowModel) {
        Haptics.shared.play(.selection)
        store.act(.graph, seat: store.graph?.seat, "show", row.id)
    }

    // MARK: Over the graph

    @ViewBuilder private func over(_ model: GraphModel) -> some View {
        if searches, lists, let search = model.search { found(search) } else if let waits = model.waits {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text(waits).font(.subheadline).foregroundStyle(Palette.quiet)
            }
            .padding(.horizontal, 14).frame(minHeight: 36).background(Palette.panel, in: Capsule()).overlay(Capsule().strokeBorder(Palette.raised, lineWidth: 1))
            .allowsHitTesting(false)
        }
    }

    private func found(_ search: GraphModel.Search) -> some View {
        GeometryReader { room in
            // The keyboard lies over the graph: the last row must not stay below it.
            let free = keys - room.frame(in: .global).minY - 8
            ScrollView { rows(search) }
                .scrollBounceBehavior(.basedOnSize)
                // Where hardly a row is left, looking further down takes the keyboard away.
                .scrollDismissesKeyboard(free < 150 ? .immediately : .interactively)
                // Four and a half rows: half a one says that there are more, and all of them stand above the keyboard.
                // Fewer make it as low as they are.
                .frame(maxHeight: min(248, max(72, free)))
                .fixedSize(horizontal: false, vertical: true)
                .clipShape(Self.shape)
                .background { Self.shape.fill(Palette.panel).shadow(color: scheme == .dark ? .clear : Palette.quiet.opacity(0.3), radius: 10, y: 2) }
                .overlay(Self.shape.strokeBorder(Palette.raised, lineWidth: 1))
                .padding(.horizontal, 16)
        }
    }

    private func rows(_ search: GraphModel.Search) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(search.text).font(.footnote).foregroundStyle(Palette.quiet).padding(.horizontal, 16).padding(.top, 12).padding(.bottom, search.rows.isEmpty ? 12 : 2)
            ForEach(search.rows) { row in
                Button {
                    lists = false
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    show(row)
                } label: { RowLine(row: row).padding(.horizontal, 16).padding(.vertical, 4).frame(minHeight: 48) }
                    .buttonStyle(PressStyle()).accessibilityIdentifier("graph-found")
            }
        }
        .padding(.bottom, search.rows.isEmpty ? 0 : 8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct CardHeight: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// The surface in SwiftUI.
private struct GraphCanvas: UIViewRepresentable {
    let store: ScreenStore
    let net: GraphNet
    let model: GraphModel
    let covered: CGFloat
    let asked: Int

    func makeUIView(context: Context) -> GraphField {
        let field = GraphField(frame: .zero)
        field.act = { [weak store] name, values in store?.call(ScreenStore.Part.graph.rawValue, name, values, seat: store?.graph?.seat) }
        field.menu = { [weak store] id, done in
            guard let store else { done([]); return }
            store.call(ScreenStore.Part.graph.rawValue, "menu", [id], seat: store.graph?.seat) { value in done(BarsController.decode([RowModel.Action].self, value) ?? []) }
        }
        return field
    }

    func updateUIView(_ field: GraphField, context: Context) { field.show(net, model, covered: covered, asked: asked) }
}
