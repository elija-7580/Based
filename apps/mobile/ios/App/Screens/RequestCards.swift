// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// What an agent asked for in one answer (apps/web/src/mobile/NativeChatRequests.tsx).
struct AskedModel: Decodable, Equatable, Identifiable {
    struct Outcome: Decodable, Equatable, Identifiable { let id: String; let state: String; let label: String; let text: String; let reason: String? }
    struct Page: Decodable, Equatable, Identifiable { let id: String; let page: String; let title: String; let detail: String?; let on: Bool }
    /// `key` names the ticked pages as they stand here. With `all` some are hidden: first show them, then decide.
    struct Pages: Decodable, Equatable {
        let key: String; let title: String; let text: String; let rows: [Page]; let all: String?; let allow: String; let deny: String
        let status: String?; let missed: String?; let busy: Bool?; let off: Bool?
    }
    let id: String; let line: String?; let outcomes: [Outcome]; let pages: Pages?; let asks: [ApprovalModel]; let more: String?; let error: String?
    /// How many can be decided here, the folded ones among them.
    let waits: Int?
}

struct AskedPart: Decodable { let page: String; let chat: String; let turns: [AskedModel] }

/// Under an answer: what is decided already in one line each, then what waits.
struct RequestCards: View {
    let store: ScreenStore
    let model: AskedModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(model.outcomes) { outcome($0) }
            if let line = model.line { Text(line).font(.subheadline).foregroundStyle(Palette.quiet).fixedSize(horizontal: false, vertical: true) }
            if let pages = model.pages { PagesCard(store: store, turn: model.id, model: pages).padding(16).background(Palette.card, in: ChatScreen.card) }
            ForEach(model.asks, id: \.key) { ask in
                ApprovalCard(store: store, part: .asked, model: ask).padding(16).background(Palette.card, in: ChatScreen.card)
            }
            if let more = model.more {
                Button { Haptics.shared.play(.soft); store.act(.asked, "more", model.id) } label: {
                    Text(more).font(.subheadline.weight(.medium)).foregroundStyle(Palette.quiet).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
            }
            if let error = model.error { Label(error, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger) }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("chat-requests")
    }

    private func outcome(_ item: AskedModel.Outcome) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            StateMark(state: item.state).frame(width: 24).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }.accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(item.label) + Text(" " + item.text).foregroundStyle(Palette.quiet)
                if let reason = item.reason { Text(reason).foregroundStyle(Palette.quiet) }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .font(.subheadline)
        .accessibilityElement(children: .combine)
    }
}

/// Several pages for the Trash, decided together. What has no tick stays open.
private struct PagesCard: View {
    let store: ScreenStore
    let turn: String
    let model: AskedModel.Pages
    /// As in `ApprovalCard`: a list that changes under a finger already on its way is not approved by it. What stood here
    /// for half a second, word for word: only that can be decided.
    @State private var read: String?
    /// Decided, and the workspace has not finished yet. A second tap comes too late.
    @State private var sent = false

    private var stand: String {
        let rows = model.rows.map { [$0.id, $0.title, $0.detail ?? "", $0.on ? "on" : ""].joined(separator: "|") }
        return ([model.key, model.all ?? "", model.off == true ? "off" : ""] + rows).joined(separator: "\n")
    }
    private var decides: Bool { read == stand && !sent && model.all == nil && model.off != true && model.busy != true }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                StateMark(state: "needs").alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }.accessibilityHidden(true)
                Text(model.title).font(.title3.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
            }
            Text(model.text).font(.subheadline).foregroundStyle(Palette.quiet).fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 0) {
                ForEach(model.rows) { row in
                    line(row)
                    if row.id != model.rows.last?.id { Divider().padding(.leading, 40) }
                }
            }
            if let missed = model.missed { Label(missed, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger) }
            if let status = model.status { Text(status).font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet) }
            if let all = model.all {
                Button { Haptics.shared.play(.soft); store.act(.asked, "all", turn) } label: { Text(all).font(.body.weight(.semibold)).frame(maxWidth: .infinity) }.buttonStyle(SoftStyle())
            } else {
                // Side by side while both names fit, else one above the other: neither may lose its number.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { buttons }
                    VStack(spacing: 10) { buttons }
                }
                .font(.body.weight(.semibold)).disabled(!decides)
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("chat-requests-pages")
        .task(id: stand) {
            read = nil
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { read = stand }
        }
    }

    /// The answer comes when every page has been decided, or at once if the workspace did not accept the tap.
    private func decide(_ allow: Bool) {
        guard decides else { return }
        sent = true
        store.call(ScreenStore.Part.asked.rawValue, "decide", [turn, model.key, allow]) { _ in sent = false }
    }

    @ViewBuilder private var buttons: some View {
        Button { decide(false) } label: { Text(model.deny).lineLimit(1).frame(maxWidth: .infinity) }.buttonStyle(SoftStyle())
        Button { decide(true) } label: {
            ZStack { Text(model.allow).lineLimit(1).opacity(model.busy == true ? 0 : 1); if model.busy == true { ProgressView() } }.frame(maxWidth: .infinity)
        }
        .buttonStyle(AllowStyle())
    }

    private func line(_ row: AskedModel.Page) -> some View {
        HStack(spacing: 4) {
            Button { Haptics.shared.play(.selection); store.act(.asked, "tick", turn, row.id, !row.on) } label: {
                HStack(spacing: 12) {
                    Image(systemName: row.on ? "checkmark.circle.fill" : "circle").font(.title2).foregroundStyle(row.on ? Palette.action : Palette.quiet).frame(width: 28).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        // In full: two names may differ only at their end.
                        Text(row.title).multilineTextAlignment(.leading)
                        if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(Palette.quiet).multilineTextAlignment(.leading) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 6).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).disabled(model.busy == true || sent)
            .accessibilityAddTraits(row.on ? .isSelected : [])
            Button { Haptics.shared.play(.soft); store.act(.asked, "page", row.page) } label: {
                Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(PressStyle()).padding(.trailing, -14).accessibilityLabel("Open \(row.title)")
        }
    }
}
