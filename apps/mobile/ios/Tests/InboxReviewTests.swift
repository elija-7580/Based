// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// From ios, compile App/Screens/InboxScreen.swift and this file together on macOS.
@main struct InboxReviewTests {
    static func main() {
        let ids = (0..<12).map { "project-\($0 % 3)-question-\($0)" }
        let cursor = InboxReviewPosition(ids, ids[4])
        let urgent = ["urgent"] + ids
        precondition(cursor.index(in: urgent) == 5)
        let answered = urgent.filter { $0 != ids[4] }
        precondition(cursor.index(in: answered) == answered.firstIndex(of: ids[5]))
        let concurrent = answered.filter { $0 != ids[5] }
        precondition(cursor.index(in: concurrent) == concurrent.firstIndex(of: ids[6]))
        let last = InboxReviewPosition(ids, ids[11])
        precondition(last.index(in: Array(ids.dropLast())) == 0)
        precondition(cursor.index(in: []) == nil)
        precondition(cursor.index(in: ["new"]) == 0)
        print("Inbox review position passed")
    }
}
