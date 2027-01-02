// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AVFoundation
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// A photo from the library, one just taken, scanned paper or a file, for a form (apps/web/src/mobile/nativeForm.ts, `attach`).
/// It goes to the workspace piece by piece. How large it may be and what becomes of it is decided there.
struct FormAttach: View {
    let store: ScreenStore
    let part: ScreenStore.Part
    let item: FormModel.Item
    @State private var picksFiles = false
    @State private var picksPhotos = false
    @State private var takesPhoto = false
    @State private var scans = false
    @State private var photos: [PhotosPickerItem] = []
    /// On its way: how much has arrived.
    @State private var arrived: Double?
    /// What takes longer than a moment says what it does.
    @State private var step: String?
    @State private var fault: String?
    /// Only the settings of iOS help.
    @State private var locked = false
    @Environment(\.seat) private var seat

    private struct Fault: Error { let text: String }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Menu { choices } label: { face }.tint(.primary).disabled(arrived != nil).accessibilityIdentifier("form-\(item.id)")
            if let step { Text(step).font(.footnote).foregroundStyle(Palette.quiet).frame(maxWidth: .infinity, alignment: .leading) }
            if let fault { Text(fault).font(.footnote).foregroundStyle(Palette.danger).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("form-\(item.id)-fault") }
            if locked {
                Button("Open Settings") { if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) } }
                    .font(.footnote.weight(.semibold)).buttonStyle(.borderless).tint(.primary).frame(minHeight: 44)
            }
        }
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: 1, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item]) { result in
            switch result {
            case .success(let url): file(url)
            case .failure(let error): if (error as? CocoaError)?.code != .userCancelled { say("This file could not be opened. Try again.") }
            }
        }
        .fullScreenCover(isPresented: $takesPhoto) { PhotoTaker { taken($0) }.ignoresSafeArea() }
        .fullScreenCover(isPresented: $scans) {
            DocumentScanner(scanned: { scanned($0) }, failed: { say("The camera didn’t start. Try again.") }).ignoresSafeArea()
        }
        .onChange(of: photos) { _, now in if let first = now.first { photos = []; photo(first) } }
    }

    @ViewBuilder private var choices: some View {
        if PhotoTaker.available { Button("Take photo", sign: "camera") { takesPhoto = true } }
        if item.scan != nil, DocumentScanner.available { Button("Scan document", sign: "doc.viewfinder") { scan() } }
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

    /// Asks for the camera first. The scanner of iOS would open without it and only say that it failed.
    private func scan() {
        fault = nil
        locked = false
        #if DEBUG
        if let pages = ScanPages.rehearsed { scanned(pages); return }
        #endif
        Task { @MainActor in
            guard await AVCaptureDevice.requestAccess(for: .video) else {
                locked = true
                say("Based can’t use the camera. Allow it in Settings.")
                return
            }
            scans = true
        }
    }

    /// One PDF with the recognised text, made on this iPhone. A page that can't be read ends it: nothing is left out in silence.
    private func scanned(_ pages: ScanPages) {
        guard let place = item.scan else { return }
        let name = ScanPdf.name()
        run(name) { seat in
            var sheets: [ScanPdf.Page] = []
            for index in 0..<pages.count {
                // Whoever has closed the form has given up the scan too.
                guard part != .form || store.form?.id == seat else { throw CancellationError() }
                step = pages.count == 1 ? "Reading the page…" : "Reading page \(index + 1) of \(pages.count)…"
                guard let image = pages.image(index), let sheet = await Self.sheet(image) else { throw Fault(text: "Page \(index + 1) could not be read. Scan again.") }
                sheets.append(sheet)
            }
            step = nil
            guard let url = await Self.pdf(sheets, name) else { throw Fault(text: "The scan could not be saved as a PDF. Try again.") }
            defer { ThingFiles.remove(url) }
            try await send(url, name, "application/pdf", seat, as: place)
        }
    }

    nonisolated private static func sheet(_ image: UIImage) async -> ScanPdf.Page? {
        await Task.detached(priority: .userInitiated) { image.uprightPixels.flatMap { ScanPdf.page(of: $0) } }.value
    }

    nonisolated private static func pdf(_ sheets: [ScanPdf.Page], _ name: String) async -> URL? {
        await Task.detached(priority: .userInitiated) { () -> URL? in
            guard let data = ScanPdf.make(sheets), let url = try? ThingFiles.make(name, "application/pdf") else { return nil }
            do { try data.write(to: url); return url } catch { ThingFiles.remove(url); return nil }
        }.value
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
        locked = false
        arrived = 0
        // Until it is there, “Save” would leave it out.
        if let seat { store.wait(in: seat) }
        Task { @MainActor in
            defer { if let seat { store.arrived(in: seat) } }
            do {
                try await work(seat)
                Haptics.shared.play(.success)
            } catch {
                // Whoever has closed the form has given up the file too.
                if part != .form || store.form?.id == seat { say((error as? Fault)?.text ?? "“\(name)” could not be read.") }
            }
            arrived = nil
            step = nil
        }
    }

    private func say(_ words: String) {
        fault = words
        Haptics.shared.play(.error)
    }

    /// Piece by piece from the disk: a film as a whole would not fit into memory. Too large is said before anything is read.
    /// `place`: the name under which it arrives, if that is not the row itself.
    @MainActor private func send(_ url: URL, _ name: String, _ type: String, _ seat: String?, as place: String? = nil) async throws {
        let size = try await Task.detached(priority: .userInitiated) { () throws -> Int in
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            return Int(try handle.seekToEnd())
        }.value
        try await tell(name, type, size, 0, "", seat, place)
        var at = 0
        var kept = false
        while at < size {
            let from = at
            let next = try await Task.detached(priority: .userInitiated) { try ThingFiles.read(url, at: from) }.value
            guard next.count > 0 else { throw Fault(text: "“\(name)” could not be read.") }
            kept = try await tell(name, type, size, at, next.text, seat, place)
            at += next.count
            arrived = Double(at) / Double(size)
        }
        // Only the workspace knows whether the file is in its place.
        guard kept else { throw Fault(text: "“\(name)” couldn’t be added. Try again.") }
    }

    /// True once the file is whole and in its place.
    @discardableResult @MainActor private func tell(_ name: String, _ type: String, _ size: Int, _ at: Int, _ text: String, _ seat: String?, _ place: String?) async throws -> Bool {
        let answer: Any? = await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
            store.call(part.rawValue, "take", [place ?? item.id, name, type, size, at, text], seat: seat) { done.resume(returning: $0) }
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
