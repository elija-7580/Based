// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import QuickLook
import SwiftUI

/// A picture in an answer. What lies in the workspace stands there at once. Another address is asked only after a tap:
/// loading it already tells its owner that somebody reads this answer.
struct AnswerPicture: View {
    let source: String
    let name: String
    /// Where a foreign picture lies.
    let host: String?
    let store: ScreenStore
    let part: ScreenStore.Part
    @State private var image: UIImage?
    @State private var loading = false
    @State private var failed = false
    /// The file iOS shows large right now.
    @State private var shown: URL?
    @Environment(\.openURL) private var openURL

    private static let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    private var title: String { name.isEmpty ? "Image" : name }

    var body: some View {
        Group { if let image { picture(image) } else { card } }
            .onAppear {
                if let held = PagePictures.shared.held(source) { image = held } else if host == nil { load() }
            }
            .quickLookPreview($shown)
            .onChange(of: shown) { old, new in if new == nil, let old { ThingFiles.remove(old) } }
    }

    private func picture(_ image: UIImage) -> some View {
        Button { enlarge(image) } label: {
            // Never larger than it is: a small sign stays small.
            Image(uiImage: image).resizable().scaledToFit().clipShape(Self.shape)
                .frame(maxWidth: image.size.width, maxHeight: min(image.size.height, 360), alignment: .leading)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(title).accessibilityHint("Opens it large").accessibilityAddTraits(.isImage).accessibilityIdentifier("answer-picture")
    }

    private var card: some View {
        HStack(spacing: 12) {
            Image(sign: "photo").font(.title3).foregroundStyle(Palette.quiet).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).lineLimit(2)
                if failed { Text("This image could not be loaded.").font(.footnote).foregroundStyle(Palette.quiet) }
                else if let host { Text(host).font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1).truncationMode(.head) }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            if loading { ProgressView().frame(width: 44, height: 44) }
            else if failed, host != nil { button("Open link") { if let url = URL(string: source) { openURL(url) } } }
            else if failed { button("Try again", press: load) }
            else if let host { button("Load", press: load).accessibilityLabel("Load image from \(host)").accessibilityIdentifier("answer-picture-load") }
        }
        .padding(.leading, 14).padding(.trailing, 8).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.well, in: Self.shape)
    }

    private func button(_ label: String, press: @escaping () -> Void) -> some View {
        Button { Haptics.shared.play(.soft); press() } label: {
            Text(label).font(.subheadline.weight(.semibold)).padding(.horizontal, 10).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).foregroundStyle(Palette.accent)
    }

    private func load() {
        guard !loading else { return }
        loading = true
        PagePictures.shared.load(source, from: store, part: part, again: true) { made in
            loading = false
            failed = made == nil
            image = made
            // At the end of a conversation the last words stay in sight.
            if made != nil, part == .chat { store.turns.grew() }
        }
    }

    private func enlarge(_ image: UIImage) {
        Haptics.shared.play(.soft)
        let name = title + ".png"
        Task {
            shown = await Task.detached(priority: .userInitiated) { () -> URL? in
                guard let data = image.pngData(), let file = try? ThingFiles.make(name, "image/png") else { return nil }
                do { try data.write(to: file); return file } catch { ThingFiles.remove(file); return nil }
            }.value
        }
    }
}
