// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ActivityKit
import AppIntents
import Foundation

// A running voice note on the Lock Screen and in the Dynamic Island (Elija, 24.12.2026). Compiled into the app,
// which starts and ends the activity, and into BasedActivity, which draws it.
struct RecordingAttributes: ActivityAttributes {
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
    static let stopped = Notification.Name("BasedRecordingStop")

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: Self.stopped, object: nil) }
        return .result()
    }
}
