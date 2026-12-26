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
    struct Done: Decodable, Equatable { let title: String; let text: String; let button: String }
    let title: String; let description: String?; let error: String?; let questions: [Question]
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

    var body: some View {
        ScrollViewReader { reader in
            List {
                head
                if let done = form.done { thanks(done) } else { questions(reader) }
            }
            .screenList()
            .scrollDismissesKeyboard(.interactively)
        }
        .onChange(of: form.done != nil) { _, sent in sending = false; if sent { focus = nil; Haptics.shared.play(.success) } }
    }

    private func thanks(_ done: QuestionsModel.Done) -> some View {
        Section {
            EmptyScreen(model: EmptyModel(title: done.title, text: done.text, symbol: "checkmark.circle", button: done.button), symbol: "checkmark.circle") { store.act(.list, "press", "again") }
        }
    }

    @ViewBuilder private func questions(_ reader: ScrollViewProxy) -> some View {
        Section { intro }
        if let error = form.error { Section { wrong(error) } }
        ForEach(form.questions) { question($0) }
        Section { send(reader) } footer: { Text(form.responses).font(.footnote).monospacedDigit().foregroundStyle(Palette.quiet).frame(maxWidth: .infinity) }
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
            if let options = model.options { ForEach(options.choices) { choice($0, of: model, many: options.many == true) } }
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

    /// Chosen once more, a single answer goes away again, as in the browser.
    private func choice(_ choice: ChoiceModel, of model: QuestionsModel.Question, many: Bool) -> some View {
        Answer(value: choice.on == true) { on in
            if many { store.act(.list, "set", model.id, choice.id, on) } else { store.act(.list, "set", model.id, on ? choice.id : "") }
        } content: { on in
            Button { focus = nil; on.wrappedValue.toggle() } label: {
                HStack(spacing: 12) {
                    Text(choice.label).multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    if on.wrappedValue { Image(sign: "checkmark").foregroundStyle(Palette.accent) }
                }
                .contentShape(Rectangle())
            }
            .tint(.primary).accessibilityAddTraits(on.wrappedValue ? .isSelected : [])
        }
        .listRowBackground(Palette.card)
    }

    private func send(_ reader: ScrollViewProxy) -> some View {
        Button { submit(reader) } label: {
            Text(form.submit ?? "Submit").font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 34)
        }
        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Palette.action)
        .disabled(form.submit == nil).accessibilityIdentifier("form-submit")
        .listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)).listRowSeparator(.hidden)
    }

    /// What is wrong is said by the workspace. The first of it comes into sight.
    private func submit(_ reader: ScrollViewProxy) {
        guard !sending, form.done == nil else { return }
        sending = true
        Haptics.shared.play(.light)
        focus = nil
        store.call(ScreenStore.Part.list.rawValue, "press", ["submit"]) { value in
            // Sent, the thanks take its place and let go of it.
            if value as? Bool != true { sending = false }
            guard value as? Bool == false else { return }
            Haptics.shared.play(.error)
            Task {
                try? await Task.sleep(for: .milliseconds(200))
                guard let first = store.lists[page]?.form?.questions.first(where: { $0.error != nil }) else { return }
                withAnimation(.snappy) { reader.scrollTo("error-" + first.id, anchor: .center) }
                UIAccessibility.post(notification: .announcement, argument: "\(first.title): \(first.error ?? "")")
            }
        }
    }
}
