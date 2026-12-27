// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// A short confirmation before anything crosses the app boundary. The extension only writes to
/// its app group. No account, network connection or running phone app is needed.
final class ShareViewController: UIViewController {
    private let summary = UILabel()
    private let save = UIButton(type: .system)
    private let cancel = UIButton(type: .system)
    /// What is being saved. Another app may take its time to hand something over, so Cancel ends it.
    private var work: Task<Void, Never>?
    private enum Part { case attached(NSItemProvider), written(String) }
    /// What comes along: the attachments of an entry, or its own text if it has none. A note beside a link is an entry too.
    private lazy var parts: [Part] = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { item -> [Part] in
        if let files = item.attachments, !files.isEmpty { return files.map { Part.attached($0) } }
        guard let text = item.attributedContentText?.string, !text.isEmpty else { return [] }
        return [Part.written(text)]
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let title = UILabel()
        title.text = "Save to Based"
        title.font = .preferredFont(forTextStyle: .title2).bold()
        title.adjustsFontForContentSizeCategory = true
        title.numberOfLines = 0
        summary.font = .preferredFont(forTextStyle: .body)
        summary.adjustsFontForContentSizeCategory = true
        summary.textColor = .secondaryLabel
        summary.numberOfLines = 0
        let count = max(parts.count, 1)
        summary.text = count == 1
            ? "This item will appear in your Inbox next time you open Based."
            : "These \(count) items will appear in your Inbox next time you open Based."
        // Known from the start: nobody is promised what the button would then refuse (Astra F105).
        let fits = parts.count <= CaptureQueue.maxItems
        if !fits { summary.text = CaptureError.tooMany.localizedDescription }
        save.isEnabled = fits
        var config = UIButton.Configuration.filled()
        config.title = "Save to Inbox"
        config.baseBackgroundColor = .label
        config.baseForegroundColor = .systemBackground
        config.cornerStyle = .capsule
        save.configuration = config
        save.addTarget(self, action: #selector(saveItems), for: .touchUpInside)
        // With a look of its own the words grow with the text size, as those of the button above (Astra F134).
        var quiet = UIButton.Configuration.plain()
        quiet.title = "Cancel"
        quiet.baseForegroundColor = .label
        cancel.configuration = quiet
        cancel.addTarget(self, action: #selector(dismissSheet), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [title, summary, save, cancel])
        stack.axis = .vertical
        stack.spacing = 14
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        view.addSubview(scroll)
        let safe = view.safeAreaLayoutGuide
        let content = scroll.contentLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safe.topAnchor), scroll.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            scroll.leftAnchor.constraint(equalTo: safe.leftAnchor), scroll.rightAnchor.constraint(equalTo: safe.rightAnchor),
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -16),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48),
            save.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
        preferredContentSize = CGSize(width: 420, height: 290)
    }

    @objc private func dismissSheet() {
        work?.cancel()
        save.isEnabled = false
        cancel.isEnabled = false
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    @objc private func saveItems() {
        save.isEnabled = false
        save.configuration?.showsActivityIndicator = true
        work = Task {
            do {
                guard parts.count <= CaptureQueue.maxItems else { throw CaptureError.tooMany }
                let batch = try CaptureQueue.Batch(in: .shared())
                for part in parts {
                    let (capture, data) = try await Self.load(part)
                    try Task.checkCancellation()
                    // Up to 32 MB each: the disk must not hold up the sheet.
                    try await Task.detached(priority: .userInitiated) { try batch.append(capture, data: data) }.value
                    try Task.checkCancellation()
                }
                // Nothing waits between these two, so Cancel comes before both or after both.
                try batch.commit()
                extensionContext?.completeRequest(returningItems: nil)
            } catch {
                // Cancelled: the sheet has gone already, and what was written goes with the batch.
                guard !Task.isCancelled else { return }
                summary.text = error.localizedDescription
                summary.textColor = .systemRed
                save.isEnabled = true
                save.configuration?.showsActivityIndicator = false
                UIAccessibility.post(notification: .announcement, argument: error.localizedDescription)
            }
        }
    }

    private static func note(_ text: String) throws -> (Capture, Data) {
        guard text.utf8.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
        return (Capture(source: .share, mime: "text/plain", name: "Shared text.txt"), Data(text.utf8))
    }

    /// An address stays an address. Nothing is fetched here.
    private static func link(_ url: URL) throws -> (Capture, Data) {
        guard ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else { throw CaptureError.unsupported }
        return (Capture(source: .share, mime: "text/plain", name: "Shared link.txt"), Data(url.absoluteString.utf8))
    }

    private static func load(_ part: Part) async throws -> (Capture, Data) {
        switch part {
        case .attached(let provider): return try await load(provider)
        case .written(let text): return try note(text)
        }
    }

    private static func load(_ provider: NSItemProvider) async throws -> (Capture, Data) {
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            if let data = try await file(provider, .image) {
                if let found = imageCapture(data) { return (found, data) }
                // A format that Based can't show, a TIFF for one: its bytes are here already.
                if let made = try? png(data), made.count <= CaptureQueue.maxBytes, let found = imageCapture(made) { return (found, made) }
            }
            // An app may hand over the picture itself instead of a file, or in a format that Based can't show.
            guard let picture = try await item(provider, .image) else { throw CaptureError.unsupported }
            if let url = picture as? URL, !url.isFileURL { return try link(url) }
            let data: Data? = switch picture {
            case let image as UIImage: try png(image)
            case let url as URL: try CaptureQueue.load(url)
            case let data as Data: data
            default: nil
            }
            guard let data else { throw CaptureError.unsupported }
            guard data.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
            if let found = imageCapture(data) { return (found, data) }
            let made = try png(data)
            guard let found = imageCapture(made) else { throw CaptureError.unsupported }
            guard made.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
            return (found, made)
        }
        if provider.canLoadObject(ofClass: NSURL.self) {
            let url: URL? = await withCheckedContinuation { continuation in
                provider.loadObject(ofClass: NSURL.self) { value, _ in continuation.resume(returning: value as? URL) }
            }
            // The address of a file says nothing outside of that app. Words that lie beside it do.
            if let url, let found = try? link(url) { return found }
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier) || provider.canLoadObject(ofClass: NSString.self) {
            // Its bytes come as a file before anything reads all of it into the memory.
            let bytes: Data?
            do { bytes = try await file(provider, .plainText) } catch CaptureError.tooLarge { throw CaptureError.tooLarge } catch { bytes = nil }
            // As words first: then iOS knows how the bytes are to be read.
            if let text = try? await plain(provider), !text.isEmpty { return try note(text) }
            let types = provider.registeredTypeIdentifiers
            let wide = types.contains(UTType.utf16PlainText.identifier) && !types.contains(UTType.utf8PlainText.identifier)
            if let bytes, let text = Capture.text(bytes, wide: wide), !text.isEmpty { return try note(text) }
            // Text that an app passes on as it is comes as an object, not as a file: reading it as NSString fails then.
            let given = try? await item(provider, .plainText)
            if let url = given as? URL, !url.isFileURL { return try link(url) }
            let text: String? = switch given {
            case let text as String: text
            case let text as NSAttributedString: text.string
            case let data as Data: Capture.text(data, wide: wide)
            case let url as URL: Capture.text(try CaptureQueue.load(url), wide: wide)
            default: nil
            }
            guard let text, !text.isEmpty else { throw CaptureError.unsupported }
            return try note(text)
        }
        throw CaptureError.unsupported
    }

    /// What the app offers as a file. `nil`: none.
    private static func file(_ provider: NSItemProvider, _ type: UTType) async throws -> Data? {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { file, _ in
                // The system owns this URL and removes it when this callback returns.
                guard let file else { continuation.resume(returning: nil); return }
                do { continuation.resume(returning: try CaptureQueue.load(file)) } catch { continuation.resume(throwing: error) }
            }
        }
    }

    /// What the app has handed over, in whatever shape.
    private static func item(_ provider: NSItemProvider, _ type: UTType) async throws -> NSSecureCoding? {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume(returning: item) }
            }
        }
    }

    private static func plain(_ provider: NSItemProvider) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadObject(ofClass: NSString.self) { value, error in
                if let value = value as? String { continuation.resume(returning: value) } else { continuation.resume(throwing: error ?? CaptureError.unsupported) }
            }
        }
    }

    /// iOS ends an extension that takes more than about 120 MB, without a word. To become a PNG a picture has to lie there in
    /// full, with four bytes for every pixel, so its size is looked at before that.
    private static let maxPixels = 4096.0 * 3072.0

    private static func png(_ image: UIImage) throws -> Data {
        guard Double(image.size.width * image.scale * image.size.height * image.scale) <= maxPixels else { throw CaptureError.tooManyPixels }
        guard let data = autoreleasepool(invoking: { image.pngData() }) else { throw CaptureError.unsupported }
        return data
    }

    private static func png(_ data: Data) throws -> Data {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = facts[kCGImagePropertyPixelWidth] as? Double, let height = facts[kCGImagePropertyPixelHeight] as? Double
        else { throw CaptureError.unsupported }
        guard width * height <= maxPixels else { throw CaptureError.tooManyPixels }
        guard let image = UIImage(data: data) else { throw CaptureError.unsupported }
        return try png(image)
    }

    private static func imageCapture(_ data: Data) -> Capture? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let identifier = CGImageSourceGetType(source) as String?,
              let type = UTType(identifier),
              [.png, .jpeg, .heic, .heif, .webP, .gif].contains(type),
              let mime = type.preferredMIMEType, let ext = type.preferredFilenameExtension
        else { return nil }
        return Capture(source: .share, mime: mime, name: "Shared image." + ext)
    }
}

private extension UIFont {
    func bold() -> UIFont {
        guard let descriptor = fontDescriptor.withSymbolicTraits(.traitBold) else { return self }
        return UIFont(descriptor: descriptor, size: pointSize)
    }
}
