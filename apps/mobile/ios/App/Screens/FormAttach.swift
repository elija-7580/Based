// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// A photo from the library, one just taken, or a file, for a form (apps/web/src/mobile/nativeForm.ts, `attach`). It goes to
/// the workspace piece by piece. How large it may be and what becomes of it is decided there.
struct FormAttach: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    @State private var picksFiles = false
    @State private var picksPhotos = false
    @State private var takesPhoto = false
    @State private var photos: [PhotosPickerItem] = []
    /// On its way: how much has arrived.
    @State private var arrived: Double?
    @State private var fault: String?

    private struct Fault: Error { let text: String }
    /// So much goes through the bridge at once.
    private static let piece = 3 << 20

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Menu { choices } label: { face }.tint(.primary).disabled(arrived != nil).accessibilityIdentifier("form-\(item.id)")
            if let fault { Text(fault).font(.footnote).foregroundStyle(Palette.danger).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: 1, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item]) { if case .success(let url) = $0 { file(url) } }
        .fullScreenCover(isPresented: $takesPhoto) { PhotoTaker { taken($0) }.ignoresSafeArea() }
        .onChange(of: photos) { _, now in if let first = now.first { photos = []; photo(first) } }
    }

    @ViewBuilder private var choices: some View {
        if PhotoTaker.available { Button("Take photo", sign: "camera") { takesPhoto = true } }
        Button("Photos", sign: "photo.on.rectangle") { picksPhotos = true }
        Button("Files", sign: "folder") { picksFiles = true }
    }

    private var face: some View {
        HStack(spacing: 8) {
            Label { Text(item.label) } icon: { Image(sign: item.symbol ?? "paperclip").foregroundStyle(Palette.quiet) }
                .frame(maxWidth: .infinity, alignment: .leading)
            if let arrived {
                Group { if arrived > 0 { PartRing(part: arrived) } else { ProgressView() } }.accessibilityElement(children: .ignore).accessibilityLabel("Loading")
            }
        }
        .contentShape(Rectangle())
    }

    // MARK: What was chosen

    private func photo(_ chosen: PhotosPickerItem) {
        let type = chosen.supportedContentTypes.first { $0.conforms(to: .image) || $0.conforms(to: .movie) } ?? .jpeg
        let name = (type.conforms(to: .movie) ? "Video" : "Photo") + "." + (type.preferredFilenameExtension ?? "jpg")
        run(name) {
            guard let data = try await chosen.loadTransferable(type: Data.self) else { throw Fault(text: "“\(name)” could not be loaded.") }
            try await hand(name, type.preferredMIMEType ?? "image/jpeg", data)
        }
    }

    private func taken(_ image: UIImage) {
        run("Photo.jpg") {
            let data = await Task.detached(priority: .userInitiated) { image.jpegData(compressionQuality: 0.85) }.value
            guard let data else { throw Fault(text: "“Photo.jpg” could not be loaded.") }
            try await hand("Photo.jpg", "image/jpeg", data)
        }
    }

    private func file(_ url: URL) {
        let name = url.lastPathComponent
        run(name) {
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            let facts = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .isDirectoryKey])
            guard facts?.isDirectory != true else { throw Fault(text: "“\(name)” is a folder.") }
            let type = facts?.contentType?.preferredMIMEType ?? "application/octet-stream"
            // Too large is said before anything is read.
            if let size = facts?.fileSize { try await tell(name, type, size, 0, "") }
            let data = try await Task.detached(priority: .userInitiated) { try Data(contentsOf: url) }.value
            try await hand(name, type, data)
        }
    }

    // MARK: On its way

    private func run(_ name: String, _ work: @escaping @MainActor () async throws -> Void) {
        fault = nil
        arrived = 0
        Task { @MainActor in
            do {
                try await work()
                Haptics.shared.play(.success)
            } catch {
                fault = (error as? Fault)?.text ?? "“\(name)” could not be read."
                Haptics.shared.play(.error)
            }
            arrived = nil
        }
    }

    @MainActor private func hand(_ name: String, _ type: String, _ data: Data) async throws {
        try await tell(name, type, data.count, 0, "")
        var at = 0
        while at < data.count {
            let from = data.startIndex + at, end = min(data.endIndex, from + Self.piece)
            let text = await Task.detached(priority: .userInitiated) { data[from..<end].base64EncodedString() }.value
            try await tell(name, type, data.count, at, text)
            at += end - from
            arrived = Double(at) / Double(data.count)
        }
    }

    @MainActor private func tell(_ name: String, _ type: String, _ size: Int, _ at: Int, _ text: String) async throws {
        let answer: Any? = await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
            store.call(part.rawValue, "take", [item.id, name, type, size, at, text]) { done.resume(returning: $0) }
        }
        guard let said = answer as? [String: Any] else { throw Fault(text: "“\(name)” couldn’t be added. Try again.") }
        if let text = said["say"] as? String { throw Fault(text: text) }
    }
}
