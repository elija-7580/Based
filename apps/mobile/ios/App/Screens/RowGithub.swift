// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The issue on GitHub a row stands for, with its pull requests (apps/web/src/tasks/TaskGithub.tsx).
struct GithubModel: Decodable, Equatable {
    let page: String; let rows: [RowModel]; let labels: [String]?
    /// Quiet sentences: no pull request yet, or only to be read.
    let hints: [String]?
    /// What has just happened.
    let note: String?
    let tools: [ChoiceModel]
}

/// Between the sub-tasks and what is connected: the facts of the issue. A row opens GitHub, the menu holds what can be
/// done from here.
struct GithubPart: View {
    let model: GithubModel
    weak var host: RowPartsHost?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("GitHub").font(.headline).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
                if !model.tools.isEmpty { tools }
            }
            .frame(minHeight: 44)
            ForEach(model.rows) { row in
                Button { open(row) } label: {
                    HStack(spacing: 8) {
                        RowLine(row: row)
                        Image(sign: "arrow.up.forward", 17).foregroundStyle(Palette.quiet).accessibilityHidden(true)
                    }
                    .padding(.vertical, 6).frame(minHeight: 48)
                }
                .buttonStyle(PressStyle()).accessibilityHint("Opens GitHub").accessibilityIdentifier("github-" + row.id)
            }
            if let labels = model.labels, !labels.isEmpty {
                Flow(spacing: 6) { ForEach(labels, id: \.self) { PillView(pill: PropertyModel.Pill(label: $0, color: "gray")) } }
                    .padding(.vertical, 6)
                    .accessibilityElement(children: .ignore).accessibilityLabel("Labels").accessibilityValue(labels.joined(separator: ", "))
            }
            ForEach(model.hints ?? [], id: \.self) { quiet($0) }
            if let note = model.note { quiet(note) }
        }
    }

    private var tools: some View {
        Menu {
            ForEach(model.tools) { tool in Button { host?.github(tool.id) } label: { Label(tool.label, sign: tool.symbol ?? "circle") } }
        } label: {
            Image(sign: "ellipsis").foregroundStyle(Palette.quiet).frame(width: 44, height: 44, alignment: .trailing).contentShape(Rectangle())
        }
        .accessibilityLabel("GitHub actions").accessibilityIdentifier("row-github")
    }

    private func quiet(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(Palette.quiet).fixedSize(horizontal: false, vertical: true).padding(.vertical, 6)
    }

    private func open(_ row: RowModel) {
        guard let url = row.link.flatMap({ URL(string: $0) }) else { return }
        Haptics.shared.play(.soft)
        host?.follow(url)
    }
}
