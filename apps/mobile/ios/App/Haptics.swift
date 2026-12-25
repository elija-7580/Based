// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// What a finger feels. The workspace names the kind (packages/ui/src/native/feel.ts), the bars of iOS use the same.
/// The generators live as long as the app and are prepared again after each use: a new one per tap has to wake the
/// Taptic Engine first and answers late or not at all.
@MainActor
final class Haptics {
    enum Kind: String, CaseIterable { case selection, soft, light, medium, success, warning, error }

    static let shared = Haptics()
    /// Settings > Phone > Haptics. The switch of iOS itself (Sounds & Haptics) applies on top.
    var enabled = true
    private let selection = UISelectionFeedbackGenerator()
    private let outcome = UINotificationFeedbackGenerator()
    private let soft = UIImpactFeedbackGenerator(style: .soft)
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let medium = UIImpactFeedbackGenerator(style: .medium)
    private var last: TimeInterval = 0

    /// Wakes the engine when the app comes to the front, so the first tap is on time.
    func prepare() { for generator in [selection, outcome, soft, light, medium] as [UIFeedbackGenerator] { generator.prepare() } }

    func play(_ kind: Kind) {
        let now = ProcessInfo.processInfo.systemUptime
        // Ticks closer than this blur into a buzz. An outcome is never dropped.
        let outcomes: [Kind] = [.success, .warning, .error]
        guard enabled, UIApplication.shared.applicationState == .active, now - last >= 0.05 || outcomes.contains(kind) else { return }
        last = now
        switch kind {
        case .selection: selection.selectionChanged(); selection.prepare()
        case .soft: soft.impactOccurred(intensity: 0.7); soft.prepare()
        case .light: light.impactOccurred(); light.prepare()
        case .medium: medium.impactOccurred(); medium.prepare()
        case .success: outcome.notificationOccurred(.success); outcome.prepare()
        case .warning: outcome.notificationOccurred(.warning); outcome.prepare()
        case .error: outcome.notificationOccurred(.error); outcome.prepare()
        }
    }
}
