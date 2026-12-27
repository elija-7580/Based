// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AVFoundation
import SwiftUI

/// Reads the code another device shows. The camera starts with this sheet and ends with it, nothing is recorded. Whether
/// a code is a pairing link says the workspace; until one is, the camera keeps looking.
struct PairScanner: View {
    /// Asks about a code. The answer says whether it was taken.
    let found: (_ text: String, _ taken: @escaping (Bool) -> Void) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var allowed: Bool?
    /// The camera didn't start.
    @State private var broken = false
    /// A code was read, and it was another one.
    @State private var refused = false
    /// The sheet has closed.
    @State private var gone = false

    /// The simulator has none.
    static var hasCamera: Bool { AVCaptureDevice.default(for: .video) != nil }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Scan QR code")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { Haptics.shared.play(.soft); dismiss() }.tint(.primary)
                    }
                }
        }
        .task { allowed = await AVCaptureDevice.requestAccess(for: .video) }
        .onDisappear { gone = true }
    }

    @ViewBuilder private var content: some View {
        if broken {
            notice("The camera didn’t start. Try again, or paste the pairing link instead.", button: "Try again") { broken = false }
        } else if allowed == true {
            VStack(spacing: 16) {
                PairCamera(found: { text, taken in
                    found(text) { good in
                        taken(good)
                        // Closed in the meantime: nobody waits for the answer any more.
                        guard !gone else { return }
                        guard good else { refuse(); return }
                        Haptics.shared.play(.success)
                        dismiss()
                    }
                }, failed: { broken = true })
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel("Camera")
                Text(refused ? Self.other : "Point the camera at the code on your other device.")
                    .font(.subheadline).foregroundStyle(Palette.quiet).multilineTextAlignment(.center)
            }
            .padding(20)
        } else if allowed == false {
            notice("Based can’t use the camera. Allow it in Settings, or paste the pairing link instead.", button: "Open Settings") {
                if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) }
            }
        } else {
            Color.clear
        }
    }

    private static let other = "That code doesn’t pair a device. Create one on your other device in Settings, Sync & server."

    /// The camera goes on looking. Said once: the same code may stay in the picture.
    private func refuse() {
        guard !refused else { return }
        refused = true
        Haptics.shared.play(.warning)
        UIAccessibility.post(notification: .announcement, argument: Self.other)
    }

    private func notice(_ text: String, button: String, press: @escaping () -> Void) -> some View {
        VStack(spacing: 16) {
            Text(text).multilineTextAlignment(.center)
            Button(button) { Haptics.shared.play(.soft); press() }.buttonStyle(SoftStyle())
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct PairCamera: UIViewRepresentable {
    let found: (_ text: String, _ taken: @escaping (Bool) -> Void) -> Void
    let failed: () -> Void

    func makeCoordinator() -> PairReader { PairReader() }

    func makeUIView(context: Context) -> PairPicture {
        let picture = PairPicture()
        picture.backgroundColor = .black
        picture.film.videoGravity = .resizeAspectFill
        picture.film.session = context.coordinator.session
        context.coordinator.found = found
        let failed = self.failed
        context.coordinator.start { [weak picture] runs in
            guard runs else { failed(); return }
            // Only now there is a picture to turn.
            picture?.setNeedsLayout()
        }
        return picture
    }

    func updateUIView(_ picture: PairPicture, context: Context) { context.coordinator.found = found }

    static func dismantleUIView(_ picture: PairPicture, coordinator: PairReader) { coordinator.stop() }
}

private final class PairPicture: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var film: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

    /// The sensor lies on its side; the picture turns with the screen.
    override func layoutSubviews() {
        super.layoutSubviews()
        let angle: CGFloat
        switch window?.windowScene?.interfaceOrientation {
        case .landscapeRight: angle = 0
        case .landscapeLeft: angle = 180
        case .portraitUpsideDown: angle = 270
        default: angle = 90
        }
        if let connection = film.connection, connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
    }
}

/// The session runs beside the main thread: starting it takes a moment.
private final class PairReader: NSObject, AVCaptureMetadataOutputObjectsDelegate {
    let session = AVCaptureSession()
    var found: ((_ text: String, _ taken: @escaping (Bool) -> Void) -> Void)?
    private let work = DispatchQueue(label: "based.pairing.camera")
    /// When each code was asked about last.
    private var read: [String: Date] = [:]
    /// The workspace is being asked about a code, or has taken one. No other counts then.
    private var asks = false

    /// `done` comes on the main thread and says whether the camera runs.
    func start(_ done: @escaping (Bool) -> Void) {
        let session = self.session
        let output = AVCaptureMetadataOutput()
        output.setMetadataObjectsDelegate(self, queue: .main)
        work.async {
            guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera) else {
                DispatchQueue.main.async { done(false) }
                return
            }
            session.beginConfiguration()
            if session.canAddInput(input) { session.addInput(input) }
            if session.canAddOutput(output) { session.addOutput(output) }
            let reads = output.availableMetadataObjectTypes.contains(.qr)
            if reads { output.metadataObjectTypes = [.qr] }
            session.commitConfiguration()
            if reads { session.startRunning() }
            let runs = reads && session.isRunning
            DispatchQueue.main.async { done(runs) }
        }
    }

    func stop() {
        let session = self.session
        found = nil
        work.async { session.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !asks, let found else { return }
        // The same code stands in the picture many times a second. After a moment it may be asked about again, and until
        // then it is the turn of the others beside it.
        let now = Date.now, seen = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
        read = read.filter { now.timeIntervalSince($0.value) <= 2 }
        guard let text = seen.first(where: { read[$0] == nil }) else { return }
        read[text] = now
        asks = true
        found(text) { [weak self] taken in self?.asks = taken }
    }
}
