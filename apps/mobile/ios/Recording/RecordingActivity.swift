// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ActivityKit
import AppIntents
import Foundation

// A running voice note on the Lock Screen and in the Dynamic Island (Elija, 24.12.2026). Compiled into the app,
// which starts and ends the activity, and into BasedActivity, which draws it.
struct RecordingAttributes: ActivityAttributes {
    /// The recording this activity shows, as the web app named it. Missing in activities of earlier builds.
    var recording: String?

    struct ContentState: Codable, Hashable {
        /// Now minus the recorded time, so the system counts on its own while the app sleeps.
        var started: Date
        var seconds: Int
        var paused: Bool
    }
}

/// The Stop button of the activity. A LiveActivityIntent runs in the app's process, where the recording lives.
struct StopRecordingIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Stop Recording"
    static let description = IntentDescription("Stops the voice note and saves it to your Based Inbox.")
    /// Set by the app while its page can stop a recording. False: that recording no longer runs. True: it was stopped, or
    /// the page did not answer and it may still run.
    static var stop: (@MainActor (String?) async -> Bool)?

    /// The recording whose Stop was tapped. A tap that arrives late must not end the next one.
    @Parameter(title: "Recording") var recording: String?

    init() {}
    init(recording: String?) { self.recording = recording }

    func perform() async throws -> some IntentResult {
        // Stopped: the page reports the end, and that removes the activity. No answer: it stays, and Stop can be tapped again.
        let answer = await Self.ask(recording)
        if answer != true {
            // The recording is over, or the system started the app without its window and nothing runs at all.
            // Never leave a clock on the Lock Screen whose Stop does nothing.
            for activity in Activity<RecordingAttributes>.activities where answer == nil || recording == nil || activity.attributes.recording == recording {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        return .result()
    }

    @MainActor private static func ask(_ recording: String?) async -> Bool? {
        guard let stop else { return nil }
        return await stop(recording)
    }
}
