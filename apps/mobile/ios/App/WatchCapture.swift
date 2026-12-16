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
            if let existing = queued.first(where: { $0.id == uuid }) {
                guard existing.source == .watch, try read(uuid) == bytes else { continue }
            } else {
                let batch = try Batch(in: self)
                try batch.append(item, data: bytes)
                try batch.commit()
            }
            try fs.moveItem(at: url, to: marker)
        }
    }
}
