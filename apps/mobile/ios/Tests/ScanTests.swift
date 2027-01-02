// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// From ios, compile App/ScanPdf.swift and this file together on macOS. The one argument says where the PDF goes, for
// Tests/ScanText.test.mjs. Every receipt is made up and drawn here: this checks reading and writing, not a camera.
import CoreGraphics
import CoreText
import Foundation
import PDFKit

@main struct ScanTests {
    private static let wide = 1240, high = 1754
    private static let receipt = [["Papierwerk", "Rechnung 7319", "Datum 15.12.2026"], ["Lieferung 4817"]]

    static func main() throws {
        names()
        sizes()
        refusals()
        try pages()
        print("Scanned pages, their words and their order passed")
    }

    private static func names() {
        let late = Date(timeIntervalSince1970: 1_797_377_400) // 15 December 2026, 23:30 in London
        precondition(ScanPdf.name(late, in: zone("Europe/London")) == "2026-12-15 Scan.pdf")
        precondition(ScanPdf.name(late, in: zone("Europe/Berlin")) == "2026-12-16 Scan.pdf", "The day is the one where the phone is")
    }

    private static func sizes() {
        precondition(ScanPdf.sheet(1240, 1754).height == 842)
        precondition(abs(ScanPdf.sheet(1240, 1754).width - 595) < 1, "A page of A4 stays one")
        precondition(ScanPdf.sheet(1754, 1240).width == 842)
        // A long receipt gets smaller as a whole, not to the width of a stamp.
        guard let long = ScanPdf.scaled(paper([], wide: 1000, high: 6000)) else { preconditionFailure("A long receipt can't be drawn") }
        precondition(long.width * long.height <= ScanPdf.pixels && long.width >= 700, "\(long.width) × \(long.height)")
        guard let small = ScanPdf.scaled(paper([], wide: 300, high: 400)) else { preconditionFailure("A small page can't be drawn") }
        precondition(small.width == 300 && small.height == 400, "A small page must not be blown up")
    }

    private static func refusals() {
        precondition(ScanPdf.make([]) == nil, "No page, no PDF")
        guard let whole = ScanPdf.page(of: paper(["Lieferung 4817"])) else { preconditionFailure("The page can't be drawn") }
        let broken = ScanPdf.Page(picture: Data("no picture".utf8), size: whole.size, lines: whole.lines)
        precondition(ScanPdf.make([whole, broken]) == nil, "A PDF without one of its pages must not look complete")
    }

    private static func pages() throws {
        let scanned = (receipt + [[]]).compactMap { ScanPdf.page(of: paper($0)) }
        precondition(scanned.count == 3)
        for (page, words) in zip(scanned, receipt + [[]]) { precondition(page.lines.map(\.text) == words, "Read \(page.lines.map(\.text)) instead of \(words)") }
        guard let data = ScanPdf.make(scanned), let document = PDFDocument(data: data) else { preconditionFailure("No PDF") }
        precondition(document.pageCount == 3)
        let texts = (0..<3).map { document.page(at: $0)?.string ?? "" }
        precondition(texts[0].contains("7319") && !texts[0].contains("4817"), "Page 1 says \(texts[0])")
        precondition(texts[1].contains("4817") && !texts[1].contains("7319"), "Page 2 says \(texts[1])")
        precondition(!texts[2].contains { !$0.isWhitespace }, "The empty page says \(texts[2])")
        place(of: "4817", on: 1, in: document, line: scanned[1].lines[0].box)
        if CommandLine.arguments.count > 1 { try data.write(to: URL(fileURLWithPath: CommandLine.arguments[1])) }
    }

    /// A selection lies on the words one sees: here on the right half of the only line, a tenth below the upper edge.
    private static func place(of word: String, on number: Int, in document: PDFDocument, line: CGRect) {
        guard let page = document.page(at: number), let found = document.findString(word, withOptions: []).first else { preconditionFailure("\(word) is not found") }
        let size = page.bounds(for: .mediaBox).size, box = found.bounds(for: page)
        let seen = CGRect(x: box.minX / size.width, y: box.minY / size.height, width: box.width / size.width, height: box.height / size.height)
        precondition(abs(seen.midY - 0.9) < 0.03, "\(word) lies at \(seen)")
        precondition(seen.minX > line.midX && seen.maxX < line.maxX + 0.02, "\(word) lies at \(seen), its line at \(line)")
    }

    private static func zone(_ name: String) -> TimeZone {
        guard let zone = TimeZone(identifier: name) else { preconditionFailure("No time zone \(name)") }
        return zone
    }

    /// Paper as it lies under a lamp: a little turned, and darker on one side.
    private static func paper(_ lines: [String], wide: Int = ScanTests.wide, high: Int = ScanTests.high) -> CGImage {
        guard let context = CGContext(data: nil, width: wide, height: high, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { preconditionFailure("No paper") }
        context.setFillColor(CGColor(gray: 0.96, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: wide, height: high))
        context.setFillColor(CGColor(gray: 0.82, alpha: 1))
        context.fill(CGRect(x: wide * 7 / 10, y: 0, width: wide * 3 / 10, height: high))
        context.rotate(by: 0.015)
        let font = CTFontCreateWithName("Helvetica" as CFString, 56, nil)
        for (index, line) in lines.enumerated() {
            let words = NSAttributedString(string: line, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
            context.textPosition = CGPoint(x: 140, y: high - 200 - index * 110)
            CTLineDraw(CTLineCreateWithAttributedString(words as CFAttributedString), context)
        }
        guard let image = context.makeImage() else { preconditionFailure("No picture of the paper") }
        return image
    }
}
