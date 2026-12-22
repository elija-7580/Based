// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import WatchConnectivity

struct WatchInboxView: View {
    @EnvironmentObject private var model: WatchCaptureModel
    @State private var inbox: WatchInbox?
    @State private var selected: WatchInbox.Entry?
    @State private var busy = false
    @State private var message = ""
    @State private var confirm = false

    var body: some View {
        NavigationStack {
            List {
                if busy {
                    ProgressView().frame(maxWidth: .infinity)
                } else if let entry = selected {
                    Text(entry.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                    if !entry.body.isEmpty {
                        Text(entry.body).font(.footnote).fixedSize(horizontal: false, vertical: true)
                    }
                    if let ticket = entry.ticket {
                        Button("Allow once") { confirm = true }.tint(.green)
                            .confirmationDialog("Allow this action once?", isPresented: $confirm, titleVisibility: .visible) {
                                Button("Allow once") { send("allow", ticket: ticket) }
                                Button("Cancel", role: .cancel) {}
                            }
                        Button("Decline", role: .destructive) { send("decline", ticket: ticket) }
                    }
                    Button("Back to inbox") { selected = nil }
                } else {
                    if !message.isEmpty { Text(message).font(.footnote) }
                    if model.waiting > 0 {
                        Section("On this watch") {
                            ForEach(model.outbox.pending.suffix(5).reversed(), id: \.meta.id) { item in
                                Label {
                                    VStack(alignment: .leading) {
                                        Text(item.meta.isText ? "Note" : "Voice note")
                                        Text(item.meta.capturedAt, style: .time)
                                            .font(.caption2).foregroundStyle(.secondary)
                                    }
                                } icon: { Image(systemName: item.meta.isText ? "text.alignleft" : "waveform") }
                            }
                            Button { model.link.flush() } label: {
                                Label("Retry transfer (\(model.waiting))", systemImage: "arrow.clockwise")
                            }
                        }
                    }
                    if let inbox {
                        entries("Requests", inbox.items ?? [], total: inbox.pending ?? 0)
                        entries("Recent", inbox.notes ?? [], total: inbox.total ?? 0)
                        if inbox.total == 0 && inbox.pending == 0 {
                            Label("All caught up", systemImage: "checkmark.circle")
                        }
                    }
                    Button("Refresh") { send("list") }
                }
            }
            .navigationTitle(selected?.ticket != nil ? "Review" : "Inbox")
            .privacySensitive()
        }
        .onAppear { if inbox == nil && message.isEmpty { send("list") } }
    }

    @ViewBuilder private func entries(_ name: String, _ rows: [WatchInbox.Entry], total: Int) -> some View {
        if !rows.isEmpty {
            Section("\(name) · \(total)") {
                ForEach(rows.indices, id: \.self) { index in
                    let entry = rows[index]
                    Button { selected = entry } label: {
                        VStack(alignment: .leading) {
                            Text(entry.title).fontWeight(entry.unread == true ? .bold : .regular).lineLimit(3)
                            if let at = entry.at {
                                Text(Date(timeIntervalSince1970: at / 1000), style: .relative)
                                    .font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                if total > rows.count { Text("More on iPhone").font(.caption2) }
            }
        }
    }

    private func send(_ action: String, ticket: String = "") {
        guard !busy else { return }
        let session = WCSession.default
        selected = nil
        inbox = nil
        guard session.activationState == .activated, session.isReachable else {
            message = "Open Based on your iPhone, then refresh."
            model.link.activate()
            return
        }
        busy = true
        session.sendMessage(["kind": "inbox.v1", "action": action, "ticket": ticket]) { reply in
            let result = (reply["payload"] as? String).flatMap(WatchInbox.decode)
            Task { @MainActor in
                busy = false
                if let result, result.status == "ok" {
                    inbox = result
                    message = ""
                } else {
                    message = result?.message ?? "Open Based on your iPhone, then check the inbox."
                }
            }
        } errorHandler: { _ in
            Task { @MainActor in
                busy = false
                message = action == "list" ? "Open Based on your iPhone, then refresh." : "Check the result on your iPhone."
            }
        }
    }
}
