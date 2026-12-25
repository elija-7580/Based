// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit
import WebKit

@main
final class BasedApp: UIResponder, UIApplicationDelegate {
    private let receiver = WatchReceiver()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        receiver.activate()
        return true
    }
}

final class BasedScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let controller = BasedViewController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = controller
        self.window = window
        window.makeKeyAndVisible()
        for context in options.urlContexts { controller.inbox.receive(context.url) }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        for context in contexts { controller.inbox.receive(context.url) }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        NativeInbox.active = controller.inbox
        controller.inbox.notify()
        Haptics.shared.prepare()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        if NativeInbox.active === controller.inbox { NativeInbox.active = nil }
    }
}

/// iOS puts its own grey bar (previous, next, done) above the keyboard of every web field. Based has one
/// bar of its own there, so the system bar is left out. WKWebView asks itself for the view, overriding it is enough.
final class BasedWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }

    /// Over a screen of SwiftUI the workspace is transparent and lets taps through, except where it shows something.
    var gives = false
    var islands: [CGRect] = []

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        givesWay(at: point) ? nil : super.hitTest(point, with: event)
    }

    /// VoiceOver asks on its own way. Without this it finds the empty workspace instead of the row below the finger.
    @available(iOS 18, *)
    override func accessibilityHitTest(_ point: CGPoint, event: UIEvent?) -> Any? {
        givesWay(at: point) ? nil : super.accessibilityHitTest(point, event: event)
    }

    private func givesWay(at point: CGPoint) -> Bool { gives && !islands.contains { $0.contains(point) } }
}

final class BasedViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    let inbox = NativeInbox()
    private let bars = NativeBars()
    private let host = BundleHost()
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var browser: BasedWebView!
    private let message = UILabel()
    private let retry = UIButton(type: .system)
    private let progress = UIActivityIndicatorView(style: .medium)
    private var opening: Task<Void, Never>?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.groundColor
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(inbox, contentWorld: .page, name: "basedCapture")
        config.userContentController.addScriptMessageHandler(bars, contentWorld: .page, name: "basedBars")
        // Known before the workspace loads: this shell draws Home, Inbox, Ask and Search itself (App/Screens).
        config.userContentController.addUserScript(WKUserScript(source: "window.basedShell = { screens: true };",
                                                                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.allowsInlineMediaPlayback = true
        config.websiteDataStore = .default()
        browser = BasedWebView(frame: .zero, configuration: config)
        inbox.webView = browser
        bars.webView = browser
        bars.host = self
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.scrollView.bounces = false
        browser.isOpaque = false
        browser.backgroundColor = .clear
        browser.scrollView.backgroundColor = .clear
        browser.underPageBackgroundColor = .clear
        browser.translatesAutoresizingMaskIntoConstraints = false
        message.numberOfLines = 0
        message.font = .preferredFont(forTextStyle: .body)
        message.textAlignment = .center
        retry.setTitle("Try again", for: .normal)
        retry.addTarget(self, action: #selector(start), for: .touchUpInside)
        // The first thing one sees of Based: a figure on its table, as in the first start.
        let figure = UIHostingConfiguration { FigureDesk(name: "run", tone: "sun", height: 132).frame(maxWidth: 300) }.margins(.all, 0).makeContentView()
        let status = UIStackView(arrangedSubviews: [figure, progress, message, retry])
        status.setCustomSpacing(24, after: figure)
        status.axis = .vertical
        status.spacing = 12
        status.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(status)
        view.addSubview(browser)
        NSLayoutConstraint.activate([
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 32),
            status.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -32),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            browser.topAnchor.constraint(equalTo: view.topAnchor), browser.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: view.leadingAnchor), browser.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        start()
    }

    @objc private func start() {
        browser.isHidden = true
        message.text = "Opening Based…"
        retry.isHidden = true
        progress.startAnimating()
        host.start(ready: { [weak self] in
            guard let self else { return }
            self.opening = Task { [weak self] in await self?.prepareWorkspace() }
        }, failed: { [weak self] in self?.failed() })
    }

    private func prepareWorkspace() async {
        do {
            let outcome = try await WorkspaceMove().run { [weak self] count in
                self?.message.text = "Bringing your workspace to Based…\n\(count) files checked"
            }
            guard !Task.isCancelled else { return }
            switch outcome {
            case .ready:
                openWorkspace()
            case .copied:
                let alert = UIAlertController(title: "Your workspace is ready",
                    message: "Your local pages and files were copied. Reconnect your server in Settings to resume sync.",
                    preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Open Based", style: .default) { [weak self] _ in self?.openWorkspace() })
                present(alert, animated: true)
            case .unavailable:
                let alert = UIAlertController(title: "Check your previous workspace",
                    message: "Based couldn’t read the previous app’s files. If your changes are synced, reconnect to your server. Otherwise, keep the app installed and back up the previous build before continuing.",
                    preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Open and reconnect", style: .default) { [weak self] _ in self?.openWorkspace() })
                alert.addAction(UIAlertAction(title: "Try again", style: .cancel) { [weak self] _ in self?.failed() })
                present(alert, animated: true)
            }
        } catch {
            guard !Task.isCancelled else { return }
            failed()
            message.text = "The transfer couldn’t finish. Your original workspace is unchanged. Check available storage and try again."
        }
    }

    private func openWorkspace() {
        inbox.enabled = true
        bars.enabled = true
        #if DEBUG
        // UI tests fill the workspace of their simulator with examples (ios/UITests). Never part of a release build.
        if let script = ProcessInfo.processInfo.environment["BASED_UI_TEST_SCRIPT"] {
            browser.configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        #endif
        browser.load(URLRequest(url: AppRoutes.origin))
    }

    private func failed() {
        opening?.cancel()
        inbox.enabled = false
        bars.enabled = false
        bars.remove()
        browser.stopLoading()
        host.stop()
        browser.isHidden = true
        progress.stopAnimating()
        message.text = "Based couldn’t load the local workspace. Your data is still on this device."
        retry.isHidden = false
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { bars.pageReset() }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        inbox.pageReset()
        progress.stopAnimating()
        browser.isHidden = false
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        inbox.pageReset()
        if inbox.enabled { webView.reload() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if inbox.enabled, action.shouldPerformDownload, action.sourceFrame.isMainFrame,
           url.absoluteString.hasPrefix("blob:" + AppRoutes.origin.absoluteString + "/") {
            decisionHandler(.download)
            return
        }
        if inbox.enabled && AppRoutes.isLocal(url) {
            if action.targetFrame == nil { decisionHandler(.cancel); webView.load(action.request) }
            else { decisionHandler(.allow) }
            return
        }
        decisionHandler(.cancel)
        // Only explicit user links leave the app. Never show a remote document in the bridge's frame.
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame else { return }
        if url.scheme == "based" { inbox.receive(url) }
        else if ["https", "http", "mailto", "tel"].contains(url.scheme ?? "") {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let trusted = inbox.enabled && frame.isMainFrame && origin.protocol == "http"
            && origin.host == AppRoutes.host && origin.port == Int(AppRoutes.port)
        decisionHandler(trusted ? .prompt : .deny)
    }
}

// WKWebView has no browser Downloads tray. Offer the system share sheet for files created
// by the bundled app (including Markdown and subtitle exports), then remove the temporary copy.
extension BasedViewController: WKDownloadDelegate {
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !name.isEmpty, !name.hasPrefix("."), name != "/" else { completionHandler(nil); return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            let destination = directory.appendingPathComponent(name)
            downloads[ObjectIdentifier(download)] = destination
            completionHandler(destination)
        } catch { completionHandler(nil) }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        sheet.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        let alert = UIAlertController(title: "Couldn’t export the file", message: "Check the available storage and try again.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
}
