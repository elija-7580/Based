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
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { file, error in
                    // The system owns this URL and removes it when this callback returns.
                    do {
                        if let error { throw error }
                        guard let file else { throw CaptureError.unsupported }
                        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                        guard size <= CaptureQueue.maxBytes else { throw CaptureError.tooLarge }
                        let data = try Data(contentsOf: file, options: .mappedIfSafe)
                        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                              let identifier = CGImageSourceGetType(source) as String?,
                              let type = UTType(identifier),
                              [.png, .jpeg, .heic, .heif, .webP, .gif].contains(type),
                              let mime = type.preferredMIMEType, let ext = type.preferredFilenameExtension
                        else { throw CaptureError.unsupported }
                        let item = Capture(source: .share, mime: mime, name: "Shared image." + ext)
                        continuation.resume(returning: (item, data))
                    } catch { continuation.resume(throwing: error) }
                }
            }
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
        if provider.canLoadObject(ofClass: NSString.self) {
            let text: String = try await withCheckedThrowingContinuation { continuation in
                provider.loadObject(ofClass: NSString.self) { value, error in
                    guard let value = value as? String else {
                        continuation.resume(throwing: error ?? CaptureError.unsupported)
                        return
                    }
                    continuation.resume(returning: value)
                }
            }
            return (textCapture(), Data(text.utf8))
        }
        throw CaptureError.unsupported
    }
}

private extension UIFont {
    func bold() -> UIFont {
        guard let descriptor = fontDescriptor.withSymbolicTraits(.traitBold) else { return self }
        return UIFont(descriptor: descriptor, size: pointSize)
    }
}
