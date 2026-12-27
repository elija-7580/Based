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
    /// What stands here is older than what was asked for.
    @State private var stale = false
    @State private var asked = 0
    @Environment(\.seat) private var seat

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MailFrame(html: html, paper: paper, height: $height, failed: $failed, follow: follow)
                .frame(height: max(height, 88))
                .opacity(height > 0 ? 1 : 0)
                .overlay {
                    if height == 0 {
                        if failed { trouble("This message can’t be shown.") } else { ProgressView() }
                    }
                }
                .background(paper ? Color.white : Color.clear)
            if stale, height > 0 { trouble("This message could not be updated.").padding(.horizontal, 16) }
        }
        .onAppear { load() }
        .onChange(of: rev) { load() }
    }

    private func trouble(_ words: String) -> some View {
        HStack(spacing: 12) {
            Text(words).foregroundStyle(Palette.quiet)
            Button("Try again") { Haptics.shared.play(.light); again() }.fontWeight(.semibold).buttonStyle(.borderless).tint(.primary).frame(minWidth: 44, minHeight: 44)
        }
        .font(.subheadline)
    }

    private func again() {
        // The same document again is no news for the frame.
        if height == 0 { html = nil }
        failed = false
        load()
    }

    private func load() {
        asked += 1
        let now = asked
        store.call(part.rawValue, "document", [message], seat: seat) { value in
            guard now == asked else { return }
            if let text = value as? String { html = text; failed = false; stale = false } else if html == nil { failed = true } else { stale = true }
        }
    }
}

private struct MailFrame: UIViewRepresentable {
    let html: String?
    let paper: Bool
    @Binding var height: CGFloat
    /// It has arrived, but nothing in it can be measured.
    @Binding var failed: Bool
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
        // Where it may scroll after all (`measure`), it goes one way at a time and gives the rest to the conversation.
        view.scrollView.isDirectionalLockEnabled = true
        view.scrollView.bounces = false
        view.scrollView.scrollsToTop = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        context.coordinator.watch(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.follow = follow
        context.coordinator.tell = { height = $0; failed = false }
        context.coordinator.fail = { failed = true }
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
        var fail: () -> Void = {}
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

        func end() { seen = nil; tell = { _ in }; fail = {}; follow = { _ in } }

        func show(_ next: String?, in view: WKWebView) {
            guard let next else { html = nil; return }
            guard next != html else { return }
            html = next
            last.steps = 0
            view.loadHTMLString(next, baseURL: nil)
        }

        /// Many mails are laid out for a wide window. What does not fit is made smaller as a whole, as in Mail, as long as it
        /// can still be read. Asked again only for a new width or when more has arrived.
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
                guard let self, let view else { return }
                guard case .success(let value) = result, let number = value as? Double, number > 0 else {
                    // Everything has arrived and still nothing stands there: nobody else will say so.
                    if settled, self.last.height == 0 { self.fail() }
                    return
                }
                let next = min(CGFloat(number).rounded(.up), Self.most), width = view.bounds.width
                // What is still too wide or too long would be cut off, so there it scrolls in itself.
                view.scrollView.isScrollEnabled = CGFloat(number) > Self.most || view.scrollView.contentSize.width > width + 1
                // Heights in vh hang on the height of this view, and every answer makes the mail taller again. After a few
                // steps that only grow it stays; a new width counts anew.
                if settled || width != self.last.width || next < self.last.height { self.last.steps = 0 }
                self.last.width = width
                guard next != self.last.height else { return }
                if self.last.height > 0, next > self.last.height { self.last.steps += 1 }
                // What still grows after that stays within reach: there the mail scrolls in itself.
                guard self.last.steps <= Self.steps else { view.scrollView.isScrollEnabled = true; return }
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
