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
    private var items: [NSExtensionItem] { extensionContext?.inputItems as? [NSExtensionItem] ?? [] }
    private var providers: [NSItemProvider] { items.flatMap { $0.attachments ?? [] } }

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
        let count = max(providers.count, 1)
        summary.text = count == 1
            ? "This item will appear in your Inbox next time you open Based."
            : "These \(count) items will appear in your Inbox next time you open Based."
        var config = UIButton.Configuration.filled()
        config.title = "Save to Inbox"
        config.baseBackgroundColor = .label
        config.baseForegroundColor = .systemBackground
        config.cornerStyle = .capsule
        save.configuration = config
        save.addTarget(self, action: #selector(saveItems), for: .touchUpInside)
        cancel.setTitle("Cancel", for: .normal)
        cancel.tintColor = .label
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
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    @objc private func saveItems() {
        save.isEnabled = false
        cancel.isEnabled = false
        save.configuration?.showsActivityIndicator = true
        Task {
            do {
                let batch = try CaptureQueue.Batch(in: .shared())
                guard providers.count <= 8 else { throw CaptureError.unsupported }
                for provider in providers {
                    let (capture, data) = try await Self.load(provider)
                    try batch.append(capture, data: data)
                }
                if providers.isEmpty {
                    for item in items {
                        guard let text = item.attributedContentText?.string else { continue }
                        try batch.append(Self.textCapture(), data: Data(text.utf8))
                    }
                }
                try batch.commit()
                extensionContext?.completeRequest(returningItems: nil)
            } catch {
                summary.text = error.localizedDescription
                summary.textColor = .systemRed
                save.isEnabled = true
                cancel.isEnabled = true
                save.configuration?.showsActivityIndicator = false
                UIAccessibility.post(notification: .announcement, argument: error.localizedDescription)
            }
        }
    }

    private static func textCapture() -> Capture {
        Capture(source: .share, mime: "text/plain", name: "Shared text.txt")
    }

    private static func load(_ provider: NSItemProvider) async throws -> (Capture, Data) {
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            if let data = try await file(provider), let found = imageCapture(data) { return (found, data) }
            // An app may hand over the picture itself instead of a file, or in a format that Based can't show.
            guard let picture = try await item(provider, .image) else { throw CaptureError.unsupported }
            let data: Data? = switch picture {
            case let image as UIImage: image.pngData()
            case let url as URL: try Data(contentsOf: url, options: .mappedIfSafe)
            case let data as Data: data
            default: nil
            }
            guard let data else { throw CaptureError.unsupported }
            guard data.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
            if let found = imageCapture(data) { return (found, data) }
            guard let png = UIImage(data: data)?.pngData(), let found = imageCapture(png) else { throw CaptureError.unsupported }
            guard png.count <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
            return (found, png)
        }
        if provider.canLoadObject(ofClass: NSURL.self) {
            let url: URL = try await withCheckedThrowingContinuation { continuation in
                provider.loadObject(ofClass: NSURL.self) { value, error in
                    guard let url = value as? URL, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
                          url.host != nil else {
                        continuation.resume(throwing: error ?? CaptureError.unsupported)
                        return
                    }
                    continuation.resume(returning: url)
                }
            }
            return (Capture(source: .share, mime: "text/plain", name: "Shared link.txt"), Data(url.absoluteString.utf8))
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier) || provider.canLoadObject(ofClass: NSString.self) {
            // Text that an app passes on as it is comes as an object, not as a file: reading it as NSString fails then.
            let text: String? = switch try? await item(provider, .plainText) {
            case let text as String: text
            case let text as NSAttributedString: text.string
            case let data as Data: String(data: data, encoding: .utf8)
            case let url as URL: try? String(contentsOf: url, encoding: .utf8)
            default: nil
            }
            if let text { return (textCapture(), Data(text.utf8)) }
            return (textCapture(), Data(try await plain(provider).utf8))
        }
        throw CaptureError.unsupported
    }

    /// The picture as a file. `nil`: the app offers none.
    private static func file(_ provider: NSItemProvider) async throws -> Data? {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { file, _ in
                // The system owns this URL and removes it when this callback returns.
                guard let file else { continuation.resume(returning: nil); return }
                do {
                    let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                    guard size <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
                    continuation.resume(returning: try Data(contentsOf: file))
                } catch { continuation.resume(throwing: error) }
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
