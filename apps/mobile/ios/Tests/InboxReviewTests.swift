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
        let read = InboxReviewCard(id: "task:1", project: "Atlas", title: "Invoice 7319", detail: "Pay it today?")
        let button = InboxReviewButton(place: .details, read: read)
        precondition(button == InboxReviewButton(place: .details, read: InboxReviewCard(id: "task:1", project: "Atlas", title: "Invoice 7319", detail: "Pay it today?")), "The same question must keep its button")
        let changed = [
            InboxReviewCard(id: "task:2", project: "Atlas", title: "Invoice 7319", detail: "Pay it today?"),
            InboxReviewCard(id: "task:1", project: "Borealis", title: "Invoice 7319", detail: "Pay it today?"),
            InboxReviewCard(id: "task:1", project: "Atlas", title: "Delivery 4817", detail: "Pay it today?"),
            InboxReviewCard(id: "task:1", project: "Atlas", title: "Invoice 7319", detail: "Pay it twice?"),
            InboxReviewCard(id: "task:1", project: nil, title: "Invoice 7319", detail: nil)
        ]
        precondition(changed.allSatisfy { InboxReviewButton(place: .details, read: $0) != button }, "A changed question must let go of a held finger")
        precondition(InboxReviewButton(place: .navigation, read: read) != button)
        let atlas = InboxReviewList(view: "needsYou", filter: "project:atlas")
        let everything = InboxReviewList(view: "needsYou", filter: "all")
        precondition(atlas == InboxReviewList(view: "needsYou", filter: "project:atlas"))
        precondition(atlas != InboxReviewList(view: "needsYou", filter: nil), "Losing the project's filter must end the review")
        precondition(everything == InboxReviewList(view: "needsYou", filter: nil), "The last answer must not end the review")
        precondition(everything != InboxReviewList(view: "all", filter: "all"))
        print("Inbox review position, held touch and list passed")
    }
}
