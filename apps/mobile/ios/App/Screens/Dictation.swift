// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AVFoundation
import Speech
import SwiftUI

/// iOS recognition or, after a separate choice, a draft transcribed by the user's Based server.
@MainActor @Observable
final class Dictation {
    private(set) var on = false
    /// From the first tap until the last word stands in the field, whichever way it is transcribed.
    private(set) var open = false
    private(set) var serverBusy = false
    private(set) var processing = false
    private(set) var target: String?
    @ObservationIgnored private var sendVoice: ((String, ((Any?) -> Void)?) -> Void)?
    @ObservationIgnored private var pendingLanguage: String?
    @ObservationIgnored private var pendingCaret: Int?

    func prepare(store: ScreenStore, part: String, seat: String?, text: String, caret: Int?, language: String?, put: @escaping (String) -> Void) {
        stop()
        fault = nil
        locked = false
        guard !RecordingStatus.on else { fault = "A recording is running. Stop it to dictate."; return }
        #if DEBUG
        if Self.rehearsed != nil { toggle(text, at: caret, language: language, put: put); return }
        #endif
        let mine = turn
        let ticket = UUID().uuidString
        serverBusy = true
        open = true
        pendingLanguage = language
        pendingCaret = caret
        words = DictatedText(text, at: caret)
        wrote = text
        self.put = put
        sendVoice = { [weak store] action, done in
            guard let store else { done?(nil); return }
            store.call(part, "dictate", [action, ticket], seat: seat, done)
        }
        sendVoice?("prepare") { [weak self] reply in
            guard let self, mine == self.turn else { return }
            self.target = reply as? String ?? ""
        }
    }

    func usePhone() {
        guard let wrote, let put else { stop(); return }
        toggle(wrote, at: pendingCaret, language: pendingLanguage, put: put)
    }

    func useServer() {
        guard let target, !target.isEmpty, !RecordingStatus.on else { stop(); return }
        self.target = nil
        let mine = turn
        on = true
        NotificationCenter.default.post(name: RecordingStatus.live, object: self)
        sendVoice?("start") { [weak self] reply in
            guard let self, self.turn == mine else { return }
            guard let result = reply as? [String: String], let text = result["text"], !text.isEmpty else {
                self.fail((reply as? [String: String])?["error"] ?? "No draft received. Try dictating again.")
                return
            }
            self.words.hear(text)
            self.write()
            self.stop()
        }
    }

    func finishServer() {
        guard on, !processing else { return }
        processing = true
        on = false
        sendVoice?("finish", nil)
    }
    /// Why it does not listen. `locked`: only the settings of iOS help.
    private(set) var fault: String?
    private(set) var locked = false
    /// What it put into the field last. Anything else there was written by hand.
    @ObservationIgnored private(set) var wrote: String?

    @ObservationIgnored private var words = DictatedText("")
    @ObservationIgnored private var put: ((String) -> Void)?
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var recogniser: SFSpeechRecognizer?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var line = SpeechLine()
    @ObservationIgnored private var watches: [NSObjectProtocol] = []
    @ObservationIgnored private var clock: Task<Void, Never>?
    /// Every request to iOS has a number. What an earlier one still says does not count.
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var heard = Date.distantPast
    @ObservationIgnored private var failures = 0

    /// Nobody spoke for this long: it stops by itself.
    private static let silence: TimeInterval = 30

    /// Starts at the hand in `text`, or ends and keeps what was said.
    func toggle(_ text: String, at: Int?, language: String?, put: @escaping (String) -> Void) {
        if on { finish(); return }
        stop()
        fault = nil
        locked = false
        guard !RecordingStatus.on else { fault = "A recording is running. Stop it to dictate."; return }
        on = true
        open = true
        words = DictatedText(text, at: at)
        wrote = text
        self.put = put
        let mine = turn
        Task { [weak self] in
            let may = await Self.allowed()
            guard let self, self.on, self.turn == mine else { return }
            guard may else { self.fail("Based can’t use the microphone or speech recognition. Allow both in Settings.", locked: true); return }
            self.begin(language)
        }
    }

    /// The field changed. Written by hand or by the workspace: the hand has it from now on.
    func changed(_ text: String) { if wrote != nil, text != wrote { stop() } }

    /// Ends at once. What stands in the field stays, words still on their way don't come any more.
    func stop() { end(giveBack: true) }

    /// No more is listened to, but the last words may still arrive.
    private func finish() {
        guard engine != nil else { stop(); return }
        on = false
        quiet(giveBack: true)
        line.end()
        let mine = turn
        clock = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            guard let self, !Task.isCancelled, self.turn == mine else { return }
            self.stop()
        }
    }

    private func fail(_ message: String, locked: Bool = false) {
        stop()
        fault = message
        self.locked = locked
        Haptics.shared.play(.warning)
        UIAccessibility.post(notification: .announcement, argument: message)
    }

    private func end(giveBack: Bool) {
        turn += 1
        sendVoice?("cancel", nil)
        sendVoice = nil
        target = nil
        serverBusy = false
        processing = false
        on = false
        open = false
        wrote = nil
        put = nil
        clock?.cancel()
        clock = nil
        line.end()
        task?.cancel()
        task = nil
        recogniser = nil
        quiet(giveBack: giveBack)
    }

    /// The microphone goes off, and the sound goes back to whoever had it, unless somebody else took it just now.
    private func quiet(giveBack: Bool) {
        watches.forEach { NotificationCenter.default.removeObserver($0) }
        watches = []
        guard let engine else { return }
        self.engine = nil
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        if giveBack { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }

    private func begin(_ language: String?) {
        #if DEBUG
        if let said = Self.rehearsed { rehearse(said); return }
        #endif
        let known = SFSpeechRecognizer.supportedLocales().map(\.identifier)
        // The language of the keyboard, then those of the phone. Not that of the app: it speaks English only.
        guard let spoken = DictatedText.language(wanted: [language].compactMap { $0 } + Locale.preferredLanguages, known: known),
              let recogniser = SFSpeechRecognizer(locale: Locale(identifier: spoken)) else { fail("iOS can’t dictate in your language."); return }
        guard recogniser.isAvailable else { fail("Dictation isn’t available right now. Check your connection and try again."); return }
        self.recogniser = recogniser
        // Whatever else sounds in the app stops, or it would be heard as well.
        NotificationCenter.default.post(name: RecordingStatus.live, object: self)
        let engine = AVAudioEngine()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let format = engine.inputNode.outputFormat(forBus: 0)
            // Without a microphone the format is empty, and a tap on it ends the app.
            guard format.sampleRate > 0, format.channelCount > 0 else { throw CocoaError(.featureUnsupported) }
            Self.listen(engine.inputNode, format, to: line)
            self.engine = engine
            engine.prepare()
            try engine.start()
        } catch {
            fail("The microphone didn’t start. Try again.")
            return
        }
        watch(engine)
        failures = 0
        heard = Date()
        ask()
        clock = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard let self, !Task.isCancelled, self.on else { return }
                if Date().timeIntervalSince(self.heard) > Self.silence { self.finish(); return }
            }
        }
    }

    private func watch(_ engine: AVAudioEngine) {
        let center = NotificationCenter.default
        let gone: @Sendable (Notification) -> Void = { [weak self] _ in MainActor.assumeIsolated { self?.stop() } }
        watches = [
            // A call or an alarm, other headphones, another app.
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main, using: gone),
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main, using: gone),
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main, using: gone),
            // A recording begins: the microphone is its own.
            center.addObserver(forName: RecordingStatus.live, object: nil, queue: .main) { [weak self] note in
                let from = (note.object as AnyObject?).map(ObjectIdentifier.init)
                MainActor.assumeIsolated { if let self, from != ObjectIdentifier(self) { self.end(giveBack: false) } }
            }
        ]
    }

    /// Asks iOS for the next part. It ends one by itself after a minute or a long pause.
    private func ask() {
        guard let recogniser else { return }
        turn += 1
        let mine = turn
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        request.addsPunctuation = true
        request.requiresOnDeviceRecognition = recogniser.supportsOnDeviceRecognition
        line.start(request)
        task = Self.recognise(recogniser, request) { [weak self] said in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.take(said, of: mine) } }
        }
    }

    private func take(_ said: Said, of number: Int) {
        guard number == turn, wrote != nil else { return }
        if let text = said.text, !text.isEmpty {
            failures = 0
            heard = Date()
            words.hear(text)
            if said.paused { words.pause() }
            write()
        }
        guard said.final || said.failed else { return }
        words.keep()
        guard on else { stop(); return }
        // "No speech" is a pause and no fault. Anything else may happen twice, then it is one.
        if said.failed, !said.silent {
            failures += 1
            if failures > 2 { fail("Dictation stopped. Check that Dictation is on in the keyboard settings of iOS, and try again."); return }
        }
        ask()
    }

    private func write() {
        let text = words.text
        guard text != wrote else { return }
        wrote = text
        put?(text)
    }

    // What iOS calls from threads of its own must not belong to the main one.

    private struct Said: Sendable { let text: String?; let paused: Bool; let final: Bool; let failed: Bool; let silent: Bool }

    nonisolated private static func allowed() async -> Bool {
        #if DEBUG
        if rehearsed != nil { return true }
        #endif
        guard await AVAudioApplication.requestRecordPermission() else { return false }
        return await withCheckedContinuation { answer in
            SFSpeechRecognizer.requestAuthorization { answer.resume(returning: $0 == .authorized) }
        }
    }

    nonisolated private static func listen(_ input: AVAudioInputNode, _ format: AVAudioFormat, to line: SpeechLine) {
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in line.append(buffer) }
    }

    nonisolated private static func recognise(_ recogniser: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest, tell: @escaping @Sendable (Said) -> Void) -> SFSpeechRecognitionTask {
        recogniser.recognitionTask(with: request) { result, error in
            let fault = error as NSError?
            tell(Said(text: result?.bestTranscription.formattedString, paused: result?.speechRecognitionMetadata != nil, final: result?.isFinal == true,
                      failed: fault != nil, silent: fault?.domain == "kAFAssistantErrorDomain" && fault?.code == 1110))
        }
    }

    #if DEBUG
    /// The simulator hears nothing. UI tests say here what was spoken. Never part of a release build.
    nonisolated private static var rehearsed: String? { ProcessInfo.processInfo.environment["BASED_SPEECH"] }

    private func rehearse(_ said: String) {
        let mine = turn
        clock = Task { [weak self] in
            var so = ""
            for word in said.split(separator: " ") {
                try? await Task.sleep(for: .seconds(0.12))
                guard let self, !Task.isCancelled else { return }
                so += (so.isEmpty ? "" : " ") + word
                self.take(Said(text: so, paused: false, final: false, failed: false, silent: false), of: mine)
            }
        }
    }
    #endif
}

/// Carries the sound to the request that listens now. The sound comes from a thread of its own.
private final class SpeechLine: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?

    func start(_ next: SFSpeechAudioBufferRecognitionRequest) { lock.withLock { request = next } }
    func append(_ buffer: AVAudioPCMBuffer) { lock.withLock { request?.append(buffer) } }
    func end() { lock.withLock { request?.endAudio(); request = nil } }
}

/// The microphone at a field one writes in.
struct DictateButton: View {
    let dictation: Dictation
    let store: ScreenStore
    let part: String
    let seat: String?
    let enabled: Bool
    @Binding var text: String
    /// Whether the hand is in this field. Otherwise the words go to its end.
    let writing: Bool
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Button {
            Haptics.shared.play(dictation.on ? .soft : .medium)
            if dictation.serverBusy {
                if dictation.on { dictation.finishServer() } else { dictation.stop() }
            } else if dictation.on {
                dictation.toggle(text, at: nil, language: nil) { text = $0 }
            } else {
                dictation.prepare(store: store, part: part, seat: seat, text: text, caret: writing ? Caret.place(in: text) : nil,
                                  language: writing ? Caret.language : nil) { text = $0 }
            }
        } label: {
            Image(sign: "mic").font(.body.weight(.medium)).foregroundStyle(dictation.on ? Palette.ground : Color.primary)
                .frame(width: 36, height: 36).background(dictation.on ? Palette.danger : Color.clear, in: Circle())
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).disabled(!enabled).opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(dictation.on ? "Stop dictating" : dictation.serverBusy ? "Cancel dictation" : "Dictate").accessibilityIdentifier("dictate")
        .onChange(of: phase) { _, next in if next == .background { dictation.stop() } }
        .onChange(of: enabled) { _, allowed in if !allowed { dictation.stop() } }
        .confirmationDialog("Dictation", isPresented: Binding(get: { dictation.target != nil }, set: { open in
            if !open { Task { @MainActor in if dictation.target != nil { dictation.stop() } } }
        }), titleVisibility: .visible) {
            if let target = dictation.target, !target.isEmpty {
                Button("Use Based server") { dictation.useServer() }
            }
            Button("Use iPhone dictation") { dictation.usePhone() }
            Button("Cancel", role: .cancel) { dictation.stop() }
        } message: {
            if let target = dictation.target, !target.isEmpty {
                Text("Based sends audio to \(target) to detect the language. Review the draft before sending.")
            } else { Text("No Based voice model available. iPhone dictation may use Apple services.") }
        }
    }
}

/// Why nothing is heard, above the field.
struct DictateFault: View {
    let dictation: Dictation

    var body: some View {
        if dictation.serverBusy && dictation.target == nil {
            Text(dictation.processing ? "Transcribing…" : dictation.on ? "Listening…" : "Checking voice models…")
                .font(.footnote).foregroundStyle(Palette.quiet).padding(.horizontal, 6)
        }
        if let fault = dictation.fault {
            VStack(alignment: .leading, spacing: 0) {
                Text(fault).font(.footnote).foregroundStyle(Palette.danger).fixedSize(horizontal: false, vertical: true)
                if dictation.locked {
                    Button("Open Settings") { if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) } }
                        .font(.footnote.weight(.semibold)).tint(.primary).frame(minHeight: 44)
                }
            }
            .padding(.horizontal, 6).accessibilityElement(children: .contain).accessibilityIdentifier("dictate-fault")
        }
    }
}
