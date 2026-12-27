// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import WebKit

/// The page an HTML block makes. It may run, but it stands alone: its own document forbids it the network
/// (htmlPreviewDoc in packages/editor), nothing of the workspace is in this web view, and it can't lead anywhere else.
final class ThingPage: UIViewController, WKNavigationDelegate {
    private let html: String
    private let follow: (URL) -> Void
    private let page: WKWebView
    /// It has stood here once. What fails afterwards is not the page itself.
    private var stands = false

    init(html: String, name: String, follow: @escaping (URL) -> Void) {
        self.html = html
        self.follow = follow
        let setup = WKWebViewConfiguration()
        setup.websiteDataStore = .nonPersistent()
        page = WKWebView(frame: .zero, configuration: setup)
        super.init(nibName: nil, bundle: nil)
        title = name
    }
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.paperColor
        // The same way out as from a picture or a file (PageThings).
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        page.frame = view.bounds
        page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        page.isOpaque = false
        page.backgroundColor = .clear
        page.navigationDelegate = self
        page.accessibilityIdentifier = "thing-page"
        view.addSubview(page)
        load()
    }

    /// The page was made in the colours of that moment. Loaded anew it would lose what was done in it, so it keeps its light.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard let window = navigationController, window.overrideUserInterfaceStyle == .unspecified else { return }
        window.overrideUserInterfaceStyle = traitCollection.userInterfaceStyle
    }

    private func load() {
        contentUnavailableConfiguration = nil
        page.isHidden = false
        stands = false
        page.loadHTMLString(html, baseURL: nil)
    }

    /// Not again by itself: what used up the memory once would do it a second time.
    private func fail() {
        page.isHidden = true
        var note = UIContentUnavailableConfiguration.empty()
        note.text = "This page stopped working."
        note.textProperties.font = .preferredFont(forTextStyle: .body)
        note.textProperties.color = Palette.quietColor
        var again = UIButton.Configuration.filled()
        again.title = "Try again"
        again.cornerStyle = .capsule
        again.buttonSize = .large
        again.baseBackgroundColor = Palette.raisedColor
        again.baseForegroundColor = .label
        note.button = again
        note.buttonProperties.primaryAction = UIAction { [weak self] _ in self?.load() }
        contentUnavailableConfiguration = note
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { stands = true }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }

    private func failed(_ error: Error) {
        // A link that was refused below arrives here too: 102 in WebKit's own domain.
        let code = (error as NSError).code
        if !stands, code != NSURLErrorCancelled, code != 102 { fail() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.navigationType == .linkActivated, let url, url.scheme?.lowercased() != "about" {
            decisionHandler(.cancel)
            // Only outward: a link of Based in foreign code does nothing.
            if ["https", "http"].contains(url.scheme?.lowercased() ?? "") { follow(url) }
            return
        }
        decisionHandler(url?.scheme?.lowercased() == "about" ? .allow : .cancel)
    }
}
