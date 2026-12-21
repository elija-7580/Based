// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

/// Short-lived transfer. No workspace content is written to the watch's defaults or outbox.
struct WatchInbox: Decodable {
    struct Entry: Decodable {
        let title: String
        let body: String
        let ticket: String?
        let unread: Bool?
        let at: Double?
    }

    let status: String
    let items: [Entry]?
    let notes: [Entry]?
    let total: Int?
    let pending: Int?

    static func decode(_ payload: String) -> WatchInbox? {
        guard payload.utf8.count <= 48 * 1024,
              let result = try? JSONDecoder().decode(Self.self, from: Data(payload.utf8)) else { return nil }
        return result
    }

    var message: String {
        switch status {
        case "queued": return "Allowed once. Waiting for the server."
        case "done": return "Request completed."
        case "cancelled": return "Request declined."
        case "expired": return "Request expired. Refresh to review it again."
        case "unavailable": return "Open Based on your iPhone, then refresh."
        default: return "Check the result on your iPhone."
        }
    }
}
