// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AVFoundation
import NaturalLanguage
import SwiftUI

/// What stands around a conversation (apps/web/src/mobile/NativeChat.tsx). What was said arrives as `TurnsPatch`.
struct ChatModel: Decodable, Equatable {
    struct Waiting: Decodable, Equatable, Identifiable { let id: String; let text: String }
    struct Focus: Decodable, Equatable { let at: String; let rev: Int }
    /// The text belongs to one chat. When that or `rev` changes, the field takes it over.
    /// `over`: what the workspace knew to stand in the field when it put this there (`AskSheet.merged`).
    struct Draft: Decodable, Equatable { let id: String; let text: String; let rev: Int; let over: [String]? }
    struct ContextReading: Decodable, Equatable { let part: Double; let label: String; let detail: String }
    struct Field: Decodable, Equatable {
        let context: ContextReading?
        let placeholder: String; let draft: Draft; let suggest: [RowModel]; let chips: [ChoiceModel]; let menu: [ChoiceModel]
        let model: String?; let logo: String?; let running: Bool?; let send: Bool; let write: Bool
    }
    let page: String; let title: String; let loading: Bool?; let empty: EmptyModel?; let error: String?; let detail: String?
    let notes: [NoteModel]; let queue: [Waiting]; let approval: ApprovalModel?; let focus: Focus?
    /// Without a field there is only reading.
    let field: Field?
}

struct TurnModel: Decodable, Equatable, Identifiable {
    struct Run: Decodable, Equatable { let t: String; let link: String? }
    struct Step: Decodable, Equatable, Identifiable {
        let id: String; let label: String; let state: String; let target: String?; let count: Int?; let failed: String?
        let items: [String]?; let output: String?; let cut: Bool?; let open: Bool?; let undo: String?; let note: String?
    }
    struct Artifact: Decodable, Equatable { let title: String; let detail: String; let symbol: String }
    struct Piece: Decodable, Equatable, Identifiable {
        let id: String; let blocks: [AskModel.Block]?; let steps: [Step]?; let thought: [AskModel.Block]?; let artifact: Artifact?
    }
    struct Version: Decodable, Equatable { let at: Int; let count: Int; let label: String? }
    /// `since` counts milliseconds from 1970. Without `open` there are no details to unfold.
    struct Activity: Decodable, Equatable { let label: String; let live: Bool?; let needs: Bool?; let count: String?; let since: Double?; let open: Bool? }
    let id: String; let kind: String; let runs: [Run]?; let tag: String?; let about: String?; let label: String?
    let pieces: [Piece]?; let version: Version?; let activity: Activity?; let meta: String?; let lines: [String]?
    let notes: [NoteModel]?; let tools: [ChoiceModel]?
}

struct TurnsPatch: Decodable { let page: String; let chat: String; let order: [String]; let set: [TurnModel] }

/// One message, observed alone: while an answer grows, only its own view is drawn again.
@MainActor @Observable
final class Turn: Identifiable {
    let id: String
    var model: TurnModel
    init(_ model: TurnModel) { id = model.id; self.model = model }
}

/// What was said, in its order.
@MainActor @Observable
final class ChatTurns {
    private(set) var chat = ""
    private(set) var all: [Turn] = []
    /// Grows with every change, so the view can follow the newest words.
    private(set) var beat = 0
    @ObservationIgnored private var held: [String: Turn] = [:]

    /// False when a message is missing that was never sent.
    func take(_ patch: TurnsPatch) -> Bool {
        for next in patch.set { if let turn = held[next.id] { turn.model = next } else { held[next.id] = Turn(next) } }
        let order = patch.order.compactMap { held[$0] }
        if order.count != held.count { let keep = Set(patch.order); held = held.filter { keep.contains($0.key) } }
        if all.map(\.id) != patch.order { all = order }
        if chat != patch.chat { chat = patch.chat }
        beat += 1
        return order.count == patch.order.count
    }

    /// Something in it became taller without new words: a picture arrived.
    func grew() { beat += 1 }

    func clear() { held = [:]; all = []; chat = "" }
}

/// Reads an answer aloud with the voice of the system. A second tap stops it.
@MainActor @Observable
final class Speaker: NSObject, AVSpeechSynthesizerDelegate {
    /// The message being read.
    private(set) var reading: String?
    @ObservationIgnored private let voice = AVSpeechSynthesizer()
    @ObservationIgnored private var current: AVSpeechUtterance?
    @ObservationIgnored private var live: NSObjectProtocol?
    /// The text to read comes from the workspace and takes a moment. If something else was wanted since, it comes too late.
    @ObservationIgnored private var wish = 0

    override init() {
        super.init()
        voice.delegate = self
        // A recording begins: it must not hear this, and the sound is its own from now on.
        live = NotificationCenter.default.addObserver(forName: RecordingStatus.live, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.stop(giveBack: false) }
        }
    }
    deinit { if let live { NotificationCenter.default.removeObserver(live) } }

    /// What `read` has to bring along.
    func ask() -> Int { wish += 1; return wish }

    /// False: something records, and reading aloud would end it.
    func read(_ text: String, of id: String, wish: Int) -> Bool {
        guard wish == self.wish else { return true }
        stop()
        guard !RecordingStatus.on else { return false }
        guard !text.isEmpty else { return true }
        let next = AVSpeechUtterance(string: text)
        if let language = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue, Locale.current.language.languageCode?.identifier != language {
            next.voice = AVSpeechSynthesisVoice.speechVoices().first { $0.language.hasPrefix(language) }
        }
        // Loud also when the phone is set to silent: the tap asked for it.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: .duckOthers)
        current = next
        reading = id
        voice.speak(next)
        return true
    }

    func stop(giveBack: Bool = true) {
        wish += 1
        guard reading != nil else { return }
        current = nil
        reading = nil
        voice.stopSpeaking(at: .immediate)
        if giveBack { rest() }
    }

    private func rest() { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let ended = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let current = self.current, ObjectIdentifier(current) == ended else { return }
            self.current = nil
            self.reading = nil
            self.rest()
        }
    }
}

/// A conversation: what was said, what waits for a decision, and the field for the next message.
struct ChatScreen: View {
    let store: ScreenStore
    @State private var speaker = Speaker()
    /// The end of the conversation is on the screen, so new words pull it along.
    @State private var atEnd = true
    @State private var writing = false
    /// On the way to a message that was searched for. Until it is there, new words don't pull to the end.
    @State private var leap: Task<Void, Never>?
    @State private var place = Place()
    @Environment(\.dynamicTypeSize) private var type

    /// Where the content begins, read while a finger moves it. Nothing is drawn from it, so nothing observes it.
    private final class Place { var top: CGFloat = 0; var left = Date.distantPast }

    private static let end = "end"
    static let card = RoundedRectangle(cornerRadius: 20, style: .continuous)

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                // Not a lazy stack: it only guesses the height of what is out of sight. In a conversation longer than the screen
                // "Scroll to latest" then never came to rest, and the app froze.
                VStack(alignment: .leading, spacing: 18) {
                    if let model = store.chat { content(model) } else { ProgressView().frame(maxWidth: .infinity).padding(.top, 48) }
                    Color.clear.frame(height: 1).id(Self.end).accessibilityHidden(true)
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 8)
                // Read from where the content ends. A mark that appears and disappears in a lazy stack redraws the stack,
                // which takes the mark away again: that never came to rest.
                .background {
                    GeometryReader { room in
                        let near = room.frame(in: .scrollView).maxY - (room.bounds(of: .scrollView)?.height ?? 0) < 60
                        Color.clear.onChange(of: near, initial: true) { _, near in
                            if !near { place.left = .now }
                            if atEnd != near { atEnd = near }
                        }
                            .onChange(of: room.frame(in: .scrollView).minY, initial: true) { _, top in place.top = top }
                    }
                }
            }
            .defaultScrollAnchor(store.turns.all.isEmpty ? .top : .bottom)
            .scrollDismissesKeyboard(.interactively)
            .id(store.turns.chat)
            // At the edge, where lines end: in the middle it lay on the words.
            .overlay(alignment: .bottomTrailing) { if !atEnd, !store.turns.all.isEmpty { latest(reader) } }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let field = store.chat?.field { ChatComposer(store: store, field: field, writing: $writing) { atEnd = true; toEnd(reader, animated: true) } }
            }
            .onChange(of: store.turns.beat) { if atEnd, leap == nil { toEnd(reader, animated: false) } }
            .onChange(of: store.chat?.approval?.key) { _, key in if key != nil, atEnd, leap == nil { toEnd(reader, animated: true) } }
            // Requests arrive after the words, also in an answer that has some. Unfolding them must not move what is being read.
            .onChange(of: requests) { old, now in if now > old, atEnd { toEnd(reader, animated: true) } }
            .onChange(of: store.chat?.focus, initial: true) { _, focus in
                if let focus { go(to: focus.at, reader) }
            }
            // Larger text makes every message taller: whoever read the end stays there (Astra F150). The end may have left
            // the screen by the same change, a moment before this is called.
            .onChange(of: type) {
                guard atEnd || Date.now.timeIntervalSince(place.left) < 0.5, leap == nil else { return }
                let chat = store.turns.chat
                Task {
                    for pause in [60, 300] {
                        try? await Task.sleep(for: .milliseconds(pause))
                        if store.turns.chat == chat, leap == nil { toEnd(reader, animated: false) }
                    }
                }
            }
            .onChange(of: writing) { _, on in
                // The keyboard takes half the screen: the last words move up with the field.
                guard on, atEnd else { return }
                let chat = store.turns.chat, top = place.top
                Task {
                    try? await Task.sleep(for: .milliseconds(300))
                    // Pushed up meanwhile, or another chat: what is being read stays where it is.
                    if store.turns.chat == chat, place.top < top + 24 { toEnd(reader, animated: true) }
                }
            }
        }
        .background(Palette.ground.ignoresSafeArea())
        .environment(\.openURL, OpenURLAction { url in
            if ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { return .systemAction }
            // Everything else is a thing of Based: a page, a source, a task.
            Haptics.shared.play(.soft)
            store.act(.chat, "link", url.absoluteString)
            return .handled
        })
        .onChange(of: store.turns.chat) { speaker.stop() }
        .onDisappear { speaker.stop(); leap?.cancel(); leap = nil }
    }

    /// To a message, as soon as it is there: in a long conversation it arrives after the screen.
    private func go(to turn: String, _ reader: ScrollViewProxy) {
        leap?.cancel()
        leap = Task {
            for _ in 0..<24 {
                try? await Task.sleep(for: .milliseconds(250))
                if Task.isCancelled { return }
                guard store.turns.all.contains(where: { $0.id == turn }) else { continue }
                withAnimation(.snappy) { reader.scrollTo(turn, anchor: .top) }
                // Until it has arrived there, the end is still on the screen.
                try? await Task.sleep(for: .milliseconds(500))
                break
            }
            if !Task.isCancelled { leap = nil }
        }
    }

    private var requests: Int { store.asked.values.reduce(0) { $0 + 1 + ($1.waits ?? 0) } }

    private func toEnd(_ reader: ScrollViewProxy, animated: Bool) {
        if animated { withAnimation(.snappy) { reader.scrollTo(Self.end, anchor: .bottom) } } else { reader.scrollTo(Self.end, anchor: .bottom) }
    }

    private func latest(_ reader: ScrollViewProxy) -> some View {
        Button { Haptics.shared.play(.soft); toEnd(reader, animated: true) } label: {
            Image(systemName: "arrow.down").font(.body.weight(.semibold)).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Circle())
        }
        .tint(.primary)
        .modifier(FloatLook())
        .padding(.bottom, 10).padding(.trailing, 12)
        .transition(.opacity)
        .accessibilityLabel("Scroll to latest").accessibilityIdentifier("chat-latest")
    }

    @ViewBuilder private func content(_ model: ChatModel) -> some View {
        if let detail = model.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).padding(.horizontal, 4) }
        if model.loading == true { ProgressView().frame(maxWidth: .infinity).padding(.top, 48) }
        else if let empty = model.empty { EmptyScreen(model: empty, symbol: "bubble.left", figure: ("call", "sky")).padding(.top, 48) }
        ForEach(store.turns.all) { TurnView(store: store, turn: $0, speaker: speaker) }
        ForEach(model.queue) { waiting($0) }
        if let approval = model.approval { ApprovalCard(store: store, part: .chat, model: approval).id(approval.key).padding(16).background(Palette.card, in: Self.card) }
        ForEach(model.notes) { note in
            NoteCard(note: note) { store.act(.chat, "button", note.id, $0.id) }.padding(16).background(Palette.card, in: Self.card)
        }
        if let error = model.error { Label(error, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).padding(.horizontal, 4) }
    }

    /// Written while Based still answered. It goes out next, unless one sends it now.
    private func waiting(_ item: ChatModel.Waiting) -> some View {
        HStack(spacing: 4) {
            Spacer(minLength: 32)
            // Whole, like a message that was sent: "Send now" and "Remove" are about all of it.
            Text(item.text).fixedSize(horizontal: false, vertical: true).foregroundStyle(Palette.quiet)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Palette.raised, lineWidth: 1.5) }
            Menu {
                Button("Send now", sign: "arrow.up") { Haptics.shared.play(.soft); store.act(.chat, "now", item.id) }
                Button("Remove", sign: "trash", role: .destructive) { Haptics.shared.play(.light); store.act(.chat, "drop", item.id) }
            } label: { Image(sign: "ellipsis").foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle()) }
            .accessibilityLabel("Queued message").padding(.trailing, -10)
        }
    }
}

// MARK: One message

private struct TurnView: View {
    let store: ScreenStore
    let turn: Turn
    let speaker: Speaker
    /// Wanted to read aloud while something records.
    @State private var busy = false

    var body: some View {
        let model = turn.model
        Group {
            switch model.kind {
            case "ask": AskedView(store: store, model: model, use: use)
            case "mark": MarkView(store: store, model: model)
            default: AnsweredView(store: store, model: model, reading: speaker.reading == model.id, use: use)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .id(model.id)
        .alert("Stop the recording first. Then this can be read aloud.", isPresented: $busy) { Button("OK", role: .cancel) {} }
    }

    /// The workspace knows the text: copying and reading come back as an errand.
    private func use(_ tool: String) {
        Haptics.shared.play(.soft)
        if tool == "speak", speaker.reading == turn.id { speaker.stop(); return }
        let wish = tool == "speak" ? speaker.ask() : 0
        // With the version that stands here: the workspace may have turned to another one already.
        store.call(ScreenStore.Part.chat.rawValue, "tool", [turn.id, tool, turn.model.version?.at ?? 0]) { value in
            guard let errand = value as? [String: Any] else { return }
            if let text = errand["copy"] as? String { UIPasteboard.general.string = text; Haptics.shared.play(.success) }
            if let text = errand["speak"] as? String { if !speaker.read(text, of: turn.id, wish: wish) { Haptics.shared.play(.warning); busy = true } }
        }
    }
}

private struct ToolButtons: View {
    let tools: [ChoiceModel]
    var reading = false
    let use: (String) -> Void
    var body: some View {
        ForEach(tools) { tool in
            Button { use(tool.id) } label: {
                if tool.id == "speak", reading { Label("Stop reading", sign: "stop.circle") } else { Label(tool.label, sign: tool.symbol ?? "circle") }
            }
            .disabled(tool.disabled == true)
        }
    }
}

/// One's own message: on the right, held for what can be done with it.
private struct AskedView: View {
    let store: ScreenStore
    let model: TurnModel
    let use: (String) -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if let about = model.about {
                Button { Haptics.shared.play(.soft); store.act(.chat, "about", model.id) } label: {
                    Label(about, sign: "doc.text").font(.subheadline).lineLimit(1).foregroundStyle(Palette.quiet).frame(minHeight: 32).contentShape(Rectangle().inset(by: -6))
                }
                .buttonStyle(PressStyle()).accessibilityLabel("About \(about)")
            }
            VStack(alignment: .leading, spacing: 4) {
                if let tag = model.tag { Label(tag, sign: "magnifyingglass").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet) }
                Text(words).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 16).padding(.vertical, 11)
            .background(Palette.raised, in: Self.shape)
            .contentShape(.contextMenuPreview, Self.shape)
            .contextMenu { ToolButtons(tools: model.tools ?? [], use: use) }
            .accessibilityIdentifier("chat-asked")
            if let activity = model.activity { ActivityLine(store: store, id: model.id, model: activity).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 12) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 48)
    }

    private static let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)

    private var words: AttributedString {
        (model.runs ?? []).reduce(into: AttributedString()) { all, run in
            var piece = AttributedString(run.t)
            if let link = run.link { piece.link = URL(string: link) }
            all += piece
        }
    }
}

/// From here on only the summary counts for the model.
private struct MarkView: View {
    let store: ScreenStore
    let model: TurnModel
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { Haptics.shared.play(.selection); withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Text(model.label ?? "").multilineTextAlignment(.leading)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).rotationEffect(.degrees(open ? 180 : 0))
                }
                .font(.subheadline).foregroundStyle(Palette.quiet).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).accessibilityValue(open ? "Expanded" : "Collapsed")
            if open { ForEach(model.pieces ?? []) { AnswerView(blocks: $0.blocks ?? [], store: store).foregroundStyle(Palette.quiet) } }
        }
    }
}

/// What Based is doing, or how long it took. A tap shows the steps.
private struct ActivityLine: View {
    let store: ScreenStore
    let id: String
    let model: TurnModel.Activity

    var body: some View {
        if let open = model.open {
            Button { Haptics.shared.play(.selection); store.act(.chat, "details", id) } label: { line(open) }
                .buttonStyle(PressStyle()).accessibilityValue(open ? "Expanded" : "Collapsed").accessibilityIdentifier("chat-activity")
        } else { line(nil) }
    }

    private func line(_ open: Bool?) -> some View {
        HStack(spacing: 8) {
            if model.needs == true { StateMark(state: "needs") } else if model.live == true { StateMark(state: "running") }
            Text(model.label).lineLimit(1)
            if let count = model.count { Text(count).lineLimit(1).truncationMode(.tail) }
            if model.live == true, model.needs != true, let since = model.since { Text(Date(timeIntervalSince1970: since / 1000), style: .timer).monospacedDigit().accessibilityHidden(true) }
            if let open { Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).rotationEffect(.degrees(open ? 180 : 0)) }
        }
        .font(.subheadline).foregroundStyle(Palette.quiet).frame(minHeight: 32, alignment: .leading).contentShape(Rectangle().inset(by: -6))
    }
}

private struct AnsweredView: View {
    let store: ScreenStore
    let model: TurnModel
    let reading: Bool
    let use: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let activity = model.activity { ActivityLine(store: store, id: model.id, model: activity) }
            ForEach(model.pieces ?? []) { piece($0) }
            if let asked = store.asked[model.id] { RequestCards(store: store, model: asked) }
            ForEach(Array((model.lines ?? []).enumerated()), id: \.offset) { _, line in Text(line).font(.footnote).foregroundStyle(Palette.quiet) }
            ForEach(model.notes ?? []) { note in
                NoteCard(note: note) { store.act(.chat, "note", model.id, note.id, $0.id) }.padding(16).background(Palette.card, in: ChatScreen.card)
            }
            if let meta = model.meta { Text(meta).font(.footnote).monospacedDigit().foregroundStyle(Palette.quiet) }
            if model.version != nil || model.tools?.isEmpty == false { foot }
        }
    }

    @ViewBuilder private func piece(_ piece: TurnModel.Piece) -> some View {
        if let blocks = piece.blocks { AnswerView(blocks: blocks, store: store) }
        if let steps = piece.steps { StepsView(store: store, turn: model.id, steps: steps) }
        if let thought = piece.thought {
            AnswerView(blocks: thought, store: store).font(.subheadline).foregroundStyle(Palette.quiet).padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Palette.raised).frame(width: 3) }
        }
        if let artifact = piece.artifact {
            Button { Haptics.shared.play(.soft); store.act(.chat, "artifact", model.id, piece.id, model.version.map { $0.at as Any } ?? NSNull()) } label: {
                HStack(spacing: 12) {
                    Image(sign: artifact.symbol).font(.title3).foregroundStyle(Palette.quiet).frame(width: 28).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(artifact.title).fontWeight(.medium).lineLimit(1)
                        Text(artifact.detail).font(.subheadline).foregroundStyle(Palette.quiet)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).accessibilityHidden(true)
                }
                .padding(.horizontal, 16).padding(.vertical, 12).background(Palette.card, in: ChatScreen.card).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).accessibilityIdentifier("chat-artifact")
        }
    }

    /// Copying is one tap, everything else one more.
    private var foot: some View {
        HStack(spacing: 0) {
            let tools = model.tools ?? []
            if let copy = tools.first(where: { $0.id == "copy" }) {
                Button { use(copy.id) } label: { sign(copy.symbol ?? "doc.on.doc") }.buttonStyle(PressStyle()).accessibilityLabel(copy.label)
            }
            if reading { Button { use("speak") } label: { sign("stop.circle") }.buttonStyle(PressStyle()).accessibilityLabel("Stop reading") }
            let rest = tools.filter { $0.id != "copy" }
            if !rest.isEmpty {
                Menu { ToolButtons(tools: rest, reading: reading, use: use) } label: { sign("ellipsis") }
                    .accessibilityLabel("Answer options").accessibilityIdentifier("chat-options")
            }
            if let version = model.version {
                Spacer(minLength: 8)
                step("chevron.backward", "Previous version", version.at - 1, version.at > 0)
                Text("\(version.at + 1) of \(version.count)").font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet)
                    .accessibilityLabel(["Version \(version.at + 1) of \(version.count)", version.label].compactMap { $0 }.joined(separator: ", "))
                step("chevron.forward", "Next version", version.at + 1, version.at < version.count - 1)
            }
        }
        .padding(.leading, -12).padding(.vertical, -6)
    }

    private func sign(_ symbol: String) -> some View {
        Image(sign: symbol, 20).font(.callout).foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
    }

    private func step(_ symbol: String, _ label: String, _ at: Int, _ can: Bool) -> some View {
        Button { Haptics.shared.play(.selection); store.act(.chat, "version", model.id, at) } label: { sign(symbol).opacity(can ? 1 : 0.35) }
            .buttonStyle(PressStyle()).disabled(!can).accessibilityLabel(label)
    }
}

/// What was done, one row each. A tap shows what came of it.
private struct StepsView: View {
    let store: ScreenStore
    let turn: String
    let steps: [TurnModel.Step]
    @State private var open: Set<String> = []
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(spacing: 0) {
            ForEach(steps) { step in
                VStack(alignment: .leading, spacing: 8) {
                    if hasMore(step) {
                        Button { Haptics.shared.play(.selection); withAnimation(.snappy) { if open.remove(step.id) == nil { open.insert(step.id) } } } label: { line(step) }.buttonStyle(PressStyle())
                            .accessibilityValue(open.contains(step.id) ? "Expanded" : "Collapsed")
                    } else { line(step) }
                    if let failed = step.failed { Text(failed).font(.subheadline).foregroundStyle(Palette.quiet).lineLimit(open.contains(step.id) ? nil : 2).padding(.leading, 34) }
                    if open.contains(step.id) {
                        ForEach(Array((step.items ?? []).enumerated()), id: \.offset) { _, item in Text(item).font(.subheadline).foregroundStyle(Palette.quiet).padding(.leading, 34) }
                        if let output = step.output { Text(output).font(.footnote.monospaced()).foregroundStyle(Palette.quiet).textSelection(.enabled).padding(.leading, 34) }
                        if step.cut == true { small("Show all") { store.act(.chat, "whole", turn, step.id) }.padding(.leading, 34) }
                    }
                    if let note = step.note { Text(note).font(.subheadline).foregroundStyle(Palette.quiet).padding(.leading, 34) }
                    if step.open == true || step.undo != nil { buttons(step).padding(.leading, 34) }
                }
                .padding(.horizontal, 14).padding(.vertical, 4)
                if step.id != steps.last?.id { Divider().padding(.leading, 48).padding(.trailing, 14) }
            }
        }
        .background(Palette.card, in: ChatScreen.card)
        .accessibilityElement(children: .contain).accessibilityIdentifier("chat-steps")
    }

    private func hasMore(_ step: TurnModel.Step) -> Bool { step.output?.isEmpty == false || step.items?.isEmpty == false || folds(step.failed ?? "") }
    /// More than the two lines that stand there anyway.
    private func folds(_ failed: String) -> Bool { failed.count > (type.isAccessibilitySize ? 24 : 60) || failed.contains("\n") }

    private func line(_ step: TurnModel.Step) -> some View {
        HStack(spacing: 10) {
            StateMark(state: step.state).frame(width: 24)
            (Text(step.label) + Text(step.target.map { " " + $0 } ?? "").foregroundStyle(Palette.quiet)).lineLimit(2).multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            if let count = step.count { Text("\(count)").monospacedDigit().foregroundStyle(Palette.quiet) }
            if hasMore(step) {
                Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.quiet).rotationEffect(.degrees(open.contains(step.id) ? 180 : 0)).accessibilityHidden(true)
            }
        }
        .font(.subheadline).frame(minHeight: 44).contentShape(Rectangle())
    }

    private func buttons(_ step: TurnModel.Step) -> some View {
        HStack(spacing: 8) {
            if step.open == true { small("Open") { store.act(.chat, "open", turn, step.id) } }
            if let undo = step.undo { small("Undo") { store.act(.chat, "undo", turn, step.id) }.disabled(undo == "busy").opacity(undo == "busy" ? 0.4 : 1) }
        }
    }

    private func small(_ label: String, _ press: @escaping () -> Void) -> some View {
        Button { Haptics.shared.play(.soft); press() } label: {
            Text(label).font(.subheadline.weight(.semibold)).padding(.horizontal, 14).frame(minHeight: 34).background(Palette.raised, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
    }
}

// MARK: Field

/// The field at the bottom. The text lives in the workspace: it knows "@", "/" and the draft of every chat.
private struct ChatComposer: View {
    let store: ScreenStore
    let field: ChatModel.Field
    @Binding var writing: Bool
    let sent: () -> Void
    @State private var text = ""
    @State private var showContext = false
    @State private var from: ChatModel.Draft?
    /// Text put in by the workspace. It knows that one already.
    @State private var given: String?
    @State private var dictation = Dictation()
    @FocusState private var focus: Bool
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !field.suggest.isEmpty { suggestions }
            DictateFault(dictation: dictation)
            VStack(alignment: .leading, spacing: 2) {
                if !field.chips.isEmpty { FieldChips(chips: field.chips) { store.act(.chat, "chip", $0) } }
                HStack(alignment: .bottom, spacing: 4) {
                    TextField(FieldHint.shown(field.placeholder, listening: dictation.on, at: type), text: $text, axis: .vertical).lineLimit(1...7).focused($focus)
                        .padding(.vertical, 8).disabled(!field.write).accessibilityLabel(field.placeholder).accessibilityIdentifier("chat-field")
                    if let reading = field.context {
                        Button { showContext = true } label: {
                            PartRing(part: reading.part).frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle()).accessibilityLabel(reading.label).accessibilityValue(reading.detail)
                        .accessibilityIdentifier("chat-context-usage")
                        .alert(reading.label, isPresented: $showContext) {
                            Button("Done", role: .cancel) {}
                        } message: { Text(reading.detail) }
                    }
                }
                HStack(spacing: 4) {
                    if !field.menu.isEmpty {
                        FieldMenu(items: field.menu, name: "chat-menu") { item, choice in
                            if let choice { store.act(.chat, "menu", item, choice) } else { store.act(.chat, "menu", item) }
                        }
                    }
                    Button { Haptics.shared.play(.soft); Caret.mention(in: $text, writing: focus); focus = true } label: { sign("at") }
                        .buttonStyle(PressStyle()).disabled(!field.write).opacity(field.write ? 1 : 0.4).accessibilityLabel("Mention")
                    if let model = field.model {
                        Button { Haptics.shared.play(.soft); focus = false; store.act(.chat, "model") } label: {
                            HStack(spacing: 4) { if let logo = field.logo { Image(sign: logo, 18) }; Text(model).lineLimit(1); Image(systemName: "chevron.down").font(.caption2.weight(.semibold)) }
                                .font(.subheadline).foregroundStyle(Palette.quiet).frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle()).padding(.leading, 4).accessibilityLabel("Model").accessibilityValue(model).accessibilityIdentifier("chat-model")
                    }
                    Spacer(minLength: 0)
                    DictateButton(dictation: dictation, store: store, part: "chat", seat: field.draft.id, enabled: field.write, text: $text, writing: focus)
                    go
                }
                .dynamicTypeSize(FieldHint.row)
            }
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 4)
            .background(Palette.card, in: Self.shape)
            .overlay { Self.shape.strokeBorder(Palette.raised, lineWidth: 1) }
        }
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 8)
        .background(Palette.ground)
        .onAppear { take(field.draft) }
        .onChange(of: field.draft) { _, next in take(next) }
        .onChange(of: focus) { _, on in writing = on }
        .onDisappear { dictation.stop() }
        .onChange(of: text) { old, new in
            dictation.changed(new)
            let own = new != given
            given = nil
            if own { store.act(.chat, seat: from?.id, "type", new, Caret.place(in: new) ?? AskSheet.cursor(old, new)) }
        }
    }

    private static let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func take(_ draft: ChatModel.Draft) {
        guard draft.id != from?.id || draft.rev != from?.rev else { return }
        let same = from?.id == draft.id
        // Another chat: what is said now was not meant for it.
        if !same { dictation.stop() }
        // Something else than the workspace knew: written on since, or corrected by iOS as the keyboard went after sending.
        // Only a hand that is in the field has written on.
        let known = !same || (draft.over?.contains(text) ?? true)
        let next = same && focus ? AskSheet.merged(text, draft.text, over: draft.over) : draft.text
        // Put in while one is writing ("Edit message", a command): the hand goes on from there.
        if same, !draft.text.isEmpty { focus = true }
        from = draft
        guard text != next else { return }
        // If the workspace heard something else, it hears now what stands here.
        given = known ? next : nil
        text = next
    }

    private func sign(_ symbol: String) -> some View {
        Image(sign: symbol).font(.body.weight(.medium)).foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(Rectangle())
    }

    /// Sends what is written. While Based answers and nothing is written, it stops the answer.
    @ViewBuilder private var go: some View {
        let stops = field.running == true && empty, off = dictation.serverBusy || !stops && (empty || !field.send || !field.write)
        Button {
            if stops { Haptics.shared.play(.medium); store.act(.chat, seat: field.draft.id, "stop"); return }
            Haptics.shared.play(.soft)
            dictation.stop()
            // To the chat it was written in, even if another one opens at this moment.
            // And only once: `rev` says whether this field still shows what was sent already.
            store.act(.chat, seat: from?.id, "send", text, from?.rev ?? -1)
            focus = false
            sent()
        } label: {
            Image(sign: stops ? "stop.fill" : "arrow.up", 17).font(stops ? .footnote.weight(.semibold) : .body.weight(.semibold))
                .foregroundStyle(stops ? Color(uiColor: .systemBackground) : .white)
                .frame(width: 36, height: 36).background(stops ? Color.primary : Palette.action.opacity(off ? 0.4 : 1), in: Circle())
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).disabled(off).padding(.trailing, -10)
        .accessibilityLabel(stops ? "Stop" : field.running == true ? "Queue message" : "Send").accessibilityIdentifier("chat-send")
    }

    private var suggestions: some View {
        SuggestRows(rows: field.suggest) { store.tap(.chat, $0) }
            .background(Palette.card, in: ChatScreen.card).clipShape(ChatScreen.card)
            .overlay { ChatScreen.card.strokeBorder(Palette.raised, lineWidth: 1) }
            .accessibilityElement(children: .contain).accessibilityIdentifier("chat-suggestions")
            // The field below gets its height first.
            .layoutPriority(-1)
    }
}
