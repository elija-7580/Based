// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AuthenticationServices
import UIKit

/// The page of a service to sign in at, as iOS shows it for that (apps/web/src/mobile/signInSheet.ts). No password and no
/// code passes through here: the service hands the code to the Based server, which redeems it. This only knows open and closed,
/// and whether it opened at all.
@MainActor
final class SignInWindow: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = SignInWindow()
    private var session: ASWebAuthenticationSession?
    private var ended: ((_ opened: Bool) -> Void)?
    private var window: UIWindow?
    /// Which page is open. One that was closed for the next must not end the next.
    private var turn = 0

    func open(_ text: String, over window: UIWindow?, ended: @escaping (_ opened: Bool) -> Void) {
        close()
        // iOS opens web addresses only. The workspace asks for nothing else, so anything else doesn't open.
        guard let window, let url = URL(string: text), url.scheme?.lowercased() == "https" else { ended(false); return }
        self.window = window
        self.ended = ended
        turn += 1
        let mine = turn
        let made = ASWebAuthenticationSession(url: url, callbackURLScheme: nil) { [weak self] _, error in
            // Closing it is an error as well. Only these two say that it was never there.
            let code = (error as? ASWebAuthenticationSessionError)?.code
            let opened = code != .presentationContextNotProvided && code != .presentationContextInvalid
            Task { @MainActor in if let self, self.turn == mine { self.finish(opened: opened) } }
        }
        made.presentationContextProvider = self
        session = made
        if !made.start() { finish(opened: false) }
    }

    func close() {
        session?.cancel()
        finish()
    }

    private func finish(opened: Bool = true) {
        turn += 1
        let tell = ended
        ended = nil
        session = nil
        window = nil
        tell?(opened)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window ?? ASPresentationAnchor() }
}
