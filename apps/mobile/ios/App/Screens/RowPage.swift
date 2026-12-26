// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// What a tap on the parts of a row does (RowParts.swift).
extension PageScreen: RowPartsHost {
    func change(_ field: PropertyModel) {
        Haptics.shared.play(.soft)
        switch field.edit {
        case "find", "pick":
            sheet(FindSheet(field: field, find: { [store] query, done in
                store.call("fields", "find", [field.id, query]) { done(BarsController.decode(FoundModel.self, $0)) }
            }, pick: { [store] in store.act(.fields, "pick", field.id, $0) }, add: { [store] in store.act(.fields, "add", field.id, $0) }))
        case "date":
            sheet(DateSheet(field: field) { [store] start, end, time in store.act(.fields, "date", field.id, start, end, time) }, tall: true)
        case "line", "text":
            let keys: UIKeyboardType = switch field.keys { case "number": .numbersAndPunctuation; case "url": .URL; case "email": .emailAddress; case "phone": .phonePad; default: .default }
            sheet(WriteSheet(title: field.label, about: doc.model?.title ?? "", button: "Save", unit: field.unit ?? "", hint: "Empty", keys: keys, long: field.edit == "text", text: field.source ?? "", send: { [store] text, done in
                store.call("fields", "text", [field.id, text]) { done($0 as? Bool == true ? .done : .refused(field.keys == "number" ? "Enter a number" : "Couldn’t save this.")) }
            }), low: field.edit == "line")
        case "web": store.act(.fields, "web", field.id)
        default: break
        }
    }

    func pick(_ field: PropertyModel, _ choice: String) {
        Haptics.shared.play(.selection)
        store.act(.fields, "pick", field.id, choice)
    }

    func toggle(_ field: PropertyModel) {
        Haptics.shared.play(.selection)
        store.act(.fields, "check", field.id, field.on != true)
    }

    func follow(_ url: URL) {
        if url.scheme == "based" { store.act(.page, "open", url.absoluteString) }
        else if ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
    }

    func open(page: String) {
        Haptics.shared.play(.soft)
        store.act(.fields, "open", page)
    }

    func retryFields() { store.act(.fields, "retry") }
    func tap(_ part: ScreenStore.Part, _ row: RowModel) { store.tap(part, row) }
    func act(_ action: RowModel.Action, _ row: RowModel, _ part: ScreenStore.Part) { store.run(action, on: row, in: part) }

    func addSubtask() {
        Haptics.shared.play(.soft)
        sheet(WriteSheet(title: "New sub-task", button: "Add", hint: "Name", many: true, text: "", send: { [store] text, done in
            // Return on an empty line ends it, as in a list.
            guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { done(.done); return }
            store.call("subtasks", "add", [text]) { done($0 as? Bool == true ? .done : .refused("Couldn’t add this. It stays here.")) }
        }))
    }

    func github(_ tool: String) {
        Haptics.shared.play(.soft)
        store.act(.github, "tool", tool)
    }

    func connect(_ tool: String) { store.act(.connected, "tool", tool) }

    func undoConnect() {
        Haptics.shared.play(.light)
        store.act(.connected, "note")
    }

    func comment() {
        Haptics.shared.play(.soft)
        sheet(WriteSheet(title: "Comment", about: doc.model?.title ?? "", button: "Send", hint: "@Main agent to ask an agent", long: true, text: doc.draft, kept: { [doc] in doc.draft = $0 }, send: { [store, doc] text, done in
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { done(.refused("Write something first.")); return }
            store.call("talk", "post", [text]) { value in
                guard value as? Bool == true else { done(.refused("Couldn’t send this. It stays here.")); return }
                doc.draft = ""
                done(.done)
            }
        }))
    }

    func edit(_ post: TalkModel.Post) {
        sheet(WriteSheet(title: "Edit comment", button: "Save", long: true, text: post.source ?? "", send: { [store] text, done in
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { done(.refused("A comment can’t be empty.")); return }
            store.act(.talk, "edit", post.id, text)
            done(.done)
        }))
    }

    func remove(_ post: TalkModel.Post) {
        let ask = UIAlertController(title: "Delete this comment?", message: "Runs it started and their answers stay.", preferredStyle: .alert)
        ask.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        ask.addAction(UIAlertAction(title: "Delete", style: .destructive) { [store] _ in Haptics.shared.play(.medium); store.act(.talk, "remove", post.id) })
        present(ask, animated: true)
    }

    func openRun(_ id: String) {
        Haptics.shared.play(.soft)
        store.act(.talk, "run", id)
    }

    func quick(_ id: String) {
        Haptics.shared.play(.soft)
        store.act(.talk, "quick", id)
    }

    func assign() { store.act(.talk, "assign") }

    private func sheet(_ content: some View, tall: Bool = false, low: Bool = false) {
        field.endEditing(true)
        let made = UIHostingController(rootView: content)
        if let sheet = made.sheetPresentationController {
            // One height only: with a second one iOS pulls the sheet up as soon as the keyboard comes.
            sheet.detents = tall ? [.large()] : low && !traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? [.custom { _ in 170 }] : [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        present(made, animated: true)
    }
}
