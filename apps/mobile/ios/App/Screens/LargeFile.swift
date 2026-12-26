// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import QuickLook
import UIKit

/// A file as iOS shows it large, with a way back. By itself iOS 26 shows a picture on black and without a single button.
/// In a bar it keeps them, and the paper.
final class LargeFile: UINavigationController, QLPreviewControllerDataSource {
    private var file: URL?

    /// Above whatever stands there right now. The file lies in a folder of its own, and both go with the screen.
    static func show(_ file: URL) {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        guard var top = window?.rootViewController else { ThingFiles.remove(file); return }
        let style = top.overrideUserInterfaceStyle
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        // Two quick taps open one picture.
        if top is LargeFile { ThingFiles.remove(file); return }
        let large = LargeFile(nibName: nil, bundle: nil)
        large.file = file
        large.overrideUserInterfaceStyle = style
        large.modalPresentationStyle = .fullScreen
        let look = QLPreviewController()
        look.dataSource = large
        look.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak large] _ in large?.dismiss(animated: true) })
        large.viewControllers = [look]
        top.present(large, animated: true)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Below the sheet for sharing it only waits.
        guard isBeingDismissed, let file else { return }
        self.file = nil
        ThingFiles.remove(file)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { file == nil ? 0 : 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { (file ?? FileManager.default.temporaryDirectory) as NSURL }
}
