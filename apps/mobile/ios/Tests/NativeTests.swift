// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

@main
struct NativeTests {
    static func check(_ value: Bool, _ label: String) {
        precondition(value, label)
        print("✓ " + label)
    }

    static func main() throws {
        let fs = FileManager.default
        let root = fs.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? fs.removeItem(at: root) }
        let queue = try CaptureQueue(directory: root.appendingPathComponent("queue"))
        let watch = WatchOutbox(directory: root.appendingPathComponent("watch"))
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let note = try watch.enqueue(text: "  Fotos für die Website  ", capturedAt: start)!
        let capture = Capture(watch: note.meta.dictionary)!
        check(capture.source == .watch && capture.mime == "text/plain" && capture.at == 1_800_000_000_000, "Watch dictation metadata")
        let data = try Data(contentsOf: watch.url(of: note))
        let batch = try CaptureQueue.Batch(in: queue)
        try batch.append(capture, data: data)
        let image = Capture(at: start.addingTimeInterval(8), source: .share, mime: "image/png", name: "../test.png")
        try batch.append(image, data: Data([0, 1, 2, 3]))
        check(try queue.pending().isEmpty, "Uncommitted shares are not visible")
        try batch.commit()
        let restored = try CaptureQueue(directory: queue.directory)
        check(try restored.pending() == [capture, image], "A whole batch survives app restart")
        check(try String(decoding: restored.read(capture.id), as: UTF8.self) == "Fotos für die Website", "German dictation survives transfer")
        check(!fs.fileExists(atPath: root.appendingPathComponent("test.png").path), "Display names never become paths")
        let duplicate = try CaptureQueue.Batch(in: queue)
        try duplicate.append(capture, data: data)
        try duplicate.commit()
        check(try queue.pending().count == 2, "A duplicate delivery appears once")
        try restored.done(capture.id)
        try restored.done(capture.id)
        check(try queue.pending() == [image], "Acknowledgement is selective and idempotent")
        check(try queue.read(image.id) == Data([0, 1, 2, 3]), "Binary share is unchanged")
        check(Capture.text(Data([0x41, 0x00, 0x42, 0x00])) == "AB" && Capture.text(Data([0x41, 0x00, 0x42, 0x00]), wide: true) == "AB"
            && Capture.text(Data([0xFF, 0xFE, 0x41, 0x00])) == "A" && Capture.text(Data("Grüße".utf8)) == "Grüße", "Shared text has no zero bytes")
        // Three notes of the same moment, and a writer that ended halfway.
        let steps = try CaptureQueue(directory: root.appendingPathComponent("order"))
        let three = try CaptureQueue.Batch(in: steps)
        for name in ["A", "B", "C"] { try three.append(Capture(at: start, source: .share, mime: "text/plain", name: name), data: Data(name.utf8)) }
        try three.commit()
        check(try steps.pending().map(\.name) == ["A", "B", "C"], "Notes of the same moment keep their order")
        let orphan = steps.directory.appendingPathComponent("." + UUID().uuidString, isDirectory: true)
        try fs.createDirectory(at: orphan, withIntermediateDirectories: false)
        steps.sweep()
        check(fs.fileExists(atPath: orphan.path), "A writer at work keeps its folder")
        steps.sweep(before: Date(timeIntervalSinceNow: 60))
        check(try !fs.fileExists(atPath: orphan.path) && steps.pending().count == 3, "A folder left behind is cleared away, nothing else")
        let huge = root.appendingPathComponent("huge.txt")
        fs.createFile(atPath: huge.path, contents: nil)
        let grown = try FileHandle(forWritingTo: huge)
        try grown.truncate(atOffset: UInt64(CaptureQueue.maxBytes + 1))
        try grown.close()
        check((try? CaptureQueue.load(huge)) == nil, "A file over the limit is not read")
        check((try? CaptureQueue.load(URL(string: "https://example.com/a.png")!)) == nil, "An address outside is never fetched")
        check(try CaptureQueue.load(watch.url(of: note)) == data, "A shared file is read whole")
        let recording = WatchCaptureMeta(capturedAt: start, duration: 12.5)
        let audio = Capture(watch: recording.dictionary)
        check(audio?.mime == "audio/mp4" && audio?.duration == 12.5, "Audio duration survives Watch delivery")
        check(Capture(watch: ["kind": WatchCaptureMeta.kind, "id": "../../x", "at": 0.0]) == nil, "Invalid Watch paths are refused")
        check(Capture(watch: WatchCaptureMeta(capturedAt: start, duration: 1, version: 999).dictionary) == nil, "Unknown Watch protocol versions are refused")

        // Losing a reply at either boundary leaves a durable copy for the next launch.
        let offline = WatchOutbox(directory: root.appendingPathComponent("offline"))
        let written = try offline.enqueue(text: "Bring the map", capturedAt: start)!
        offline.markStarted(written.meta.id)
        let retrying = WatchOutbox(directory: offline.directory)
        let waiting = retrying.toSend(inFlight: [])
        check(waiting.map(\.meta.id) == [written.meta.id], "Watch keeps the same note when the phone was offline")
        let incoming = Capture(watch: waiting[0].meta.dictionary)!
        let received = try CaptureQueue(directory: root.appendingPathComponent("phone"))
        let missing = root.appendingPathComponent("missing.txt")
        check((try? received.receiveWatch(incoming, file: missing)) == nil && retrying.pending.count == 1, "Failed storage sends no receipt")
        let original = retrying.url(of: written)
        _ = try received.receiveWatch(incoming, file: original)
        let reopened = try CaptureQueue(directory: received.directory)
        let different = root.appendingPathComponent("different.txt")
        try Data("Another note".utf8).write(to: different)
        check((try? reopened.receiveWatch(incoming, file: different)) == nil, "A UUID alone cannot confirm different bytes")
        let receipt = try reopened.receiveWatch(incoming, file: original)
        check(try fs.contentsOfDirectory(atPath: received.directory.path).count == 1, "Lost receipt does not duplicate the file")
        check(retrying.acknowledge(receipt) && !retrying.acknowledge(receipt), "Only the matching storage receipt releases the Watch file")
        let retained = try CaptureQueue(directory: received.directory)
        check(try retained.pending() == [incoming] && retained.read(incoming.id) == Data("Bring the map".utf8), "The phone keeps the original until the workspace acknowledges it")
        try retained.done(incoming.id)
        check(try reopened.pending().isEmpty, "A committed note leaves the phone queue")

        let legacy = root.appendingPathComponent("watch-inbox", isDirectory: true)
        try fs.createDirectory(at: legacy, withIntermediateDirectories: true)
        let oldFile = legacy.appendingPathComponent(capture.id.uuidString)
        let oldMeta = note.meta.dictionary.filter { !["kind", "v"].contains($0.key) }
        try data.write(to: oldFile.appendingPathExtension("txt"))
        try JSONSerialization.data(withJSONObject: oldMeta).write(to: oldFile.appendingPathExtension("json"))
        try restored.restoreLegacyWatch(from: legacy)
        try restored.restoreLegacyWatch(from: legacy)
        check(try restored.pending() == [capture, image], "Legacy Watch files transfer exactly once")
        try restored.done(capture.id)
        try restored.restoreLegacyWatch(from: legacy)
        check(try restored.pending() == [image], "An acknowledged Watch note stays acknowledged")
        check(try Data(contentsOf: oldFile.appendingPathExtension("txt")) == data, "Legacy original remains intact")
        try JSONSerialization.data(withJSONObject: oldMeta).write(to: oldFile.appendingPathExtension("json"))
        try restored.restoreLegacyWatch(from: legacy)
        check(try restored.pending() == [image], "A stale legacy manifest cannot recreate a transferred note")
        let broken = legacy.appendingPathComponent(UUID().uuidString).appendingPathExtension("json")
        try Data("invalid metadata".utf8).write(to: broken)
        let symlink = legacy.appendingPathComponent(recording.id)
        let linkedMeta = recording.dictionary.filter { !["kind", "v"].contains($0.key) }
        try JSONSerialization.data(withJSONObject: linkedMeta).write(to: symlink.appendingPathExtension("json"))
        try fs.createSymbolicLink(at: symlink.appendingPathExtension("m4a"), withDestinationURL: oldFile.appendingPathExtension("txt"))
        try restored.restoreLegacyWatch(from: legacy)
        check(try restored.pending() == [image], "Malformed and linked legacy files never enter the shared queue")

        // A delivery the queue could not store: the file moves aside and comes in with the next look.
        let late = WatchCaptureMeta(capturedAt: start, duration: 3)
        let aside = root.appendingPathComponent("aside", isDirectory: true)
        let delivered = root.appendingPathComponent("delivered.m4a")
        try Data([7, 7]).write(to: delivered)
        try CaptureQueue.keep(watch: late.dictionary, file: delivered, in: aside)
        check(!fs.fileExists(atPath: delivered.path), "A refused Watch delivery is moved, not copied")
        try restored.restoreLegacyWatch(from: aside)
        try restored.restoreLegacyWatch(from: aside)
        let found = try restored.pending().filter { $0.id.uuidString == late.id }
        check(found.count == 1 && found[0].duration == 3 && found[0].source == .watch, "A kept Watch delivery enters the queue exactly once")
        check(try restored.read(found[0].id) == Data([7, 7]), "A kept Watch delivery is unchanged")
        check(!fs.fileExists(atPath: aside.appendingPathComponent(late.id + ".m4a").path), "A kept file goes once the queue has it")
        try restored.done(found[0].id)
        try Data([7, 7]).write(to: delivered)
        try CaptureQueue.keep(watch: late.dictionary, file: delivered, in: aside)
        try restored.restoreLegacyWatch(from: aside)
        check(try restored.pending() == [image], "A repeated delivery of a kept note stays acknowledged")

        var said = DictatedText("Call Anna today", at: 9)
        for words in ["and", "and her", "and her brother"] { said.hear(words) }
        check(said.text == "Call Anna and her brother today", "Dictated words stand where the hand was")
        said.keep()
        said.hear("Wait")
        check(said.text == "Call Anna and her brother Wait today", "A finished part stays when the next one begins")
        var anew = DictatedText("")
        anew.hear("one two three four")
        anew.hear("Then")
        anew.hear("Then five")
        check(anew.text == "one two three four Then five", "Nothing is lost when iOS begins anew after a pause")
        var pause = DictatedText("Hi 👋🏽", at: 4)
        pause.hear("Buy milk")
        pause.pause()
        pause.hear("Buy milk and bread")
        pause.pause()
        pause.hear("Eggs")
        check(pause.text == "Hi 👋🏽 Buy milk and bread Eggs", "A part that goes on after a pause stands there once")
        var short = DictatedText("Hallo")
        short.hear("Hallo.")
        short.pause()
        short.hear("hallo Welt")
        check(short.text == "Hallo hallo Welt", "A one-word partial can grow after a pause without repeating it or replacing typed text")
        short.keep()
        short.hear("hallo Welt")
        check(short.text == "Hallo hallo Welt hallo Welt", "A finished phrase may be repeated in a new recognition request")
        var repeatWord = DictatedText("")
        repeatWord.hear("Go")
        repeatWord.pause()
        repeatWord.hear("Go go now")
        repeatWord.pause()
        repeatWord.hear("Stop")
        check(repeatWord.text == "Go go now Stop", "Spoken repetitions and a different phrase after a pause both survive")
        check(DictatedText("Kept", at: 0).text == "Kept", "Without a word nothing changes")
        let known = ["en-GB", "en-US", "de-CH", "de-DE", "pt_BR"]
        check(DictatedText.language(wanted: ["de-AT", "en-US"], known: known) == "de-DE" && DictatedText.language(wanted: ["en-AT"], known: known) == "en-US"
            && DictatedText.language(wanted: ["emoji", "pt"], known: known) == "pt-BR" && DictatedText.language(wanted: ["xx"], known: known) == nil, "Dictation listens in the language of the keyboard")

        let good = "based://pair?url=https%3A%2F%2Fmy-mac.local&token=bdp_example"
        check(AppRoutes.pairingLink(URL(string: good)!) == good, "One-time pairing link")
        for bad in [good + "&token=bdp_duplicate", good.replacingOccurrences(of: "bdp_", with: "bdo_"),
                    good.replacingOccurrences(of: "my-mac.local", with: "user%40my-mac.local"),
                    good.replacingOccurrences(of: "https", with: "file"), good + "#other"] {
            precondition(AppRoutes.pairingLink(URL(string: bad)!) == nil)
        }
        check(AppRoutes.isLocal(AppRoutes.origin) && !AppRoutes.isLocal(URL(string: "https://example.com")!), "Only the local origin is trusted")
        for other in ["http://127.0.0.1:54782", "https://127.0.0.1:54781", "http://user@127.0.0.1:54781"] {
            precondition(!AppRoutes.isLocal(URL(string: other)!))
        }
        let index = root.appendingPathComponent("index.html")
        let assets = ["/index.html": index]
        let header = "GET / HTTP/1.1\r\nHost: \(AppRoutes.host):\(AppRoutes.port)"
        check(AppRoutes.resource(header, assets: assets) == index, "Bundled entry page")
        for bad in [header.replacingOccurrences(of: "GET", with: "POST"),
                    header.replacingOccurrences(of: AppRoutes.host, with: "other.test"),
                    header.replacingOccurrences(of: "GET /", with: "GET /%2e%2e/secret")] {
            precondition(AppRoutes.resource(bad, assets: assets) == nil)
        }
        print("✓ Unknown hosts, methods and traversal paths are refused")
    }
}
