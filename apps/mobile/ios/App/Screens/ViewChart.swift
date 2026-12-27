// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Accessibility
import Charts
import SwiftUI

/// The chart of a database. Its values, their order, their words and which tone each one has come from the workspace
/// (packages/database-ui/src/logic/chart.ts), the same as in the browser.
struct ChartModel: Decodable, Equatable {
    struct Mark: Decodable, Equatable, Identifiable { let id: String; let label: String; let value: Double; let text: String; let tone: String }
    struct Number: Decodable, Equatable { let text: String; let label: String }
    struct Picked: Decodable, Equatable { let id: String; let title: String; let rows: [RowModel] }
    let kind: String; let height: Double; let values: Bool; let legend: Bool; let soft: Bool?
    let marks: [Mark]; let total: String?; let number: Number?; let caption: String?; let note: String?; let picked: Picked?

    /// The lowest value, zero at most: what is negative stands below the zero line.
    var low: Double { min(0, marks.map(\.value).min() ?? 0) }
    /// Bars grow from zero and never fill the whole height for a single one.
    var top: Double { max(low < 0 ? 0 : 1, marks.map(\.value).max() ?? 1) }

    /// From the lowest to the highest value, with `air` for the words behind the last bar on either side.
    func reach(_ air: Double) -> ClosedRange<Double> {
        let room = (top - low) * air
        return (low < 0 ? low - room : 0)...(top + room)
    }

    /// Two groups may have the same name. VoiceOver tells them apart by nothing else, so here each one has its own.
    var names: [String] {
        var taken = Set(marks.map(\.label)), seen = Set<String>()
        return marks.map { mark -> String in
            if seen.insert(mark.label).inserted { return mark.label }
            var n = 2
            while !taken.insert("\(mark.label) (\(n))").inserted { n += 1 }
            return "\(mark.label) (\(n))"
        }
    }

    func color(_ mark: Mark) -> Color { Self.tone(mark.tone).opacity(soft == true ? 0.72 : 1) }

    private static func tone(_ name: String) -> Color {
        switch name {
        case "calm": Color.primary.opacity(0.55)
        case "blue": Palette.accent
        case "green": Palette.synced
        case "red": Palette.danger
        case "gray": Palette.quiet
        case "orange", "pink": Color(uiColor: Palette.inks[name == "pink" ? "purple" : name] ?? Palette.quietColor)
        default: Color.primary.opacity(0.78)
        }
    }
}

/// The chart in its card and, once a value is chosen, its rows below.
struct ChartSections: View {
    let store: ScreenStore
    let title: String
    let chart: ChartModel
    @Environment(\.seat) private var seat
    @AccessibilityFocusState private var heard: Bool

    var body: some View {
        Section {
            ChartPlot(title: title, chart: chart, picked: chart.picked?.id, pick: pick)
                .accessibilityFocused($heard)
                .onChange(of: chart.picked?.id) { _, id in tell(id) }
                .padding(.vertical, 8)
                .listRowBackground(Palette.card).listRowSeparator(.hidden)
        } footer: { footer }
        if let picked = chart.picked {
            Section {
                ForEach(store.rows(picked.rows)) { ListRow(store: store, part: .list, row: $0) }
            } header: { header(picked) }
        }
    }

    private func pick(_ id: String) {
        Haptics.shared.play(.selection)
        store.act(.list, seat: seat, "pick", id)
    }

    /// The rows appear below, out of earshot. Once they are gone, so is their "Close", and VoiceOver goes back to the chart.
    private func tell(_ id: String?) {
        if id == nil { heard = true } else if let title = chart.picked?.title { UIAccessibility.post(notification: .announcement, argument: title) }
    }

    @ViewBuilder private var footer: some View {
        if chart.caption != nil || chart.note != nil {
            VStack(alignment: .leading, spacing: 4) {
                if let caption = chart.caption { Text(caption) }
                if let note = chart.note { Text(note) }
            }
            .font(.footnote).foregroundStyle(Palette.quiet)
        }
    }

    private func header(_ picked: ChartModel.Picked) -> some View {
        HStack(spacing: 8) {
            Text(picked.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.primary).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            Button("Close") { pick(picked.id) }
                .font(.subheadline.weight(.medium)).foregroundStyle(Palette.accent).frame(minHeight: 44).contentShape(Rectangle())
                .buttonStyle(.plain).accessibilityIdentifier("chart-close")
        }
        .textCase(nil).frame(minHeight: 44).padding(.leading, -12)
    }
}

/// One chart of any kind. Without `pick` it only shows, and what lies around it takes the tap.
struct ChartPlot: View {
    let title: String
    let chart: ChartModel
    var picked: String?
    var pick: ((String) -> Void)?
    @ScaledMetric(relativeTo: .caption2) private var unit: CGFloat = 1
    /// So many values are named where it only shows.
    private static let few = 5
    /// So many lying bars are one picture. A single one of all 200 would be taller than what the screen can hold.
    private static let piece = 40

    var body: some View {
        if let number = chart.number { figure(number) } else {
            switch chart.kind {
            case "pie", "donut": round
            case "horizontalBar": lying
            case "line", "area": line
            default: bars
            }
        }
    }

    private var words: ChartWords { ChartWords(title: title, chart: chart, pick: pick) }
    private var height: CGFloat { CGFloat(min(420, max(160, chart.height))) }

    private func figure(_ number: ChartModel.Number) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(number.text).font(.system(.largeTitle, weight: .semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
            Text(number.label).font(.subheadline).foregroundStyle(Palette.quiet)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chart-number")
    }

    /// A bar needs room for its own value and name. When all of them don't fit, they are pushed sideways.
    private var slot: CGFloat {
        let letters = chart.values ? chart.marks.map(\.text.count).max() ?? 0 : 0
        return max(44, min(180, CGFloat(letters) * 7 + 12)) * unit
    }

    private var bars: some View {
        GeometryReader { room in
            let count = CGFloat(max(1, chart.marks.count))
            let width = pick == nil ? room.size.width : max(room.size.width, slot * count)
            ScrollView(.horizontal, showsIndicators: false) {
                StandingBars(chart: chart, picked: picked, slot: width / count, need: slot)
                    .chartOverlay { proxy in ChartTap(proxy: proxy) { at, plot in choose(at.x / plot.width, of: chart.marks) } }
                    .frame(width: width, height: room.size.height)
            }
            .scrollDisabled(width <= room.size.width + 1)
        }
        .frame(height: height)
        .allowsHitTesting(pick != nil)
        .modifier(words)
    }

    private var line: some View {
        GeometryReader { room in
            LinePlot(chart: chart, picked: picked, slot: room.size.width / CGFloat(max(1, chart.marks.count)), need: slot)
                .chartOverlay { proxy in ChartTap(proxy: proxy) { at, plot in choose(at.x / plot.width, of: chart.marks) } }
        }
        .frame(height: height)
        .allowsHitTesting(pick != nil)
        .modifier(words)
    }

    private var lying: some View {
        let marks = pick == nil ? Array(chart.marks.prefix(Self.few)) : chart.marks
        let row = 44 * max(1, unit)
        return VStack(alignment: .leading, spacing: 4) {
            GeometryReader { room in
                VStack(spacing: 0) {
                    ForEach(Array(stride(from: 0, to: marks.count, by: Self.piece)), id: \.self) { start in
                        // Large text leaves the bars at least half of the width.
                        lyingPart(Array(marks[start..<min(marks.count, start + Self.piece)]), names: min(104 * unit, room.size.width * 0.45), row: row)
                    }
                }
            }
            .frame(height: CGFloat(marks.count) * row)
            .allowsHitTesting(pick != nil)
            .modifier(words)
            others
        }
    }

    private func lyingPart(_ marks: [ChartModel.Mark], names: CGFloat, row: CGFloat) -> some View {
        LyingBars(chart: chart, marks: marks, picked: picked, names: names)
            .chartOverlay { proxy in ChartTap(proxy: proxy) { at, plot in choose(at.y / plot.height, of: marks) } }
            .frame(height: CGFloat(marks.count) * row)
    }

    /// What a chart that only shows leaves out.
    @ViewBuilder private var others: some View {
        if pick == nil, chart.marks.count > Self.few { Text("\(chart.marks.count - Self.few) more").font(.footnote).foregroundStyle(Palette.quiet) }
    }

    private var round: some View {
        VStack(spacing: 12) {
            Slices(chart: chart, picked: picked)
                .overlay { if let total = chart.total { Text(total).font(.title2.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 60) } }
                .chartOverlay { proxy in ChartTap(proxy: proxy) { at, plot in chooseSlice(at, plot.size) } }
                .frame(width: min(260, height), height: min(260, height))
                .allowsHitTesting(pick != nil)
                .modifier(words)
            if chart.legend {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(chart.marks.prefix(pick == nil ? Self.few : chart.marks.count)) { legend($0) }
                    others
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private func legend(_ mark: ChartModel.Mark) -> some View {
        if let pick {
            Button { pick(mark.id) } label: { entry(mark).frame(minHeight: 44).contentShape(Rectangle()) }
                .buttonStyle(PressStyle()).accessibilityAddTraits(picked == mark.id ? .isSelected : [])
        } else { entry(mark).frame(minHeight: 30) }
    }

    private func entry(_ mark: ChartModel.Mark) -> some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 3, style: .continuous).fill(chart.color(mark)).frame(width: 12, height: 12).accessibilityHidden(true)
            Text(mark.label).fontWeight(picked == mark.id ? .semibold : .regular).foregroundStyle(Color.primary).multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            if chart.values { Text(mark.text).monospacedDigit().foregroundStyle(Palette.quiet) }
        }
        .font(.subheadline)
    }

    /// Values share the plot evenly, so the place of the finger says which one it is. Nobody has to hit a small bar.
    private func choose(_ part: CGFloat, of marks: [ChartModel.Mark]) {
        guard part.isFinite, !marks.isEmpty else { return }
        let at = min(marks.count - 1, max(0, Int(part * CGFloat(marks.count))))
        pick?(marks[at].id)
    }

    /// Clockwise from the top, as the slices lie. The hole of a ring belongs to none of them.
    private func chooseSlice(_ at: CGPoint, _ size: CGSize) {
        let x = Double(at.x - size.width / 2), y = Double(at.y - size.height / 2)
        let away = hypot(x, y), edge = Double(min(size.width, size.height)) / 2
        guard away <= edge, chart.kind != "donut" || away >= edge * Double(Slices.hole) else { return }
        let slices = chart.marks.filter { $0.value > 0 }
        let sum: Double = slices.reduce(0) { $0 + $1.value }
        guard sum > 0 else { return }
        var turn = atan2(x, -y) / (2 * Double.pi)
        if turn < 0 { turn += 1 }
        var seen = 0.0
        for mark in slices {
            seen += mark.value / sum
            if turn < seen { pick?(mark.id); return }
        }
        // The parts rarely add up to exactly one.
        if let last = slices.last { pick?(last.id) }
    }
}

/// Hears a tap anywhere on the plot and says where it was in it.
private struct ChartTap: View {
    let proxy: ChartProxy
    let tapped: (CGPoint, CGRect) -> Void

    var body: some View {
        GeometryReader { room in
            Color.clear.contentShape(Rectangle()).onTapGesture { at in
                let plot = proxy.plotFrame.map { room[$0] } ?? CGRect(origin: .zero, size: room.size)
                guard plot.width > 0, plot.height > 0 else { return }
                tapped(CGPoint(x: at.x - plot.minX, y: at.y - plot.minY), plot)
            }
        }
    }
}

/// The names below bars and lines. Where they would stand on each other, only every second or third is there.
@MainActor private func names(_ marks: [ChartModel.Mark], slot: CGFloat, need: CGFloat) -> some AxisContent {
    let every = max(1, Int((need / max(1, slot)).rounded(.up)))
    let shown = marks.enumerated().filter { $0.offset % every == 0 }.map(\.element.id)
    let labels = Dictionary(marks.map { ($0.id, $0.label) }, uniquingKeysWith: { first, _ in first })
    return AxisMarks(values: shown) { value in
        AxisValueLabel(collisionResolution: .disabled) {
            if let id = value.as(String.self) {
                Text(labels[id] ?? "").font(.caption2).foregroundStyle(Palette.quiet).lineLimit(1).frame(maxWidth: max(20, slot * CGFloat(every) - 6))
            }
        }
    }
}

private struct ValueText: View {
    let text: String
    var body: some View { Text(text).font(.caption2.weight(.medium)).monospacedDigit().foregroundStyle(Color.primary).fixedSize() }
}

private struct StandingBars: View {
    let chart: ChartModel
    let picked: String?
    let slot: CGFloat
    let need: CGFloat

    var body: some View {
        Chart {
            ForEach(chart.marks) { bar($0) }
            RuleMark(y: .value("Zero", 0.0)).foregroundStyle(Palette.raised).lineStyle(StrokeStyle(lineWidth: 1))
        }
        .chartXScale(domain: chart.marks.map(\.id))
        .chartYScale(domain: chart.reach(0.12))
        .chartYAxis(.hidden)
        .chartLegend(.hidden)
        .chartXAxis { names(chart.marks, slot: slot, need: need) }
    }

    private func bar(_ mark: ChartModel.Mark) -> some ChartContent {
        BarMark(x: .value("Group", mark.id), y: .value("Value", mark.value), width: .fixed(max(2, min(56, slot * 0.7))))
            .cornerRadius(4)
            .foregroundStyle(chart.color(mark))
            .opacity(picked == nil || picked == mark.id ? 1 : 0.4)
            .annotation(position: mark.value < 0 ? .bottom : .top, spacing: 4) {
                if picked == mark.id || chart.values && slot >= need * 0.9 { ValueText(text: mark.text) }
            }
    }
}

private struct LinePlot: View {
    let chart: ChartModel
    let picked: String?
    let slot: CGFloat
    let need: CGFloat
    private var ink: Color { Color.primary.opacity(0.78) }

    var body: some View {
        Chart {
            if chart.kind == "area" { ForEach(chart.marks) { area($0) } }
            if chart.low < 0 { RuleMark(y: .value("Zero", 0.0)).foregroundStyle(Palette.raised).lineStyle(StrokeStyle(lineWidth: 1)) }
            ForEach(chart.marks) { line($0) }
            ForEach(chart.marks) { dot($0) }
        }
        .chartXScale(domain: chart.marks.map(\.id))
        .chartYScale(domain: chart.reach(0.12))
        .chartYAxis(.hidden)
        .chartLegend(.hidden)
        .chartXAxis { names(chart.marks, slot: slot, need: need) }
    }

    private func area(_ mark: ChartModel.Mark) -> some ChartContent {
        AreaMark(x: .value("Group", mark.id), y: .value("Value", mark.value)).foregroundStyle(Palette.raised)
    }

    private func line(_ mark: ChartModel.Mark) -> some ChartContent {
        LineMark(x: .value("Group", mark.id), y: .value("Value", mark.value))
            .foregroundStyle(ink).lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
    }

    /// With many points the line says it all; only the chosen one keeps its dot.
    private func dot(_ mark: ChartModel.Mark) -> some ChartContent {
        PointMark(x: .value("Group", mark.id), y: .value("Value", mark.value))
            .symbolSize(picked == mark.id ? 110 : slot >= 16 ? 40 : 0)
            .foregroundStyle(picked == mark.id ? Palette.accent : ink)
            .annotation(position: .top, spacing: 4) {
                if picked == mark.id || chart.values && slot >= need * 0.9 { ValueText(text: mark.text) }
            }
    }
}

private struct LyingBars: View {
    let chart: ChartModel
    let marks: [ChartModel.Mark]
    let picked: String?
    /// The room the names on the left may take.
    let names: CGFloat

    var body: some View {
        Chart {
            ForEach(marks) { bar($0) }
            if chart.low < 0 { RuleMark(x: .value("Zero", 0.0)).foregroundStyle(Palette.raised).lineStyle(StrokeStyle(lineWidth: 1)) }
        }
        .chartYScale(domain: marks.map(\.id))
        .chartXScale(domain: chart.reach(chart.values ? 0.3 : 0.05))
        .chartXAxis(.hidden)
        .chartLegend(.hidden)
        .chartYAxis { labels }
    }

    private var labels: some AxisContent {
        let labels = Dictionary(marks.map { ($0.id, $0.label) }, uniquingKeysWith: { first, _ in first })
        return AxisMarks(position: .leading, values: marks.map(\.id)) { value in
            AxisValueLabel(collisionResolution: .disabled) {
                if let id = value.as(String.self) {
                    Text(labels[id] ?? "").font(.footnote).foregroundStyle(Color.primary).lineLimit(2).frame(width: names, alignment: .leading)
                }
            }
        }
    }

    private func bar(_ mark: ChartModel.Mark) -> some ChartContent {
        BarMark(x: .value("Value", mark.value), y: .value("Group", mark.id), height: .fixed(20))
            .cornerRadius(4)
            .foregroundStyle(chart.color(mark))
            .opacity(picked == nil || picked == mark.id ? 1 : 0.4)
            .annotation(position: mark.value < 0 ? .leading : .trailing, spacing: 6) {
                if picked == mark.id || chart.values { ValueText(text: mark.text) }
            }
    }
}

private struct Slices: View {
    static let hole: CGFloat = 0.58
    let chart: ChartModel
    let picked: String?

    var body: some View {
        Chart(chart.marks) { mark in
            SectorMark(angle: .value("Value", max(0, mark.value)), innerRadius: .ratio(chart.kind == "donut" ? Self.hole : 0), angularInset: 1)
                .foregroundStyle(chart.color(mark))
                .opacity(picked == nil || picked == mark.id ? 1 : 0.4)
        }
        .chartLegend(.hidden)
    }
}

/// What VoiceOver reads of a chart, and a way to every value without aiming at it.
private struct ChartWords: ViewModifier {
    let title: String
    let chart: ChartModel
    let pick: ((String) -> Void)?
    /// The value VoiceOver stands on, where there are too many for a list of actions.
    @State private var at: String?
    /// Where it stands by now: a filter may have moved it or taken it away.
    private var place: Int? { chart.marks.firstIndex { $0.id == at } }
    private static let most = 24

    @ViewBuilder func body(content: Content) -> some View {
        if let pick, chart.marks.count > Self.most {
            spoken(content, stand ?? ChartSound(title: title, chart: chart).summary)
                .accessibilityHint("Swipe up or down to go through the values, double-tap to show the rows")
                .accessibilityAdjustableAction { turn($0) }
                .accessibilityAction { if let place { pick(chart.marks[place].id) } }
        } else {
            spoken(content, ChartSound(title: title, chart: chart).summary)
                .accessibilityActions { actions }
        }
    }

    private func spoken(_ content: Content, _ value: String) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Chart of \(title)")
            .accessibilityValue(value)
            .accessibilityChartDescriptor(ChartSound(title: title, chart: chart))
            .accessibilityIdentifier("chart-plot")
    }

    @ViewBuilder private var actions: some View {
        if let pick { ForEach(Array(zip(chart.names, chart.marks)), id: \.1.id) { name, mark in Button("Show \(name), \(mark.text)") { pick(mark.id) } } }
    }

    private var stand: String? {
        guard let place else { return nil }
        return "\(chart.names[place]), \(chart.marks[place].text)"
    }

    private func turn(_ way: AccessibilityAdjustmentDirection) {
        switch way {
        case .increment: at = chart.marks[min(chart.marks.count - 1, (place ?? -1) + 1)].id
        case .decrement: at = chart.marks[max(0, (place ?? 1) - 1)].id
        @unknown default: break
        }
    }
}

/// The audio graph of VoiceOver, with the words of the workspace.
private struct ChartSound: AXChartDescriptorRepresentable {
    let title: String
    let chart: ChartModel

    var summary: String {
        guard let most = zip(chart.names, chart.marks).max(by: { $0.1.value < $1.1.value }) else { return "" }
        return chart.marks.count == 1 ? "\(most.0), \(most.1.text)" : "\(chart.marks.count) values. Highest: \(most.0), \(most.1.text)."
    }

    func makeChartDescriptor() -> AXChartDescriptor {
        let low = chart.low
        let names = chart.names
        let x = AXCategoricalDataAxisDescriptor(title: "Group", categoryOrder: names)
        let y = AXNumericDataAxisDescriptor(title: "Value", range: low...chart.top, gridlinePositions: []) { $0.formatted() }
        let points = zip(names, chart.marks).map { name, mark in AXDataPoint(x: name, y: mark.value, additionalValues: [], label: "\(name), \(mark.text)") }
        let series = AXDataSeriesDescriptor(name: title, isContinuous: chart.kind == "line" || chart.kind == "area", dataPoints: points)
        return AXChartDescriptor(title: title, summary: summary, xAxis: x, yAxis: y, additionalAxes: [], series: [series])
    }
}
