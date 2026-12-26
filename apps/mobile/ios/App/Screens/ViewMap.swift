// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import MapKit
import SwiftUI

/// The pages of a database on a map. The workspace finds the places, puts pins that lie close together into one and says
/// where to look (packages/database-ui/src/map/pins.ts). Only coordinates come here, and none of them is looked up anywhere.
struct PlacesModel: Decodable, Equatable {
    /// A new `rev` takes the map there. In between it belongs to the hand.
    struct Fit: Decodable, Equatable { let lat: Double; let lon: Double; let latSpan: Double; let lonSpan: Double; let rev: Int }
    struct Pin: Decodable, Equatable, Identifiable { let id: String; let lat: Double; let lon: Double; let title: String; let count: Int?; let on: Bool? }
    struct Picked: Decodable, Equatable { let index: Int; let count: Int; let row: RowModel }
    struct Rest: Decodable, Equatable { let count: Int; let rows: [RowModel]; let more: Bool? }
    let fit: Fit; let pins: [Pin]; let picked: Picked?
    /// There are pins, though none may be in sight.
    let placed: Bool?
    /// Rows without coordinates.
    let none: Rest
}

/// Made anew for every view (`id` in ListScreen), so no map begins where another one stood.
struct PlaceMap: View {
    let store: ScreenStore
    let model: PlacesModel
    @State private var camera: MapCameraPosition
    @State private var lists = false
    /// What was chosen among the rows without a place. It waits until their sheet has gone: the workspace may bring one of its own.
    @State private var next: PlacelessSheet.Next?
    /// Where the map stands now.
    @State private var seen: MKCoordinateRegion?
    @Environment(\.seat) private var seat

    init(store: ScreenStore, model: PlacesModel) {
        self.store = store
        self.model = model
        _camera = State(initialValue: .region(Self.region(model.fit)))
    }

    var body: some View {
        GeometryReader { room in
            map.onMapCameraChange(frequency: .onEnd) { seen = $0.region; tell($0.region, room.size) }
        }
        .overlay(alignment: .topTrailing) { all }
        // The mark of the maker of the map stays readable below it.
        .overlay(alignment: .bottom) { below.padding(.horizontal, 12).padding(.bottom, 32) }
        .onChange(of: model.fit.rev) { move(to: Self.region(model.fit)) }
        .sheet(isPresented: $lists, onDismiss: go) { PlacelessSheet(store: store, rest: model.none, seat: seat, next: $next) }
    }

    private func move(to region: MKCoordinateRegion) {
        if UIAccessibility.isReduceMotionEnabled { camera = .region(region) } else { withAnimation(.snappy) { camera = .region(region) } }
    }

    /// For whoever can't pinch.
    private func zoom(_ by: Double) {
        guard let seen else { return }
        let span = MKCoordinateSpan(latitudeDelta: min(150, max(0.0005, seen.span.latitudeDelta * by)), longitudeDelta: min(340, max(0.0005, seen.span.longitudeDelta * by)))
        move(to: MKCoordinateRegion(center: seen.center, span: span))
    }

    private func go() {
        switch next {
        case .open(let row): store.tap(.list, row, seat: seat)
        case .locate(let row, let action): store.run(action, on: row, in: .list, seat: seat)
        case nil: break
        }
        next = nil
    }

    private var map: some View {
        Map(position: $camera, interactionModes: [.pan, .zoom]) {
            ForEach(model.pins) { pin in
                Annotation(pin.title, coordinate: CLLocationCoordinate2D(latitude: pin.lat, longitude: pin.lon), anchor: .center) {
                    PinButton(pin: pin) { press(pin) }
                }
                .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll, showsTraffic: false))
        .accessibilityIdentifier("map-view")
    }

    /// A region the map would refuse ends the app, so the numbers stay inside the world.
    private static func region(_ fit: PlacesModel.Fit) -> MKCoordinateRegion {
        MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: min(85, max(-85, fit.lat)), longitude: min(180, max(-180, fit.lon))),
                           span: MKCoordinateSpan(latitudeDelta: min(150, max(0.0005, fit.latSpan)), longitudeDelta: min(340, max(0.0005, fit.lonSpan))))
    }

    private func tell(_ region: MKCoordinateRegion, _ size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        store.act(.list, seat: seat, "region", region.center.latitude, region.center.longitude, region.span.latitudeDelta, region.span.longitudeDelta, Double(size.width), Double(size.height))
    }

    private func press(_ pin: PlacesModel.Pin) {
        Haptics.shared.play(pin.count == nil ? .soft : .selection)
        store.act(.list, seat: seat, "pin", pin.id)
    }

    // MARK: On the map

    @ViewBuilder private var all: some View {
        if model.placed == true {
            Button { Haptics.shared.play(.soft); store.act(.list, seat: seat, "all") } label: {
                Image(sign: "arrow.up.left.and.arrow.down.right").foregroundStyle(Color.primary).frame(width: 44, height: 44).contentShape(Circle())
            }
            .buttonStyle(PressStyle()).modifier(FloatLook()).padding(12)
            .accessibilityLabel("Show all pins").accessibilityIdentifier("map-all")
            .accessibilityActions {
                Button("Zoom in") { zoom(0.5) }
                Button("Zoom out") { zoom(2) }
            }
        }
    }

    @ViewBuilder private var below: some View {
        if let picked = model.picked { card(picked) } else if model.none.count > 0 { placeless }
    }

    private var placeless: some View {
        Button { Haptics.shared.play(.soft); lists = true } label: {
            HStack(spacing: 8) {
                Text("No location").foregroundStyle(Color.primary)
                Text(String(model.none.count)).monospacedDigit().foregroundStyle(Palette.quiet)
            }
            .font(.subheadline.weight(.semibold)).padding(.horizontal, 20).frame(minHeight: 44).contentShape(Capsule())
        }
        .buttonStyle(PressStyle()).modifier(FloatLook()).accessibilityIdentifier("map-placeless")
    }

    private func card(_ picked: PlacesModel.Picked) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            // Only several pages at one place need a line of their own above the page.
            if picked.count > 1 {
                HStack(spacing: 0) {
                    tool("chevron.backward", "Previous page here") { store.act(.list, seat: seat, "turn", -1) }.disabled(picked.index == 0)
                    Text("\(picked.index + 1) / \(picked.count)").font(.subheadline).monospacedDigit().foregroundStyle(Palette.quiet).lineLimit(1).minimumScaleFactor(0.5)
                        .accessibilityLabel("\(picked.index + 1) of \(picked.count)")
                    tool("chevron.forward", "Next page here") { store.act(.list, seat: seat, "turn", 1) }.disabled(picked.index + 1 >= picked.count)
                    Spacer(minLength: 8)
                    ends
                }
            }
            HStack(spacing: 0) {
                if picked.row.lead?.check == true {
                    CheckButton(title: picked.row.title, on: picked.row.lead?.on == true) { store.act(.list, seat: seat, "check", picked.row.id, $0) }
                        .padding(.leading, 8).id(picked.row.id)
                }
                Button { store.tap(.list, picked.row, seat: seat) } label: {
                    HStack(spacing: 8) {
                        RowLine(row: picked.row, lines: 2, showsLead: picked.row.lead?.check != true)
                        Image(sign: "chevron.right", 16).foregroundStyle(Palette.quiet).accessibilityHidden(true)
                    }
                    .padding(.horizontal, 8).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(PressStyle()).accessibilityIdentifier("map-row")
                if picked.count <= 1 { ends }
            }
        }
        .padding(8)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    @ViewBuilder private var ends: some View {
        tool("scope", "Center on map") { store.act(.list, seat: seat, "center") }
        tool("xmark", "Close") { store.act(.list, seat: seat, "close") }
    }

    private func tool(_ sign: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button { Haptics.shared.play(.selection); run() } label: {
            Image(sign: sign, 20).foregroundStyle(Color.primary).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle()).accessibilityLabel(label)
    }
}

/// A dot for one page, a number where several lie together.
private struct PinButton: View {
    let pin: PlacesModel.Pin
    let press: () -> Void

    var body: some View {
        Button(action: press) { mark.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
            .buttonStyle(PressStyle())
            .accessibilityLabel(pin.title)
            .accessibilityHint(pin.count == nil ? (pin.on == true ? "Opens the page" : "Shows the page") : "Shows the pages here")
            .accessibilityAddTraits(pin.on == true ? .isSelected : [])
    }

    @ViewBuilder private var mark: some View {
        if let count = pin.count {
            Text(Self.short(count)).font(.footnote.weight(.semibold)).monospacedDigit()
                .foregroundStyle(pin.on == true ? Color.white : Color.primary)
                .padding(.horizontal, 10).frame(minWidth: 32, minHeight: 32)
                .background(pin.on == true ? Palette.action : Palette.card, in: Capsule())
                .overlay { Capsule().strokeBorder(Palette.raised, lineWidth: 1) }
        } else {
            Circle().fill(pin.on == true ? Palette.action : Color.primary)
                .frame(width: pin.on == true ? 24 : 18, height: pin.on == true ? 24 : 18)
                .overlay { Circle().strokeBorder(Palette.card, lineWidth: 3) }
        }
    }

    private static func short(_ count: Int) -> String { count.formatted(.number.notation(.compactName).locale(Locale(identifier: "en_US"))) }
}

/// The rows the map can't show. Each one opens, and its place can be written down.
private struct PlacelessSheet: View {
    let store: ScreenStore
    let rest: PlacesModel.Rest
    let seat: String?
    enum Next { case open(RowModel), locate(RowModel, RowModel.Action) }
    @Binding var next: Next?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(rest.rows) { line($0) }
                    if rest.more == true {
                        ProgressView().frame(maxWidth: .infinity).id("more-\(rest.rows.count)").onAppear { store.act(.list, seat: seat, "more") }
                    }
                }
                .listRowBackground(Palette.card)
            }
            .screenList()
            .contentMargins(.top, 8, for: .scrollContent)
            .navigationTitle("No location")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", sign: "xmark") { dismiss() }.tint(.primary) } }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func line(_ row: RowModel) -> some View {
        HStack(spacing: 8) {
            Button { next = .open(row); dismiss() } label: { RowLine(row: row, showsLead: row.lead?.check != true) }
            if let action = row.actions?.first {
                Button { next = .locate(row, action); dismiss() } label: {
                    Text(action.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.accent).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityLabel("\(action.label) to \(row.title)")
            }
        }
        .buttonStyle(.borderless).tint(.primary)
    }
}
