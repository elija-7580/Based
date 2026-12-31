// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

extension Capture {
    init?(watch metadata: [String: Any]) {
        guard let meta = try? WatchCaptureMeta(dictionary: metadata),
              let id = UUID(uuidString: meta.id), ["txt", "m4a"].contains(meta.fileExtension),
              meta.duration.isFinite, meta.duration >= 0, meta.capturedAt.timeIntervalSince1970.isFinite,
              abs(meta.capturedAt.timeIntervalSince1970) < 1e12 else { return nil }
        self.init(id: id, at: meta.capturedAt, source: .watch,
                  mime: meta.isText ? "text/plain" : "audio/mp4",
                  name: meta.isText ? "Watch note.txt" : "Watch recording.m4a",
                  duration: meta.isText ? nil : meta.duration)
    }
}

extension CaptureQueue {
    /// Only a committed batch may release the original on the watch. A repeated file can use the
    /// previous commit if both its manifest and its bytes are still in this inbox.
    func receiveWatch(_ capture: Capture, file: URL) throws -> [String: String] {
        guard capture.source == .watch else { throw CaptureError.unsupported }
        let bytes = try Self.load(file)
        if let existing = try pending().first(where: { $0.id == capture.id }) {
            guard existing.source == .watch, existing.mime == capture.mime,
                  try read(capture.id) == bytes else { throw CaptureError.unsupported }
        } else {
            let batch = try Batch(in: self)
            try batch.append(capture, data: bytes)
            try batch.commit()
        }
        return WatchReceipt.message(for: capture.id)
    }

    /// Notes of the watch that are not in the queue yet: left by the Tauri plug-in, or refused by the queue (`keep`).
    static var watchFolder: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("watch-inbox", isDirectory: true)
    }

    /// Puts a delivery the queue could not take where `restoreLegacyWatch` finds it, under the same id. The file is moved, not
    /// copied: a full disk is the likeliest reason to be here, and WatchConnectivity deletes the original in a moment.
    static func keep(watch metadata: [String: Any], file: URL, in folder: URL) throws {
        let meta = try WatchCaptureMeta(dictionary: metadata)
        guard Capture(watch: metadata) != nil else { throw CaptureError.unsupported }
        let fs = FileManager.default
        try fs.createDirectory(at: folder, withIntermediateDirectories: true)
        let base = folder.appendingPathComponent(meta.id)
        let note = base.appendingPathExtension(meta.fileExtension), manifest = base.appendingPathExtension("json")
        // Delivered before, and in the queue since.
        guard !fs.fileExists(atPath: manifest.appendingPathExtension("transferred").path) else { return }
        if !fs.fileExists(atPath: note.path) { try fs.moveItem(at: file, to: note) }
        var kept = meta.dictionary.filter { !["kind", "v"].contains($0.key) }
        kept["kept"] = true
        #if os(iOS)
        let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        #else
        let options: Data.WritingOptions = [.atomic]
        #endif
        try JSONSerialization.data(withJSONObject: kept).write(to: manifest, options: options)
    }

    /// Pick up files left by the Tauri Watch plug-in. Only the original metadata is renamed after
    /// a durable queue commit. A crash before the rename is harmless because the capture ID is stable.
    func restoreLegacyWatch(from folder: URL) throws {
        let fs = FileManager.default
        guard fs.fileExists(atPath: folder.path),
              (try folder.resourceValues(forKeys: [.isSymbolicLinkKey])).isSymbolicLink == false else { return }
        let urls = try fs.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
        func regular(_ url: URL, limit: Int) -> Bool {
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
                  let size = values.fileSize else { return false }
            return values.isRegularFile == true && values.isSymbolicLink == false && size > 0 && size <= limit
        }
        let queued = try pending()
        // One note that can't be taken over now must not hold back the ones behind it. It is tried again the next time.
        var failure: Error?
        for url in urls where url.pathExtension == "json" {
            let stem = url.deletingPathExtension().lastPathComponent
            guard let uuid = UUID(uuidString: stem), regular(url, limit: 4096),
                  let data = try? Data(contentsOf: url),
                  var meta = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let name = meta["id"] as? String, name == stem,
                  let ext = meta["ext"] as? String, ["m4a", "txt"].contains(ext),
                  meta["v"] == nil, meta["kind"] == nil else { continue }
            meta["kind"] = WatchCaptureMeta.kind
            guard let item = Capture(watch: meta), item.id == uuid else { continue }
            let source = folder.appendingPathComponent(stem).appendingPathExtension(ext)
            guard regular(source, limit: CaptureQueue.maxBytes) else { continue }
            let marker = url.appendingPathExtension("transferred")
            guard !fs.fileExists(atPath: marker.path),
                  let bytes = try? Data(contentsOf: source, options: .mappedIfSafe) else { continue }
            do {
                if let existing = queued.first(where: { $0.id == uuid }) {
                    guard existing.source == .watch, try read(uuid) == bytes else { continue }
                } else {
                    let batch = try Batch(in: self)
                    try batch.append(item, data: bytes)
                    try batch.commit()
                }
                try fs.moveItem(at: url, to: marker)
            } catch { failure = failure ?? error; continue }
            // The plug-in's originals stay as they were. What `keep` put here has done its work.
            if meta["kept"] != nil { try? fs.removeItem(at: source) }
        }
        if let failure { throw failure }
    }
}
