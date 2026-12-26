// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Addresses, each a mark that can be taken out, and the field for the next one. The workspace says who fits and whether
/// something is an address at all (apps/web/src/mail/RecipientField.tsx).
struct PeopleField: View {
    let id: String
    let label: String
    let people: [ChoiceModel]
    var problem: String?
    /// Kept outside: "Send" also takes what was typed and not finished.
    @Binding var typed: String
    let focus: FocusState<String?>.Binding
    let find: (_ words: String, _ done: @escaping ([ChoiceModel]) -> Void) -> Void
    /// One more or one less. `false`: this is no address, the text stays.
    let set: (_ text: String, _ on: Bool, _ done: @escaping (Bool) -> Void) -> Void
    /// The text that was no address is being changed: what was said about it no longer holds.
    var calm: () -> Void = {}
    @State private var found: [ChoiceModel] = []
    @State private var asked = 0

    /// iOS doesn't tell about the delete key in an empty field. So there is always a sign without width in it, and when
    /// that goes, the last mark goes. Two of them take turns: SwiftUI writes only what differs into the field, the same
    /// sign would not come back and the next delete would go unnoticed.
    private static let marks = ["\u{200B}", "\u{2060}"]
    @State private var turn = 0
    private var mark: String { Self.marks[turn] }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(label).foregroundStyle(Palette.quiet).frame(minHeight: 44).accessibilityHidden(true)
                Flow(spacing: 4) {
                    ForEach(people) { chip($0) }
                    field
                }
            }
            if let problem { Text(problem).font(.footnote).foregroundStyle(Palette.danger).padding(.bottom, 8) }
            if focus.wrappedValue == id, !typed.isEmpty { ForEach(found.prefix(5)) { suggestion($0) } }
        }
        .onChange(of: typed) { look(); if problem != nil { calm() } }
        .onChange(of: focus.wrappedValue) { old, new in if old == id, new != id { finish() } }
    }

    private var field: some View {
        // Without a placeholder: the label already stands before it.
        TextField("", text: Binding(get: { mark + typed }, set: change))
            .focused(focus, equals: id)
            .keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            .submitLabel(.next)
            .onSubmit { typed.isEmpty ? (focus.wrappedValue = nil) : finish(again: true) }
            .frame(minHeight: 44).layoutValue(key: Flow.Rest.self, value: 100)
            .accessibilityLabel(label).accessibilityIdentifier("people-\(id)")
    }

    private func change(_ new: String) {
        let text = Self.marks.reduce(new) { $0.replacingOccurrences(of: $1, with: "") }
        let marked = Self.marks.contains { new.hasPrefix($0) }
        if !marked { turn = 1 - turn }
        if !marked, typed.isEmpty, text.isEmpty {
            if let last = people.last { Haptics.shared.play(.light); set(last.id, false) { _ in } }
            return
        }
        guard text != typed else { return }
        typed = text
        // A comma ends an address, a space only a complete one: names have spaces too.
        if let end = text.last, end == "," || end == ";" || end == " " && text.contains("@") && !text.contains("<") { finish(again: true) }
    }

    private func finish(again: Bool = false) {
        let text = typed.trimmingCharacters(in: CharacterSet(charactersIn: " ,;\n\t"))
        guard !text.isEmpty else { typed = ""; return }
        add(text, again: again)
    }

    private func add(_ text: String, again: Bool) {
        let before = typed
        set(text, true) { fits in
            // The answer may come late: what was typed since then stays.
            if fits { typed = Self.rest(of: typed, after: before); found = []; Haptics.shared.play(.selection) } else { Haptics.shared.play(.error) }
        }
        // Return takes the focus for a moment.
        if again { Task { try? await Task.sleep(for: .milliseconds(80)); focus.wrappedValue = id } }
    }

    /// What was typed after the address that has just become a mark.
    static func rest(of now: String, after before: String) -> String { now.hasPrefix(before) ? String(now.dropFirst(before.count)) : now }

    private func look() {
        asked += 1
        let now = asked
        guard !typed.isEmpty else { found = []; return }
        find(typed) { if now == asked { found = $0 } }
    }

    private func chip(_ person: ChoiceModel) -> some View {
        Menu {
            Section(person.id) {
                Button("Copy address", sign: "doc.on.doc") { UIPasteboard.general.string = person.id; Haptics.shared.play(.success) }
                Button("Remove", sign: "xmark", role: .destructive) { Haptics.shared.play(.light); set(person.id, false) { _ in } }
            }
        } label: {
            Text(person.label).font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                .padding(.horizontal, 12).frame(minHeight: 32).background(Palette.raised, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless).tint(.primary)
        .accessibilityLabel(person.label).accessibilityValue(person.label == person.id ? "" : person.id)
    }

    private func suggestion(_ person: ChoiceModel) -> some View {
        Button { add(person.id, again: true) } label: {
            HStack(spacing: 12) {
                LetterMark(letter: String(person.label.prefix(1)).uppercased())
                VStack(alignment: .leading, spacing: 1) {
                    Text(person.label).lineLimit(1)
                    if let detail = person.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1) }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 48).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).foregroundStyle(.primary).accessibilityIdentifier("people-suggestion")
    }
}
