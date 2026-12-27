// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

/// The first start and the tour as the workspace describes them (apps/web/src/mobile/nativeStart.ts).
struct StartModel: Decodable, Equatable {
    struct Fix: Decodable, Equatable { let before: String; let wrong: String; let pen: String }
    struct Point: Decodable, Equatable { let title: String; let text: String; let symbol: String?; let clause: String? }
    struct Pen: Decodable, Equatable { let name: String; let label: String }
    struct Way: Decodable, Equatable, Identifiable { let id: String; let title: String; let detail: String }
    struct Desk: Decodable, Equatable, Identifiable { let id: String; let title: String; let tone: String; let figure: String }
    struct Desks: Decodable, Equatable { let title: String; let choices: [Desk] }
    struct Card: Decodable, Equatable, Identifiable { let id: String; let title: String; let text: String; let button: ButtonModel }
    struct Code: Decodable, Equatable { let value: String; let text: String }
    struct Field: Decodable, Equatable, Identifiable {
        let id: String; let label: String; let value: String; let placeholder: String?; let hint: String?; let disabled: Bool?
        /// url, email, secret or code: the keyboard. `fill`: what iOS may put in.
        let keys: String?; let fill: String?
        /// It came later because it is needed now: it takes the keyboard.
        let focus: Bool?
    }
    struct Step: Decodable, Equatable, Identifiable {
        let id: String; let tone: String; let figure: String; let title: String; let lead: String; let logo: Bool?
        /// The first question stands on the table as a whole, without paper below.
        let whole: Bool?
        let fix: Fix?
        /// Which one of how many.
        let place: [Int]?
        /// The steps beside this one, for the finger.
        let back: String?; let next: String?
        let points: [Point]?; let pen: Pen?; let ways: [Way]?; let desks: Desks?; let cards: [Card]?
        let fields: [Field]?; let code: Code?; let tools: [ButtonModel]?; let link: Bool?
        /// `tries` counts the failures: the same error may come twice.
        let status: String?; let error: String?; let tries: Int?; let foot: String?; let buttons: [ButtonModel]; let busy: Bool?

        /// Without paper the table is all there is, and it stays light in the dark.
        var isAllDesk: Bool { whole == true || fields != nil }
    }
    let at: String; let steps: [Step]
}
