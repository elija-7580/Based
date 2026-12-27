// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

struct Capture: Codable, Equatable {
    enum Source: String, Codable { case share, watch }
    let id: UUID
    var at: Int64  // milliseconds, matching the web inbox
    let source: Source
    let mime: String
    let name: String
    let duration: Double?

    init(id: UUID = UUID(), at: Date = Date(), source: Source, mime: String, name: String, duration: Double? = nil) {
        self.id = id
        self.at = Int64(at.timeIntervalSince1970 * 1000)
        self.source = source
        self.mime = mime
        self.name = name
        self.duration = duration
    }

    /// Shared text that comes as bytes. `wide`: the app calls it UTF-16. Unnamed UTF-16 often reads as UTF-8 with a zero
    /// between the letters; those never belong to a text.
    static func text(_ data: Data, wide: Bool = false) -> String? {
        if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) { return String(data: data, encoding: .utf16) }
        if wide { return String(data: data, encoding: data.first == 0 ? .utf16BigEndian : .utf16LittleEndian) }
        return String(data: data, encoding: .utf8)?.replacingOccurrences(of: "\0", with: "")
    }
}

enum CaptureError: LocalizedError {
    case unavailable, unsupported, missing, tooLarge, tooManyPixels, tooMany
    var errorDescription: String? {
        switch self {
        case .unavailable: return "Based cannot access its shared inbox. Open the Based app and try again."
        case .unsupported: return "Select a photo, a screenshot, a web link or some text."
        case .missing: return "This item is no longer available."
        case .tooLarge: return "This file is larger than 32 MB. Choose a smaller attachment."
        case .tooManyPixels: return "This picture is too large to save from here. Choose a smaller one."
        case .tooMany: return "Up to \(CaptureQueue.maxItems) items can be saved at once. Select fewer."
        }
    }
}

/// Each transaction becomes visible to the phone with one rename, even if several photos were selected.
/// Only UUIDs address files. Provider-supplied names never become paths in the app group.
struct CaptureQueue {
    static let maxBytes = 32 * 1024 * 1024
    static let maxItems = 8
    let directory: URL
    private let fs = FileManager.default

    #if os(iOS)
    static func shared() throws -> Self {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "BasedAppGroup") as? String,
              let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            throw CaptureError.unavailable
        }
        return try Self(directory: url.appendingPathComponent("CaptureInbox", isDirectory: true))
    }
    #endif

    init(directory: URL) throws {
        self.directory = directory
        try fs.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// A file handed over by another app, read only as far as it may be saved. An address outside is no file.
    static func load(_ file: URL) throws -> Data {
        guard file.isFileURL else { throw CaptureError.unsupported }
        if let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes { throw CaptureError.tooLarge }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
        guard data.count <= maxBytes else { throw CaptureError.tooLarge }
        return data
    }

    final class Batch {
        private let staging: URL
        private let target: URL
        private var count = 0
        private var last: Int64?

        init(in queue: CaptureQueue) throws {
            let id = UUID().uuidString
            target = queue.directory.appendingPathComponent(id, isDirectory: true)
            staging = queue.directory.appendingPathComponent("." + id, isDirectory: true)
            try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: false)
        }

        deinit { try? FileManager.default.removeItem(at: staging) }

        /// Entries of one batch stay in this order, also when several are made within the same millisecond.
        func append(_ given: Capture, data: Data) throws {
            var capture = given
            if let last, (0...Int64(CaptureQueue.maxItems)).contains(last - capture.at) { capture.at = last + 1 }
            guard !data.isEmpty else { throw CaptureError.unsupported }
            guard data.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
            let base = staging.appendingPathComponent(capture.id.uuidString)
            #if os(iOS)
            let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
            #else
            let options: Data.WritingOptions = [.atomic]
            #endif
            try data.write(to: base.appendingPathExtension("bin"), options: options)
            try JSONEncoder().encode(capture).write(to: base.appendingPathExtension("json"), options: options)
            last = capture.at
            count += 1
        }

        func commit() throws {
            guard count > 0 else { throw CaptureError.unsupported }
            try FileManager.default.moveItem(at: staging, to: target)
        }
    }

    private func batches() throws -> [URL] {
        try fs.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
            .filter { UUID(uuidString: $0.lastPathComponent) != nil }
    }

    /// Takes away what a writer left behind that iOS ended halfway. Such a folder is hidden and never becomes visible.
    /// Nobody writes to one for a day.
    func sweep(before: Date = Date(timeIntervalSinceNow: -86_400)) {
        let all = (try? fs.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey], options: [])) ?? []
        for folder in all {
            let name = folder.lastPathComponent
            guard name.hasPrefix("."), UUID(uuidString: String(name.dropFirst())) != nil,
                  let changed = try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate, changed < before else { continue }
            try? fs.removeItem(at: folder)
        }
    }

    func pending() throws -> [Capture] {
        var unique = [UUID: Capture]()
        for batch in try batches() {
            for url in try fs.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil) where url.pathExtension == "json" {
                let base = url.deletingPathExtension()
                guard let id = UUID(uuidString: base.lastPathComponent),
                      let bytes = try? Data(contentsOf: url),
                      let item = try? JSONDecoder().decode(Capture.self, from: bytes), item.id == id,
                      fs.fileExists(atPath: base.appendingPathExtension("bin").path) else { continue }
                unique[id] = item
            }
        }
        return unique.values.sorted { $0.at < $1.at }
    }

    func read(_ id: UUID) throws -> Data {
        for batch in try batches() {
            let file = batch.appendingPathComponent(id.uuidString).appendingPathExtension("bin")
            if fs.fileExists(atPath: file.path) { return try Data(contentsOf: file, options: .mappedIfSafe) }
        }
        throw CaptureError.missing
    }

    func done(_ id: UUID) throws {
        for batch in try batches() {
            let base = batch.appendingPathComponent(id.uuidString)
            for ext in ["bin", "json"] {
                let url = base.appendingPathExtension(ext)
                if fs.fileExists(atPath: url.path) { try fs.removeItem(at: url) }
            }
            if try fs.contentsOfDirectory(atPath: batch.path).isEmpty { try fs.removeItem(at: batch) }
        }
    }
}
