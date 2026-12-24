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
    /// Set by the app while its page can stop a recording; called on the main thread. False: nothing to stop.
    static var stop: (() -> Bool)?

    func perform() async throws -> some IntentResult {
        let handled = await MainActor.run { Self.stop?() ?? false }
        if !handled {
            // The system started the app without its window, or the page is gone: no recording runs any more.
            // Never leave a clock on the Lock Screen whose Stop does nothing.
            for activity in Activity<RecordingAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        return .result()
    }
}
