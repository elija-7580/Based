// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import WebKit

/// A mail with its own look. It is as tall as it is long and scrolls with the conversation, never in itself. Nothing in
/// it runs or loads but what the workspace put into the document (mailDocument in apps/web/src/mail/body.ts).
struct MailWeb: View {
    let store: ScreenStore
    /// Who has the document: the conversation, or a sheet that shows a signature.
    var part = ScreenStore.Part.thread
    let message: String
    /// Changes with the document.
    let rev: String
    /// The mail brings its own colours, so it stands on white in the dark too.
    let paper: Bool
    let follow: (URL) -> Void
    @State private var html: String?
    @State private var height: CGFloat = 0
    @State private var failed = false
    @State private var asked = 0
    @Environment(\.seat) private var seat

    var body: some View {
        MailFrame(html: html, paper: paper, height: $height, follow: follow)
            .frame(height: max(height, 88))
            .opacity(height > 0 ? 1 : 0)
            .overlay {
                if failed { Text("This message can’t be shown.").font(.subheadline).foregroundStyle(Palette.quiet) } else if height == 0 { ProgressView() }
            }
            .background(paper ? Color.white : Color.clear)
            .onAppear { load() }
            .onChange(of: rev) { load() }
    }

    private func load() {
        asked += 1
        let now = asked
        store.call(part.rawValue, "document", [message], seat: seat) { value in
            guard now == asked else { return }
            if let text = value as? String { html = text; failed = false } else if html == nil { failed = true }
        }
    }
}

private struct MailFrame: UIViewRepresentable {
    let html: String?
    let paper: Bool
    @Binding var height: CGFloat
    let follow: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let setup = WKWebViewConfiguration()
        setup.defaultWebpagePreferences.allowsContentJavaScript = false
        setup.websiteDataStore = .nonPersistent()
        setup.dataDetectorTypes = [.link, .phoneNumber]
        let view = WKWebView(frame: .zero, configuration: setup)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false
        view.scrollView.scrollsToTop = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        context.coordinator.watch(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.follow = follow
        context.coordinator.tell = { height = $0 }
        view.overrideUserInterfaceStyle = paper ? .light : .unspecified
        context.coordinator.show(html, in: view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.end()
        view.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var follow: (URL) -> Void = { _ in }
        var tell: (CGFloat) -> Void = { _ in }
        private var html: String?
        private var seen: NSKeyValueObservation?
        private var last: (height: CGFloat, width: CGFloat, steps: Int) = (0, 0, 0)
        private static let most: CGFloat = 60_000
        private static let steps = 6

        func watch(_ view: WKWebView) {
            seen = view.scrollView.observe(\.contentSize) { [weak self, weak view] _, _ in
                // The size also changes while iOS lays out. Asking a moment later is enough.
                DispatchQueue.main.async { if let view { self?.measure(view) } }
            }
        }

        func end() { seen = nil; tell = { _ in }; follow = { _ in } }

        func show(_ next: String?, in view: WKWebView) {
            guard let next, next != html else { return }
            html = next
            last.steps = 0
            view.loadHTMLString(next, baseURL: nil)
        }

        /// Many mails are laid out for a wide window. What does not fit is made smaller as a whole, as in Mail: nothing
        /// scrolls sideways here, so the rest would be cut off. Asked again only for a new width or when more has arrived.
        private static let look = """
        (() => {
          const b = document.body, r = document.documentElement; if (!b) return 0;
          // A mail as high as its window would only ever measure the window.
          for (const e of [r, b]) { e.style.setProperty("height", "auto", "important"); e.style.setProperty("min-height", "0", "important"); }
          const w = r.clientWidth;
          if (b.dataset.fit !== String(w)) { b.dataset.fit = String(w); b.style.zoom = ""; }
          const now = Number(b.style.zoom) || 1, full = r.scrollWidth;
          if (w > 0 && full > w + 1 && now > 0.35) b.style.zoom = String(Math.max(0.35, Math.floor(now * w / full * 1000) / 1000));
          return Math.max(r.offsetHeight, b.style.zoom ? 0 : b.scrollHeight);
        })()
        """

        private func measure(_ view: WKWebView, settled: Bool = false) {
            // A world of its own: what the mail brings along stays switched off.
            view.evaluateJavaScript(Self.look, in: nil, in: .defaultClient) { [weak self, weak view] result in
                guard let self, let view, case .success(let value) = result, let number = value as? Double, number > 0 else { return }
                let next = min(CGFloat(number).rounded(.up), Self.most), width = view.bounds.width
                // Heights in vh hang on the height of this view, and every answer makes the mail taller again. After a few
                // steps that only grow it stays; a new width counts anew.
                if settled || width != self.last.width || next < self.last.height { self.last.steps = 0 }
                self.last.width = width
                guard next != self.last.height else { return }
                if self.last.height > 0, next > self.last.height { self.last.steps += 1 }
                guard self.last.steps <= Self.steps else { return }
                self.last.height = next
                self.tell(next)
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { measure(webView, settled: true) }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            let again = html
            html = nil
            show(again, in: webView)
        }

        /// Only our own document loads. A link leaves the mail, everything else it tries is refused.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let url = action.request.url
            if action.navigationType == .linkActivated {
                decisionHandler(.cancel)
                if let url { follow(url) }
                return
            }
            decisionHandler(action.targetFrame?.isMainFrame == true && url?.absoluteString == "about:blank" ? .allow : .cancel)
        }

        /// Held, a link says where it leads. iOS would load the page for a preview, and the sender would know.
        func webView(_ webView: WKWebView, contextMenuConfigurationForElement element: WKContextMenuElementInfo, completionHandler: @escaping (UIContextMenuConfiguration?) -> Void) {
            guard let url = element.linkURL else { completionHandler(nil); return }
            completionHandler(UIContextMenuConfiguration(identifier: nil, previewProvider: { nil }) { [weak self] _ in
                UIMenu(title: url.absoluteString, children: [
                    UIAction(title: "Open", image: Sign.image("arrow.up.forward")) { _ in self?.follow(url) },
                    UIAction(title: "Copy link", image: Sign.image("doc.on.doc")) { _ in UIPasteboard.general.string = url.absoluteString; Haptics.shared.play(.success) }
                ])
            })
        }
    }
}
