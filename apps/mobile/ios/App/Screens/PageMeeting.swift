// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// What stands on a meeting besides its rows (apps/web/src/mobile/pageMeeting.ts). The workspace records, plays and
/// transcribes; here it is only shown, and every tap goes back.
struct MeetingModel: Decodable, Equatable {
    /// Runs since `since` (milliseconds since 1970), or stands at `at` seconds.
    struct Clock: Decodable, Equatable { let since: Double?; let at: Double? }
    struct Status: Decodable, Equatable { let state: String; let label: String; let detail: String? }
    struct Press: Decodable, Equatable, Identifiable { let id: String; let label: String; let symbol: String?; let primary: Bool?; let disabled: Bool?; let busy: Bool? }
    struct Playing: Decodable, Equatable { let label: String; let clock: Clock?; let problem: String? }
    struct Act: Decodable, Equatable { let id: String; let label: String }
    struct Note: Decodable, Equatable { let text: String; let tone: String?; let action: Act? }
    struct Chip: Decodable, Equatable, Identifiable { let id: String; let label: String; let color: String?; let taps: Bool?; let actions: [RowModel.Action]? }
    struct Add: Decodable, Equatable { let label: String; let actions: [RowModel.Action] }

    let status: Status?; let clock: Clock?; let buttons: [Press]?; let beside: String?; let playing: Playing?
    let notes: [Note]?; let chips: [Chip]?; let add: Add?
    let tabs: [ChoiceModel]?; let tab: String?; let voices: [Chip]?; let under: [Note]?
    let title: String?; let marks: [Chip]?
}

/// How much room a part of a meeting takes. Its lines wrap too freely to be reckoned, so the same view is measured once.
@MainActor
enum MeetingRoom {
    private struct Held { let thing: PageLine.Thing; let width: CGFloat; let type: UIContentSizeCategory; let height: CGFloat }
    private static var held: [Held] = []

    static func height(_ thing: PageLine.Thing, _ width: CGFloat) -> CGFloat {
        let type = UIApplication.shared.preferredContentSizeCategory
        if let old = held.last(where: { $0.width == width && $0.type == type && $0.thing == thing }) { return old.height }
        let look = MeetingCard(thing: thing) { _, _ in }
            .frame(width: width)
            .environment(\.dynamicTypeSize, DynamicTypeSize(type) ?? .large)
        let host = UIHostingController(rootView: look)
        let found = host.sizeThatFits(in: CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)).height
        let height = max(8, ceil(found))
        if held.count > 80 { held.removeFirst(40) }
        held.append(Held(thing: thing, width: width, type: type, height: height))
        return height
    }
}

/// The head of a meeting, the end of its notes or its summary, or a stretch of its transcript.
struct MeetingCard: View {
    let thing: PageLine.Thing
    /// What was tapped, and on which entry.
    let act: (String, String?) -> Void

    var body: some View {
        if let card = thing.card {
            switch card.look {
            case "transcript": MeetingWords(rows: card.rows ?? [], plays: card.taps == true, act: act)
            case "meetingFoot": MeetingFoot(rows: card.rows ?? [], model: card.meeting, plays: card.taps == true, act: act)
            default: if let model = card.meeting { MeetingHead(thing: thing, model: model, act: act) }
            }
        }
    }
}

// MARK: Head

private struct MeetingHead: View {
    let thing: PageLine.Thing
    let model: MeetingModel
    let act: (String, String?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            title
            if let status = model.status { live(status) }
            if let playing = model.playing { player(playing) }
            if let buttons = model.buttons, !buttons.isEmpty { MeetingButtons(buttons: buttons, act: act) }
            MeetingNotes(notes: model.notes ?? [], act: act)
            if model.chips != nil || model.add != nil { context }
            if let tabs = model.tabs, tabs.count > 1 { TabLine(tabs: tabs, chosen: model.tab) { act("tab", $0) }.padding(.top, 2) }
            if let voices = model.voices, !voices.isEmpty { Flow(spacing: 6) { ForEach(voices) { MeetingChip(chip: $0, what: "voice", act: act) } } }
            MeetingNotes(notes: model.under ?? [], act: act)
        }
        .padding(ThingRoom.pad)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.well, in: ThingView.shape)
    }

    @ViewBuilder private var title: some View {
        if thing.card?.taps == true {
            Button { act("tap", nil) } label: { names }.buttonStyle(PressStyle()).accessibilityHint("Rename").accessibilityIdentifier("meeting-title")
        } else {
            names.accessibilityElement(children: .combine)
        }
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(thing.title).font(.headline).foregroundStyle(.primary)
            if let detail = thing.detail { Text(detail).font(.footnote).foregroundStyle(Palette.quiet) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func live(_ status: MeetingModel.Status) -> some View {
        let on = status.state == "live" || status.state == "recording"
        let more = [model.beside, status.detail].compactMap { $0 }.filter { $0 != status.label }
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Circle().fill(on ? Palette.danger : Palette.quiet).frame(width: 9, height: 9).accessibilityHidden(true)
                Text(status.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                if let clock = model.clock { MeetingClock(clock: clock).font(.subheadline.monospacedDigit()).accessibilityLabel("Recording time") }
            }
            if !more.isEmpty { Text(more.joined(separator: " · ")).font(.footnote).foregroundStyle(Palette.quiet) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("meeting-status")
    }

    @ViewBuilder private func player(_ playing: MeetingModel.Playing) -> some View {
        if let problem = playing.problem {
            Text(problem).font(.footnote).foregroundStyle(Palette.danger)
        } else {
            HStack(spacing: 6) {
                Text(playing.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                if let clock = playing.clock { MeetingClock(clock: clock).font(.subheadline.monospacedDigit()).foregroundStyle(Palette.quiet) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("meeting-playing")
        }
    }

    private var context: some View {
        Flow(spacing: 6) {
            ForEach(model.chips ?? []) { MeetingChip(chip: $0, what: "chip", act: act) }
            if let add = model.add {
                Menu {
                    ForEach(add.actions) { action in
                        Button(action.label, sign: action.symbol ?? "plus") { act(action.id, nil) }
                    }
                } label: {
                    Label(add.label, sign: "plus").font(.subheadline).foregroundStyle(Palette.quiet)
                        .padding(.trailing, 8).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("meeting-add")
            }
        }
    }
}

/// Counts by itself, so that not every second needs an answer from the workspace.
private struct MeetingClock: View {
    let clock: MeetingModel.Clock

    var body: some View {
        if let since = clock.since {
            let start = Date(timeIntervalSince1970: since / 1000)
            TimelineView(.periodic(from: start, by: 1)) { now in
                Text(Self.words(now.date.timeIntervalSince(start))).lineLimit(1)
            }
        } else {
            Text(Self.words(clock.at ?? 0)).lineLimit(1)
        }
    }

    static func words(_ seconds: Double) -> String {
        // A little more than it is: the tick may come a moment before the full second.
        let all = Int(max(0, seconds + 0.05)), hours = all / 3600, minutes = all / 60 % 60, rest = all % 60
        if hours > 0 { return String(format: "%d:%02d:%02d", hours, minutes, rest) }
        return String(format: "%d:%02d", minutes, rest)
    }
}

private struct MeetingButtons: View {
    let buttons: [MeetingModel.Press]
    let act: (String, String?) -> Void

    var body: some View {
        Flow(spacing: 8) { ForEach(buttons) { button($0) } }
    }

    private func button(_ model: MeetingModel.Press) -> some View {
        let main = model.primary == true
        return Button { act(model.id, nil) } label: {
            HStack(spacing: 6) {
                if model.busy == true { ProgressView() } else if let symbol = model.symbol { Image(sign: symbol, 18) }
                Text(model.label)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(main ? Color.white : Color.primary)
            .padding(.horizontal, 14).frame(minHeight: 36)
            .background(main ? Palette.action : Palette.raised, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(model.disabled == true).opacity(model.disabled == true ? 0.4 : 1)
        .accessibilityIdentifier("meeting-" + model.id)
    }
}

/// What there is to know, and what can be done about it.
private struct MeetingNotes: View {
    let notes: [MeetingModel.Note]
    let act: (String, String?) -> Void

    var body: some View {
        ForEach(Array(notes.enumerated()), id: \.offset) { _, note in line(note) }
    }

    @ViewBuilder private func line(_ note: MeetingModel.Note) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if note.tone == "banner" {
                Text(note.text).font(.subheadline).padding(.horizontal, 12).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.raised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            } else if !note.text.isEmpty {
                Text(note.text).font(.footnote).foregroundStyle(note.tone == "danger" ? Palette.danger : Palette.quiet)
            }
            if let action = note.action {
                if action.id == "write" { place(action) } else { more(action) }
            }
        }
    }

    /// The empty place of the notes. It looks like the text that will stand there.
    private func place(_ action: MeetingModel.Act) -> some View {
        Button { act(action.id, nil) } label: {
            Text(action.label).font(.body).foregroundStyle(Palette.quiet)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).accessibilityIdentifier("meeting-write")
    }

    private func more(_ action: MeetingModel.Act) -> some View {
        Button { act(action.id, nil) } label: {
            Text(action.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.accent)
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).accessibilityIdentifier("meeting-" + action.id)
    }
}

/// A page of the context, a speaker or a moment.
private struct MeetingChip: View {
    let chip: MeetingModel.Chip
    let what: String
    let act: (String, String?) -> Void

    var body: some View {
        if let actions = chip.actions, !actions.isEmpty {
            Menu {
                if chip.taps == true { Button("Open", sign: "arrow.up.forward") { act(what, chip.id) } }
                ForEach(actions) { action in
                    Button(action.label, sign: action.symbol ?? "ellipsis") { act(action.id, chip.id) }
                }
            } label: { face }
        } else if chip.taps == true {
            Button { act(what, chip.id) } label: { face }.buttonStyle(PressStyle())
        } else {
            face
        }
    }

    private var face: some View {
        Text(chip.label).font(.subheadline).monospacedDigit().lineLimit(1).truncationMode(.tail)
            .foregroundStyle(ink)
            .padding(.horizontal, 12).frame(minHeight: 32)
            .background(Palette.raised, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
    }

    private var ink: Color { MeetingWords.ink(chip.color) }
}

// MARK: Below the notes and the summary

private struct MeetingFoot: View {
    let rows: [ThingCard.Row]
    let model: MeetingModel?
    let plays: Bool
    let act: (String, String?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            MeetingNotes(notes: model?.notes ?? [], act: act)
            if let title = model?.title { Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.quiet).padding(.top, 8).accessibilityAddTraits(.isHeader) }
            if let marks = model?.marks, !marks.isEmpty { Flow(spacing: 6) { ForEach(marks) { MeetingChip(chip: $0, what: "play", act: act) } } }
            ForEach(rows) { row in
                if plays {
                    Button { act("play", row.id) } label: { line(row) }.buttonStyle(PressStyle()).accessibilityHint("Play from here")
                } else {
                    line(row).accessibilityElement(children: .combine)
                }
            }
            if let buttons = model?.buttons, !buttons.isEmpty { MeetingButtons(buttons: buttons, act: act) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func line(_ row: ThingCard.Row) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(row.end ?? "").font(.footnote.monospacedDigit()).foregroundStyle(plays ? Palette.accent : Palette.quiet).fixedSize()
            Text(row.title).font(.subheadline).foregroundStyle(.primary).lineLimit(2).multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
}

// MARK: Transcript

/// Who said what, and when. A tap plays from there.
private struct MeetingWords: View {
    let rows: [ThingCard.Row]
    let plays: Bool
    let act: (String, String?) -> Void

    static func ink(_ color: String?) -> Color {
        guard let color, let found = Palette.inks[color] else { return .primary }
        return Color(uiColor: found)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(rows) { row in
                if plays {
                    Button { act("play", row.id) } label: { line(row) }.buttonStyle(PressStyle()).accessibilityHint("Play from here")
                } else {
                    line(row).accessibilityElement(children: .combine)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func line(_ row: ThingCard.Row) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                if let name = row.detail { Text(name).font(.footnote.weight(.semibold)).foregroundStyle(Self.ink(row.color)).lineLimit(1) }
                Text(row.end ?? "").font(.footnote.monospacedDigit()).foregroundStyle(Palette.quiet).fixedSize()
            }
            Text(row.title).font(.body).foregroundStyle(row.soft == true ? Palette.quiet : Color.primary).multilineTextAlignment(.leading)
        }
        .padding(.vertical, 6).padding(.horizontal, 8)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(row.on == true ? Palette.well : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .contentShape(Rectangle())
        .padding(.horizontal, -8)
    }
}
