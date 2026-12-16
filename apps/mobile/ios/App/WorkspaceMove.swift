// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import WebKit

/// One-way copy from the old Tauri web origin. The web app, network and native
/// inbox are unavailable to both documents. No secrets are read from IndexedDB.
@MainActor final class WorkspaceMove: NSObject, WKURLSchemeHandler, WKNavigationDelegate {
    enum Outcome { case ready, copied, unavailable }
    enum Failure: Error { case invalid }
    private let old = URL(string: "tauri://localhost/")!
    private let local = AppRoutes.origin.appendingPathComponent("based-upgrade.html")
    private var waiting: CheckedContinuation<Void, Error>?
    private let world = WKContentWorld.world(name: "BasedWorkspaceMove")

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard task.request.url == old else { task.didFailWithError(Failure.invalid); return }
        let bytes = Data("<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'\">".utf8)
        task.didReceive(URLResponse(url: old, mimeType: "text/html", expectedContentLength: bytes.count, textEncodingName: "utf-8"))
        task.didReceive(bytes)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url == old || action.request.url == local ? .allow : .cancel)
    }

    private func end(_ error: Error? = nil) {
        guard let callback = waiting else { return }
        waiting = nil
        if let error { callback.resume(throwing: error) } else { callback.resume() }
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { end() }
    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { end(error) }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { end(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end(Failure.invalid) }

    private func load(_ url: URL) async throws -> WKWebView {
        let configuration = WKWebViewConfiguration()
        if url == old { configuration.setURLSchemeHandler(self, forURLScheme: "tauri") }
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        try await withCheckedThrowingContinuation { continuation in
            self.waiting = continuation
            view.load(URLRequest(url: url))
        }
        guard view.url == url, let file = Bundle.main.url(forResource: "WorkspaceMove", withExtension: "js") else {
            throw Failure.invalid
        }
        _ = try await view.callAsyncJavaScript(try String(contentsOf: file, encoding: .utf8),
                                                arguments: [:], in: nil, contentWorld: world)
        return view
    }

    func run(progress: (Int) -> Void) async throws -> Outcome {
        let target = try await load(local)
        let state = try await target.callAsyncJavaScript("return basedMove.state()", arguments: [:], in: nil, contentWorld: world) as? String
        if state == "existing" { return .ready }
        let source: WKWebView
        let manifest: String
        do {
            source = try await load(old)
            guard let text = try await source.callAsyncJavaScript("return await basedMove.scan()", arguments: [:],
                                                                   in: nil, contentWorld: world) as? String else { throw Failure.invalid }
            manifest = text
        } catch {
            guard state == "new" else { throw error }
            let records = await WKWebsiteDataStore.default().dataRecords(ofTypes: [WKWebsiteDataTypeLocalStorage])
            return records.contains { $0.displayName.contains("localhost") } ? .unavailable : .ready
        }
        guard !manifest.isEmpty else {
            guard state == "new" else { throw Failure.invalid }
            return .ready
        }
        guard try await target.callAsyncJavaScript("return await basedMove.begin(text)", arguments: ["text": manifest],
                                                  in: nil, contentWorld: world) as? Bool == true else { return .ready }
        progress(0)
        while true {
            let chunk = try await source.callAsyncJavaScript("return await basedMove.read()", arguments: [:], in: nil, contentWorld: world)
            if chunk is NSNull { break }
            guard let data = chunk as? String else { throw Failure.invalid }
            let completed = try await target.callAsyncJavaScript("return await basedMove.write(data)", arguments: ["data": data],
                                                                 in: nil, contentWorld: world) as? Int
            progress(completed ?? 0)
        }
        guard try await target.callAsyncJavaScript("return basedMove.finish()", arguments: [:], in: nil, contentWorld: world) as? Bool == true else {
            throw Failure.invalid
        }
        return .copied
    }
}
