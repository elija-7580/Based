// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// The camera of iOS for one picture. It takes the picture, asks whether it is good and hands it over; nothing goes to the photo library.
struct PhotoTaker: UIViewControllerRepresentable {
    let taken: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    @MainActor static var available: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    @MainActor
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        var taken: (UIImage) -> Void = { _ in }
        var close: () -> Void = {}

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            close()
            if let image { taken(image) }
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { close() }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        // Without a camera iOS stops the app here; the button is not there then either.
        if Self.available { camera.sourceType = .camera }
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {
        context.coordinator.taken = taken
        context.coordinator.close = { dismiss() }
    }
}
