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
            sheet(FindSheet(field: field, find: { [store, doc] query, done in
                store.call("fields", "find", [field.id, query], seat: doc.id) { done(BarsController.decode(FoundModel.self, $0)) }
            }, pick: { [store, doc] in store.act(.fields, seat: doc.id, "pick", field.id, $0) }, add: { [store, doc] in store.act(.fields, seat: doc.id, "add", field.id, $0) }))
        case "date":
            sheet(DateSheet(field: field) { [store, doc] start, end, time in store.act(.fields, seat: doc.id, "date", field.id, start, end, time) }, tall: true)
        case "line", "text":
            let keys: UIKeyboardType = switch field.keys { case "number": .numbersAndPunctuation; case "url": .URL; case "email": .emailAddress; case "phone": .phonePad; default: .default }
            sheet(WriteSheet(title: field.label, about: doc.model?.title ?? "", button: "Save", unit: field.unit ?? "", hint: "Empty", keys: keys, long: field.edit == "text", text: doc.written["field:" + field.id] ?? field.source ?? "", left: doc.written["field:" + field.id] != nil,
                             kept: keep("field:" + field.id, over: field.source ?? ""), cancelled: { [doc] in doc.written["field:" + field.id] = nil }, send: { [store, doc] text, done in
                store.call("fields", "text", [field.id, text], seat: doc.id) { value in
                    let taken = value as? Bool
                    if taken == true { doc.written.arrived("field:" + field.id, text) }
                    // Without an answer it did not arrive: that says nothing about the number.
                    done(taken == true ? .done : .refused(field.keys == "number" && taken == false ? "Enter a number" : "Couldn’t save this."))
                }
            }), low: field.edit == "line")
        case "web": store.act(.fields, seat: doc.id, "web", field.id)
        default: break
        }
    }

    func pick(_ field: PropertyModel, _ choice: String) {
        Haptics.shared.play(.selection)
        store.act(.fields, seat: doc.id, "pick", field.id, choice)
    }

    func toggle(_ field: PropertyModel) {
        Haptics.shared.play(.selection)
        store.act(.fields, seat: doc.id, "check", field.id, field.on != true)
    }

    func follow(_ url: URL) {
        if url.scheme == "based" { store.act(.page, seat: doc.id, "open", url.absoluteString) }
        else if ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
    }

    func open(page: String) {
        Haptics.shared.play(.soft)
        store.act(.fields, seat: doc.id, "open", page)
    }

    func retryFields() { store.act(.fields, seat: doc.id, "retry") }
    func tap(_ part: ScreenStore.Part, _ row: RowModel) { store.tap(part, row, seat: doc.id) }
    func act(_ action: RowModel.Action, _ row: RowModel, _ part: ScreenStore.Part) { store.run(action, on: row, in: part, seat: doc.id) }

    func addSubtask() {
        Haptics.shared.play(.soft)
        sheet(WriteSheet(title: "New sub-task", button: "Add", hint: "Name", queue: doc.written.subtasks, text: doc.written["subtask"] ?? "", kept: keep("subtask"), cancelled: { [doc] in doc.written["subtask"] = nil }, send: { [store, doc] text, done in
            store.call("subtasks", "add", [text], seat: doc.id) { done($0 as? Bool == true ? .done : .refused("Couldn’t add this. It stays here.")) }
        }))
    }

    func github(_ tool: String) {
        Haptics.shared.play(.soft)
        store.act(.github, seat: doc.id, "tool", tool)
    }

    func connect(_ tool: String) { store.act(.connected, seat: doc.id, "tool", tool) }

    func undoConnect() {
        Haptics.shared.play(.light)
        store.act(.connected, seat: doc.id, "note")
    }

    func comment() {
        Haptics.shared.play(.soft)
        sheet(WriteSheet(title: "Comment", about: doc.model?.title ?? "", button: "Send", hint: "@Main agent to ask an agent", long: true, text: doc.written["comment"] ?? "", kept: keep("comment"), cancelled: { [doc] in doc.written["comment"] = nil }, send: { [store, doc] text, done in
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { done(.refused("Write something first.")); return }
            store.call("talk", "post", [text], seat: doc.id) { value in
                guard value as? Bool == true else { done(.refused("Couldn’t send this. It stays here.")); return }
                doc.written.arrived("comment", text)
                done(.done)
            }
        }))
    }

    func edit(_ post: TalkModel.Post) {
        let key = "edit:" + post.id
        sheet(WriteSheet(title: "Edit comment", button: "Save", long: true, text: doc.written[key] ?? post.source ?? "", left: doc.written[key] != nil,
                         kept: keep(key, over: post.source ?? ""), cancelled: { [doc] in doc.written[key] = nil }, send: { [store, doc] text, done in
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { done(.refused("A comment can’t be empty.")); return }
            store.call("talk", "edit", [post.id, text], seat: doc.id) { value in
                guard value as? Bool == true else { done(.refused("Couldn’t save this. It stays here.")); return }
                doc.written.arrived(key, text)
                done(.done)
            }
        }))
    }

    func remove(_ post: TalkModel.Post) {
        let ask = UIAlertController(title: "Delete this comment?", message: "Runs it started and their answers stay.", preferredStyle: .alert)
        ask.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        ask.addAction(UIAlertAction(title: "Delete", style: .destructive) { [store, doc] _ in Haptics.shared.play(.medium); store.act(.talk, seat: doc.id, "remove", post.id) })
        present(ask, animated: true)
    }

    func openRun(_ id: String) {
        Haptics.shared.play(.soft)
        store.act(.talk, seat: doc.id, "run", id)
    }

    func quick(_ id: String) {
        Haptics.shared.play(.soft)
        store.act(.talk, seat: doc.id, "quick", id)
    }

    func assign() { store.act(.talk, seat: doc.id, "assign") }

    /// Keeps what is written on a sheet for the next time it opens, unless it is what stands on the page anyway.
    private func keep(_ sheet: String, over source: String = "") -> (String) -> Void {
        return { [doc] text in doc.written[sheet] = text == source ? nil : text }
    }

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
