// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// A page with text. Title and what stands around the text (apps/web/src/mobile/NativePage.tsx).
struct PageModel: Decodable, Equatable {
    struct Focus: Decodable, Equatable { let at: String; let rev: Double }
    let page: String; let title: String; let icon: String?; let iconImage: String?; let detail: String?; let cover: String?
    let readOnly: Bool?; let links: [RowModel]; let linksTitle: String?; let focus: Focus?; let find: Int?
    /// Between title and text: Trash, lock, import, shared (PageNotes.swift).
    let notes: [NoteModel]?
}

/// One block of a page, as a line of the text (apps/web/src/mobile/pageText.ts).
struct PageLine: Decodable, Equatable {
    struct Run: Decodable, Equatable { let t: String; let m: String?; let color: String?; let link: String?; let atom: Bool? }
    struct Thing: Decodable, Equatable { let title: String; let detail: String?; let lead: RowModel.Lead?; let image: String?; let divider: Bool?; let table: Bool?; let link: String?; let card: ThingCard? }
    let id: String; let kind: String; let depth: Int
    let runs: [Run]?; let mark: String?; let on: Bool?; let folds: Bool?
    let color: String?; let box: String?; let boxColor: String?; let thing: Thing?

    var text: String { thing == nil ? (runs ?? []).map(\.t).joined() : "\u{FFFC}" }
}

struct PageSuggestion: Decodable, Equatable, Identifiable { let id: String; let title: String; let detail: String?; let lead: RowModel.Lead? }

/// From line `at` on, `gone` lines go and `lines` come. `ack` is the last edit of ours it contains.
struct PagePatch: Decodable {
    struct Caret: Decodable, Equatable { let from: Int; let to: Int }
    let page: String; let feed: String; let rev: Int; let ack: Int; let first: Bool?; let at: Int; let gone: Int
    let lines: [PageLine]; let caret: Caret?; let suggest: [PageSuggestion]?; let begin: String?
    /// Tables that changed, and the cell where writing goes on.
    let tables: [PageTablePatch]?; let cell: PageCell?
}

/// Where somebody else is writing on this page. Places count in UTF-16 within the text of the block.
struct PeerModel: Decodable, Equatable { let id: String; let name: String; let tone: String; let block: String; let from: Int; let to: Int }
struct PeersModel: Decodable, Equatable { let page: String; let peers: [PeerModel] }

/// A page as the workspace last described it. The text itself lives in the text view; this holds what it should become.
@MainActor
final class PageDoc {
    let id: String
    private(set) var model: PageModel?
    private(set) var lines: [PageLine] = []
    private(set) var suggest: [PageSuggestion] = []
    private(set) var feed = ""
    private(set) var rev = 0
    private(set) var ack = 0
    private(set) var caret: PagePatch.Caret?
    /// Just inserted and still empty: this card asks for its content by itself.
    var begin: String?
    /// Lines that changed since the text view took over the last state.
    private(set) var changed: Range<Int>?
    private var seq = 0
    /// What stands in the tables of the page, by block.
    private(set) var tables: [String: TableSheet] = [:]
    var tablesChanged: ((_ ids: [String], _ next: PageCell?) -> Void)?
    /// What stands around the text when the page is a row of a database.
    private(set) var row = RowParts()
    /// A comment that was written and not sent.
    var draft = ""
    /// The carets of others, `nil` while the page is not live.
    private(set) var peers: [PeerModel]?
    var peersChanged: (() -> Void)?
    var modelChanged: (() -> Void)?
    var textChanged: (() -> Void)?

    init(id: String) { self.id = id }

    /// Everything we sent is in what the workspace says now.
    var settled: Bool { ack >= seq }

    func take(_ next: PageModel) {
        guard next != model else { return }
        model = next
        modelChanged?()
    }

    func take(peers next: [PeerModel]?) {
        guard next != peers else { return }
        peers = next
        peersChanged?()
    }

    func take<Model>(_ part: WritableKeyPath<RowParts, Model?>, _ next: Model) {
        let old = row
        row[keyPath: part] = next
        if row != old { modelChanged?() }
    }

    /// False when it doesn't fit to what is here. Then nothing has changed, and the workspace begins anew.
    func take(_ patch: PagePatch) -> Bool {
        let first = patch.first == true
        guard first || patch.feed == feed, patch.at >= 0, patch.gone >= 0, patch.at + patch.gone <= (first ? 0 : lines.count) else { return false }
        guard (patch.tables ?? []).allSatisfy({ TableSheet.fits($0, on: tables[$0.id]?.rows.count ?? 0) }) else { return false }
        if patch.first == true {
            feed = patch.feed
            seq = 0
            lines = []
            suggest = []
            changed = nil
        }
        lines.replaceSubrange(patch.at..<patch.at + patch.gone, with: patch.lines)
        rev = patch.rev
        ack = patch.ack
        caret = patch.caret
        if let id = patch.begin { begin = id }
        if let rows = patch.suggest { suggest = rows }
        let new = patch.at..<patch.at + patch.lines.count
        if patch.first == true { changed = 0..<lines.count }
        else if let old = changed {
            // The lines counted before may have moved with this patch.
            let shift = patch.lines.count - patch.gone
            let end = old.upperBound > patch.at + patch.gone ? old.upperBound + shift : min(old.upperBound, new.upperBound)
            changed = min(old.lowerBound, new.lowerBound)..<max(end, new.upperBound)
        } else { changed = new }
        for table in patch.tables ?? [] {
            let sheet = tables[table.id] ?? TableSheet(id: table.id)
            tables[table.id] = sheet
            _ = sheet.take(table)
        }
        // Before the text: it asks the tables for their height.
        if !tables.isEmpty { tablesChanged?((patch.tables ?? []).map(\.id), patch.cell) }
        textChanged?()
        return true
    }

    /// The text view shows `lines` now.
    func shown() { changed = nil }

    func next() -> Int { seq += 1; return seq }
}

/// Pictures of pages. Files of the workspace come through the web view, which has them, anything else from its address.
@MainActor
final class PagePictures {
    static let shared = PagePictures()
    private let cache = NSCache<NSString, UIImage>()
    private var waiting: [String: [(UIImage?) -> Void]] = [:]
    /// Asked and not there: a page scrolled past again must not ask at once, but later the network may be back.
    private var missing: [String: Date] = [:]

    /// Pictures of other people's servers: they come without cookies, so nobody is known again by them.
    private let session: URLSession = {
        let plain = URLSessionConfiguration.default
        plain.httpCookieAcceptPolicy = .never
        plain.httpShouldSetCookies = false
        plain.httpCookieStorage = nil
        return URLSession(configuration: plain)
    }()

    private init() { cache.totalCostLimit = 96 << 20 }

    func held(_ source: String) -> UIImage? { cache.object(forKey: source as NSString) }

    /// `again`: somebody waits for it, so a miss a moment ago doesn't count.
    func load(_ source: String, from store: ScreenStore, part: ScreenStore.Part = .page, again: Bool = false, done: @escaping (UIImage?) -> Void) {
        if let image = held(source) { done(image); return }
        if !again, let last = missing[source], -last.timeIntervalSinceNow < 30 { return }
        if waiting[source] != nil { waiting[source]?.append(done); return }
        waiting[source] = [done]
        if source.hasPrefix("https:") || source.hasPrefix("http:"), let url = URL(string: source) {
            Task { [weak self, session] in
                let data = try? await session.data(from: url).0
                await self?.finish(source, data)
            }
        } else if source.hasPrefix("data:") {
            Task { [weak self] in
                let data = source.firstIndex(of: ",").flatMap { Data(base64Encoded: String(source[source.index(after: $0)...]), options: .ignoreUnknownCharacters) }
                await self?.finish(source, data)
            }
        } else {
            store.call(part.rawValue, "image", [source]) { [weak self] value in
                let data = (value as? String).flatMap { Data(base64Encoded: $0) }
                Task { [weak self] in await self?.finish(source, data) }
            }
        }
    }

    private func finish(_ source: String, _ data: Data?) async {
        // No picture on a phone needs more than the screen is wide, three times over.
        let image = await Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let data, let full = UIImage(data: data) else { return nil }
            let side = max(full.size.width, full.size.height) * full.scale
            guard side > 1600 else { return full.preparingForDisplay() }
            let by = 1600 / side
            return full.preparingThumbnail(of: CGSize(width: full.size.width * full.scale * by, height: full.size.height * full.scale * by))
        }.value
        if let image { cache.setObject(image, forKey: source as NSString, cost: Int(image.size.width * image.size.height * image.scale * image.scale * 4)) } else { missing[source] = .now }
        for done in waiting.removeValue(forKey: source) ?? [] { done(image) }
    }
}
