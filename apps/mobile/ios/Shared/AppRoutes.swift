// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import Foundation

enum AppRoutes {
    // A stable loopback origin keeps WebKit's per-origin OPFS database across launches.
    // If the bind fails we never load the URL from the process already holding that port.
    static let port: UInt16 = 54781
    static let host = "127.0.0.1"
    static let origin = URL(string: "http://\(host):\(port)")!

    static func isLocal(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == host && url.port == Int(port) && url.user == nil && url.password == nil
    }

    static func pairingLink(_ url: URL) -> String? {
        guard url.absoluteString.utf8.count <= 4096,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "based", parts.host == "pair", parts.path.isEmpty, parts.fragment == nil,
              parts.port == nil, parts.user == nil, parts.password == nil,
              let items = parts.queryItems, items.count == 2,
              let token = items.first(where: { $0.name == "token" })?.value, token.hasPrefix("bdp_"), token.count > 4,
              let address = items.first(where: { $0.name == "url" })?.value, let server = URL(string: address),
              server.scheme == "https" || server.scheme == "http", server.host != nil,
              server.user == nil, server.password == nil, server.fragment == nil else { return nil }
        return url.absoluteString
    }

    /// Resolve an HTTP request only against an immutable list of bundled resources.
    /// No document, App Group, keychain or application data is served by this listener.
    static func resource(_ header: String, assets: [String: URL]) -> URL? {
        let lines = header.components(separatedBy: "\r\n")
        guard let first = lines.first else { return nil }
        let request = first.split(separator: " ")
        let hostLines = lines.filter { $0.lowercased().hasPrefix("host:") }
        guard request.count == 3, request[0] == "GET", request[2] == "HTTP/1.1",
              hostLines.count == 1,
              hostLines[0].dropFirst(5).trimmingCharacters(in: .whitespaces) == "\(host):\(port)",
              let path = request[1].split(separator: "?", maxSplits: 1).first?.removingPercentEncoding else { return nil }
        return assets[path == "/" ? "/index.html" : path]
    }
}
