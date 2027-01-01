// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// Who wants to do what, and the decision. What is allowed decides the workspace: it gets the key of the request that was
/// read here, so a tap can never count for the next one.
struct ApprovalCard: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let model: ApprovalModel
    @Environment(\.dynamicTypeSize) private var type
    @State private var full = false
    /// Buttons wait half a second. A request that slips under a finger already on its way is not approved by it.
    /// Kept with what it counts for: the next one is not free until its own time has passed.
    @State private var ready: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                LetterMark(letter: String(model.who.prefix(1)).uppercased()).accessibilityHidden(true)
                (Text(model.who).fontWeight(.semibold) + Text(" " + model.action).foregroundStyle(Palette.quiet)).font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if hasMore { more }
            }
            Text(model.title).font(.title3.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
            if !model.fields.isEmpty { fields(model.fields) }
            if let text = model.body, !text.isEmpty {
                Text(text).font(.subheadline).foregroundStyle(full ? Color.primary : Palette.quiet).lineLimit(full || !folds ? nil : 4)
                    .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
            if full {
                ForEach(Array(model.details.enumerated()), id: \.offset) { _, field in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(field.label).font(.footnote).foregroundStyle(Palette.quiet)
                        Text(field.value).font(.subheadline).textSelection(.enabled)
                    }
                }
            }
            if folds {
                Button { Haptics.shared.play(.soft); withAnimation(.snappy) { full.toggle() } } label: {
                    Text(full ? "Show less" : "Show all").font(.subheadline.weight(.medium)).foregroundStyle(Palette.quiet)
                        .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.borderless).padding(.vertical, -6)
            }
            if let note = model.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(.primary) }
            if let error = model.error, !error.isEmpty {
                Label(error, sign: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Palette.danger)
            }
            if model.decide { decision } else if let open = model.open {
                Button { Haptics.shared.play(.soft); store.act(part, "open", model.key) } label: { Text(open).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent).controlSize(.large).tint(Palette.action)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-approval")
        .task(id: reading) {
            let seen = reading
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { ready = seen }
        }
    }

    /// There is a button to see everything. Without it nothing may be cut off: what is decided here must be readable here.
    private var folds: Bool { !model.details.isEmpty || (model.body?.count ?? 0) > 160 }
    private var hasMore: Bool { model.decide && (model.always == true || model.open != nil) }

    private var more: some View {
        Menu {
            if model.always == true {
                Button("Always allow this", sign: "checkmark.circle") { answer(true, always: true) }.disabled(!mayAllow)
            }
            if let open = model.open { Button(open, sign: "arrow.up.forward") { store.act(part, "open", model.key) } }
        } label: {
            Image(sign: "ellipsis").font(.body).foregroundStyle(Palette.quiet).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .padding(.vertical, -6)
        .padding(.trailing, -10)
        .accessibilityLabel("More")
    }

    private var reading: String { "\(model.key)|\(model.checked)" }
    private var armed: Bool { ready == reading }
    private var mayAllow: Bool { armed && model.checked && !model.busy && model.hold != true }

    /// With very large text the request has left the screen by the time its buttons show, so they name it once more.
    @ViewBuilder private var decision: some View {
        if type.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 10) {
                Text(model.title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).lineLimit(2)
                    // A list would press it into one line.
                    .fixedSize(horizontal: false, vertical: true).accessibilityHidden(true)
                buttons
            }
        } else { HStack(spacing: 10) { buttons } }
    }

    private var buttons: some View {
        Group {
            Button { answer(false) } label: { Text("Deny").frame(maxWidth: .infinity) }
                .buttonStyle(SoftStyle()).disabled(!armed || model.busy || model.hold == true)
            // What can't be taken back doesn't look like the harmless "Allow", and says what it does.
            if model.forever == true { allow("Delete forever").buttonStyle(SoftStyle(tint: Palette.danger)).disabled(!mayAllow) } else {
                allow("Allow").buttonStyle(AllowStyle()).disabled(!mayAllow)
            }
        }
        .controlSize(.large)
        .font(.body.weight(.semibold))
    }

    private func allow(_ label: String) -> some View {
        Button { answer(true) } label: {
            ZStack { Text(label).multilineTextAlignment(.center).opacity(model.busy ? 0 : 1); if model.busy { ProgressView() } }.frame(maxWidth: .infinity)
        }
    }

    private func answer(_ allow: Bool, always: Bool = false) {
        guard armed, !model.busy, model.hold != true, !allow || mayAllow else { return }
        // A release from a removed sheet must not act on a replacement request.
        if part == .request {
            guard let current = store.request, current == model else { return }
        }
        store.act(part, "answer", model.key, allow, always)
    }

    private func fields(_ list: [FieldModel]) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 6) {
            ForEach(Array(list.enumerated()), id: \.offset) { _, field in
                GridRow {
                    Text(field.label).foregroundStyle(Palette.quiet)
                    Text(field.value).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                }
            }
        }
        .font(.subheadline)
    }
}

/// The blue button of a decision. Switched off, the one of iOS turns black on a dark sheet and vanishes on a white one;
/// this one pales like "Send" in Ask Based.
struct AllowStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(.white).tint(.white)
            .padding(.horizontal, 20).frame(minHeight: 50)
            .background(Palette.action.opacity(!enabled ? 0.4 : configuration.isPressed ? 0.75 : 1), in: Capsule())
            .contentShape(Capsule())
    }
}

/// The request of a message in the inbox, as a sheet over the list.
struct RequestSheet: View {
    let store: ScreenStore
    var body: some View {
        NavigationStack {
            ScrollView {
                if let model = store.request {
                    ApprovalCard(store: store, part: .request, model: model).id(model.key).padding(20)
                }
            }
            .background(Palette.panel.ignoresSafeArea())
            .navigationTitle("Approval").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { store.act(.request, "close") } } }
        }
    }
}

struct CloseButton: View {
    let close: () -> Void
    var body: some View {
        Button("Close", sign: "xmark") { Haptics.shared.play(.soft); close() }.labelStyle(.iconOnly).tint(.primary)
    }
}
