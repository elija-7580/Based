// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A whiteboard. The surface moves under the finger (BoardField), the tools lie below it, and above them what belongs to
/// the tool in hand or to the chosen objects. Which tools there are, the workspace says.
struct BoardScreen: View {
    let store: ScreenStore
    let doc: BoardDoc
    @State private var foot: CGFloat = 0
    @State private var picksPhotos = false
    @State private var picksFiles = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var adding = 0
    @State private var fault: String?
    @State private var porter = BoardPorter()
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var type
    private static let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)

    var body: some View {
        GeometryReader { room in
            VStack(spacing: 0) {
                if let model = doc.model {
                    head(model)
                    board(model, below: room.safeAreaInsets.bottom)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        // The keyboard lies over the board instead of pushing it together.
        .ignoresSafeArea(.keyboard)
        .background(Palette.ground.ignoresSafeArea())
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: 10, matching: .images, preferredItemEncoding: .compatible)
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): add(urls)
            case .failure(let error): if (error as? CocoaError)?.code != .userCancelled { say("This file couldn’t be opened. Try again.") }
            }
        }
        .onChange(of: photos) {
            guard !photos.isEmpty else { return }
            add(photos)
            photos = []
        }
    }

    /// Only to this board: if another one lies there by now, nothing happens.
    private func act(_ name: String, _ values: Any...) { store.call(ScreenStore.Part.board.rawValue, name, values, seat: doc.id) }

    // MARK: Head

    private func head(_ model: BoardModel) -> some View {
        HStack(spacing: 0) {
            if let slide = model.present {
                Text("\(slide.at) of \(slide.of)").font(.callout.weight(.semibold)).monospacedDigit().padding(.leading, 4)
                Text(slide.title).font(.callout).foregroundStyle(Palette.quiet).lineLimit(1).padding(.leading, 8)
                Spacer(minLength: 8)
                sign("xmark", "Stop presenting", "present-end") { act("present", false) }
            } else {
                if model.readOnly == true { Text("View only").font(.subheadline).foregroundStyle(Palette.quiet).padding(.leading, 4) } else {
                    sign("arrow.uturn.left", "Undo", "undo", off: model.undo != true) { act("undo") }
                    sign("arrow.uturn.right", "Redo", "redo", off: model.redo != true) { act("redo") }
                }
                Spacer(minLength: 8)
                // While someone writes the board stays with the text.
                let off = model.count == 0 || model.edit != nil
                Button {
                    Haptics.shared.play(.selection)
                    act("fit")
                } label: { Text("Fit").modifier(PillLook()) }
                    .buttonStyle(PressStyle()).disabled(off).opacity(off ? 0.4 : 1)
                    .accessibilityLabel("Show the whole board").accessibilityIdentifier("board-fit")
                more(model)
            }
        }
        .padding(.horizontal, 16).frame(minHeight: 44).padding(.bottom, 4)
    }

    @ViewBuilder private func more(_ model: BoardModel) -> some View {
        if model.count > 0 {
            Menu {
                Button("Select all", sign: "checkmark") { Haptics.shared.play(.soft); act("all") }
                if model.slides != nil { Button("Present frames", sign: "rectangle.on.rectangle") { Haptics.shared.play(.soft); act("present", true) } }
            } label: { ControlSymbol(name: "ellipsis") }
                .tint(.primary).accessibilityLabel("Board options").accessibilityIdentifier("board-more")
        }
    }

    private func sign(_ name: String, _ label: String, _ id: String, off: Bool = false, press: @escaping () -> Void) -> some View {
        Button {
            Haptics.shared.play(.soft)
            press()
        } label: { ControlSymbol(name: name) }
            .buttonStyle(PressStyle()).disabled(off).opacity(off ? 0.35 : 1)
            .accessibilityLabel(label).accessibilityIdentifier("board-" + id)
    }

    // MARK: Board

    private func board(_ model: BoardModel, below: CGFloat) -> some View {
        ZStack(alignment: .bottom) {
            BoardCanvas(store: store, doc: doc, model: model, covered: below + (foot > 0 ? foot + 12 : 0)).ignoresSafeArea(edges: .bottom)
            if !doc.whole { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) } else if let empty = model.empty { hint(empty) }
            tools(model)
        }
    }

    /// Over the empty surface, which already takes a stroke.
    private func hint(_ empty: EmptyModel) -> some View {
        VStack(spacing: 6) {
            Text(empty.title).font(.headline)
            Text(empty.text).font(.subheadline).foregroundStyle(Palette.quiet)
        }
        .multilineTextAlignment(.center).padding(.horizontal, 40).padding(.bottom, foot)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
        .accessibilityElement(children: .combine).accessibilityIdentifier("board-empty")
    }

    private func tools(_ model: BoardModel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let fault { said(fault) }
            if adding > 0 || (model.busy ?? 0) > 0 { waits }
            if model.present == nil, model.edit == nil {
                if let pen = model.pen { pens(pen, marker: model.tool == "highlighter") }
                if let chosen = model.chosen { selection(chosen) }
                if let tools = model.tools { row(tools, model) }
            }
        }
        .padding(.horizontal, 12).padding(.bottom, 8)
        .background(GeometryReader { Color.clear.preference(key: BoardFoot.self, value: $0.size.height) })
        .onPreferenceChange(BoardFoot.self) { foot = $0 }
    }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipShape(Self.shape)
            .background { Self.shape.fill(Palette.panel).shadow(color: scheme == .dark ? .clear : Palette.quiet.opacity(0.3), radius: 10, y: 2) }
            .overlay(Self.shape.strokeBorder(Palette.raised, lineWidth: 1))
    }

    private var waits: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text("Adding…").font(.subheadline).foregroundStyle(Palette.quiet)
        }
        .padding(.horizontal, 14).frame(minHeight: 36).background(Palette.panel, in: Capsule()).overlay(Capsule().strokeBorder(Palette.raised, lineWidth: 1))
    }

    private func said(_ text: String) -> some View {
        card {
            HStack(alignment: .top, spacing: 8) {
                Text(text).font(.subheadline).padding(.vertical, 12)
                Spacer(minLength: 0)
                sign("xmark", "Close", "fault") { fault = nil }
            }
            .padding(.leading, 16).padding(.trailing, 4)
        }
    }

    // MARK: Tools

    private func row(_ tools: [BoardModel.Tool], _ model: BoardModel) -> some View {
        card {
            ScrollViewReader { place in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 2) {
                        ForEach(tools) { tool in
                            if tool.group == true { bar }
                            button(tool, on: tool.id == model.tool)
                        }
                        if let adds = model.adds {
                            bar
                            ForEach(adds) { add($0) }
                        }
                    }
                    .padding(.vertical, 4)
                }
                .contentMargins(.horizontal, 8, for: .scrollContent)
                .onChange(of: model.tool) { withAnimation(.snappy) { place.scrollTo(model.tool) } }
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("board-tools")
    }

    /// Between groups.
    private var bar: some View { Rectangle().fill(Palette.raised).frame(width: 1, height: 24).padding(.horizontal, 6).accessibilityHidden(true) }

    private func button(_ tool: BoardModel.Tool, on: Bool) -> some View {
        Button {
            Haptics.shared.play(.selection)
            act("tool", tool.id)
        } label: {
            ControlSymbol(name: tool.symbol).background(on ? Palette.raised : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(PressStyle()).id(tool.id)
        .accessibilityLabel(tool.label).accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier("board-tool-" + tool.id)
    }

    @ViewBuilder private func add(_ entry: BoardModel.Add) -> some View {
        if entry.id == "file" {
            Menu {
                Button("Photos", sign: "photo") { fault = nil; picksPhotos = true }
                Button("Files", sign: "folder") { fault = nil; picksFiles = true }
            } label: { ControlSymbol(name: entry.symbol) }
                .tint(.primary).accessibilityLabel(entry.label).accessibilityIdentifier("board-add-file")
        } else {
            sign(entry.symbol, entry.label, "add-" + entry.id) { act(entry.id) }
        }
    }

    // MARK: Pen

    private func pens(_ pen: BoardModel.Pen, marker: Bool) -> some View {
        card {
            shelf(pen.colors, "board-ink-") {
                HStack(spacing: 0) {
                    ForEach(pen.colors) { color in
                        swatch(color, "board-ink-") { act("ink", ["color": color.id]) }
                    }
                    bar
                    ForEach(pen.widths) { width in thickness(width, pen) }
                    bar
                    ForEach(pen.saved) { kept in saved(kept) }
                    if pen.saves == true { sign("plus", "Remember this pen", "save") { act("save") } }
                    if let snap = pen.snap { shapes(snap) }
                }
                .padding(.vertical, 4)
            }
            .contentMargins(.horizontal, 8, for: .scrollContent)
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("board-pens")
    }

    private func thickness(_ width: BoardModel.Width, _ pen: BoardModel.Pen) -> some View {
        let on = width.id == pen.width
        return Button {
            Haptics.shared.play(.selection)
            act("ink", ["width": width.id])
        } label: {
            Capsule().fill(color(pen.ink)).frame(width: 22, height: CGFloat(min(20, max(2, width.size))))
                .frame(width: 44, height: 44).background(on ? Palette.raised : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(width.label).accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier("board-width-\(width.id)")
    }

    /// A pen kept for later: its colour in a ring. Tapped while it is in use, it is forgotten.
    private func saved(_ kept: BoardModel.Saved) -> some View {
        Button {
            Haptics.shared.play(.selection)
            act("saved", kept.id, kept.on == true)
        } label: {
            SignView(name: kept.marker == true ? "highlighter" : "pencil.tip", size: 22).foregroundStyle(color(kept.ink))
                .frame(width: 44, height: 44).background(kept.on == true ? Palette.raised : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(kept.label).accessibilityHint(kept.on == true ? "Removes this pen" : "").accessibilityAddTraits(kept.on == true ? .isSelected : [])
    }

    private func shapes(_ on: Bool) -> some View {
        Button {
            Haptics.shared.play(.selection)
            act("snap")
        } label: {
            ControlSymbol(name: "square.on.circle").background(on ? Palette.raised : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("Hold for a clean shape").accessibilityValue(on ? "On" : "Off").accessibilityIdentifier("board-snap")
    }

    private func color(_ ink: String) -> Color { Color(uiColor: doc.inks[ink] ?? .label) }

    private func swatch(_ choice: BoardModel.Ink, _ id: String, press: @escaping () -> Void) -> some View {
        let on = choice.on == true
        return Button {
            Haptics.shared.play(.selection)
            press()
        } label: {
            Circle().fill(color(choice.ink)).overlay(Circle().strokeBorder(Color.primary.opacity(0.18), lineWidth: 1)).frame(width: 26, height: 26)
                .padding(3).overlay(Circle().strokeBorder(on ? Color.primary : Color.clear, lineWidth: 2))
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(choice.label).accessibilityAddTraits(on ? .isSelected : []).accessibilityIdentifier(id + choice.id)
        .id(id + choice.id)
    }

    /// A row of colours that rolls to the chosen one, so it never stands cut off at the edge.
    private func shelf<Content: View>(_ colors: [BoardModel.Ink], _ id: String, @ViewBuilder _ content: @escaping () -> Content) -> some View {
        let chosen = colors.first { $0.on == true }.map { id + $0.id }
        return ScrollViewReader { place in
            ScrollView(.horizontal, showsIndicators: false) { content() }
                .onAppear { if let chosen { place.scrollTo(chosen) } }
                .onChange(of: chosen) { if let chosen { withAnimation(.snappy) { place.scrollTo(chosen, anchor: .center) } } }
        }
    }

    // MARK: Selection

    private func selection(_ chosen: BoardModel.Chosen) -> some View {
        card {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 0) {
                    Text(chosen.title).font(.subheadline.weight(.semibold)).lineLimit(1).padding(.leading, 16)
                    Spacer(minLength: 8)
                    ForEach(quick(chosen)) { action in sign(action.symbol ?? "ellipsis", action.label, "do-" + action.id) { act("action", action.id, "", chosen.key) } }
                    if chosen.actions.count > quick(chosen).count { menu(chosen) }
                    sign("xmark", "Clear selection", "clear") { act("clear", chosen.key) }
                }
                .padding(.trailing, 4)
                ForEach(chosen.rows) { row in colors(row, chosen.key) }
            }
            .padding(.vertical, 4)
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("board-selection")
    }

    /// What is wanted most stands there itself, as far as there is room.
    private func quick(_ chosen: BoardModel.Chosen) -> [RowModel.Action] {
        if type.isAccessibilitySize { return [] }
        return ["text", "open", "duplicate", "delete"].compactMap { id in chosen.actions.first { $0.id == id } }
    }

    /// The rest: what stands there itself is not said twice.
    private func menu(_ chosen: BoardModel.Chosen) -> some View {
        let shown = Set(quick(chosen).map(\.id))
        return Menu {
            ForEach(chosen.actions.filter { !shown.contains($0.id) }) { action in entry(action, chosen.key) }
        } label: { ControlSymbol(name: "ellipsis") }
            .tint(.primary).accessibilityLabel("More for the selection").accessibilityIdentifier("board-actions")
    }

    /// Several objects may differ: then none of the choices is ticked.
    private func ticked(_ action: RowModel.Action, _ choices: [ChoiceModel], _ key: Int) -> Binding<String?> {
        Binding<String?>(get: { choices.first { $0.on == true }?.id }, set: { next in
            guard let next else { return }
            Haptics.shared.play(.selection)
            act("action", action.id, next, key)
        })
    }

    /// `key` says for which selection it was drawn: by the time a tap arrives there may be another one.
    @ViewBuilder private func entry(_ action: RowModel.Action, _ key: Int) -> some View {
        if let choices = action.choices {
            Picker(selection: ticked(action, choices, key)) {
                ForEach(choices) { Text($0.label).tag(Optional($0.id)) }
            } label: { Label(action.label, sign: action.symbol ?? "ellipsis") }
                .pickerStyle(.menu)
        } else {
            Button(action.label, sign: action.symbol ?? "ellipsis", role: action.danger == true ? .destructive : nil) {
                Haptics.shared.play(action.danger == true ? .light : .soft)
                act("action", action.id, "", key)
            }
        }
    }

    private func colors(_ row: BoardModel.Row, _ key: Int) -> some View {
        shelf(row.colors, "board-\(row.id)-") {
            HStack(spacing: 0) {
                Text(row.label).font(.footnote).foregroundStyle(Palette.quiet).padding(.trailing, 8)
                ForEach(row.colors) { color in
                    swatch(color, "board-\(row.id)-") { act("color", row.id, color.id, key) }
                }
            }
        }
        .contentMargins(.leading, 16, for: .scrollContent).contentMargins(.trailing, 8, for: .scrollContent)
        .accessibilityElement(children: .contain).accessibilityLabel(row.label)
    }

    // MARK: Files

    private func add(_ items: [PhotosPickerItem]) {
        for (index, item) in items.enumerated() {
            let type = item.supportedContentTypes.first { $0.conforms(to: .image) } ?? .jpeg
            let name = "Photo" + (items.count > 1 ? " \(index + 1)" : "")
            carry {
                guard let file = try? await item.loadTransferable(type: PickedFile.self) else { say("“\(name)” couldn’t be read."); return }
                defer { file.remove() }
                await hand(file.url, file.name(name, type), file.type(type))
            }
        }
    }

    private func add(_ urls: [URL]) {
        for url in urls {
            carry {
                let open = url.startAccessingSecurityScopedResource()
                defer { if open { url.stopAccessingSecurityScopedResource() } }
                let facts = try? url.resourceValues(forKeys: [.contentTypeKey, .isDirectoryKey])
                if facts?.isDirectory == true { say("“\(url.lastPathComponent)” is a folder."); return }
                await hand(url, url.lastPathComponent, facts?.contentType?.preferredMIMEType ?? "application/octet-stream")
            }
        }
    }

    /// One after the other: the workspace puts together one file at a time.
    private func carry(_ work: @escaping @MainActor () async -> Void) {
        let before = porter.last
        adding += 1
        porter.last = Task { @MainActor in
            await before?.value
            await work()
            adding -= 1
        }
    }

    /// Piece by piece from the disk: a large photo in one message would stop the finger. The first question goes without
    /// content: the workspace says whether so much fits.
    @MainActor private func hand(_ url: URL, _ name: String, _ type: String) async {
        let counted = await Task.detached(priority: .userInitiated) { () -> Int? in
            guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
            defer { try? handle.close() }
            return (try? handle.seekToEnd()).map { Int($0) }
        }.value
        guard let size = counted else {
            say("“\(name)” couldn’t be read.")
            return
        }
        var at = 0, first = true
        while first || at < size {
            let from = at
            var text = ""
            if !first {
                let read = await Task.detached(priority: .userInitiated) { try? ThingFiles.read(url, at: from) }.value
                guard let piece = read, piece.count > 0 else {
                    say("“\(name)” couldn’t be read.")
                    return
                }
                text = piece.text
                at += piece.count
            }
            first = false
            guard let answer = await ask([name, type, size, from, text]) else {
                say("“\(name)” couldn’t be added. Try again.")
                return
            }
            if let words = answer["say"] as? String {
                say(words)
                return
            }
        }
        Haptics.shared.play(.success)
    }

    private func say(_ words: String) {
        fault = words
        Haptics.shared.play(.warning)
        UIAccessibility.post(notification: .announcement, argument: words)
    }

    @MainActor private func ask(_ values: [Any]) async -> [String: Any]? {
        await withCheckedContinuation { (done: CheckedContinuation<[String: Any]?, Never>) in
            store.call(ScreenStore.Part.board.rawValue, "take", values, seat: doc.id) { done.resume(returning: $0 as? [String: Any]) }
        }
    }
}

/// Holds the last file on its way, so that the next one waits for it.
private final class BoardPorter { var last: Task<Void, Never>? }

private struct BoardFoot: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// The surface in SwiftUI.
private struct BoardCanvas: UIViewRepresentable {
    let store: ScreenStore
    let doc: BoardDoc
    let model: BoardModel
    let covered: CGFloat

    func makeUIView(context: Context) -> BoardField { BoardField(store: store, doc: doc) }
    func updateUIView(_ field: BoardField, context: Context) { field.show(model, covered: covered) }
}
