// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import WebKit

/// The page an HTML block makes. It may run, but it stands alone: its own document forbids it the network
/// (htmlPreviewDoc in packages/editor), nothing of the workspace is in this web view, and it can't lead anywhere else.
final class ThingPage: UIViewController, WKNavigationDelegate {
    private let html: String
    private let follow: (URL) -> Void

    init(html: String, name: String, follow: @escaping (URL) -> Void) {
        self.html = html
        self.follow = follow
        super.init(nibName: nil, bundle: nil)
        title = name
    }
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.paperColor
        // The same way out as from a picture or a file (PageThings).
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        let setup = WKWebViewConfiguration()
        setup.websiteDataStore = .nonPersistent()
        let page = WKWebView(frame: view.bounds, configuration: setup)
        page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        page.isOpaque = false
        page.backgroundColor = .clear
        page.navigationDelegate = self
        page.accessibilityIdentifier = "thing-page"
        view.addSubview(page)
        page.loadHTMLString(html, baseURL: nil)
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
