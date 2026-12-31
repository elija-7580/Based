// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import Combine
import AVFoundation
import WatchConnectivity
import WatchKit

// BSD-66: capture stays on the first screen, above the inbox. One big button records a voice note (AAC, mono,
// 32 kHz); "Dictate or type" takes a short text note. Either goes to the iPhone with `WCSession.transferFile`
// (metadata: `WatchCaptureMeta`) and waits in an outbox on the watch until the iPhone has it. On the iPhone the
// Based app (apps/mobile) turns it into a page.
// Taken over from legacy/App/watchOS/BasedWatchApp.swift; new: text notes, haptics, recording continues with the
// wrist down (background mode "audio"), the count of the day lives on the watch.

@main
struct BasedWatchApp: App {
    @StateObject private var model = WatchCaptureModel.shared

    var body: some Scene {
        WindowGroup {
            WatchRecordView()
                .environmentObject(model)
                // The complication and the Action Button open basedwatch://record.
                .onOpenURL { url in if url.host == "record", !model.isRecording { model.toggle() } }
        }
    }
}

struct WatchRecordView: View {
    @EnvironmentObject private var model: WatchCaptureModel
    @State private var showInbox = false

    var body: some View {
        VStack(spacing: 8) {
            Button { model.toggle() } label: {
                Circle()
                    .fill(model.isRecording ? Color.red : Color.accentColor)
                    .overlay {
                        // Keep the content inside the circle even on the smallest watch.
                        VStack(spacing: 2) {
                            Image(systemName: model.isRecording ? "stop.fill" : "mic.fill")
                                .font(.system(size: model.isRecording ? 24 : 34))
                            if let start = model.startedAt {
                                Text(start, style: .timer)
                                    .font(.footnote).monospacedDigit()
                                    .lineLimit(1).minimumScaleFactor(0.6)
                            }
                        }
                        .padding(.horizontal, 10)
                        .foregroundStyle(model.isRecording ? Color.white : Color.black)
                    }
                    .aspectRatio(1, contentMode: .fit)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(model.isRecording ? "Stop and send" : "Record a thought")

            if !model.isRecording {
                HStack {
                    TextFieldLink(prompt: Text("Note")) {
                        Label("Dictate or type", systemImage: "keyboard")
                    } onSubmit: { text in
                        model.keep(text: text)
                    }
                    Button { showInbox = true } label: {
                        Label("Inbox", systemImage: "tray.fill")
                    }
                }
                .labelStyle(.iconOnly)
                .buttonStyle(.bordered)
            }

            Text(model.error ?? model.statusLine)
                .font(.caption2)
                .foregroundStyle(model.error == nil ? Color.secondary : Color.red)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
        }
        .padding(.horizontal, 6)
        .onAppear { model.link.activate() }
        .sheet(isPresented: $showInbox) { WatchInboxView().environmentObject(model) }
        .onChange(of: model.isRecording) { _, recording in
            if recording { showInbox = false }
        }
    }
}

@MainActor
final class WatchCaptureModel: NSObject, ObservableObject, AVAudioRecorderDelegate {
    static let shared = WatchCaptureModel()
    private static let countKey = "watch.dayCount"

    @Published private(set) var isRecording = false
    @Published private(set) var startedAt: Date?
    @Published private(set) var waiting = 0
    @Published private(set) var dayCount = WatchDayCount()
    @Published private(set) var error: String?

    let outbox: WatchOutbox
    let link: WatchLink
    private var recorder: AVAudioRecorder?
    private var fileURL: URL?

    var statusLine: String { watchStatusLine(today: dayCount.today(), waiting: waiting) }

    override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        outbox = WatchOutbox(directory: docs.appendingPathComponent("outbox"))
        link = WatchLink(outbox: outbox)
        super.init()
        waiting = outbox.pending.count
        if let data = UserDefaults.standard.data(forKey: Self.countKey), let saved = try? JSONDecoder().decode(WatchDayCount.self, from: data) {
            dayCount = saved
        }
        link.onDelivered = { [weak self] in
            guard let self else { return }
            self.waiting = self.outbox.pending.count
        }
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
            MainActor.assumeIsolated { self?.cut("Something else needed the microphone.") }
        }
    }

    func toggle() { isRecording ? stop() : start() }

    /// Ended by something else than the button. What was said until then is kept, and the watch says so.
    private func cut(_ reason: String) {
        guard isRecording else { return }
        stop()
        // Otherwise it says already that nothing could be kept.
        if error == nil { error = reason + " The recording until then is saved." }
        WKInterfaceDevice.current().play(.failure)
    }

    /// Also called after `stop`, when the recorder is no longer ours.
    nonisolated func audioRecorderDidFinishRecording(_ ended: AVAudioRecorder, successfully done: Bool) {
        let which = ObjectIdentifier(ended)
        Task { @MainActor in
            guard let recorder = self.recorder, ObjectIdentifier(recorder) == which else { return }
            // Long enough for one note. It goes on in the next one.
            guard done, let start = self.startedAt, Date().timeIntervalSince(start) >= WatchOutbox.longest - 5 else {
                return self.cut("The recording stopped.")
            }
            self.stop(goesOn: true)
            if self.error == nil { self.beginRecording() }
            if !self.isRecording { WKInterfaceDevice.current().play(.failure) }
        }
    }

    nonisolated func audioRecorderEncodeErrorDidOccur(_ failing: AVAudioRecorder, error: Error?) {
        let which = ObjectIdentifier(failing)
        Task { @MainActor in
            guard let recorder = self.recorder, ObjectIdentifier(recorder) == which else { return }
            self.cut("The recording stopped.")
        }
    }

    /// A dictated or typed note.
    func keep(text: String) {
        error = nil
        do {
            if try outbox.enqueue(text: text) != nil { counted() }
        } catch {
            self.error = "Couldn't keep the note: \(error.localizedDescription)"
        }
        waiting = outbox.pending.count
        link.flush()
    }

    private func counted() {
        dayCount.add()
        if let data = try? JSONEncoder().encode(dayCount) { UserDefaults.standard.set(data, forKey: Self.countKey) }
        WKInterfaceDevice.current().play(.success)
    }

    private func start() {
        error = nil
        AVAudioApplication.requestRecordPermission { granted in
            Task { @MainActor in
                guard granted else { self.error = "Allow the microphone for Based in Settings on your watch."; return }
                self.beginRecording()
            }
        }
    }

    private func beginRecording() {
        guard !isRecording else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .default, options: [])
            try session.setActive(true)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("thought-\(UUID().uuidString).m4a")
            let settings: [String: Any] = [AVFormatIDKey: Int(kAudioFormatMPEG4AAC), AVSampleRateKey: 32_000, AVNumberOfChannelsKey: 1,
                                           AVEncoderBitRateKey: 48_000]
            let r = try AVAudioRecorder(url: url, settings: settings)
            r.delegate = self
            guard r.record(forDuration: WatchOutbox.longest) else { error = "Recording didn't start."; return }
            recorder = r
            fileURL = url
            startedAt = Date()
            isRecording = true
            WKInterfaceDevice.current().play(.start)
        } catch {
            self.error = "Recording failed: \(error.localizedDescription)"
        }
    }

    /// `goesOn`: the next part follows at once. With the wrist down the microphone would not come back once it was let go.
    private func stop(goesOn: Bool = false) {
        guard let r = recorder, let url = fileURL, let start = startedAt else { return }
        let heard = r.currentTime
        r.stop()
        let file = (try? AVAudioFile(forReading: url)).map { Double($0.length) / $0.fileFormat.sampleRate } ?? 0
        let duration = WatchOutbox.length(recorder: heard, file: file, since: Date().timeIntervalSince(start))
        recorder = nil; fileURL = nil; startedAt = nil
        isRecording = false
        if !goesOn { try? AVAudioSession.sharedInstance().setActive(false) }
        do {
            if try outbox.enqueue(recording: url, meta: WatchCaptureMeta(capturedAt: start, duration: duration)) != nil {
                counted()
            } else {
                WKInterfaceDevice.current().play(.stop)
            }
        } catch {
            self.error = "Couldn't keep the recording: \(error.localizedDescription)"
        }
        waiting = outbox.pending.count
        link.flush()
    }
}

/// The watch end of WatchConnectivity: sends the outbox and deletes what the iPhone confirmed.
final class WatchLink: NSObject, WCSessionDelegate, @unchecked Sendable {
    let outbox: WatchOutbox
    @MainActor var onDelivered: (() -> Void)?
    @MainActor private var retryRequested = false

    init(outbox: WatchOutbox) {
        self.outbox = outbox
        super.init()
    }

    @MainActor func activate() {
        guard WCSession.isSupported() else { return }
        let s = WCSession.default
        if s.delegate == nil { s.delegate = self }
        if s.activationState == .activated { flush() } else { s.activate() }
    }

    /// Starts a transfer for every note that isn't on its way yet.
    @MainActor func flush(manual: Bool = false) {
        guard WCSession.isSupported() else { return }
        let s = WCSession.default
        if manual { retryRequested = true }
        guard s.activationState == .activated else { activate(); return }
        let inFlight = Set(s.outstandingFileTransfers.compactMap { $0.file.metadata?["id"] as? String })
        let items = outbox.toSend(inFlight: inFlight, manual: retryRequested)
        retryRequested = false
        for item in items {
            s.transferFile(outbox.url(of: item), metadata: item.meta.dictionary)
            outbox.markStarted(item.meta.id)
        }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard activationState == .activated else { return }
        Task { @MainActor in self.flush() }
    }

    // A failed transfer remains in the outbox. When the phone returns, retry under the same limit
    // as on activation, without starting a second copy of an outstanding transfer.
    func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        Task { @MainActor in self.flush() }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
        guard outbox.acknowledge(userInfo) else { return }
        Task { @MainActor in self.onDelivered?() }
    }
}
