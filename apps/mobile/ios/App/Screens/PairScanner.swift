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
    }

    @ViewBuilder private var content: some View {
        if allowed == true {
            VStack(spacing: 16) {
                PairCamera { text in
                    found(text) { taken in
                        guard taken else { return }
                        Haptics.shared.play(.success)
                        dismiss()
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityLabel("Camera")
                Text("Point the camera at the code on your other device.")
                    .font(.subheadline).foregroundStyle(Palette.quiet).multilineTextAlignment(.center)
            }
            .padding(20)
        } else if allowed == false {
            VStack(spacing: 16) {
                Text("Based can’t use the camera. Allow it in Settings, or paste the pairing link instead.")
                    .multilineTextAlignment(.center)
                Button("Open Settings") {
                    Haptics.shared.play(.soft)
                    if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) }
                }
                .buttonStyle(SoftStyle())
            }
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            Color.clear
        }
    }
}

private struct PairCamera: UIViewRepresentable {
    let found: (String) -> Void

    func makeCoordinator() -> PairReader { PairReader() }

    func makeUIView(context: Context) -> PairPicture {
        let picture = PairPicture()
        picture.backgroundColor = .black
        picture.film.videoGravity = .resizeAspectFill
        picture.film.session = context.coordinator.session
        context.coordinator.found = found
        context.coordinator.start()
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
    var found: ((String) -> Void)?
    private let work = DispatchQueue(label: "based.pairing.camera")
    private var last = ""

    func start() {
        let session = self.session
        let output = AVCaptureMetadataOutput()
        output.setMetadataObjectsDelegate(self, queue: .main)
        work.async {
            guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera) else { return }
            session.beginConfiguration()
            if session.canAddInput(input) { session.addInput(input) }
            if session.canAddOutput(output) { session.addOutput(output) }
            if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            session.commitConfiguration()
            session.startRunning()
        }
    }

    func stop() {
        let session = self.session
        found = nil
        work.async { session.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let code = objects.compactMap({ $0 as? AVMetadataMachineReadableCodeObject }).first, let text = code.stringValue, text != last else { return }
        last = text
        found?(text)
    }
}
