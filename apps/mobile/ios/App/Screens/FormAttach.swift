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
    @Environment(\.seat) private var seat

    private struct Fault: Error { let text: String }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Menu { choices } label: { face }.tint(.primary).disabled(arrived != nil).accessibilityIdentifier("form-\(item.id)")
            if let fault { Text(fault).font(.footnote).foregroundStyle(Palette.danger).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: 1, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item]) { result in
            switch result {
            case .success(let url): file(url)
            case .failure(let error): if (error as? CocoaError)?.code != .userCancelled { say("This file could not be opened. Try again.") }
            }
        }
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
        let name = type.conforms(to: .movie) ? "Video" : "Photo"
        run(name) { seat in
            guard let file = try await chosen.loadTransferable(type: PickedFile.self) else { throw Fault(text: "“\(name)” could not be loaded.") }
            defer { file.remove() }
            try await send(file.url, file.name(name, type), file.type(type), seat)
        }
    }

    private func taken(_ image: UIImage) {
        run("Photo.jpg") { seat in
            let kept = await Task.detached(priority: .userInitiated) { () -> PickedFile? in
                guard let data = image.jpegData(compressionQuality: 0.85), let url = try? ThingFiles.make("Photo.jpg", "image/jpeg") else { return nil }
                do { try data.write(to: url) } catch { return nil }
                return PickedFile(url: url)
            }.value
            guard let made = kept else { throw Fault(text: "“Photo.jpg” could not be loaded.") }
            defer { made.remove() }
            try await send(made.url, "Photo.jpg", "image/jpeg", seat)
        }
    }

    private func file(_ url: URL) {
        let name = url.lastPathComponent
        run(name) { seat in
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            let facts = try? url.resourceValues(forKeys: [.contentTypeKey, .isDirectoryKey])
            guard facts?.isDirectory != true else { throw Fault(text: "“\(name)” is a folder.") }
            try await send(url, name, facts?.contentType?.preferredMIMEType ?? "application/octet-stream", seat)
        }
    }

    // MARK: On its way

    /// `seat`: the form the file was chosen in. Once another one stands there, nothing arrives any more.
    private func run(_ name: String, _ work: @escaping @MainActor (_ seat: String?) async throws -> Void) {
        let seat = self.seat
        fault = nil
        arrived = 0
        // Until it is there, “Save” would leave it out.
        if let seat { store.loading[seat, default: 0] += 1 }
        Task { @MainActor in
            defer { if let seat { store.loading[seat] = store.loading[seat].flatMap { $0 > 1 ? $0 - 1 : nil } } }
            do {
                try await work(seat)
                Haptics.shared.play(.success)
            } catch {
                // Whoever has closed the form has given up the file too.
                if part != .form || store.form?.id == seat { say((error as? Fault)?.text ?? "“\(name)” could not be read.") }
            }
            arrived = nil
        }
    }

    private func say(_ words: String) {
        fault = words
        Haptics.shared.play(.error)
    }

    /// Piece by piece from the disk: a film as a whole would not fit into memory. Too large is said before anything is read.
    @MainActor private func send(_ url: URL, _ name: String, _ type: String, _ seat: String?) async throws {
        let size = try await Task.detached(priority: .userInitiated) { () throws -> Int in
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            return Int(try handle.seekToEnd())
        }.value
        try await tell(name, type, size, 0, "", seat)
        var at = 0
        var kept = false
        while at < size {
            let from = at
            let next = try await Task.detached(priority: .userInitiated) { try ThingFiles.read(url, at: from) }.value
            guard next.count > 0 else { throw Fault(text: "“\(name)” could not be read.") }
            kept = try await tell(name, type, size, at, next.text, seat)
            at += next.count
            arrived = Double(at) / Double(size)
        }
        // Only the workspace knows whether the file is in its place.
        guard kept else { throw Fault(text: "“\(name)” couldn’t be added. Try again.") }
    }

    /// True once the file is whole and in its place.
    @discardableResult @MainActor private func tell(_ name: String, _ type: String, _ size: Int, _ at: Int, _ text: String, _ seat: String?) async throws -> Bool {
        let answer: Any? = await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
            store.call(part.rawValue, "take", [item.id, name, type, size, at, text], seat: seat) { done.resume(returning: $0) }
        }
        guard let said = answer as? [String: Any] else { throw Fault(text: "“\(name)” couldn’t be added. Try again.") }
        if let text = said["say"] as? String { throw Fault(text: text) }
        return said["done"] as? Bool == true
    }
}

/// A photo or film from the library, as a copy on the disk. iOS takes its own away as soon as it was handed over.
struct PickedFile: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in try keep(received.file) }
        FileRepresentation(importedContentType: .image) { received in try keep(received.file) }
    }

    private static func keep(_ file: URL) throws -> PickedFile {
        guard let url = ThingFiles.keep(file) else { throw CocoaError(.fileReadUnknown) }
        return PickedFile(url: url)
    }

    /// Named after what it is, not after what the library had announced.
    func name(_ base: String, _ announced: UTType) -> String {
        base + "." + (url.pathExtension.isEmpty ? announced.preferredFilenameExtension ?? "jpg" : url.pathExtension.lowercased())
    }

    func type(_ announced: UTType) -> String {
        (UTType(filenameExtension: url.pathExtension) ?? announced).preferredMIMEType ?? announced.preferredMIMEType ?? "application/octet-stream"
    }

    func remove() { ThingFiles.remove(url) }
}
