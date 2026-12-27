// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import WebKit

/// Prints a page the workspace has laid out (apps/web/src/mail/print.ts). Scripts stay off, and what may load the document says itself.
@MainActor
final class PrintSheet: NSObject, WKNavigationDelegate {
    static let shared = PrintSheet()
    /// The page has to live until iOS has drawn it on paper.
    private var page: WKWebView?
    private var title = ""
    private var ended: ((Bool) -> Void)?
    /// The window of iOS stands and still reads our page. It shares one formatter, so nothing else may print meanwhile.
    private var stands = false
    private var laid = false

    /// `ended` says whether the window of iOS stands.
    func print(_ html: String, title: String, ended: @escaping (Bool) -> Void) {
        guard UIPrintInteractionController.isPrintingAvailable, !stands else { ended(false); return }
        finish(false)
        let setup = WKWebViewConfiguration()
        setup.defaultWebpagePreferences.allowsContentJavaScript = false
        setup.websiteDataStore = .nonPersistent()
        // As wide as A4, or the layout for a phone would stand on the paper.
        let made = WKWebView(frame: CGRect(x: 0, y: 0, width: 595, height: 842), configuration: setup)
        made.navigationDelegate = self
        page = made
        laid = false
        self.title = title
        self.ended = ended
        made.loadHTMLString(html, baseURL: nil)
        // A picture whose server is silent must not hold up the words.
        Task { [weak self, weak made] in
            try? await Task.sleep(for: .seconds(15))
            guard let self, let made else { return }
            if self.laid { self.show(made) } else { self.drop(made) }
        }
    }

    /// Nothing will come of this page any more.
    private func drop(_ made: WKWebView) {
        guard made === page, ended != nil else { return }
        page = nil
        finish(false)
    }

    private func finish(_ stands: Bool) {
        let tell = ended
        ended = nil
        tell?(stands)
    }

    private func show(_ made: WKWebView) {
        guard made === page, ended != nil else { return }
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = title
        let paper = made.viewPrintFormatter()
        paper.perPageContentInsets = UIEdgeInsets(top: 42, left: 42, bottom: 42, right: 42)
        let sheet = UIPrintInteractionController.shared
        sheet.printInfo = info
        sheet.printFormatter = paper
        stands = sheet.present(animated: true) { [weak self] _, _, _ in Task { @MainActor in self?.done(made) } }
        let shown = stands
        if !shown { done(made) }
        finish(shown)
    }

    private func done(_ made: WKWebView) {
        guard made === page else { return }
        stands = false
        page = nil
        UIPrintInteractionController.shared.printFormatter = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { show(webView) }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { if webView === page { laid = true } }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { drop(webView) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { drop(webView) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { drop(webView) }

    /// Only our own document loads.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.navigationType == .other ? .allow : .cancel)
    }
}
