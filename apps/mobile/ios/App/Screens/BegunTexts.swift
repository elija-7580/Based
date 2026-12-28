// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

/// What was begun on a page or in a list and not handed over yet: a comment, a value, the name of a new row. iOS may end
/// the app at any moment, so it also lies in a file. The workspace never hears of it (as apps/web/src/mobile/formDraft.ts
/// does it for forms).
struct BegunTexts: Codable, Equatable {
    /// By sheet (RowPage).
    var sheets: [String: String] = [:]
    /// New rows of a list (ListScreen).
    var rows: [UnsentRow] = []
    var isEmpty: Bool { sheets.isEmpty && rows.isEmpty }

    private static let queue = DispatchQueue(label: "based.begun", qos: .userInitiated)
    @MainActor private static var known: [String: BegunTexts] = [:]
    /// The workspace on this device. Another one sees nothing of it, and without one (a guest) nothing is kept.
    @MainActor static var room: String? {
        didSet {
            guard room != oldValue else { return }
            known = [:]
            guard let room = room.flatMap(plain), let folder else { return }
            queue.async {
                let files = FileManager.default
                for old in (try? files.contentsOfDirectory(atPath: folder.path)) ?? [] where old != room { try? files.removeItem(at: folder.appendingPathComponent(old)) }
            }
        }
    }

    private static var folder: URL? { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent("Begun", isDirectory: true) }
    /// The id of a page becomes a path.
    private static func plain(_ name: String) -> String? { name.isEmpty ? nil : name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) }
    @MainActor private static func place(of name: String) -> URL? {
        guard let folder, let room = room.flatMap(plain), let name = plain(name) else { return nil }
        return folder.appendingPathComponent(room, isDirectory: true).appendingPathComponent(name).appendingPathExtension("json")
    }

    @MainActor static func of(_ name: String) -> BegunTexts {
        if let held = known[name] { return held }
        guard let url = place(of: name) else { return BegunTexts() }
        let read = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(BegunTexts.self, from: $0) } ?? BegunTexts()
        known[name] = read
        return read
    }

    @MainActor static func keep(_ begun: BegunTexts, of name: String) {
        guard let url = place(of: name), of(name) != begun else { return }
        known[name] = begun
        queue.async {
            let files = FileManager.default
            guard !begun.isEmpty, let data = try? JSONEncoder().encode(begun) else { try? files.removeItem(at: url); return }
            try? files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }
}
