// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ActivityKit
import Foundation

/// Mirrors the recording capsule of the web app as one Live Activity. The web app is the only source of truth:
/// it reports "live", "paused" and "ended"; nothing here records or stores audio.
final class RecordingStatus {
    private var activity: Activity<RecordingAttributes>?

    init() {
        // An activity left behind by a build that was closed while recording shows a clock that no longer runs.
        for old in Activity<RecordingAttributes>.activities { Self.finish(old) }
    }

    func report(state: String, seconds: Int) {
        guard state == "live" || state == "paused" else { end(); return }
        let seconds = max(0, min(seconds, 24 * 60 * 60))
        let content = ActivityContent(
            state: RecordingAttributes.ContentState(started: Date().addingTimeInterval(-Double(seconds)),
                                                    seconds: seconds, paused: state == "paused"),
            staleDate: nil)
        if let activity {
            Task { await activity.update(content) }
        } else if ActivityAuthorizationInfo().areActivitiesEnabled {
            // Fails when the app is not in front or the person turned Live Activities off. The recording goes on.
            activity = try? Activity.request(attributes: RecordingAttributes(), content: content, pushType: nil)
        }
    }

    func end() {
        guard let current = activity else { return }
        activity = nil
        Self.finish(current)
    }

    private static func finish(_ activity: Activity<RecordingAttributes>) {
        Task { await activity.end(nil, dismissalPolicy: .immediate) }
    }
}
