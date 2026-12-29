// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

/// What stands in a field while one speaks into it: the text around the hand, and between it what was heard so far.
struct DictatedText: Equatable {
    private let before: String
    private let after: String
    /// Parts that are finished. The recogniser changes only the last one.
    private var kept: [String] = []
    private var part = ""
    /// The part the recogniser may still go on with, though it paused.
    private var paused = false

    /// `at`: where the hand is, counted as JavaScript counts. Without one, at the end.
    init(_ text: String, at: Int? = nil) {
        let units = text.utf16
        let place = units.index(units.startIndex, offsetBy: min(max(0, at ?? units.count), units.count))
        // Never between the halves of one sign.
        let cut = place.samePosition(in: text) ?? text.endIndex
        before = String(text[..<cut])
        after = String(text[cut...])
    }

    /// The words of the part that is spoken now, all of them each time. After a pause iOS sometimes begins anew without
    /// saying so: what it had heard before then stays.
    mutating func hear(_ words: String) {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        if paused {
            paused = false
            if !Self.goesOn(words, from: part) { keep() }
        } else if Self.beganAnew(words, after: part) { keep() }
        part = words
    }

    /// The recogniser paused. What comes next is a new part, or this one again with more.
    mutating func pause() { paused = true }

    /// This part is finished for good.
    mutating func keep() {
        if !part.isEmpty { kept.append(part) }
        part = ""
        paused = false
    }

    var text: String {
        let words = (kept + (part.isEmpty ? [] : [part])).joined(separator: " ")
        guard !words.isEmpty else { return before + after }
        let gap = before.isEmpty || before.last?.isWhitespace == true ? "" : " "
        let rest = after.first.map { $0.isLetter || $0.isNumber } == true ? " " : ""
        return before + gap + words + rest + after
    }

    private static func plain(_ words: String) -> [String] {
        words.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }

    /// `words` holds what `part` held, and perhaps more.
    private static func goesOn(_ words: String, from part: String) -> Bool {
        let new = plain(words), old = plain(part)
        return !old.isEmpty && new.count >= old.count && new.starts(with: old.prefix(2))
    }

    /// Far fewer words than before, and they begin differently: that is no correction.
    private static func beganAnew(_ words: String, after part: String) -> Bool {
        let new = plain(words), old = plain(part)
        return old.count >= 3 && new.count * 2 <= old.count && new.first != old.first
    }

    /// The language to listen in: the first wanted one that is known, else one that differs only in its region.
    static func language(wanted: [String], known: [String]) -> String? {
        let known = known.map { $0.replacingOccurrences(of: "_", with: "-") }.sorted()
        for one in wanted.map({ $0.replacingOccurrences(of: "_", with: "-") }) {
            if known.contains(one) { return one }
            let name = String(one.prefix { $0 != "-" }), near = known.filter { $0.hasPrefix(name + "-") }
            let usual = name == "en" ? "en-US" : name + "-" + name.uppercased()
            if let found = near.first(where: { $0 == usual }) ?? near.first { return found }
        }
        return nil
    }
}
