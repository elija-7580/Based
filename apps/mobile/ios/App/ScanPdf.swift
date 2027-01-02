// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

/// Scanned pages as one PDF with the recognised words behind each picture. Everything happens on the device.
/// Without UIKit, so that the same code is checked on a Mac (Tests/ScanTests.swift).
enum ScanPdf {
    /// A line of text and where it stands: parts of the page from 0 to 1, the origin at the bottom left.
    struct Line: Equatable, Sendable { let text: String; let box: CGRect }
    /// `picture` is a JPEG, `size` is in points.
    struct Page: Sendable { let picture: Data; let size: CGSize; let lines: [Line] }

    /// Enough to read small print on a page of A4. Counted by area, so a long receipt keeps its width legible.
    static let pixels = 3_000_000
    /// The long side of a page, that of A4.
    static let edge: CGFloat = 842
    private static let quality = 0.65
    /// Helvetica sits this far above the lower edge of its line.
    private static let descent: CGFloat = 0.2

    /// “2026-12-15 Scan.pdf”, until the text suggests something better (apps/web/src/phone/scanName.ts).
    static func name(_ now: Date = Date(), in zone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let day = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d Scan.pdf", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    /// The words are read from the full picture, only then it gets smaller. nil: the picture can't be drawn.
    static func page(of image: CGImage) -> Page? {
        autoreleasepool {
            guard let small = scaled(image), let picture = jpeg(small) else { return nil }
            return Page(picture: picture, size: sheet(image.width, image.height), lines: read(image))
        }
    }

    /// Empty also when the recognition itself fails: the page is kept, and the form says that it has no text.
    static func read(_ image: CGImage) -> [Line] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.automaticallyDetectsLanguage = true
        request.recognitionLanguages = ["de-DE", "en-US"]
        do { try VNImageRequestHandler(cgImage: image, options: [:]).perform([request]) } catch { return [] }
        return (request.results ?? []).compactMap { seen in
            guard let text = seen.topCandidates(1).first?.string, text.contains(where: { !$0.isWhitespace }) else { return nil }
            return Line(text: text, box: seen.boundingBox)
        }
    }

    /// nil when there is no page, or one of them can't be drawn: a PDF with a page missing must not look complete.
    static func make(_ pages: [Page]) -> Data? {
        let data = NSMutableData()
        guard !pages.isEmpty, let consumer = CGDataConsumer(data: data as CFMutableData), let context = CGContext(consumer: consumer, mediaBox: nil, nil) else { return nil }
        for page in pages {
            guard let source = CGDataProvider(data: page.picture as CFData),
                  let image = CGImage(jpegDataProviderSource: source, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return nil }
            var box = CGRect(origin: .zero, size: page.size)
            context.beginPage(mediaBox: &box)
            // The picture lies over the words. They are found and copied, but never seen.
            write(page.lines, on: page.size, in: context)
            context.draw(image, in: box)
            context.endPage()
        }
        context.closePDF()
        return data as Data
    }

    static func sheet(_ width: Int, _ height: Int) -> CGSize {
        let long = CGFloat(max(width, height, 1))
        return CGSize(width: CGFloat(width) / long * edge, height: CGFloat(height) / long * edge)
    }

    static func scaled(_ image: CGImage, to most: Int = pixels) -> CGImage? {
        let scale = min(1, (Double(most) / Double(max(1, image.width * image.height))).squareRoot())
        let width = max(1, Int(Double(image.width) * scale)), height = max(1, Int(Double(image.height) * scale))
        guard let colors = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: colors, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        let box = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(box)
        context.interpolationQuality = .high
        context.draw(image, in: box)
        return context.makeImage()
    }

    private static func jpeg(_ image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let target = CGImageDestinationCreateWithData(data as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(target) ? data as Data : nil
    }

    /// Each line stretched to the width it has in the picture, so that a selection lies on the words one sees.
    private static func write(_ lines: [Line], on size: CGSize, in context: CGContext) {
        for line in lines {
            let box = CGRect(x: line.box.minX * size.width, y: line.box.minY * size.height, width: line.box.width * size.width, height: line.box.height * size.height)
            guard box.width > 0, box.height > 0 else { continue }
            let font = CTFontCreateWithName("Helvetica" as CFString, max(1, box.height * (1 - descent)), nil)
            // Without ligatures: “fi” as one sign is not found again.
            let words = NSAttributedString(string: line.text, attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTLigatureAttributeName as String): 0
            ])
            let drawn = CTLineCreateWithAttributedString(words as CFAttributedString)
            let width = CGFloat(CTLineGetTypographicBounds(drawn, nil, nil, nil))
            guard width > 0 else { continue }
            context.saveGState()
            context.setTextDrawingMode(.invisible)
            context.translateBy(x: box.minX, y: box.minY + box.height * descent)
            context.scaleBy(x: box.width / width, y: 1)
            context.textMatrix = .identity
            context.textPosition = .zero
            CTLineDraw(drawn, context)
            context.restoreGState()
        }
    }
}
