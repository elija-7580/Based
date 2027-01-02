// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit
import VisionKit

/// The pages of a scan, fetched one by one: all of them at full size would not fit into memory.
struct ScanPages {
    let count: Int
    let image: (Int) -> UIImage?
}

/// The document camera of iOS. It finds the edges, lets one correct the corners, take a page again and add more; nothing goes
/// to the photo library. It closes before it hands anything over.
struct DocumentScanner: UIViewControllerRepresentable {
    let scanned: (ScanPages) -> Void
    let failed: () -> Void
    @Environment(\.dismiss) private var dismiss

    @MainActor static var available: Bool {
        #if DEBUG
        if ScanPages.rehearsed != nil { return true }
        #endif
        return VNDocumentCameraViewController.isSupported
    }

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        var scanned: (ScanPages) -> Void = { _ in }
        var failed: () -> Void = {}
        var close: () -> Void = {}

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            close()
            let count = scan.pageCount
            guard count > 0 else { return }
            scanned(ScanPages(count: count) { $0 < count ? scan.imageOfPage(at: $0) : nil })
        }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { close() }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            close()
            failed()
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let camera = VNDocumentCameraViewController()
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {
        context.coordinator.scanned = scanned
        context.coordinator.failed = failed
        context.coordinator.close = { dismiss() }
    }
}

extension UIImage {
    /// The bare pixels, turned the way one sees them. A `CGImage` alone forgets how the phone was held.
    var uprightPixels: CGImage? {
        if imageOrientation == .up, let cgImage { return cgImage }
        let shape = UIGraphicsImageRendererFormat()
        shape.scale = scale
        shape.opaque = true
        return UIGraphicsImageRenderer(size: size, format: shape).image { _ in draw(in: CGRect(origin: .zero, size: size)) }.cgImage
    }
}

#if DEBUG
/// The simulator has no camera. UI tests say here what is written on the paper: pages apart by “|”, lines by a line break.
/// Every page is drawn a little turned and with a shadow. Never part of a release build.
extension ScanPages {
    static var rehearsed: ScanPages? {
        guard let said = ProcessInfo.processInfo.environment["BASED_SCAN"] else { return nil }
        let pages = said.components(separatedBy: "|")
        return ScanPages(count: pages.count) { pages.indices.contains($0) ? paper(pages[$0].components(separatedBy: "\n")) : nil }
    }

    private static func paper(_ lines: [String]) -> UIImage {
        let size = CGSize(width: 1240, height: 1754)
        let shape = UIGraphicsImageRendererFormat()
        shape.scale = 1
        shape.opaque = true
        return UIGraphicsImageRenderer(size: size, format: shape).image { renderer in
            UIColor(white: 0.96, alpha: 1).setFill()
            renderer.fill(CGRect(origin: .zero, size: size))
            UIColor(white: 0.82, alpha: 1).setFill()
            renderer.fill(CGRect(x: size.width * 0.7, y: 0, width: size.width * 0.3, height: size.height))
            renderer.cgContext.rotate(by: 0.015)
            for (index, line) in lines.enumerated() {
                (line as NSString).draw(at: CGPoint(x: 140, y: 160 + CGFloat(index) * 110), withAttributes: [.font: UIFont.systemFont(ofSize: 56), .foregroundColor: UIColor.black])
            }
        }
    }
}
#endif
