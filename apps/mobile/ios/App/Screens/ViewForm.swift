// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// A form of a database, to be filled in. Questions, what is required and what is wrong come from the workspace
/// (packages/database-ui/src/logic/form.ts), the fields are those of every sheet (FormSheet.swift).
struct QuestionsModel: Decodable, Equatable {
    struct Options: Decodable, Equatable { let choices: [ChoiceModel]; let many: Bool? }
    struct Question: Decodable, Equatable, Identifiable {
        let id: String; let title: String; let required: Bool?; let help: String?; let error: String?
        /// Answers as rows with a tick, in place of `items`.
        let options: Options?; let items: [FormModel.Item]
    }
    struct Done: Decodable, Equatable { let title: String; let text: String; let button: String; let symbol: String? }
    let title: String; let description: String?; let error: String?
    /// How often sending was refused. The errors here belong to that try.
    let tries: Int?
    let questions: [Question]
    /// Without it nothing can be sent: the database is locked.
    let submit: String?; let responses: String; let done: Done?
}

struct QuestionScreen<Head: View>: View {
    let store: ScreenStore
    let page: String
    let form: QuestionsModel
    @ViewBuilder let head: Head
    @FocusState private var focus: String?
    /// On its way: a second tap would send another, empty answer.
    @State private var sending = false
    /// Counts what was sent: an answer that comes late must not let go of the next one.
    @State private var round = 0
    /// The last try never reached the workspace. Everything written is still there.
    @State private var lost = false
    /// The last try was refused, and what is wrong has yet to come into sight.
    @State private var refused: Try?
    /// `after`: how often sending had been refused before this try.
    private struct Try: Equatable { let id = UUID(); let after: Int }
    @Environment(\.seat) private var seat

    var body: some View {
        ScrollViewReader { reader in
            List {
                head
                if let done = form.done { thanks(done) } else { questions }
            }
            .screenList()
            .scrollDismissesKeyboard(.interactively)
            .task(id: refused) { await point(reader) }
        }
        .onChange(of: form.done != nil) { _, sent in sending = false; if sent { focus = nil; Haptics.shared.play(.success) } }
        .onDisappear { refused = nil }
    }

    private func thanks(_ done: QuestionsModel.Done) -> some View {
        Section {
            EmptyScreen(model: EmptyModel(title: done.title, text: done.text, symbol: done.symbol ?? "checkmark.circle", button: done.button), symbol: "checkmark.circle") { store.act(.list, seat: seat, "press", "again") }
        }
    }

    @ViewBuilder private var questions: some View {
        Section { intro }
        if let error = form.error { Section { wrong(error).id(Self.whole) } }
        // Nothing that can't be sent should be written, nor changed while it is on its way.
        ForEach(form.questions) { question($0).disabled(form.submit == nil || sending) }
        if lost { Section { wrong(Self.missed) } }
        Section { send } footer: { if !form.responses.isEmpty { Text(form.responses).font(.footnote).monospacedDigit().foregroundStyle(Palette.quiet).frame(maxWidth: .infinity) } }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(form.title).font(.title2.bold()).foregroundStyle(Color.primary).accessibilityAddTraits(.isHeader)
            if let description = form.description { Text(description).font(.subheadline).foregroundStyle(Palette.quiet) }
        }
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
    }

    private func question(_ model: QuestionsModel.Question) -> some View {
        Section {
            if let options = model.options { if options.many == true { ForEach(options.choices) { several($0, of: model) } } else { single(options.choices, of: model) } }
            ForEach(model.items) { FormRow(store: store, part: .list, item: $0, focus: $focus, press: { _ in }).listRowBackground(Palette.card) }
            if let error = model.error { wrong(error).id("error-" + model.id) }
        } header: { header(model) } footer: {
            if let help = model.help { Text(help).font(.footnote).foregroundStyle(Palette.quiet) }
        }
    }

    private func header(_ model: QuestionsModel.Question) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(model.title).font(.body.weight(.semibold)).foregroundStyle(Color.primary)
            Spacer(minLength: 8)
            if model.required == true { Text("Required").font(.footnote).foregroundStyle(Palette.quiet) }
        }
        .textCase(nil).padding(.horizontal, -12)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }

    private func wrong(_ text: String) -> some View {
        Label(text, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger).listRowBackground(Palette.card)
    }

    private func several(_ choice: ChoiceModel, of model: QuestionsModel.Question) -> some View {
        Answer(value: choice.on == true) { on in
            store.act(.list, seat: seat, "set", model.id, choice.id, on)
        } content: { on in
            line(choice, on: on.wrappedValue) { on.wrappedValue.toggle() }
        }
        .listRowBackground(Palette.card)
    }

    /// One answer for all rows, so two of them never have a tick. Chosen once more, it goes away again, as in the browser.
    private func single(_ choices: [ChoiceModel], of model: QuestionsModel.Question) -> some View {
        Answer(value: choices.first { $0.on == true }?.id ?? "") { chosen in
            store.act(.list, seat: seat, "set", model.id, chosen)
        } content: { chosen in
            ForEach(choices) { choice in
                line(choice, on: chosen.wrappedValue == choice.id) { chosen.wrappedValue = chosen.wrappedValue == choice.id ? "" : choice.id }
            }
        }
        .listRowBackground(Palette.card)
    }

    private func line(_ choice: ChoiceModel, on: Bool, _ press: @escaping () -> Void) -> some View {
        Button { focus = nil; press() } label: {
            HStack(spacing: 12) {
                Text(choice.label).multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                if on { Image(sign: "checkmark").foregroundStyle(Palette.accent) }
            }
            .contentShape(Rectangle())
        }
        .tint(.primary).accessibilityAddTraits(on ? .isSelected : [])
    }

    private var send: some View {
        Button(action: submit) {
            Text(form.submit ?? "Submit").font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 34)
        }
        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Palette.action)
        .disabled(form.submit == nil || sending).accessibilityIdentifier("form-submit")
        .keyboardShortcut(.return, modifiers: .command)
        .listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)).listRowSeparator(.hidden)
    }

    private static var whole: String { "error" }
    private static var missed: String { "This was not sent. Your answers are still here, try again." }

    /// What is wrong is said by the workspace. Without an answer it never got there.
    private func submit() {
        guard !sending, form.done == nil else { return }
        sending = true
        round += 1
        let mine = round
        lost = false
        refused = nil
        Haptics.shared.play(.light)
        focus = nil
        let before = form.tries ?? 0
        store.call(ScreenStore.Part.list.rawValue, "press", ["submit"], seat: seat) { value in
            // Sent, the thanks take its place and let go of it.
            guard value as? Bool != true else {
                // Unless they were lost with a workspace that was loaded anew: then the form must not stay locked. It takes
                // no second answer while the first one still has its thanks.
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if round == mine { sending = false } }
                return
            }
            sending = false
            Haptics.shared.play(.error)
            if value as? Bool == false { refused = Try(after: before) } else {
                lost = true
                UIAccessibility.post(notification: .announcement, argument: Self.missed)
            }
        }
    }

    /// The first of what is wrong comes into sight. The answer is here before the model that says it, so this looks for a while.
    private func point(_ reader: ScrollViewProxy) async {
        guard let refused else { return }
        // Until then the errors of the try before may still stand here.
        for _ in 0..<130 {
            try? await Task.sleep(for: .milliseconds(75))
            guard !Task.isCancelled, let form = store.lists[page]?.form else { return }
            guard (form.tries ?? 0) > refused.after else { continue }
            if let first = form.questions.first(where: { $0.error != nil }) {
                show("error-" + first.id, "\(first.title): \(first.error ?? "")", reader)
                return
            }
            if let error = form.error { show(Self.whole, error, reader); return }
        }
    }

    private func show(_ id: String, _ text: String, _ reader: ScrollViewProxy) {
        withAnimation(.snappy) { reader.scrollTo(id, anchor: .center) }
        UIAccessibility.post(notification: .announcement, argument: text)
    }
}
