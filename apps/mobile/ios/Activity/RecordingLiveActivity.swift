// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct BasedActivityBundle: WidgetBundle {
    var body: some Widget { RecordingLiveActivity() }
}

/// The same three parts as the capsule in the app: what runs, for how long, and Stop.
struct RecordingLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RecordingAttributes.self) { context in
            HStack(spacing: 12) {
                RecordingMark(paused: context.state.paused)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.paused ? "Paused" : "Recording").font(.headline)
                    RecordingTime(state: context.state).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer(minLength: 8)
                StopButton(recording: context.attributes.recording)
            }
            .padding(16)
            .activityBackgroundTint(Color.black.opacity(0.8))
            .activitySystemActionForegroundColor(.white)
            .foregroundStyle(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(context.state.paused ? "Paused" : "Recording", systemImage: "mic.fill")
                        .font(.headline).labelStyle(.titleAndIcon)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    RecordingTime(state: context.state).font(.headline).frame(maxWidth: 72, alignment: .trailing)
                }
                DynamicIslandExpandedRegion(.bottom) { StopButton(recording: context.attributes.recording) }
            } compactLeading: {
                RecordingMark(paused: context.state.paused)
            } compactTrailing: {
                RecordingTime(state: context.state).frame(maxWidth: 48)
            } minimal: {
                RecordingMark(paused: context.state.paused)
            }
        }
    }
}

private struct RecordingMark: View {
    let paused: Bool
    var body: some View {
        Image(systemName: "mic.fill").foregroundStyle(paused ? Color.secondary : Color.red)
            .accessibilityLabel(paused ? "Voice note paused" : "Recording a voice note")
    }
}

private struct RecordingTime: View {
    let state: RecordingAttributes.ContentState
    var body: some View {
        Group {
            if state.paused {
                Text(String(format: "%d:%02d", state.seconds / 60, state.seconds % 60))
            } else {
                // Counted by the system. The app does not have to wake up every second.
                Text(timerInterval: state.started...state.started.addingTimeInterval(24 * 60 * 60), countsDown: false)
            }
        }
        .monospacedDigit()
        .multilineTextAlignment(.trailing)
    }
}

private struct StopButton: View {
    let recording: String?
    var body: some View {
        Button(intent: StopRecordingIntent(recording: recording)) {
            Text("Stop").font(.headline).padding(.horizontal, 8)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.capsule)
        .tint(.red)
    }
}
