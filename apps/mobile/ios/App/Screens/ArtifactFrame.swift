// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import WebKit

/// Where the page of an artifact lies, in points of the workspace (apps/web/src/mobile/ArtifactFrame.tsx).
struct FrameModel: Decodable, Equatable {
    let id: String; let shown: Bool
    let x: Double; let y: Double; let width: Double; let height: Double
    /// Colours and type, once they changed under the running page. Loading it anew would lose what it holds.
    let look: String?
    var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

/// Runs the page of an artifact above the place the workspace keeps free for it. Foreign code never runs in the web view of
/// Based, which has the bridge to this app. Here it stands alone, as in ThingPage: its own document forbids it the network
/// (htmlPreviewDoc in packages/editor), nothing is stored, and it can't lead anywhere else.
@MainActor
final class ArtifactFrame: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let store: ScreenStore
    private var page: WKWebView?
    private var id: String?
    private var look: String?
    /// Reports the workspace has not taken yet. A page that never stops talking is not listened to for a while.
    private var waiting = 0
    /// The last state of its app that found no room. It goes as soon as there is some, or it would never be kept.
    private var state: String?
    private static let most = 20
    /// The state of an app is at most 64 KiB of JSON (artifactStorage.ts), packed once more it may double.
    private static let longest = 200_000
    private static let name = "basedFrame"

    /// The page speaks to its parent, which here is itself. This listens in a world of its own: the page can neither see nor
    /// call it. Of what it hears only the reports and the state of the app go on, as text.
    private static let ears = """
    window.addEventListener("message", (e) => {
      const said = e.data;
      if (!said || typeof said !== "object" || !("basedPreview" in said || "ticket" in said)) return;
      let text; try { text = JSON.stringify(said); } catch { return; }
      if (text && text.length <= \(longest)) webkit.messageHandlers.\(name).postMessage(text);
    });
    """

    init(store: ScreenStore) { self.store = store }

    /// `covered`: the workspace shows a sheet or a question above its page.
    func update(in browser: UIView?, covered: Bool) {
        guard let model = store.frame, let browser else { remove(); return }
        if model.id != id { begin(model.id) }
        guard let page else { return }
        if page.superview !== browser { browser.addSubview(page) }
        if page.frame != model.rect { page.frame = model.rect }
        if let next = model.look, next != look {
            look = next
            page.callAsyncJavaScript("postMessage({ basedLook: look }, '*')", arguments: ["look": next], in: nil, in: .page)
        }
        // Not hidden: iOS would stop its clock, and it could never say that it draws by now.
        let open = model.shown && !covered
        page.alpha = open ? 1 : 0
        page.isUserInteractionEnabled = open
        page.accessibilityElementsHidden = !open
        if !open { page.endEditing(true) }
    }

    private func begin(_ next: String) {
        remove()
        id = next
        let setup = WKWebViewConfiguration()
        setup.websiteDataStore = .nonPersistent()
        setup.allowsInlineMediaPlayback = true
        setup.userContentController.addUserScript(WKUserScript(source: Self.ears, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        setup.userContentController.add(Ear(self), contentWorld: .defaultClient, name: Self.name)
        let made = WKWebView(frame: .zero, configuration: setup)
        made.isOpaque = false
        made.backgroundColor = .clear
        made.scrollView.backgroundColor = .clear
        made.scrollView.contentInsetAdjustmentBehavior = .never
        made.scrollView.scrollsToTop = false
        made.layer.cornerRadius = 12
        made.clipsToBounds = true
        made.alpha = 0
        made.navigationDelegate = self
        made.accessibilityIdentifier = "artifact-page"
        page = made
        store.call(ScreenStore.Part.frame.rawValue, "document", [next]) { [weak self, weak made] value in
            // Without a document another page has come by now, and it tells itself.
            guard let self, let made, self.page === made else { return }
            // Nothing came: the workspace says so in its place, and the next time it asks for this page it is fetched anew.
            guard let html = value as? String else { self.tell("stopped", from: made); self.id = nil; return }
            made.loadHTMLString(html, baseURL: nil)
        }
    }

    private func remove() {
        id = nil
        look = nil
        waiting = 0
        state = nil
        guard let page else { return }
        self.page = nil
        page.navigationDelegate = nil
        page.configuration.userContentController.removeAllScriptMessageHandlers()
        page.stopLoading()
        page.removeFromSuperview()
    }

    private func tell(_ what: String, from view: WKWebView) {
        guard view === page, let id else { return }
        store.call(ScreenStore.Part.frame.rawValue, what, [id], nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === page, message.frameInfo.isMainFrame, let text = message.body as? String,
              text.utf16.count <= Self.longest else { return }
        hear(text)
    }

    private func hear(_ text: String) {
        guard let id else { return }
        guard waiting < Self.most else {
            if text.hasPrefix("{\"ticket\"") { state = text }
            return
        }
        waiting += 1
        store.call(ScreenStore.Part.frame.rawValue, "said", [id, text]) { [weak self] _ in
            guard let self, self.id == id else { return }
            self.waiting = max(0, self.waiting - 1)
            if let last = self.state { self.state = nil; self.hear(last) }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { tell("ready", from: webView) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // What was refused below arrives here too: 102 in WebKit's own domain.
        let code = (error as NSError).code
        if code != NSURLErrorCancelled, code != 102 { tell("stopped", from: webView) }
    }
    /// Not again by itself: what used up the memory once would do it a second time.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { tell("stopped", from: webView) }

    /// Only our own document loads. It may jump within itself, everything else it tries is refused, links as well: code can
    /// press them too, and an address can carry away what somebody typed here.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.scheme?.lowercased() == "about" ? .allow : .cancel)
    }

    /// WebKit holds on to whoever listens. This one lets go.
    private final class Ear: NSObject, WKScriptMessageHandler {
        private weak var frame: ArtifactFrame?
        init(_ frame: ArtifactFrame) { self.frame = frame }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            frame?.userContentController(controller, didReceive: message)
        }
    }
}
