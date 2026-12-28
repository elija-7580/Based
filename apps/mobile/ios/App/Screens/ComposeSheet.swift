// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A mail being written (apps/web/src/mobile/NativeCompose.tsx). Subject and text belong to the hand as soon as the sheet
/// stands; the workspace hears every letter, checks and sends.
struct ComposeModel: Decodable, Equatable {
    struct Pick: Decodable, Equatable { let value: String; let choices: [ChoiceModel]; let day: String?; let time: String?; let note: String? }
    struct Originals: Decodable, Equatable { let title: String; let choices: [ChoiceModel] }
    struct Signature: Decodable, Equatable { let on: Bool; let text: String }
    struct Suggest: Decodable, Equatable { let rows: [PageSuggestion]; let note: String? }
    let id: String; let title: String; let from: Pick?; let to: [ChoiceModel]; let cc: [ChoiceModel]; let bcc: [ChoiceModel]; let copies: Bool
    let subject: String; let text: String; let quoted: String?; let focus: String; let files: [MailFileModel]; let originals: Originals?; let weight: String?
    let signature: Signature?; let signatures: Pick?; let delivery: Pick?; let after: Pick?
    /// The own text as lines, and what "@" offers.
    let body: MailBody?; let suggest: Suggest?
    let problems: [String: String]; let error: String?; let busy: Bool?; let dirty: Bool?; let saves: Bool?; let send: String
}

struct ComposeSheet: View {
    let store: ScreenStore
    @State private var taken: String?
    /// The message that is being sent or saved.
    @State private var finishing: String?
    @State private var subject = ""
    /// The subject as the workspace heard it last.
    @State private var told = ""
    @State private var pen = MailPen()
    /// The tools for the words stand in the bar instead of those for the mail.
    @State private var formats = false
    /// Addresses begun and not finished, by line.
    @State private var typed: [String: String] = [:]
    @State private var quote = false
    @State private var picksFiles = false
    @State private var picksPhotos = false
    @State private var takesPhoto = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var reading = 0
    /// Where the hand was when it asked for Cc. The line only stands once the workspace has answered.
    @State private var asksCopies: (field: String?, writes: Bool)?
    /// What went wrong here, above all files that are missing. It stays until files are chosen again, whatever else changes.
    @State private var faults: [String] = []
    @FocusState private var focus: String?
    /// The message that stands here. What is said about it must not reach the next one.
    private var seat: String? { (store.compose ?? store.lastCompose)?.id }

    var body: some View {
        NavigationStack {
            // While the sheet leaves, it still shows what it held.
            if let model = store.compose ?? store.lastCompose {
                content(model)
                    .background(Palette.panel.ignoresSafeArea())
                    .navigationTitle(model.title).navigationBarTitleDisplayMode(.inline)
                    .toolbar { buttons(model) }
                    .safeAreaInset(edge: .bottom, spacing: 0) { tools(model) }
                    .task(id: model.id) { await take(model) }
                    .environment(\.seat, model.id)
            }
        }
        .confirmationDialog("Keep this message?", isPresented: Binding(get: { store.leavesCompose }, set: { store.leavesCompose = $0 }), titleVisibility: .visible) {
            Button("Save draft") { finish("save") }
            Button("Discard", role: .destructive) { Haptics.shared.play(.medium); store.act(.compose, seat: seat, "close", true) }
            // Without the role: iOS 26 leaves a cancel button out of this window and only a tap beside it would lead back.
            Button("Keep writing") { store.act(.compose, seat: seat, "stay") }
        }
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): attach(urls)
            case .failure(let error): if (error as? CocoaError)?.code != .userCancelled { say("This file could not be opened. Try again.") }
            }
        }
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: 10, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
        .fullScreenCover(isPresented: $takesPhoto) { PhotoTaker { attach($0) }.ignoresSafeArea() }
        .onChange(of: photos) { _, now in if !now.isEmpty { photos = []; attach(now) } }
    }

    private func take(_ model: ComposeModel) async {
        guard taken != model.id else { return }
        subject = model.subject
        told = model.subject
        write(model)
        typed = [:]
        quote = false
        faults = []
        reading = 0
        asksCopies = nil
        finishing = nil
        taken = model.id
        try? await Task.sleep(for: .milliseconds(450))
        // Whoever was quicker has chosen a field already.
        guard !Task.isCancelled, focus == nil, !pen.writes else { return }
        if model.focus == "to", model.to.isEmpty { focus = "to" } else { pen.focus() }
    }

    private func write(_ model: ComposeModel) {
        // Only these two and not the sheet: it holds the pen, and neither would ever go.
        let store = self.store, seat = model.id, part = ScreenStore.Part.compose.rawValue
        pen.changed = { lines, done in store.call(part, "body", [lines.map(\.plain)], seat: seat) { done($0 as? Int) } }
        pen.asked = { store.act(.compose, seat: seat, "at", $0) }
        pen.address = { typed, done in store.call(part, "link", [typed], seat: seat) { done($0 as? String) } }
        pen.load(model.body?.lines ?? [])
        formats = isStyled
    }

    private var isStyled: Bool { pen.lines.contains { $0.kind != "text" || $0.runs.contains { $0.m != nil || $0.link != nil } } }

    /// The workspace has written the text itself.
    private func renew(_ model: ComposeModel) {
        guard taken == model.id, let body = model.body else { return }
        pen.renew(body.lines, rev: body.rev)
        if isStyled { formats = true }
    }

    /// The keyboard goes, wherever it stands.
    private func rest() {
        focus = nil
        pen.blur()
    }

    private func mention(_ id: String) {
        let before = pen.question, stand = pen.stand
        store.call(ScreenStore.Part.compose.rawValue, "mention", [id, before], seat: seat) { value in
            guard let said = value as? [String: Any], let text = said["text"] as? String, let gone = said["gone"] as? Int else { return }
            pen.insert(text, over: gone, of: before, at: stand)
        }
    }

    /// What was typed last is on its way, so only the workspace knows whether something would be lost.
    private func close() {
        Haptics.shared.play(.soft)
        let seat = self.seat
        rest()
        pen.settled { took in
            guard store.compose?.id == seat else { return }
            guard took else { store.leavesCompose = true; return }
            store.call(ScreenStore.Part.compose.rawValue, "leave", [], seat: seat) { if $0 as? Bool == false, store.compose?.id == seat { store.leavesCompose = true } }
        }
    }

    // MARK: Bar

    @ToolbarContentBuilder private func buttons(_ model: ComposeModel) -> some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Close", sign: "xmark") { close() }
            .labelStyle(.iconOnly).tint(.primary).disabled(model.busy == true)
        }
        ToolbarItem(placement: .confirmationAction) {
            if model.busy == true { ProgressView() } else {
                Button(model.send) { Haptics.shared.play(.light); finish("send") }.fontWeight(.semibold).tint(ready(model) ? Palette.accent : Palette.quiet).disabled(reading > 0).accessibilityIdentifier("compose-send")
            }
        }
    }

    /// Grey as long as it cannot go out. A tap still says what is missing.
    private func ready(_ model: ComposeModel) -> Bool {
        model.problems.isEmpty && !(model.to + model.cc + model.bcc).isEmpty || model.problems.isEmpty && typed.values.contains { $0.contains("@") }
    }

    /// Sends or saves this message and no other. Whoever types an address and presses "Send" means it: the workspace takes
    /// what is not finished along, or says in which line there is no address.
    private func finish(_ name: String) {
        // One message goes out once, however often the button is pressed before the answer.
        guard finishing == nil else { return }
        let seat = self.seat
        finishing = seat
        pen.blur()
        pen.settled { took in
            guard store.compose?.id == seat else { return }
            if !took { finishing = nil }
            // Never without the last words.
            guard took else { say(Self.lost); return }
            let open = typed
            store.call(ScreenStore.Part.compose.rawValue, name, [], seat: seat) { value in
                guard store.compose?.id == seat else { return }
                finishing = nil
                if let wrong = (value as? [String: Any])?["wrong"] as? String { Haptics.shared.play(.error); focus = wrong; return }
                guard value as? Bool == true else { say(Self.lost); return }
                for (line, text) in open { begin(line, PeopleField.rest(of: typed[line] ?? "", after: text)) }
                focus = nil
            }
        }
    }

    private static let lost = "Your last change did not arrive. Try again."

    /// The workspace knows every letter of an address begun, before anything that follows.
    private func begin(_ line: String, _ text: String) {
        guard text != typed[line] ?? "" else { return }
        typed[line] = text
        store.act(.compose, seat: seat, "set", "typed", line, text)
    }

    // MARK: Lines

    private func content(_ model: ComposeModel) -> some View {
        ScrollViewReader { reader in lines(model).onChange(of: model.files.count) { old, new in
            // What was just added is shown, also when the keyboard takes the lower half (Astra F108).
            guard new > old else { return }
            Task { @MainActor in
                // The picker goes, and the keyboard comes back first.
                for wait in [150, 500] {
                    try? await Task.sleep(for: .milliseconds(wait))
                    withAnimation(.snappy) { reader.scrollTo(Self.weightLine, anchor: .bottom) }
                }
            }
        }
        // Next comes the day. The keyboard left it only a gap below the bar (Astra F123).
        .onChange(of: model.delivery?.value) { _, now in
            guard now == "later", store.compose?.id == seat else { return }
            rest()
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(400))
                withAnimation(.snappy) { reader.scrollTo(Self.laterLine) }
            }
        } }
    }

    private static let weightLine = "compose-weight"
    private static let laterLine = "compose-later"

    private func lines(_ model: ComposeModel) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach((model.error.map { [$0] } ?? []) + faults, id: \.self) { error in
                    Label(error, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).padding(.vertical, 12).accessibilityIdentifier("compose-error")
                }
                if let from = model.from { line { choice("From", from, "from") } }
                line {
                    HStack(alignment: .top, spacing: 8) {
                        people("to", "To", model.to, model.problems["to"])
                        if !model.copies {
                            Button("Cc") { Haptics.shared.play(.selection); asksCopies = (field: focus, writes: pen.writes); store.act(.compose, seat: seat, "set", "copies", "") }
                                .foregroundStyle(Palette.quiet).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()).buttonStyle(PressStyle()).accessibilityLabel("Add Cc and Bcc")
                        }
                    }
                }
                if model.copies {
                    line { people("cc", "Cc", model.cc, model.problems["cc"]) }.onAppear { copy() }
                    line { people("bcc", "Bcc", model.bcc, model.problems["bcc"]) }
                }
                line {
                    TextField("Subject", text: $subject, axis: .vertical).lineLimit(1...3).font(.body.weight(.semibold)).focused($focus, equals: "subject").submitLabel(.next)
                        .frame(minHeight: 48).accessibilityIdentifier("compose-subject")
                        .onChange(of: subject) { old, new in tell(old, new) }
                }
                if let delivery = model.delivery, delivery.value == "later" {
                    line {
                        VStack(alignment: .leading, spacing: 2) {
                            DayField(label: "Send", value: delivery.day, time: delivery.time) { store.act(.compose, seat: seat, "set", "at", $0) }.frame(minHeight: 48)
                            if let note = delivery.note { Text(note).font(.footnote).foregroundStyle(Palette.quiet).padding(.bottom, 10) }
                        }
                    }
                    .id(Self.laterLine)
                }
                if let after = model.after, after.value != "none", let task = after.choices.first(where: { $0.id == after.value }) {
                    line {
                        VStack(alignment: .leading, spacing: 2) {
                            Label(task.label, sign: "checkmark.circle").lineLimit(2)
                            if let note = after.note { Text(note).font(.footnote).foregroundStyle(Palette.quiet) }
                        }
                        .font(.subheadline).padding(.vertical, 12)
                    }
                }
                MailField(pen: pen, label: "Message", identifier: "compose-text", enabled: model.busy != true)
                    .overlay(alignment: .topLeading) {
                        if pen.empty { Text("Write something…").foregroundStyle(Palette.quiet).padding(.top, 3).allowsHitTesting(false).accessibilityHidden(true) }
                    }
                    .padding(.vertical, 14)
                    .onChange(of: model.body?.rev) { renew(model) }
                if !model.files.isEmpty || model.originals != nil || reading > 0 { attached(model) }
                if let signature = model.signature, signature.on {
                    Text(signature.text).font(.subheadline).foregroundStyle(Palette.quiet).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityLabel("Signature").accessibilityValue(signature.text)
                }
                if let quoted = model.quoted { quotes(quoted) }
                // A tap below the text writes on.
                Color.clear.frame(height: 160).contentShape(Rectangle()).onTapGesture { pen.focus() }.accessibilityHidden(true)
            }
            .padding(.horizontal, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .disabled(model.busy == true)
    }

    private func line(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            content().frame(maxWidth: .infinity, alignment: .leading)
            Divider()
        }
    }

    private func people(_ id: String, _ label: String, _ list: [ChoiceModel], _ problem: String?) -> some View {
        PeopleField(id: id, label: label, people: list, problem: problem, elsewhere: { pen.writes }, typed: Binding(get: { typed[id] ?? "" }, set: { begin(id, $0) }), focus: $focus, find: { words, done in
            store.call(ScreenStore.Part.compose.rawValue, "find", [words], seat: seat) { done(BarsController.decode([ChoiceModel].self, $0) ?? []) }
        }, set: { text, on, done in person(id, text, on, done) })
    }

    /// Cc takes the hand now that its line is there, unless the hand has gone somewhere else meanwhile.
    private func copy() {
        guard let asked = asksCopies else { return }
        asksCopies = nil
        Task { if focus == asked.field, pen.writes == asked.writes { focus = "cc" } }
    }

    private func person(_ line: String, _ text: String, _ on: Bool, _ done: @escaping (Bool) -> Void) {
        store.call(ScreenStore.Part.compose.rawValue, "person", [line, text, on], seat: seat) { done($0 as? Bool == true) }
    }

    private func choice(_ label: String, _ pick: ComposeModel.Pick, _ name: String) -> some View {
        Menu {
            Picker(label, selection: Binding(get: { pick.value }, set: { Haptics.shared.play(.selection); store.act(.compose, seat: seat, "set", name, $0) })) {
                ForEach(pick.choices) { Text($0.label).tag($0.id) }
            }
        } label: {
            let title = Text(label).foregroundStyle(Palette.quiet)
            let value = HStack(spacing: 8) {
                Text(pick.choices.first { $0.id == pick.value }?.label ?? "").foregroundStyle(.primary).multilineTextAlignment(.leading)
                Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet)
            }
            // The address one writes from is read to its end (Astra F157).
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { title; value }
                VStack(alignment: .leading, spacing: 2) { title; value }.padding(.vertical, 6)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(label).accessibilityValue(pick.choices.first { $0.id == pick.value }?.label ?? "")
    }

    private func tell(_ old: String, _ new: String) {
        var line = new
        // A subject has one line. Return goes on to the text, in words put in at once a break is a space.
        if new.contains(where: \.isNewline) {
            let parts = new.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline), goes = Self.returned(old, parts)
            line = goes ? parts.joined() : parts.filter { !$0.isEmpty }.joined(separator: " ")
            subject = line
            if goes { pen.focus() }
        }
        // Told right here: SwiftUI reports a second change in the same frame to nobody, and a letter typed just before Return was lost.
        // What the sheet took over from the workspace is no news for it.
        guard taken != nil, line != told else { return }
        told = line
        store.act(.compose, seat: seat, "set", "subject", line)
    }

    /// Return only puts a break in, perhaps in place of words chosen before. At the end it is always meant: iOS may correct the
    /// last word with it, and on a busy phone the letters before it arrive in the same step.
    private static func returned(_ old: String, _ parts: [Substring]) -> Bool {
        guard parts.count == 2 else { return false }
        return parts[1].isEmpty || old.hasPrefix(parts[0]) && old.hasSuffix(parts[1]) && parts[0].count + parts[1].count <= old.count
    }

    private func quotes(_ quoted: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { Haptics.shared.play(.selection); withAnimation(.snappy) { quote.toggle() } } label: {
                Image(sign: "ellipsis", 17).font(.footnote.weight(.bold)).foregroundStyle(Palette.quiet)
                    .padding(.horizontal, 12).frame(minHeight: 24).background(Palette.raised, in: Capsule())
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).accessibilityLabel(quote ? "Hide quoted text" : "Show quoted text")
            if quote {
                Text(quoted).foregroundStyle(Palette.quiet).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 14)
                    .overlay(alignment: .leading) { Capsule().fill(Palette.raised).frame(width: 3) }
            }
        }
    }

    // MARK: Files

    private func attached(_ model: ComposeModel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let originals = model.originals {
                Text(originals.title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.quiet)
                ForEach(originals.choices) { file in
                    Answer(value: file.on == true) { store.act(.compose, seat: seat, "set", "original", file.id, $0) } content: { on in
                        Toggle(isOn: on) {
                            HStack(spacing: 8) { Text(file.label).lineLimit(1).truncationMode(.middle); Text(file.detail ?? "").foregroundStyle(Palette.quiet).lineLimit(1).layoutPriority(1) }.font(.subheadline)
                        }
                        .tint(Palette.accent).frame(minHeight: 44)
                    }
                }
            }
            ForEach(model.files) { file in
                HStack(spacing: 12) {
                    Image(sign: file.symbol).foregroundStyle(Palette.quiet).frame(width: 24).accessibilityHidden(true)
                    Text(file.name).lineLimit(1).truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
                    Text(file.size).monospacedDigit().foregroundStyle(Palette.quiet)
                    Button { Haptics.shared.play(.light); store.act(.compose, seat: seat, "detach", file.id) } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.quiet).frame(width: 44, height: 48).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle()).accessibilityLabel("Remove \(file.name)")
                }
                .font(.subheadline).padding(.leading, 12).frame(minHeight: 48)
                .background(Palette.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            HStack(spacing: 8) {
                if reading > 0 { ProgressView() }
                if model.saves == true { Text("Saves when the files are added").font(.footnote).foregroundStyle(Palette.quiet) } else if let weight = model.weight { Text(weight).font(.footnote).monospacedDigit().foregroundStyle(Palette.quiet) }
            }
            .id(Self.weightLine)
        }
        .padding(.vertical, 8)
    }

    /// The server takes 15 MiB with one mail. Something much larger isn't even read.
    nonisolated private static let most = 16 << 20

    /// In place of a type: there is a file, but it could not be read. Without this the workspace speaks of its size.
    nonisolated private static let unread = "unread"
    nonisolated private static func reason(_ url: URL) -> String {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        return size > most ? "application/octet-stream" : unread
    }

    nonisolated private static func read(_ url: URL) -> String? {
        do {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let data = try handle.read(upToCount: most + 1) ?? Data()
            return data.count <= most ? data.base64EncodedString() : nil
        } catch { return nil }
    }

    /// The workspace knows that files are on their way: until the last one is there it neither closes nor saves without them.
    private func expect(_ count: Int) -> String? {
        faults = []
        reading += count
        store.act(.compose, seat: seat, "expect", count)
        return seat
    }

    private func attach(_ urls: [URL]) {
        let seat = expect(urls.count)
        for url in urls {
            Task {
                let made = await Task.detached(priority: .userInitiated) { () -> (type: String, data: String?) in
                    let open = url.startAccessingSecurityScopedResource()
                    defer { if open { url.stopAccessingSecurityScopedResource() } }
                    let facts = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .isDirectoryKey])
                    guard facts?.isDirectory != true, facts?.fileSize ?? 0 <= Self.most, let data = Self.read(url) else { return (Self.reason(url), nil) }
                    return (facts?.contentType?.preferredMIMEType ?? "application/octet-stream", data)
                }.value
                hand(url.lastPathComponent, made.type, made.data, seat)
            }
        }
    }

    private func attach(_ items: [PhotosPickerItem]) {
        let seat = expect(items.count)
        for (index, item) in items.enumerated() {
            let type = item.supportedContentTypes.first { $0.conforms(to: .image) || $0.conforms(to: .movie) } ?? .jpeg
            let name = (type.conforms(to: .movie) ? "Video" : "Photo") + (items.count > 1 ? " \(index + 1)" : "")
            Task {
                guard let file = try? await item.loadTransferable(type: PickedFile.self) else { hand(name, Self.unread, nil, seat); return }
                let text = await Task.detached(priority: .userInitiated) { Self.read(file.url) }.value
                hand(file.name(name, type), text == nil ? Self.reason(file.url) : file.type(type), text, seat)
                file.remove()
            }
        }
    }

    private func attach(_ photo: UIImage) {
        let seat = expect(1)
        Task {
            let text = await Task.detached(priority: .userInitiated) { photo.jpegData(compressionQuality: 0.85)?.base64EncodedString() }.value
            hand("Photo.jpg", "image/jpeg", text, seat)
        }
    }

    private func hand(_ name: String, _ type: String?, _ data: String?, _ seat: String?) {
        // Without data the workspace only hears that this one is not coming. Its answer says why a file is missing.
        store.call(ScreenStore.Part.compose.rawValue, "attach", [name, type ?? "application/octet-stream", data.map { $0 as Any } ?? NSNull()], seat: seat) { value in
            // Another message has its own files, and `take` began to count anew.
            guard store.compose?.id == seat else { return }
            reading = max(0, reading - 1)
            guard value as? Bool != true else { return }
            let why = value as? String
            if why == nil { store.act(.compose, seat: seat, "expect", -1) }
            say("“\(name)” could not be attached. " + (why ?? "Try again."))
        }
    }

    private func say(_ words: String) {
        if !faults.contains(words) { faults.append(words) }
        Haptics.shared.play(.error)
    }

    // MARK: Tools

    private func tools(_ model: ComposeModel) -> some View {
        VStack(spacing: 8) {
            if pen.writes, let suggest = model.suggest { mentions(suggest) }
            HStack(spacing: 0) {
                Button { Haptics.shared.play(.selection); withAnimation(.snappy) { formats.toggle() }; if formats { pen.focus() } } label: {
                    sign("textformat").background(formats ? Palette.well : Color.clear, in: Capsule())
                }
                .accessibilityLabel("Format").accessibilityAddTraits(formats ? .isSelected : []).accessibilityIdentifier("compose-format")
                if formats { MailTools(pen: pen) } else { extras(model); Spacer(minLength: 0) }
                if focus != nil || pen.writes {
                    Button { Haptics.shared.play(.soft); rest() } label: { sign("keyboard.chevron.compact.down") }.accessibilityLabel("Hide keyboard")
                }
            }
            .buttonStyle(.borderless).tint(.primary)
            .padding(.horizontal, 6)
            .modifier(FloatLook())
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .disabled(model.busy == true)
    }

    private func mentions(_ suggest: ComposeModel.Suggest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SuggestionList(rows: suggest.rows, pick: mention).frame(height: min(CGFloat(suggest.rows.count) * SuggestionList.row, 144))
            if let note = suggest.note {
                Text(note).font(.footnote).foregroundStyle(Palette.quiet).padding(.horizontal, 12).padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading).background(Palette.panel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
    }

    @ViewBuilder private func extras(_ model: ComposeModel) -> some View {
        Menu {
            if PhotoTaker.available { Button("Take photo", sign: "camera") { rest(); takesPhoto = true } }
            Button("Photos", sign: "photo.on.rectangle") { picksPhotos = true }
            Button("Files", sign: "folder") { picksFiles = true }
        } label: { sign("paperclip") }
            .accessibilityLabel("Attach").accessibilityIdentifier("compose-attach")
        if let delivery = model.delivery {
            Menu {
                // When it goes out, and how long "Undo" stays, are two questions.
                let when = delivery.choices.filter { Int($0.id) == nil }, undo = delivery.choices.filter { Int($0.id) != nil }
                group("When", when, delivery.value)
                group("Send, with time to undo", undo, delivery.value)
            } label: { sign(delivery.value == "later" ? "clock.fill" : "clock") }
                // Opened upwards, iOS would turn the order around.
                .menuOrder(.fixed)
                .accessibilityLabel("Delivery").accessibilityValue(delivery.choices.first { $0.id == delivery.value }?.label ?? "").accessibilityIdentifier("compose-delivery")
        }
        if let signature = model.signature {
            Menu {
                Toggle("Signature", isOn: Binding(get: { signature.on }, set: { Haptics.shared.play(.selection); store.act(.compose, seat: seat, "set", "signature", "", $0) }))
                if let kinds = model.signatures { entries("Which one", kinds, "slot") }
            } label: { sign("signature") }
                .accessibilityLabel("Signature").accessibilityValue(signature.on ? "On" : "Off")
        } else if let kinds = model.signatures { menu("Signature", kinds, "slot", symbol: "signature") }
        if let after = model.after { menu("After sending", after, "after", symbol: after.value == "none" ? "checkmark.circle" : "checkmark.circle.fill") }
    }

    private func sign(_ name: String) -> some View {
        Image(sign: name).font(.title3).foregroundStyle(.primary).dynamicTypeSize(...DynamicTypeSize.accessibility1).frame(width: 48, height: 48).contentShape(Rectangle())
    }

    private func menu(_ label: String, _ pick: ComposeModel.Pick, _ name: String, symbol: String) -> some View {
        Menu { entries(label, pick, name) } label: { sign(symbol) }
            .accessibilityLabel(label).accessibilityValue(pick.choices.first { $0.id == pick.value }?.label ?? "").accessibilityIdentifier("compose-" + name)
    }

    /// Its choices stand directly in the section: a picker in between takes the heading away.
    private func group(_ title: String, _ choices: [ChoiceModel], _ value: String) -> some View {
        Section(title) {
            ForEach(choices) { choice in
                Toggle(choice.label, isOn: Binding(get: { choice.id == value }, set: { _ in Haptics.shared.play(.selection); store.act(.compose, seat: seat, "set", "delivery", choice.id) }))
            }
        }
    }

    private func entries(_ label: String, _ pick: ComposeModel.Pick, _ name: String) -> some View {
        Picker(label, selection: Binding(get: { pick.value }, set: { Haptics.shared.play(.selection); store.act(.compose, seat: seat, "set", name, $0) })) {
            ForEach(pick.choices) { choice in
                Text(choice.label).tag(choice.id)
            }
        }
        .pickerStyle(.inline)
    }
}
