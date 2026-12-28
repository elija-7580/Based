// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

struct MailFileModel: Decodable, Equatable, Identifiable { let id: String; let name: String; let size: String; let symbol: String; let image: Bool? }

/// A conversation as the workspace describes it (apps/web/src/mobile/NativeMail.tsx).
struct ThreadModel: Decodable, Equatable {
    /// Folded only its head. `html` changes with the document that `document` gives for it.
    struct Message: Decodable, Equatable, Identifiable {
        let id: String; let who: String; let letter: String; let address: String; let time: String; let snippet: String; let open: Bool
        let when: String?; let to: String?; let text: String?; let quoted: String?; let html: String?
        let notes: [NoteModel]?; let details: [FieldModel]?; let files: [MailFileModel]?; let tools: [ChoiceModel]?; let paper: Bool?
    }
    let page: String; let title: String
    /// The id under which `connected` arrives.
    let links: String?
    let loading: Bool?; let error: String?; let notes: [NoteModel]; let messages: [Message]; let buttons: [ButtonModel]
}

/// The messages one below the other, each a card. Older ones are folded; answering floats at the bottom.
struct ThreadScreen: View {
    let store: ScreenStore
    let page: String
    @State private var reached = false

    private var model: ThreadModel? { store.threads[page] }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let model { content(model) } else { ProgressView().frame(maxWidth: .infinity).padding(.top, 48) }
                }
                .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 24)
            }
            .onChange(of: model?.messages.count ?? 0, initial: true) { reach(reader) }
        }
        .background(Palette.ground.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) { if let model, !model.buttons.isEmpty { answers(model.buttons) } }
        .environment(\.openURL, OpenURLAction { follow($0); return .handled })
        // After "Archive" the next mail stands here at once. A tap meant for the one before is not for it.
        .environment(\.seat, page)
    }

    @ViewBuilder private func content(_ model: ThreadModel) -> some View {
        Text(model.title).font(.title2.bold()).textSelection(.enabled).accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4).padding(.bottom, 4)
        ForEach(model.notes) { note in
            NoteCard(note: note) { store.act(.thread, seat: page, "note", "", note.id, $0.id) }.padding(16).background(Palette.card, in: Self.card)
        }
        if let error = model.error {
            EmptyScreen(model: EmptyModel(title: "This mail could not be loaded", text: error, symbol: "exclamationmark.triangle", button: "Try again"), symbol: "envelope") { store.act(.thread, seat: page, "retry") }.padding(.top, 48)
        } else if model.loading == true { ProgressView().frame(maxWidth: .infinity).padding(.top, 48) }
        ForEach(model.messages) { message in
            MessageCard(store: store, message: message, follow: follow) { LargeFile.show($0) }.background(Palette.card, in: Self.card).clipShape(Self.card).id(message.id)
        }
        if let id = model.links, let links = store.links[id] { ThreadLinks(store: store, model: links).environment(\.seat, links.page) }
    }

    private static let card = RoundedRectangle(cornerRadius: 20, style: .continuous)

    /// A long conversation opens where it goes on, not where it began months ago.
    private func reach(_ reader: ScrollViewProxy) {
        guard !reached, let messages = model?.messages, !messages.isEmpty else { return }
        reached = true
        guard messages.count > 5, let first = messages.first(where: \.open), first.id != messages.first?.id else { return }
        Task { try? await Task.sleep(for: .milliseconds(120)); reader.scrollTo(first.id, anchor: .top) }
    }

    /// An address writes, everything else leaves the app. Links of Based in a mail come from outside and do nothing.
    private func follow(_ url: URL) {
        switch url.scheme?.lowercased() {
        case "mailto":
            // Whole, because a subject, copies and a text may stand in it too. The workspace reads it.
            Haptics.shared.play(.soft)
            store.act(.thread, seat: page, "write", url.absoluteString)
        case "https", "http", "tel": UIApplication.shared.open(url)
        default: break
        }
    }

    private func answers(_ buttons: [ButtonModel]) -> some View {
        HStack(spacing: 10) {
            ForEach(Array(buttons.enumerated()), id: \.element.id) { index, button in
                if index == 1 { Spacer(minLength: 0) }
                Button { Haptics.shared.play(.soft); store.act(.thread, seat: page, "press", button.id) } label: {
                    HStack(spacing: 8) {
                        if let symbol = button.symbol { Image(sign: symbol).font(.body.weight(.medium)) }
                        // The first says what it does, the others are the signs known from every mail app.
                        if index == 0 || button.symbol == nil { Text(button.label).font(.body.weight(.semibold)).lineLimit(1) }
                    }
                    .foregroundStyle(button.primary == true ? Color.white : Color.primary)
                    .padding(.horizontal, index == 0 ? 20 : 0).frame(minWidth: 50, minHeight: 50)
                    .background(button.primary == true ? Palette.action : .clear, in: Capsule())
                    .contentShape(Capsule())
                }
                .modifier(FloatLook())
                .accessibilityLabel(button.label).accessibilityIdentifier("thread-" + button.id)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.bottom, 10)
    }
}

/// One message: who, when, to whom, then what was written, with its files.
private struct MessageCard: View {
    let store: ScreenStore
    let message: ThreadModel.Message
    let follow: (URL) -> Void
    let show: (URL) -> Void
    @State private var details = false
    @State private var quote = false
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.seat) private var seat
    /// The file on its way.
    @State private var fetching: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            head.padding(.horizontal, 16).padding(.vertical, 12)
            if message.open {
                if details { facts.padding(.horizontal, 16).padding(.bottom, 12) }
                ForEach(message.notes ?? []) { note in
                    NoteCard(note: note) { button in
                        store.call(ScreenStore.Part.thread.rawValue, "note", [message.id, note.id, button.id], seat: seat) { value in
                            if let open = (value as? [String: Any])?["open"] as? String, let url = URL(string: open) { follow(url) }
                        }
                    }
                    .padding(12).background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .padding(.horizontal, 12).padding(.bottom, 10)
                }
                if let html = message.html { MailWeb(store: store, message: message.id, rev: html, paper: message.paper == true, follow: follow) }
                if let text = message.text { written(text).padding(.horizontal, 16).padding(.bottom, 16) }
                if let files = message.files, !files.isEmpty { attached(files).padding(.horizontal, 12).padding(.top, message.html == nil ? 0 : 12).padding(.bottom, 12) }
            }
        }
        .animation(.snappy, value: details)
        .animation(.snappy, value: quote)
    }

    // MARK: Head

    private var head: some View {
        HStack(alignment: .top, spacing: 12) {
            LetterMark(letter: message.letter).padding(.top, 2).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Button { Haptics.shared.play(.selection); store.act(.thread, seat: seat, "toggle", message.id) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(message.who == "me" ? "Me" : message.who).font(.body.weight(.semibold)).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(message.time).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                        }
                        if !message.open { Text(message.snippet).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(1) }
                    }
                    .frame(maxWidth: .infinity, minHeight: message.open ? 30 : 44, alignment: .leading)
                    // Up to the edge of the card, so the finger has its 44 points.
                    .padding(.top, 14).contentShape(Rectangle()).padding(.top, -14)
                }
                .buttonStyle(PressStyle()).accessibilityValue(message.open ? "Expanded" : "Collapsed").accessibilityIdentifier("message-head")
                if message.open, let to = message.to {
                    Button { Haptics.shared.play(.selection); details.toggle() } label: {
                        HStack(spacing: 4) {
                            Text(to).lineLimit(1)
                            Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).rotationEffect(.degrees(details ? 180 : 0))
                        }
                        .font(.subheadline).foregroundStyle(Palette.quiet).frame(minHeight: 28, alignment: .leading)
                        .padding(.bottom, 16).padding(.trailing, 16).contentShape(Rectangle()).padding(.bottom, -16).padding(.trailing, -16)
                    }
                    .buttonStyle(PressStyle()).accessibilityLabel("Details").accessibilityValue(to).accessibilityIdentifier("message-details")
                }
            }
            if message.open, let tools = message.tools, !tools.isEmpty {
                Menu {
                    ForEach(tools) { tool in Button { use(tool.id) } label: { Label(tool.label, sign: tool.symbol ?? "circle") }.disabled(tool.id == "eml" && fetching != nil) }
                } label: {
                    Image(sign: "ellipsis").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .padding(.top, -8).padding(.trailing, -12)
                .accessibilityLabel("Message options").accessibilityIdentifier("message-options")
            }
        }
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: 8) {
            let fields = Array((message.details ?? []).enumerated())
            if type.isAccessibilitySize {
                // Beside each other the words would break in the middle.
                ForEach(fields, id: \.offset) { _, field in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(field.label).foregroundStyle(Palette.quiet)
                        Text(field.value).textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                // The first column is as wide as its longest word, at every size.
                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 8) {
                    ForEach(fields, id: \.offset) { _, field in
                        GridRow {
                            Text(field.label).foregroundStyle(Palette.quiet).lineLimit(1).fixedSize()
                            Text(field.value).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
            Button("Write to \(message.address)", sign: "square.and.pencil") { Haptics.shared.play(.soft); store.act(.thread, seat: seat, "write", message.address) }
                .labelStyle(.titleAndIcon).fontWeight(.medium).frame(minHeight: 44).contentShape(Rectangle()).buttonStyle(PressStyle())
        }
        .font(.subheadline).padding(.horizontal, 14).padding(.top, 12)
        .background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    // MARK: Text

    private func written(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            LinkedText(text: text)
            if let quoted = message.quoted {
                Button { Haptics.shared.play(.selection); quote.toggle() } label: {
                    Image(sign: "ellipsis", 17).font(.footnote.weight(.bold)).foregroundStyle(Palette.quiet)
                        .padding(.horizontal, 12).frame(minHeight: 24).background(Palette.raised, in: Capsule())
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle()).accessibilityLabel(quote ? "Hide quoted text" : "Show quoted text").accessibilityIdentifier("message-quote")
                if quote {
                    LinkedText(text: quoted).foregroundStyle(Palette.quiet).padding(.leading, 14)
                        .overlay(alignment: .leading) { Capsule().fill(Palette.raised).frame(width: 3) }
                }
            }
        }
    }

    // MARK: Files

    private func attached(_ files: [MailFileModel]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(files) { file in
                Button { open(file.id) } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        if file.image == true { MailPicture(store: store, message: message.id, file: file.id) }
                        HStack(spacing: 12) {
                            Image(sign: file.symbol).foregroundStyle(Palette.quiet).frame(width: 24).accessibilityHidden(true)
                            Text(file.name).lineLimit(1).truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
                            if fetching == file.id { ProgressView() } else { Text(file.size).monospacedDigit().foregroundStyle(Palette.quiet) }
                        }
                        .font(.subheadline).padding(.horizontal, 12).frame(minHeight: 48)
                    }
                    .background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .contentShape(Rectangle())
                }
                // One after the other: while one loads, the others say that they wait.
                .disabled(fetching != nil && fetching != file.id).opacity(fetching != nil && fetching != file.id ? 0.45 : 1)
                .buttonStyle(PressStyle()).accessibilityElement(children: .ignore).accessibilityLabel(file.name).accessibilityValue(file.size).accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("message-file")
            }
        }
    }

    private func use(_ tool: String) {
        Haptics.shared.play(.soft)
        // The whole mail as a file has no id of its own.
        if tool == "eml" { open("") } else { store.act(.thread, seat: seat, "tool", message.id, tool) }
    }

    private func open(_ file: String) {
        guard fetching == nil else { return }
        Haptics.shared.play(.soft)
        fetching = file
        MailFiles.fetch(store, message: message.id, file: file) { url, left in
            fetching = nil
            if let url { show(url) } else if !left { Haptics.shared.play(.error) }
        }
    }
}

/// Files of a mail on their way to iOS. They lie in a folder of their own and go when they are closed.
@MainActor
enum MailFiles {
    /// `left`: by the time the file was there, another screen stood in place of its conversation. Then nothing opens.
    static func fetch(_ store: ScreenStore, message: String, file: String, done: @escaping (_ url: URL?, _ left: Bool) -> Void) {
        store.call(ScreenStore.Part.thread.rawValue, "file", [message, file, true]) { value in
            let said = value as? [String: Any]
            guard let name = said?["name"] as? String, let text = said?["data"] as? String else { done(nil, said?["left"] as? Bool == true); return }
            Task {
                let url = await Task.detached(priority: .userInitiated) { write(name, text) }.value
                done(url, false)
            }
        }
    }

    nonisolated private static func write(_ name: String, _ text: String) -> URL? {
        guard let data = Data(base64Encoded: text) else { return nil }
        // The sender chose this name. Only its last part counts, and never a hidden one.
        let last = name.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).last { !$0.isEmpty } ?? ""
        let safe = String(last.drop { $0 == "." }.suffix(120))
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("mail", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = folder.appendingPathComponent(safe.isEmpty ? "attachment" : safe)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: url, options: .completeFileProtection)
            return url
        } catch { return nil }
    }

    static func remove(_ url: URL) { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
}

/// A picture that came with a mail, right where it is attached.
private struct MailPicture: View {
    let store: ScreenStore
    let message: String
    let file: String
    @State private var image: UIImage?
    @State private var missing = false

    var body: some View {
        if !missing {
            Group {
                if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: 320) } else { ProgressView().frame(maxWidth: .infinity, minHeight: 120) }
            }
            .accessibilityHidden(true)
            .onAppear { if image == nil { load() } }
        }
    }

    private func load() {
        store.call(ScreenStore.Part.thread.rawValue, "file", [message, file]) { value in
            let text = (value as? [String: Any])?["data"] as? String
            Task {
                let made = await Task.detached(priority: .utility) { () -> UIImage? in
                    guard let text, let data = Data(base64Encoded: text), let full = UIImage(data: data) else { return nil }
                    let side = max(full.size.width, full.size.height) * full.scale
                    guard side > 1400 else { return full.preparingForDisplay() }
                    let by = 1400 / side
                    return full.preparingThumbnail(of: CGSize(width: full.size.width * full.scale * by, height: full.size.height * full.scale * by))
                }.value
                if let made { image = made } else { missing = true }
            }
        }
    }
}

/// Plain text with its links, numbers and addresses to tap.
private struct LinkedText: View {
    let text: String
    @State private var linked: (of: String, text: AttributedString)?

    var body: some View {
        Text(linked?.of == text ? linked?.text ?? AttributedString(text) : AttributedString(text))
            .textSelection(.enabled).tint(Palette.accent).frame(maxWidth: .infinity, alignment: .leading)
            .task(id: text) {
                let text = text
                let made = await Task.detached(priority: .userInitiated) { Self.links(in: text) }.value
                if !Task.isCancelled { linked = (text, made) }
            }
    }

    nonisolated private static func links(in text: String) -> AttributedString {
        let made = NSMutableAttributedString(string: text)
        let kinds: NSTextCheckingResult.CheckingType = [.link, .phoneNumber]
        let look = try? NSDataDetector(types: kinds.rawValue)
        look?.enumerateMatches(in: text, range: NSRange(location: 0, length: made.length)) { match, _, _ in
            guard let match else { return }
            let url = match.url ?? match.phoneNumber.flatMap { URL(string: "tel:" + $0.filter { $0.isNumber || $0 == "+" }) }
            if let url { made.addAttribute(.link, value: url, range: match.range) }
        }
        return AttributedString(made)
    }
}

/// What the conversation is linked to: tasks, people, pages.
private struct ThreadLinks: View {
    let store: ScreenStore
    let model: ConnectedModel

    var body: some View {
        let rows = model.sections.flatMap(\.rows)
        VStack(alignment: .leading, spacing: 0) {
            if rows.isEmpty, !model.tools.isEmpty {
                Menu { tools } label: {
                    HStack(spacing: 12) { Image(sign: "link").frame(width: 28); Text("Connect to a task, a person or a page"); Spacer(minLength: 0) }
                        .font(.subheadline).foregroundStyle(Palette.quiet).frame(minHeight: 48).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityIdentifier("thread-connect")
            } else if !rows.isEmpty {
                HStack {
                    Text("Connected").font(.headline).accessibilityAddTraits(.isHeader)
                    Spacer()
                    if !model.tools.isEmpty {
                        Menu { tools } label: { Image(sign: "plus").foregroundStyle(Palette.quiet).frame(width: 44, height: 44, alignment: .trailing).contentShape(Rectangle()) }
                            .accessibilityLabel("Connect").accessibilityIdentifier("thread-connect")
                    }
                }
                .frame(minHeight: 48)
                ForEach(rows) { row in
                    Button { store.tap(.connected, row, seat: model.page) } label: { RowLine(row: row).padding(.vertical, 6).frame(minHeight: 48) }.buttonStyle(PressStyle())
                        .modifier(HoldMenu(store: store, part: .connected, row: row))
                }
            }
            if let note = model.note {
                HStack {
                    Text(note.text).foregroundStyle(Palette.quiet)
                    if let button = note.button { Button(button) { Haptics.shared.play(.light); store.act(.connected, seat: model.page, "note") }.fontWeight(.semibold).frame(minHeight: 44) }
                }
                .font(.subheadline).frame(minHeight: 44)
            }
        }
        .tint(.primary)
        .padding(.horizontal, 16).padding(.vertical, 4)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .opacity(rows.isEmpty && model.tools.isEmpty && model.note == nil ? 0 : 1)
    }

    private var tools: some View {
        ForEach(model.tools) { tool in
            Button { Haptics.shared.play(.soft); store.act(.connected, seat: model.page, "tool", tool.id) } label: { Label(tool.label, sign: tool.symbol ?? "link") }
        }
    }
}
