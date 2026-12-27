// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

@main struct HostTests {
    static let host = BundleHost()
    static func main() {
        host.start(ready: {
            let session = URLSession(configuration: .ephemeral)
            session.dataTask(with: AppRoutes.origin) { bytes, response, _ in
                precondition((response as? HTTPURLResponse)?.statusCode == 200)
                precondition(bytes == Data("Based".utf8))
                print("✓ Loopback HTTP host loads bundled application")
                DispatchQueue.main.async { again(session) }
            }.resume()
        }, failed: { fatalError("Unable to serve the application bundle.") })
        DispatchQueue.global().asyncAfter(deadline: .now() + 10) { fatalError("Bundle host timed out") }
        dispatchMain()
    }

    /// iOS takes the socket of an app that slept. The host opens it again by itself, without a new start.
    static func again(_ session: URLSession) {
        host.loseSocket()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            host.whenOpen { opened in
                precondition(opened, "The host opens again")
                session.dataTask(with: AppRoutes.origin) { bytes, _, _ in
                    precondition(bytes == Data("Based".utf8))
                    print("✓ Loopback HTTP host comes back after iOS took its socket")
                    exit(0)
                }.resume()
            }
        }
    }
}
