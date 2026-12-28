// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AVFoundation
import AVKit
import Observation
import PhotosUI
import QuickLook
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// How a block without words looks when it is more than a line (apps/web/src/mobile/pageThings.ts).
struct ThingCard: Decodable, Equatable {
    struct Row: Decodable, Equatable, Identifiable { let id: String; let title: String; let detail: String?; let depth: Int?; let lead: RowModel.Lead?; let end: String?; let color: String?; let on: Bool?; let soft: Bool? }
    let look: String; let quiet: Bool?; let taps: Bool?
    let image: String?; let size: [Double]?
    let rows: [Row]?; let more: String?; let menu: [RowModel.Action]?
    /// A meeting (PageMeeting.swift).
    let meeting: MeetingModel?
    /// What a button runs. It goes back with the tap, so nothing starts that was changed in between.
    let plan: String?
}

/// What the workspace wants done after a tap.
private struct ThingErrand: Decodable {
    let say: String?; let open: String?
    let show: String?; let name: String?; let url: String?
    /// Which file that is.
    let source: String?
    let html: String?; let image: String?; let pick: String?; let to: String?
}

private struct ThingFault: Error { let text: String }

// MARK: Room

/// How much room a card takes. The text keeps it free before the card exists, so it is reckoned and not measured.
enum ThingRoom {
    static var body: UIFont { .preferredFont(forTextStyle: .body) }
    static var name: UIFont { UIFont.preferredFont(forTextStyle: .subheadline).weight(.semibold) }
    static var foot: UIFont { .preferredFont(forTextStyle: .footnote) }
    static var mono: UIFont { UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 14, weight: .regular)) }
    /// The accessibility sizes: there a name may take a second line.
    static var large: Bool { body.pointSize > 24 }

    /// How many lines the quiet words get: with very large text they need more to reach their end (Astra F146).
    static var details: Int { large ? 6 : 2 }

    static let pad: CGFloat = 12, sign: CGFloat = 28, gap: CGFloat = 10, most = 12

    static func height(_ thing: PageLine.Thing, _ width: CGFloat) -> CGFloat {
        guard let card = thing.card else { return 0 }
        switch card.look {
        case "audio": return max(72, tall(thing.title, name, width - 44 - gap - pad * 2, large ? 2 : 1) + max(34, line(foot)) + 20)
        case "video": return max(160, min(240, width * 9 / 16)) + (large ? line(body) : 0)
        case "picture": return max(48, picture(card, width).height + pad * 2)
        case "words": return words(thing, width)
        case "list":
            var all = head(thing, width)
            for entry in card.rows ?? [] { all += row(entry, width, plain: thing.lead == nil) }
            return card.more == nil ? all : all + foothold
        case "meeting", "meetingFoot", "transcript": return MainActor.assumeIsolated { MeetingRoom.height(thing, width) }
        case "button": return max(44, tall(thing.title, body, width - 40, large ? 2 : 1) + 20)
        default: return flat(thing, width)
        }
    }

    /// Sign, name and a quiet line.
    static func flat(_ thing: PageLine.Thing, _ width: CGFloat) -> CGFloat {
        let room = width - pad * 2 - sign * 2 - gap * 2
        guard let detail = thing.detail else { return max(48, tall(thing.title, body, room, 2) + 22) }
        return max(60, tall(thing.title, name, room, large ? 2 : 1) + tall(detail, foot, room, details) + 24)
    }

    static func head(_ thing: PageLine.Thing, _ width: CGFloat) -> CGFloat { thing.lead == nil ? 0 : flat(thing, width) }

    static func row(_ row: ThingCard.Row, _ width: CGFloat, plain: Bool) -> CGFloat {
        let room = width - pad * 2 - sign - gap
        let title = tall(row.title, body, plain ? width - CGFloat(row.depth ?? 0) * 16 : room, large ? 2 : 1)
        return max(44, title + (large && row.detail != nil ? line(foot) : 0) + 20)
    }

    /// The line below the rows: "3 more".
    static var foothold: CGFloat { max(44, line(foot) + 24) }

    /// Never wider than the column, never higher than most of a screen. Formulas grow with the text around them.
    static func picture(_ card: ThingCard, _ width: CGFloat) -> CGSize {
        guard let size = card.size, size.count == 2, size[0] > 0, size[1] > 0 else { return CGSize(width: width, height: 120) }
        let by = min(max(1, body.pointSize / 17), width / size[0], 480 / size[1])
        return CGSize(width: size[0] * by, height: size[1] * by)
    }

    private static func words(_ thing: PageLine.Thing, _ width: CGFloat) -> CGFloat {
        let fault = thing.detail.map { tall($0, foot, width - pad * 2, 3) + 6 } ?? 0
        return max(48, tall(thing.title, mono, width - pad * 2, most) + fault + pad * 2)
    }

    static func line(_ font: UIFont) -> CGFloat { ceil(font.lineHeight) }

    private static func tall(_ text: String, _ font: UIFont, _ width: CGFloat, _ lines: Int) -> CGFloat {
        guard lines > 1 else { return line(font) }
        // A little narrower than it is: SwiftUI sometimes breaks a word earlier.
        let room = CGSize(width: max(40, width - 4), height: .greatestFiniteMagnitude)
        let found = (text as NSString).boundingRect(with: room, options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font], context: nil).height
        return ceil(min(max(found, font.lineHeight), font.lineHeight * CGFloat(lines) + 1))
    }
}

// MARK: Cards

/// One card. What it says and whether it answers a tap is decided in the workspace.
struct ThingView: View {
    let id: String
    let thing: PageLine.Thing
    let things: PageThings
    /// The room it has, from ThingRoom.
    let size: CGSize
    static let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

    var body: some View {
        if let card = thing.card {
            look(card)
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                .contentShape(.contextMenuPreview, Self.shape)
                .contextMenu { ThingMenu(id: id, actions: card.menu ?? [], things: things) }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("thing-" + card.look)
        }
    }

    @ViewBuilder private func look(_ card: ThingCard) -> some View {
        switch card.look {
        case "audio": ThingAudio(id: id, thing: thing, things: things).background(Palette.well, in: Self.shape)
        case "video": touch(card) { ThingVideo(thing: thing, part: things.parts[id]) }
        case "picture": touch(card) { picture(card) }
        case "words": touch(card) { words }.background(Palette.well, in: Self.shape)
        case "list": ThingList(id: id, thing: thing, card: card, things: things, width: size.width)
        case "button": button(card)
        case "meeting", "meetingFoot", "transcript": MeetingCard(thing: thing) { what, value in things.talk(id, what, value) }
        default: touch(card) { ThingLine(thing: thing, quiet: card.quiet == true, part: things.parts[id]) }.background(Palette.well, in: Self.shape)
        }
    }

    /// Something to tap, or only something to read.
    @ViewBuilder private func touch<Content: View>(_ card: ThingCard, @ViewBuilder _ content: () -> Content) -> some View {
        let whole = content().frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
        if card.taps == true {
            Button { things.act(id, "tap") } label: { whole }.buttonStyle(PressStyle())
        } else {
            whole.accessibilityElement(children: .combine)
        }
    }

    private func picture(_ card: ThingCard) -> some View {
        ThingPicture(source: card.image ?? "", size: ThingRoom.picture(card, size.width), store: things.store)
            .id(card.image)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(thing.title)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(thing.title).font(Font(ThingRoom.mono as CTFont)).lineLimit(ThingRoom.most).multilineTextAlignment(.leading)
            if let fault = thing.detail { Text(fault).font(.footnote).foregroundStyle(Palette.danger).lineLimit(3).multilineTextAlignment(.leading) }
        }
        .foregroundStyle(.primary)
        .padding(ThingRoom.pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func button(_ card: ThingCard) -> some View {
        Button { things.act(id, "tap") } label: {
            Text(thing.title).font(.body.weight(.medium)).lineLimit(ThingRoom.large ? 2 : 1)
                .foregroundStyle(card.quiet == true ? Palette.quiet : Color.primary)
                .padding(.horizontal, 20).frame(maxHeight: .infinity)
                .background(Palette.raised, in: Capsule()).contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .disabled(card.taps != true)
    }
}

/// What a long press offers.
private struct ThingMenu: View {
    let id: String
    let actions: [RowModel.Action]
    let things: PageThings
    var body: some View {
        ForEach(actions) { action in
            Button(action.label, sign: action.symbol ?? "ellipsis", role: action.danger == true ? .destructive : nil) { things.act(id, action.id) }
                // While its file is on the way nothing here would be done.
                .disabled(things.parts[id] != nil)
        }
    }
}

/// Sign, name and a quiet line, and how far a file is on its way.
private struct ThingLine: View {
    let thing: PageLine.Thing
    var quiet = false
    var chevron = false
    var part: Double?
    var body: some View {
        HStack(spacing: ThingRoom.gap) {
            LeadView(lead: thing.lead)
            VStack(alignment: .leading, spacing: 2) {
                Text(thing.title)
                    .font(thing.detail == nil ? .body : .subheadline.weight(.semibold))
                    .foregroundStyle(quiet && thing.detail == nil ? Palette.quiet : Color.primary)
                    .lineLimit(thing.detail == nil || ThingRoom.large ? 2 : 1)
                if let detail = thing.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet).lineLimit(ThingRoom.details) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if let part { ThingPart(part: part) } else if chevron { SignView(name: "chevron.right", size: 16).foregroundStyle(Palette.quiet) }
        }
        .padding(.horizontal, ThingRoom.pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

/// On its way: a spinner until the first piece is there, then how much.
private struct ThingPart: View {
    let part: Double
    var body: some View {
        Group { if part > 0 { PartRing(part: part) } else { ProgressView() } }
            .frame(width: ThingRoom.sign, height: ThingRoom.sign)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading")
    }
}

/// A recording or a song, played where it stands.
private struct ThingAudio: View {
    let id: String
    let thing: PageLine.Thing
    let things: PageThings
    private var player: ThingPlayer { things.player }
    private var mine: Bool { player.id == id }
    private var label: String { things.parts[id] != nil ? "Loading" : mine && player.playing ? "Pause" : "Play" }
    private var value: String { things.parts[id].map { $0 > 0 ? "\(thing.title), \(Int($0 * 100)) percent" : thing.title } ?? thing.title }

    var body: some View {
        HStack(spacing: ThingRoom.gap) {
            Button { things.act(id, "tap") } label: {
                Group {
                    if let part = things.parts[id] { ThingPart(part: part) } else { Image(sign: mine && player.playing ? "pause.fill" : "play.fill").font(.body) }
                }
                .foregroundStyle(.primary)
                .frame(width: 44, height: 44).background(Palette.raised, in: Circle()).contentShape(Circle())
            }
            .buttonStyle(PressStyle())
            .disabled(things.parts[id] != nil)
            .accessibilityLabel(label).accessibilityValue(value)
            VStack(alignment: .leading, spacing: 2) {
                Text(thing.title).font(.subheadline.weight(.semibold)).lineLimit(ThingRoom.large ? 2 : 1)
                if mine { scale } else if let detail = thing.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, ThingRoom.pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var scale: some View {
        HStack(spacing: 8) {
            Slider(value: Binding(get: { min(player.at, max(1, player.length)) }, set: { player.move(to: $0) }), in: 0...max(1, player.length), onEditingChanged: { player.hold($0) })
                .tint(Palette.accent)
                .accessibilityLabel("Position").accessibilityValue(Self.clock(player.at))
            Text(Self.clock(player.length > 0 ? player.length - player.at : 0))
                .font(.footnote.monospacedDigit()).foregroundStyle(Palette.quiet).lineLimit(1).fixedSize()
                .accessibilityLabel("Time left").accessibilityValue(Self.clock(player.length > 0 ? player.length - player.at : 0))
        }
        .frame(height: 34)
    }

    private static func clock(_ seconds: Double) -> String {
        let whole = Int(max(0, seconds).rounded()), minutes = whole / 60 % 60, rest = String(format: "%02d", whole % 60)
        return whole >= 3600 ? "\(whole / 3600):" + String(format: "%02d", minutes) + ":" + rest : "\(minutes):" + rest
    }
}

/// A calm field that says there is a film. A still would need the whole file first.
private struct ThingVideo: View {
    let thing: PageLine.Thing
    let part: Double?
    var body: some View {
        ZStack {
            ThingView.shape.fill(Palette.well)
            Group { if let part { ThingPart(part: part) } else { Image(sign: "play.fill").font(.title3) } }
                .foregroundStyle(.primary)
                .frame(width: 56, height: 56).background(Palette.raised, in: Circle())
        }
        .overlay(alignment: .bottomLeading) {
            VStack(alignment: .leading, spacing: 1) {
                Text(thing.title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                if let detail = thing.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
            }
            .lineLimit(1).padding(ThingRoom.pad)
        }
    }
}

/// A formula or a diagram as the workspace painted it.
private struct ThingPicture: View {
    let source: String
    let size: CGSize
    let store: ScreenStore
    @State private var image: UIImage?
    var body: some View {
        Group {
            if let image = image ?? PagePictures.shared.held(source) { Image(uiImage: image).resizable().interpolation(.high) } else { Color.clear }
        }
        .frame(width: size.width, height: size.height)
        .onAppear { PagePictures.shared.load(source, from: store) { image = $0 } }
    }
}

/// A database with its first pages, or the headings of this page.
private struct ThingList: View {
    let id: String
    let thing: PageLine.Thing
    let card: ThingCard
    let things: PageThings
    let width: CGFloat
    /// Headings stand in the page like text; only what has a sign of its own lies on a card.
    private var plain: Bool { thing.lead == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !plain {
                Button { things.act(id, "tap") } label: { ThingLine(thing: thing, chevron: true).contentShape(Rectangle()) }
                    .buttonStyle(PressStyle()).frame(height: ThingRoom.head(thing, width)).accessibilityIdentifier("thing-open")
            }
            ForEach(card.rows ?? []) { row in
                Button { things.act(id, "row", row.id) } label: { line(row) }
                    .buttonStyle(PressStyle()).frame(height: ThingRoom.row(row, width, plain: plain))
            }
            if let more = card.more {
                Button { things.act(id, "tap") } label: {
                    Text(more).font(.footnote).foregroundStyle(Palette.quiet).padding(.leading, ThingRoom.pad + ThingRoom.sign + ThingRoom.gap)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle()).frame(height: ThingRoom.foothold)
            }
        }
        .background(plain ? Color.clear : Palette.well, in: ThingView.shape)
    }

    private func line(_ row: ThingCard.Row) -> some View {
        HStack(spacing: ThingRoom.gap) {
            if !plain { LeadView(lead: row.lead) }
            VStack(alignment: .leading, spacing: 0) {
                Text(row.title).font(.body).foregroundStyle((row.depth ?? 0) > 0 ? Palette.quiet : Color.primary).lineLimit(ThingRoom.large ? 2 : 1)
                if ThingRoom.large, let detail = row.detail { quiet(detail) }
            }
            Spacer(minLength: 0)
            if !ThingRoom.large, let detail = row.detail { quiet(detail) }
        }
        .multilineTextAlignment(.leading)
        .padding(.leading, plain ? CGFloat(row.depth ?? 0) * 16 : ThingRoom.pad).padding(.trailing, plain ? 0 : ThingRoom.pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func quiet(_ text: String) -> some View { Text(text).font(.footnote).foregroundStyle(Palette.quiet).lineLimit(1) }
}

// MARK: Sound

/// Plays one file at a time. The row it belongs to shows where it is.
@MainActor @Observable
final class ThingPlayer {
    private(set) var id: String?
    /// The file it plays. The block may have another one by now.
    @ObservationIgnored private(set) var source: String?
    private(set) var playing = false
    private(set) var at: Double = 0
    private(set) var length: Double = 0
    /// Could not be played.
    @ObservationIgnored var failed: (() -> Void)?
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var file: URL?
    @ObservationIgnored private var clock: Any?
    @ObservationIgnored private var watches: [NSKeyValueObservation] = []
    @ObservationIgnored private var notes: [NSObjectProtocol] = []
    @ObservationIgnored private var held = false

    /// `temporary`: the file is ours and goes when the sound does.
    func play(_ next: String, _ url: URL, source from: String?, temporary: Bool) {
        stop()
        ThingSound.begin()
        let item = AVPlayerItem(url: url), made = AVPlayer(playerItem: item)
        id = next
        source = from
        file = temporary ? url : nil
        player = made
        watch(made, item)
        made.play()
    }

    private func watch(_ made: AVPlayer, _ item: AVPlayerItem) {
        clock = made.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self, weak made] time in
            // What was already on its way when the sound changed belongs to the one before.
            MainActor.assumeIsolated { if let self, self.player === made { self.tick(time) } }
        }
        watches = [
            item.observe(\.status) { [weak self] _, _ in Task { @MainActor [weak self] in self?.check() } },
            // Calls and alarms pause it too.
            made.observe(\.timeControlStatus) { [weak self] _, _ in Task { @MainActor [weak self] in self?.check() } }
        ]
        let center = NotificationCenter.default
        notes = [
            center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self, weak made] _ in
                MainActor.assumeIsolated { if let self, self.player === made { self.end() } }
            },
            // A recording takes the microphone: what plays now would be on it.
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { if AVAudioSession.sharedInstance().category != .playback { self?.pause() } }
            },
            center.addObserver(forName: RecordingStatus.live, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.makeWay() }
            }
        ]
    }

    private func tick(_ time: CMTime) {
        measure()
        if !held, time.isNumeric { at = length > 0 ? min(max(0, time.seconds), length) : max(0, time.seconds) }
    }

    private func measure() {
        guard let all = player?.currentItem?.duration, all.isNumeric else { return }
        if length != all.seconds { length = all.seconds }
    }

    private func check() {
        guard let player else { return }
        if player.currentItem?.status == .failed { stop(); failed?(); return }
        measure()
        let on = player.timeControlStatus != .paused
        if playing != on { playing = on }
    }

    private func end() {
        player?.pause()
        player?.seek(to: .zero)
        at = 0
        ThingSound.end()
    }

    /// Paused by hand. What others played may go on meanwhile.
    func pause() {
        guard let player else { return }
        player.pause()
        ThingSound.end()
    }

    /// A voice note records: silent at once, and hands off the sound it uses now.
    private func makeWay() {
        player?.pause()
        ThingSound.leave()
    }

    func resume() {
        ThingSound.begin()
        player?.play()
    }

    /// The finger lies on the scale: it moves, not the time.
    func hold(_ on: Bool) {
        held = on
        if !on { player?.seek(to: CMTime(seconds: at, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
    }

    func move(to next: Double) {
        at = next
        // VoiceOver moves the scale without holding it.
        if !held { player?.seek(to: CMTime(seconds: next, preferredTimescale: 600)) }
    }

    func stop() {
        guard let old = player else { return }
        old.pause()
        if let clock { old.removeTimeObserver(clock) }
        for note in notes { NotificationCenter.default.removeObserver(note) }
        clock = nil
        watches = []
        notes = []
        player = nil
        id = nil
        source = nil
        playing = false
        held = false
        at = 0
        length = 0
        if let file { ThingFiles.remove(file) }
        file = nil
        ThingSound.end()
    }
}

/// Loud also when the phone is set to silent: the tap asked for it. What others play goes on afterwards.
@MainActor
private enum ThingSound {
    /// We took the sound and have not given it back.
    private static var ours = false

    static func begin() {
        ours = true
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        try? AVAudioSession.sharedInstance().setActive(true)
    }
    static func end() {
        guard ours else { return }
        ours = false
        // Somebody records by now: the sound is theirs.
        guard AVAudioSession.sharedInstance().category == .playback else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    static func leave() { ours = false }
}

// MARK: Files

/// Files on their way between a page and iOS. Each lies in a folder of its own and goes when it is closed.
enum ThingFiles {
    /// So much of a file goes through the bridge at once.
    static let piece = 3 << 20

    private static func folder() throws -> URL {
        let made = FileManager.default.temporaryDirectory.appendingPathComponent("page", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: made, withIntermediateDirectories: true)
        return made
    }

    /// An empty file of that name. Only the last part of a name counts, and never a hidden one.
    static func make(_ name: String, _ type: String) throws -> URL {
        let last = name.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).last { !$0.isEmpty } ?? ""
        // A folder takes names of 255 bytes, and an emoji alone may have 25. The end stays: it says what it is.
        var safe = last.suffix(200)
        while safe.utf8.count > 200 { safe = safe.dropFirst() }
        safe = safe.drop { $0 == "." }
        var url = try folder().appendingPathComponent(safe.isEmpty ? "File" : String(safe))
        // iOS tells by the ending what it is.
        if url.pathExtension.isEmpty, let ending = UTType(mimeType: type)?.preferredFilenameExtension { url.appendPathExtension(ending) }
        do { try Data().write(to: url, options: .completeFileProtectionUnlessOpen) } catch { remove(url); throw error }
        return url
    }

    /// Says how much it was.
    static func add(_ text: String, to url: URL) throws -> Int {
        guard let data = Data(base64Encoded: text) else { throw ThingFault(text: "This file could not be read.") }
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
        return data.count
    }

    static func read(_ url: URL, at: Int) throws -> (text: String, count: Int) {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(at))
        let data = try handle.read(upToCount: piece) ?? Data()
        return (data.base64EncodedString(), data.count)
    }

    /// iOS takes a picked file away as soon as it was handed over. `ours`: it is a copy made for us and may be moved, which costs nothing.
    static func keep(_ url: URL, ours: Bool = false) -> URL? {
        let files = FileManager.default
        guard let place = try? folder().appendingPathComponent(url.lastPathComponent) else { return nil }
        if ours, (try? files.moveItem(at: url, to: place)) != nil { return place }
        do { try files.copyItem(at: url, to: place); return place } catch { remove(place); return nil }
    }

    /// A picture the workspace painted, on paper, as a file.
    static func picture(_ text: String, _ name: String, on paper: UIColor) -> URL? {
        guard let data = Data(base64Encoded: text), let image = UIImage(data: data), let file = try? make(name + ".png", "image/png") else { return nil }
        let shape = UIGraphicsImageRendererFormat()
        shape.scale = 1
        let edge: CGFloat = 60, size = CGSize(width: image.size.width + edge * 2, height: image.size.height + edge * 2)
        let made = UIGraphicsImageRenderer(size: size, format: shape).pngData { context in
            paper.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            image.draw(at: CGPoint(x: edge, y: edge))
        }
        do { try made.write(to: file); return file } catch { remove(file); return nil }
    }

    static func remove(_ url: URL) { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
}

/// A file lent to the window that shows it. It goes with the window, however that was closed, and also when it never opened.
@MainActor
private final class ThingLoan: NSObject, QLPreviewControllerDataSource {
    private static var key: UInt8 = 0
    private let file: URL

    init(_ file: URL, to window: UIViewController) {
        self.file = file
        super.init()
        objc_setAssociatedObject(window, &Self.key, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    deinit { ThingFiles.remove(file) }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { file as NSURL }
}

// MARK: The cards of a page

/// Keeps the cards of a page at their lines and does what the workspace answers to a tap.
@MainActor @Observable
final class PageThings: NSObject {
    let store: ScreenStore
    @ObservationIgnored weak var screen: PageScreen?
    let player = ThingPlayer()
    /// Files on their way, by block: how much has arrived.
    private(set) var parts: [String: Double] = [:]
    /// The text view owns the cards, and they hold us. Held here as well, a page once seen would never go.
    private struct Held { let thing: PageLine.Thing; let size: CGSize; let type: CGFloat; weak var view: (UIView & UIContentView)? }
    @ObservationIgnored private var cards: [String: Held] = [:]
    /// Taps the workspace has not answered yet.
    @ObservationIgnored private var asked: Set<String> = []
    /// Which sound and which file was wanted last. A slower one that comes later is no longer meant.
    @ObservationIgnored private var turns: [String: Int] = [:]
    /// Counts how often the page was left. What was tapped before opens nothing when somebody comes back.
    @ObservationIgnored private var visit = 0
    /// Windows that wait until another one has closed.
    private struct Waiting { let window: UIViewController; let stays: Bool; let opened: (() -> Void)? }
    @ObservationIgnored private var line: [Waiting] = []
    /// The block a file is being chosen for, by picker.
    @ObservationIgnored private var picking: [ObjectIdentifier: (id: String, kind: String)] = [:]

    init(store: ScreenStore) {
        self.store = store
        super.init()
        player.failed = { [weak self] in self?.say("This can’t be played on this iPhone.") }
    }

    deinit {
        let player = player
        Task { @MainActor in player.stop() }
    }

    /// Hidden means that another screen lies above.
    private var visible: Bool {
        guard let view = screen?.viewIfLoaded else { return false }
        return view.window != nil && !view.isHidden
    }

    // MARK: Place

    /// A view for every card on the screen, over the room the text keeps for it.
    func lay(in field: PageField, any: Bool) {
        guard any || !cards.isEmpty, let layout = field.textLayoutManager, let column = layout.textContainer?.size.width else { return }
        let inset = field.textContainerInset, bottom = field.contentOffset.y - inset.top + field.bounds.height
        let type = ThingRoom.body.pointSize
        var seen: Set<String> = []
        layout.enumerateTextLayoutFragments(from: layout.textViewportLayoutController.viewportRange?.location ?? layout.documentRange.location, options: [.ensuresLayout]) { found in
            let place = found.layoutFragmentFrame
            guard place.minY < bottom else { return false }
            guard let line = found as? BlockFragment, let thing = line.style.look.thing, thing.card != nil else { return true }
            let look = line.style.look, width = max(40, column - line.style.indent - (look.boxed ? BlockStyle.pad : 0))
            // This runs with every step of rolling: what was reckoned once holds until the words, the width or the text size change.
            var size = CGSize(width: width, height: 0)
            if let old = self.cards[look.id], old.thing == thing, old.size.width == width, old.type == type { size = old.size } else { size.height = ThingRoom.height(thing, width) }
            let frame = CGRect(origin: CGPoint(x: inset.left + line.style.indent, y: inset.top + place.minY + line.words.top), size: size)
            let view = self.card(look.id, thing, size, type, field)
            if view.frame != frame { view.frame = frame }
            seen.insert(look.id)
            return true
        }
        for (id, card) in cards where !seen.contains(id) {
            card.view?.removeFromSuperview()
            cards[id] = nil
        }
        field.cards = cards.values.compactMap { $0.view }
    }

    private func card(_ id: String, _ thing: PageLine.Thing, _ size: CGSize, _ type: CGFloat, _ field: PageField) -> UIView {
        let old = cards[id], held = old?.view
        if let old, let held, old.thing == thing, old.size == size, old.type == type { return held }
        // Another text size begins the view anew. The parts of a list ask ThingRoom for their heights and never learned of it:
        // the list stayed taller than its room and lay under the button below (Astra F147).
        let text = DynamicTypeSize(field.traitCollection.preferredContentSizeCategory) ?? .large
        let look = UIHostingConfiguration { ThingView(id: id, thing: thing, things: self, size: size).id(type).environment(\.dynamicTypeSize, text) }.margins(.all, 0)
        if let held {
            held.configuration = look
            cards[id] = Held(thing: thing, size: size, type: type, view: held)
            return held
        }
        let made = look.makeContentView()
        made.backgroundColor = .clear
        field.addSubview(made)
        cards[id] = Held(thing: thing, size: size, type: type, view: made)
        return made
    }

    /// Another screen is open: nothing plays or opens where nobody sees it. Only what was said still waits to be read.
    func leave() {
        player.stop()
        visit += 1
        for lane in Array(turns.keys) { turn(lane) }
        line.removeAll { !$0.stays }
    }

    /// Its block is gone: nothing would be left to stop the sound with.
    func stays(_ lines: [PageLine]) {
        if let id = player.id, !lines.contains(where: { $0.id == id }) { player.stop() }
    }

    // MARK: Taps

    func act(_ id: String, _ what: String, _ value: String? = nil, stays: Bool = false) {
        // The same tap again while the first is on its way is no second one.
        let tap = [id, what, value ?? ""].joined(separator: "\n")
        guard let screen, parts[id] == nil, !asked.contains(tap) else { return }
        Haptics.shared.play(what == "delete" ? .medium : .soft)
        if what == "tap", player.id == id, player.playing { player.pause(); return }
        if !stays { screen.view.endEditing(true) }
        var values: [Any] = [id, what]
        let plan = what == "tap" ? cards[id]?.thing.card?.plan : nil
        if value != nil || plan != nil { values.append(value.map { $0 as Any } ?? NSNull()) }
        if let plan { values.append(plan) }
        asked.insert(tap)
        let now = visit
        store.call(ScreenStore.Part.page.rawValue, "thing", values, seat: screen.doc.id) { [weak self] answer in
            self?.asked.remove(tap)
            guard let errand = BarsController.decode(ThingErrand.self, answer) else { Haptics.shared.play(.error); return }
            self?.run(errand, of: id, far: what == "row", from: now)
        }
    }

    /// A tap on a meeting. Who writes notes while it records keeps the keyboard.
    func talk(_ id: String, _ what: String, _ value: String?) {
        if what == "write" { Haptics.shared.play(.soft); screen?.write(id); return }
        if what == "start" || what == "play" { turn("sound"); player.pause() }
        act(id, what, value, stays: ["pause", "resume", "stop", "play", "hush"].contains(what))
    }

    private func run(_ errand: ThingErrand, of id: String, far: Bool, from then: Int) {
        if let text = errand.say { say(text) }
        // The answer took its time, and somebody went on.
        guard visible, then == visit else { return }
        if let line = errand.to { reveal(line, always: far) }
        if let address = errand.open, let url = URL(string: address) { screen?.follow(url) }
        if let kind = errand.pick { pick(kind, for: id) }
        if let source = errand.image { enlarge(source, errand.name ?? "Picture") }
        if let page = errand.html { present(UINavigationController(rootViewController: ThingPage(html: page, name: errand.name ?? "HTML") { [weak self] in self?.screen?.follow($0) })) }
        if let kind = errand.show { show(kind, errand.url, id, errand.source) }
    }

    func say(_ text: String) {
        Haptics.shared.play(.warning)
        let note = UIAlertController(title: text, message: nil, preferredStyle: .alert)
        note.addAction(UIAlertAction(title: "OK", style: .default))
        present(note, stays: true)
    }

    /// In the look that was chosen in Settings, not the one of iOS. While something else is open it waits until that has
    /// closed. `stays`: worth reading on another screen too.
    private func present(_ next: UIViewController, stays: Bool = false, opened: (() -> Void)? = nil) {
        guard let screen, screen.view.window != nil else { return }
        next.overrideUserInterfaceStyle = screen.view.window?.rootViewController?.overrideUserInterfaceStyle ?? .unspecified
        line.append(Waiting(window: next, stays: stays, opened: opened))
        if line.count == 1 { advance() }
    }

    private func advance() {
        while let next = line.first {
            guard let screen, screen.view.window != nil else { line = []; return }
            if !next.stays, !visible { line.removeFirst(); continue }
            guard screen.presentedViewController == nil else {
                // iOS does not say when it closes.
                Task { [weak self] in try? await Task.sleep(for: .milliseconds(150)); self?.advance() }
                return
            }
            line.removeFirst()
            screen.present(next.window, animated: true, completion: next.opened)
        }
    }

    // MARK: Show and play

    @discardableResult private func turn(_ lane: String) -> Int {
        let next = (turns[lane] ?? 0) + 1
        turns[lane] = next
        return next
    }

    private func show(_ kind: String, _ address: String?, _ id: String, _ source: String?) {
        let lane = kind == "file" ? "file" : "sound", mine = turn(lane)
        if kind == "audio", player.id == id, player.source == source { player.resume(); return }
        if let address {
            guard let url = URL(string: address) else { say("This address can’t be opened."); return }
            if kind == "audio" { player.play(id, url, source: source, temporary: false) } else { film(url, temporary: false) }
            return
        }
        Task { [weak self] in
            guard let self else { return }
            do {
                let file = try await self.fetch(id, source, while: { self.visible && self.turns[lane] == mine })
                var may: Bool? = true
                // A recording may have begun while it was loading. It must not hear this.
                if lane == "sound" { may = await self.ask("sounds", []) as? Bool }
                guard may == true, self.visible, self.turns[lane] == mine else {
                    ThingFiles.remove(file)
                    if may == false { self.say("Stop the recording first. Then this plays.") }
                    return
                }
                if kind == "audio" { self.player.play(id, file, source: source, temporary: true) }
                else if kind == "video" { self.film(file, temporary: true) }
                else { self.look(at: file) }
            } catch is CancellationError {
                // Somebody went on in the meantime.
            } catch {
                self.say((error as? ThingFault)?.text ?? "This file could not be opened.")
            }
        }
    }

    /// Piece by piece into a file, so not even a long film has to fit into the memory as one text. What is not whole counts as nothing.
    /// `source`: the file that was opened. If another one lies there by now, the workspace says so instead of sending it.
    private func fetch(_ id: String, _ source: String?, while wanted: () -> Bool) async throws -> URL {
        parts[id] = 0
        defer { parts[id] = nil }
        var at = 0
        var place: URL?
        let broken = ThingFault(text: "This file could not be loaded.")
        do {
            while true {
                let answer = await ask("file", [id, at] + (source.map { [$0] } ?? []))
                guard wanted() else { throw CancellationError() }
                guard let said = answer as? [String: Any] else { throw broken }
                if let text = said["error"] as? String { throw ThingFault(text: text) }
                guard let name = said["name"] as? String, let data = said["data"] as? String else { throw broken }
                let url = try place ?? ThingFiles.make(name, said["type"] as? String ?? "")
                place = url
                let count = try await Task.detached(priority: .userInitiated) { try ThingFiles.add(data, to: url) }.value
                let size = (said["size"] as? NSNumber)?.intValue
                at += count
                guard let next = (said["next"] as? NSNumber)?.intValue else {
                    if let size, size != at { throw broken }
                    return url
                }
                guard count > 0, next == at else { throw broken }
                if let size, size > 0 { parts[id] = Double(at) / Double(size) }
            }
        } catch {
            if let place { ThingFiles.remove(place) }
            // The workspace holds the whole file until its last piece was asked for.
            if let page = screen?.doc.id { store.call(ScreenStore.Part.page.rawValue, "release", [id], seat: page) }
            throw error
        }
    }

    private func ask(_ name: String, _ values: [Any]) async -> Any? {
        guard let page = screen?.doc.id else { return nil }
        return await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
            store.call(ScreenStore.Part.page.rawValue, name, values, seat: page) { done.resume(returning: $0) }
        }
    }

    private func film(_ url: URL, temporary: Bool) {
        player.stop()
        let next = AVPlayerViewController()
        next.player = AVPlayer(url: url)
        next.allowsPictureInPicturePlayback = false
        next.delegate = self
        if temporary { _ = ThingLoan(url, to: next) }
        // It plays once it can be seen, or nobody could stop it.
        present(next, opened: { [weak next] in
            guard let next, next.presentingViewController != nil else { return }
            ThingSound.begin()
            next.player?.play()
        })
    }

    private func look(at file: URL) {
        let next = QLPreviewController()
        let loan = ThingLoan(file, to: next)
        next.dataSource = loan
        next.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak next] _ in next?.dismiss(animated: true) })
        // By itself iOS 26 shows a picture on black and without a single button. In a bar it keeps them, and the paper.
        let frame = UINavigationController(rootViewController: next)
        frame.modalPresentationStyle = .fullScreen
        present(frame)
    }

    /// A diagram as large as it is, on the paper of the page: its colours are made for that.
    private func enlarge(_ source: String, _ name: String) {
        guard let screen else { return }
        let paper = Palette.paperColor.resolvedColor(with: screen.traitCollection), mine = turn("picture")
        Task { [weak self] in
            let text = await self?.ask("image", [source]) as? String
            let file = await Task.detached(priority: .userInitiated) { text.flatMap { ThingFiles.picture($0, name, on: paper) } }.value
            guard let self, self.visible, self.turns["picture"] == mine else {
                if let file { ThingFiles.remove(file) }
                return
            }
            if let file { self.look(at: file) } else { self.say("This picture could not be opened.") }
        }
    }

    /// Rolls to a line. `always`: also when it can be seen already.
    private func reveal(_ id: String, always: Bool, again: Bool = true) {
        guard let field = screen?.field, let layout = field.textLayoutManager, let content = layout.textContentManager else { return }
        let storage = field.textStorage
        var at: Int?
        storage.enumerateAttribute(.block, in: NSRange(location: 0, length: storage.length)) { value, range, stop in
            if (value as? BlockStyle)?.look.id == id { at = range.location; stop.pointee = true }
        }
        let start = content.documentRange.location
        guard let at, let place = content.location(start, offsetBy: at) else {
            // What a button just made arrives a moment after its answer.
            if again { Task { [weak self] in try? await Task.sleep(for: .milliseconds(400)); self?.reveal(id, always: always, again: false) } }
            return
        }
        // Above the screen heights are only guessed until somebody asks for them.
        if let above = NSTextRange(location: start, end: place) { layout.ensureLayout(for: above) }
        var line: CGRect?
        layout.enumerateTextLayoutFragments(from: place, options: [.ensuresLayout]) { line = $0.layoutFragmentFrame; return false }
        guard let line else { return }
        let room = field.adjustedContentInset, top = field.textContainerInset.top + line.minY
        if !always, top > field.contentOffset.y + room.top, top + line.height < field.contentOffset.y + field.bounds.height - room.bottom { return }
        let last = max(-room.top, field.contentSize.height + room.bottom - field.bounds.height)
        field.setContentOffset(CGPoint(x: 0, y: min(last, max(-room.top, top - room.top - 8))), animated: !UIAccessibility.isReduceMotionEnabled)
    }

    // MARK: Choose

    private func pick(_ kind: String, for id: String) {
        guard kind == "image" || kind == "video" else { files(kind, for: id); return }
        let ask = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        ask.addAction(UIAlertAction(title: "Photo Library", style: .default) { [weak self] _ in self?.photos(kind, for: id) })
        ask.addAction(UIAlertAction(title: "Choose File", style: .default) { [weak self] _ in self?.files(kind, for: id) })
        ask.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        // Where there is room it hangs at its card.
        let card = cards[id]?.view ?? screen?.view
        ask.popoverPresentationController?.sourceView = card
        ask.popoverPresentationController?.sourceRect = card?.bounds ?? .zero
        present(ask)
    }

    private func photos(_ kind: String, for id: String) {
        var setup = PHPickerConfiguration()
        setup.filter = kind == "video" ? .videos : .images
        // Every device has to be able to show it, not only an iPhone.
        setup.preferredAssetRepresentationMode = .compatible
        let next = PHPickerViewController(configuration: setup)
        next.delegate = self
        picking[ObjectIdentifier(next)] = (id, kind)
        present(next)
    }

    private func files(_ kind: String, for id: String) {
        let type: UTType = switch kind { case "image": .image; case "video": .movie; case "audio": .audio; case "pdf": .pdf; default: .item }
        let next = UIDocumentPickerViewController(forOpeningContentTypes: [type], asCopy: true)
        next.delegate = self
        picking[ObjectIdentifier(next)] = (id, kind)
        present(next)
    }

    /// The first question goes without content: does it fit at all?
    private func send(_ file: URL, to id: String) {
        parts[id] = 0
        Task { [weak self] in
            defer { ThingFiles.remove(file) }
            guard let self else { return }
            do {
                let name = file.lastPathComponent
                guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw ThingFault(text: "“\(name)” could not be read.") }
                let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                try self.answered(await self.ask("take", [id, name, type, size, 0, ""]), name)
                var at = 0
                while at < size {
                    let from = at
                    let part = try await Task.detached(priority: .userInitiated) { try ThingFiles.read(file, at: from) }.value
                    guard part.count > 0 else { throw ThingFault(text: "“\(name)” could not be read.") }
                    try self.answered(await self.ask("take", [id, name, type, size, at, part.text]), name)
                    at += part.count
                    self.parts[id] = Double(at) / Double(size)
                }
                self.parts[id] = nil
                Haptics.shared.play(.success)
            } catch {
                self.parts[id] = nil
                self.say((error as? ThingFault)?.text ?? "This file could not be added.")
            }
        }
    }

    private func answered(_ value: Any?, _ name: String) throws {
        guard let said = value as? [String: Any] else { throw ThingFault(text: "“\(name)” couldn’t be added. Try again.") }
        if let text = said["say"] as? String { throw ThingFault(text: text) }
    }
}

extension PageThings: @preconcurrency AVPlayerViewControllerDelegate {
    func playerViewController(_ playerViewController: AVPlayerViewController, willEndFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator) {
        coordinator.animate(alongsideTransition: nil) { [weak playerViewController] context in
            guard !context.isCancelled else { return }
            playerViewController?.player?.pause()
            playerViewController?.player = nil
            ThingSound.end()
        }
    }
}

extension PageThings: PHPickerViewControllerDelegate, UIDocumentPickerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let wanted = picking.removeValue(forKey: ObjectIdentifier(picker)), let photo = results.first?.itemProvider else { return }
        let id = wanted.id, type: UTType = wanted.kind == "video" ? .movie : .image
        // From iCloud this takes a while.
        parts[id] = 0
        _ = photo.loadFileRepresentation(forTypeIdentifier: type.identifier) { [weak self] url, _ in
            let file = url.flatMap { ThingFiles.keep($0) }
            Task { @MainActor [weak self] in
                guard let self else {
                    if let file { ThingFiles.remove(file) }
                    return
                }
                self.parts[id] = nil
                if let file { self.send(file, to: id) } else { self.say("This photo could not be loaded.") }
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let wanted = picking.removeValue(forKey: ObjectIdentifier(controller)), let url = urls.first else { return }
        guard let file = ThingFiles.keep(url, ours: true) else { say("This file could not be read."); return }
        send(file, to: wanted.id)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { picking[ObjectIdentifier(controller)] = nil }
}
