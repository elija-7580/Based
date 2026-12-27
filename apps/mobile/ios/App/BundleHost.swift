// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation
import Network
import UniformTypeIdentifiers
import CryptoKit

/// An in-process, loopback-only static resource host. file: URLs break module workers and do
/// not provide the stable secure context required by the SQLite worker's private file system.
final class BundleHost {
    private let queue = DispatchQueue(label: "based.bundle", qos: .userInitiated)
    private var listener: NWListener?
    private var assets: [String: URL] = [:]
    private var policy = ""
    /// Counts the starts, so one that was stopped while it was still reading doesn't come up.
    private var turn = 0
    /// It has answered once. From then on only its socket can go, never what it serves.
    private var alive = false
    private var open = false
    private var tries = 0
    private var waiting: [(Bool) -> Void] = []

    /// Reads hundreds of files, and the first picture of the app must not wait for that. `ready` and `failed` come on the main queue.
    func start(ready: @escaping () -> Void, failed: @escaping () -> Void) {
        turn += 1
        let mine = turn
        queue.async { [weak self] in
            let found = self?.read() == true
            DispatchQueue.main.async {
                guard let self, self.turn == mine else { return }
                if found { self.listen(ready: ready, failed: failed) } else { failed() }
            }
        }
    }

    /// Everything the workspace may ask for, and what its pages may do. Only on `queue`, where the answers are given, too.
    private func read() -> Bool {
        guard let folder = Bundle.main.url(forResource: "dist", withExtension: nil),
              let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey],
                                                          options: [.skipsHiddenFiles]) else { return false }
        // Bundle URLs and enumerator results may use different aliases (/var vs /private/var).
        let directory = folder.resolvingSymlinksInPath().path
        for case let file as URL in files {
            guard (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { continue }
            let absolute = file.resolvingSymlinksInPath().path
            guard absolute.hasPrefix(directory + "/") else { continue }
            let path = String(absolute.dropFirst(directory.count))
            // The native bundle is delivered atomically with the app. No service worker or source maps.
            if path != "/based-sw.js" && !path.hasSuffix(".map") { assets[path] = file }
        }
        if let page = Bundle.main.url(forResource: "based-upgrade", withExtension: "html") {
            assets["/based-upgrade.html"] = page
        }
        guard let index = assets["/index.html"], let html = try? String(contentsOf: index, encoding: .utf8) else { return false }
        // Permit the inline appearance bootstrap by its exact digest; no general inline scripts.
        var scripts = "'self' 'wasm-unsafe-eval' blob:"
        for part in html.components(separatedBy: "<script>").dropFirst() {
            let code = part.components(separatedBy: "</script>")[0]
            let digest = Data(SHA256.hash(data: Data(code.utf8))).base64EncodedString()
            scripts += " 'sha256-" + digest + "'"
        }
        policy = "default-src 'self'; script-src \(scripts); worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
            + "connect-src 'self' https: http: wss: ws: blob: data:; img-src 'self' blob: data: https:; "
            + "media-src 'self' blob: data: https:; font-src 'self' data:; object-src 'none'; base-uri 'none'; "
            + "frame-src 'self' blob:; frame-ancestors 'none'; form-action 'self'"
        return true
    }

    private func listen(ready: @escaping () -> Void, failed: @escaping () -> Void) {
        do {
            let parameters = NWParameters.tcp
            parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: AppRoutes.port)!)
            let server = try NWListener(using: parameters)
            server.stateUpdateHandler = { [weak self, weak server] state in
                DispatchQueue.main.async {
                    guard let self, let server, self.listener === server else { return }
                    switch state {
                    case .ready:
                        self.open = true
                        self.tries = 0
                        if !self.alive { self.alive = true; ready() }
                        self.answer(true)
                    case .failed, .cancelled:
                        server.cancel()
                        self.listener = nil
                        self.open = false
                        if self.alive { self.reopen() } else { failed() }
                    default: break
                    }
                }
            }
            server.newConnectionHandler = { [weak self] connection in
                guard let self else { connection.cancel(); return }
                connection.start(queue: self.queue)
                self.queue.asyncAfter(deadline: .now() + 10) { [weak connection] in connection?.cancel() }
                self.readRequest(connection, data: Data())
            }
            listener = server
            server.start(queue: queue)
        } catch {
            if alive { reopen() } else { failed() }
        }
    }

    /// iOS takes the socket of an app that slept for long. What the workspace holds stays, only the door opens anew.
    private func reopen() {
        guard alive, listener == nil else { return }
        tries += 1
        // Until the app comes to the front again, or the workspace asks for something.
        guard tries <= 10 else { answer(false); return }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + (tries == 1 ? 0 : 0.3)) { [weak self] in
            guard let self, self.turn == mine, self.alive, self.listener == nil else { return }
            self.listen(ready: {}, failed: {})
        }
    }

    private func answer(_ opened: Bool) {
        let all = waiting
        waiting = []
        all.forEach { $0(opened) }
    }

    /// Says when the workspace can be reached, and opens it again if need be. On the main queue.
    func whenOpen(_ then: @escaping (Bool) -> Void) {
        guard alive, !open else { then(open); return }
        waiting.append(then)
        tries = 0
        reopen()
    }

    #if !os(iOS)
    /// For the test: what iOS does to an app that slept.
    func loseSocket() { listener?.cancel() }
    #endif

    func stop() {
        turn += 1
        alive = false
        open = false
        tries = 0
        let old = listener
        listener = nil
        old?.cancel()
        answer(false)
    }

    deinit { listener?.cancel() }

    private func readRequest(_ connection: NWConnection, data: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] bytes, _, ended, error in
            guard let self, let bytes, error == nil else { connection.cancel(); return }
            var data = data
            data.append(bytes)
            guard data.count <= 16384 else { connection.cancel(); return }
            guard let end = data.range(of: Data("\r\n\r\n".utf8)) else {
                if ended { connection.cancel() } else { self.readRequest(connection, data: data) }
                return
            }
            let header = String(decoding: data[..<end.lowerBound], as: UTF8.self)
            guard let file = AppRoutes.resource(header, assets: self.assets),
                  let body = try? Data(contentsOf: file, options: .mappedIfSafe) else {
                self.respond(connection, status: "404 Not Found", type: "text/plain", body: Data())
                return
            }
            let overrides = ["wasm": "application/wasm", "js": "text/javascript", "mjs": "text/javascript",
                             "css": "text/css", "woff2": "font/woff2", "html": "text/html; charset=utf-8",
                             "webmanifest": "application/manifest+json"]
            let type = overrides[file.pathExtension] ?? UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
            self.respond(connection, status: "200 OK", type: type ?? "application/octet-stream", body: body)
        }
    }

    private func respond(_ connection: NWConnection, status: String, type: String, body: Data) {
        let header = "HTTP/1.1 \(status)\r\nContent-Length: \(body.count)\r\nContent-Type: \(type)\r\n"
            + "Content-Security-Policy: \(policy)\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(header.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
    }
}
