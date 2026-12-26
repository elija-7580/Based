// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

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
    /// On its way to be shown large.
    @State private var opening: Task<Void, Never>?
    @State private var spot = PictureSpot()
    @Environment(\.openURL) private var openURL

    private static let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    private var title: String { name.isEmpty ? "Image" : name }

    var body: some View {
        Group { if let image { picture(image) } else { card } }
            .onAppear {
                if let held = PagePictures.shared.held(source) { image = held } else if host == nil { load() }
            }
            .onDisappear { opening?.cancel(); opening = nil }
            .background(PictureSpot.Mark(spot: spot).accessibilityHidden(true))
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
        guard opening == nil else { return }
        Haptics.shared.play(.soft)
        let name = title
        // What stands in the answer may have been made smaller, and moves no more. Large, and for sharing, it is the file itself.
        let whole = host == nil || max(image.size.width, image.size.height) * image.scale >= PagePictures.most - 1
        opening = Task {
            let data = whole ? await PagePictures.shared.original(source, from: store, part: part) : nil
            let file = await Task.detached(priority: .userInitiated) { Self.file(data, image, name) }.value
            // Somebody went on in the meantime.
            guard !Task.isCancelled, spot.seen else {
                if let file { ThingFiles.remove(file) }
                if !Task.isCancelled { opening = nil }
                return
            }
            opening = nil
            if let file { LargeFile.show(file) }
        }
    }

    /// The picture as it came, or else as it stands here.
    nonisolated private static func file(_ data: Data?, _ image: UIImage, _ name: String) -> URL? {
        var whole = data, type = UTType.png
        if let data, let found = CGImageSourceCreateWithData(data as CFData, nil), let kind = CGImageSourceGetType(found), let known = UTType(kind as String) { type = known } else { whole = image.pngData() }
        let ending = type.preferredFilenameExtension ?? "png"
        // "photo.jpg" keeps its name.
        let full = UTType(filenameExtension: (name as NSString).pathExtension) == type ? name : name + "." + ending
        guard let whole, let file = try? ThingFiles.make(full, type.preferredMIMEType ?? "image/png") else { return nil }
        do { try whole.write(to: file); return file } catch { ThingFiles.remove(file); return nil }
    }
}

/// Whether a picture can be seen right now. A screen below another one only hides, and SwiftUI does not say so.
@MainActor
private final class PictureSpot {
    weak var view: UIView?
    var seen: Bool {
        guard view?.window != nil else { return false }
        var next = view
        while let here = next { if here.isHidden { return false }; next = here.superview }
        return true
    }

    struct Mark: UIViewRepresentable {
        let spot: PictureSpot
        func makeUIView(context: Context) -> UIView {
            let made = UIView()
            made.isUserInteractionEnabled = false
            spot.view = made
            return made
        }
        func updateUIView(_ view: UIView, context: Context) { spot.view = view }
    }
}
