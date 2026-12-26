// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ActivityKit
import Foundation

/// Mirrors the recording capsule of the web app as one Live Activity. The web app is the only source of truth:
/// it reports "live", "paused" and "ended"; nothing here records or stores audio.
final class RecordingStatus {
    /// A voice note records. Whatever else sounds in the app stops, or it would be on it.
    static let live = Notification.Name("based.recording.live")
    /// Something records or waits to go on. Taking the sound now would end it. Main thread only.
    private(set) static var on = false
    /// The recording that runs, as the web app named it.
    private(set) var current: String?
    private var activity: Activity<RecordingAttributes>?
    /// Updates and the end reach the system in the order they were reported: each step waits for the one before.
    private var last: Task<Void, Never>?

    init() {
        // An activity left behind by a build that was closed while recording shows a clock that no longer runs.
        for old in Activity<RecordingAttributes>.activities { finish(old) }
    }

    func report(id: String, state: String, seconds: Int) {
        guard state == "live" || state == "paused" else {
            // The end of an earlier recording is not the end of the one that runs now.
            if current == nil || current == id { end() }
            return
        }
        if current != id { end() }
        current = id
        Self.on = true
        if state == "live" { NotificationCenter.default.post(name: Self.live, object: nil) }
        let seconds = max(0, min(seconds, 24 * 60 * 60))
        let content = ActivityContent(
            state: RecordingAttributes.ContentState(started: Date().addingTimeInterval(-Double(seconds)),
                                                    seconds: seconds, paused: state == "paused"),
            staleDate: nil)
        // Swiped away or ended by the system after its time limit: start a new one instead of updating nothing.
        if let gone = activity, gone.activityState == .ended || gone.activityState == .dismissed { activity = nil }
        if let activity {
            then { await activity.update(content) }
        } else if ActivityAuthorizationInfo().areActivitiesEnabled {
            // Fails when the app is not in front or the person turned Live Activities off. The recording goes on.
            activity = try? Activity.request(attributes: RecordingAttributes(recording: id), content: content, pushType: nil)
        }
    }

    func end() {
        Self.on = false
        current = nil
        guard let current = activity else { return }
        activity = nil
        finish(current)
    }

    private func finish(_ activity: Activity<RecordingAttributes>) {
        then { await activity.end(nil, dismissalPolicy: .immediate) }
    }

    private func then(_ step: @escaping () async -> Void) {
        let before = last
        last = Task {
            await before?.value
            await step()
        }
    }
}
