// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import XCTest
@testable import WatchCapture

final class WatchInboxTests: XCTestCase {
    func testOnlyCompleteEntriesCarryTickets() throws {
        let data = #"{"status":"ok","items":[{"title":"Create page","body":"Notes","ticket":"once"},{"title":"Long","body":"Review on iPhone"}],"notes":[{"title":"Note","body":"Later","at":5000,"unread":true}],"pending":2,"total":1}"#
        let inbox = try XCTUnwrap(WatchInbox.decode(data))
        XCTAssertEqual(inbox.items?.first?.ticket, "once")
        XCTAssertNil(inbox.items?.last?.ticket)
        XCTAssertEqual(inbox.notes?.first?.unread, true)
        XCTAssertEqual(inbox.pending, 2)
    }

    func testNeverReportsAnUnknownOrDelayedDecisionAsCompleted() {
        XCTAssertNil(WatchInbox.decode("invalid"))
        XCTAssertNil(WatchInbox.decode(String(repeating: " ", count: 50000) + #"{"status":"done"}"#))
        XCTAssertTrue(WatchInbox.decode(#"{"status":"queued"}"#)?.message.contains("Waiting") == true)
        XCTAssertTrue(WatchInbox.decode(#"{"status":"other"}"#)?.message.contains("Check") == true)
    }
}
