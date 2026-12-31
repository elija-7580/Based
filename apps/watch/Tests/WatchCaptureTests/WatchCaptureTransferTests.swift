// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation
import XCTest
@testable import WatchCapture

/// BSD-66: transfer format and outbox of the Apple Watch app
/// (from legacy/Swift/BasedCore/Tests/BasedCoreTests/WatchCaptureTransferTests.swift, plus text notes and the day count).
final class WatchCaptureTransferTests: XCTestCase {
    func testMetadataRoundTripsAndRejectsForeignOrNewer() throws {
        let m = WatchCaptureMeta(id: "abc", capturedAt: Date(timeIntervalSince1970: 1_800_000_000.5), duration: 4.2)
        XCTAssertEqual(try WatchCaptureMeta(dictionary: m.dictionary), m)
        // Property-list types only (WCSession refuses anything else).
        XCTAssertTrue(m.dictionary.values.allSatisfy { $0 is String || $0 is Double || $0 is Int })

        // Numbers may arrive as Int/Double either way; a missing extension means m4a.
        let loose = try WatchCaptureMeta(dictionary: ["kind": WatchCaptureMeta.kind, "v": 1.0, "id": "x", "at": 1_800_000_000, "dur": 3])
        XCTAssertEqual(loose.capturedAt, Date(timeIntervalSince1970: 1_800_000_000))
        XCTAssertEqual(loose.duration, 3)
        XCTAssertEqual(loose.fileExtension, "m4a")
        XCTAssertFalse(loose.isText)

        XCTAssertThrowsError(try WatchCaptureMeta(dictionary: ["id": "x"])) { XCTAssertEqual($0 as? WatchCaptureMeta.DecodeError, .notAWatchCapture) }
        XCTAssertThrowsError(try WatchCaptureMeta(dictionary: ["kind": WatchCaptureMeta.kind, "v": 2, "id": "x", "at": 1.0])) {
            XCTAssertEqual($0 as? WatchCaptureMeta.DecodeError, .newerVersion(2))
        }
        XCTAssertThrowsError(try WatchCaptureMeta(dictionary: ["kind": WatchCaptureMeta.kind, "id": "x"])) {
            XCTAssertEqual($0 as? WatchCaptureMeta.DecodeError, .missing("at"))
        }
    }

    /// A recorder that a call or a full watch ended says 0 seconds. The note stays all the same.
    func testInterruptedRecordingKeepsItsLength() {
        XCTAssertEqual(WatchOutbox.length(recorder: 0, file: 42, since: 45), 42)
        XCTAssertEqual(WatchOutbox.length(recorder: 0, file: 0, since: 45), 45)
        XCTAssertEqual(WatchOutbox.length(recorder: 0.3, file: 0.4, since: 0.5), 0.3)
        // One note always fits into what the iPhone takes (48 kbit/s, 32 MB).
        XCTAssertLessThan(WatchOutbox.longest * 48_000 / 8 * 1.1, 32 * 1024 * 1024)
    }

    func testNoteWithoutEntryIsFoundAgain() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("watch-stray-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let sound = FileManager.default.temporaryDirectory.appendingPathComponent("stray-\(UUID().uuidString).m4a")
        try Data("audio".utf8).write(to: sound)
        let id = UUID().uuidString
        try WatchOutbox(directory: dir).enqueue(recording: sound, meta: WatchCaptureMeta(id: id, capturedAt: Date(), duration: 5))
        try Data("x".utf8).write(to: dir.appendingPathComponent("foreign.m4a"))
        // The watch was full when the index was to be written.
        try FileManager.default.removeItem(at: dir.appendingPathComponent("outbox.json"))
        let found = WatchOutbox(directory: dir)
        XCTAssertEqual(found.pending.map(\.meta.id), [id])
        found.markDelivered(id)
        XCTAssertEqual(WatchOutbox(directory: dir).pending, [])
    }

    func testEmptyRecordingIsRefusedWithWords() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("watch-empty-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let sound = FileManager.default.temporaryDirectory.appendingPathComponent("empty-\(UUID().uuidString).m4a")
        try Data().write(to: sound)
        let box = WatchOutbox(directory: dir)
        XCTAssertThrowsError(try box.enqueue(recording: sound, meta: WatchCaptureMeta(capturedAt: Date(), duration: 5)))
        XCTAssertEqual(box.pending, [])
    }

    func testOutboxKeepsNotesUntilDeliveredAcrossRestarts() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("watch-outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        func recording(_ name: String) throws -> URL {
            let u = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)-\(UUID().uuidString).m4a")
            try Data("audio".utf8).write(to: u)
            return u
        }
        let box = WatchOutbox(directory: dir.appendingPathComponent("outbox"))
        let a = try XCTUnwrap(try box.enqueue(recording: try recording("a"), meta: WatchCaptureMeta(id: "a", capturedAt: Date(), duration: 3)))
        let shortFile = try recording("short")
        XCTAssertNil(try box.enqueue(recording: shortFile, meta: WatchCaptureMeta(id: "s", capturedAt: Date(), duration: 0.2)))
        XCTAssertFalse(FileManager.default.fileExists(atPath: shortFile.path))   // accidental tap: discarded
        try box.enqueue(recording: try recording("b"), meta: WatchCaptureMeta(id: "b", capturedAt: Date(), duration: 5))
        XCTAssertTrue(FileManager.default.fileExists(atPath: box.url(of: a).path))

        XCTAssertEqual(box.toSend(inFlight: ["a"]).map(\.meta.id), ["b"])
        box.markStarted("a")
        XCTAssertEqual(box.pending.first?.attempts, 1)

        // Restart: the index and the files are still there.
        let again = WatchOutbox(directory: dir.appendingPathComponent("outbox"))
        XCTAssertEqual(again.pending.map(\.meta.id), ["a", "b"])
        again.markDelivered("a")
        XCTAssertEqual(again.pending.map(\.meta.id), ["b"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: again.url(of: a).path))
        XCTAssertEqual(WatchOutbox(directory: dir.appendingPathComponent("outbox")).pending.map(\.meta.id), ["b"])
    }

    func testTextNotesTravelAsSmallFiles() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("watch-outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let box = WatchOutbox(directory: dir)
        XCTAssertNil(try box.enqueue(text: "  \n "))
        let item = try XCTUnwrap(try box.enqueue(text: "  Call the roofer \n", id: "t", capturedAt: Date(timeIntervalSince1970: 10)))
        XCTAssertTrue(item.meta.isText)
        XCTAssertEqual(item.meta.duration, 0)
        XCTAssertEqual(item.file, "t.txt")
        XCTAssertEqual(try String(contentsOf: box.url(of: item), encoding: .utf8), "Call the roofer")
        XCTAssertEqual(try WatchCaptureMeta(dictionary: item.meta.dictionary), item.meta)
    }

    func testUnavailablePhoneAndOlderPhoneKeepTheSameFileUntilAQueueReceipt() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("watch-offline-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let box = WatchOutbox(directory: dir)
        let note = try XCTUnwrap(try box.enqueue(text: "Check the map"))
        let id = try XCTUnwrap(UUID(uuidString: note.meta.id))
        box.markStarted(note.meta.id)
        XCTAssertTrue(box.toSend(inFlight: [note.meta.id], manual: true).isEmpty)
        // The transfer ended, but an older phone never sent a storage receipt.
        for _ in 1..<3 {
            let reopened = WatchOutbox(directory: dir)
            XCTAssertEqual(reopened.toSend(inFlight: []).map(\.meta.id), [note.meta.id])
            reopened.markStarted(note.meta.id)
        }
        let reopened = WatchOutbox(directory: dir)
        XCTAssertTrue(reopened.toSend(inFlight: []).isEmpty)
        XCTAssertEqual(reopened.toSend(inFlight: [], manual: true).map(\.meta.id), [note.meta.id])
        XCTAssertFalse(reopened.acknowledge(note.meta.dictionary))
        XCTAssertFalse(reopened.acknowledge(WatchReceipt.message(for: UUID())))
        XCTAssertEqual(try String(contentsOf: reopened.url(of: note), encoding: .utf8), "Check the map")
        let reply = WatchReceipt.message(for: id)
        XCTAssertTrue(reopened.acknowledge(reply))
        XCTAssertFalse(reopened.acknowledge(reply))
        XCTAssertFalse(FileManager.default.fileExists(atPath: reopened.url(of: note).path))
        XCTAssertTrue(WatchOutbox(directory: dir).pending.isEmpty)
    }

    func testDayCountStartsAgainOnANewDayAndStatusLine() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/Berlin")!
        let evening = Date(timeIntervalSince1970: 1_795_470_000)   // 23 Nov 2026, 22:40 in Berlin
        var c = WatchDayCount()
        c.add(evening, calendar: cal)
        c.add(evening.addingTimeInterval(600), calendar: cal)
        XCTAssertEqual(c.today(evening, calendar: cal), 2)
        let nextDay = evening.addingTimeInterval(2 * 3600)
        XCTAssertEqual(c.today(nextDay, calendar: cal), 0)
        c.add(nextDay, calendar: cal)
        XCTAssertEqual(c, WatchDayCount(day: "2026-11-24", count: 1))

        XCTAssertEqual(watchStatusLine(today: 0, waiting: 0), "Notes go to Based on your iPhone")
        XCTAssertEqual(watchStatusLine(today: 3, waiting: 0), "3 today")
        XCTAssertEqual(watchStatusLine(today: 3, waiting: 1), "3 today · 1 waiting for iPhone")
    }
}
