// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

/// What the very first frame has to know before the workspace can say anything: whether the first start is still going
/// on, and on which table. It only colours that frame. What is shown then decides the workspace.
enum StartMemory {
    private static let key = "based.start"

    /// The table of the open step. Nil when the first start is not on the screen.
    static var tone: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set {
            guard newValue != tone else { return }
            if let newValue { UserDefaults.standard.set(newValue, forKey: key) } else { UserDefaults.standard.removeObject(forKey: key) }
        }
    }

    /// WebKit keeps its files here. Without them the workspace was never opened on this device, and the first question comes.
    static var launchTone: String? {
        if let tone { return tone }
        guard let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
        return FileManager.default.fileExists(atPath: library.appendingPathComponent("WebKit").path) ? nil : "sun"
    }
}
