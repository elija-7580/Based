// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import os
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass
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

    /// iOS takes a scene away that nobody has looked at for long, and makes a new one later. The old workspace has to let go
    /// of the files on this device by then.
    func sceneDidDisconnect(_ scene: UIScene) {
        controller.leave()
        window = nil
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
    /// For a tenth of a second it isn't clear whose a tap is. Then it stops here and reaches neither side.
    var settles = false
    var islands: [CGRect] = []

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        givesWay(at: point) ? (settles && bounds.contains(point) ? self : nil) : super.hitTest(point, with: event)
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
    private let status = UIStackView()
    /// The table of the first start, from the first frame until the first question stands on it.
    private var table: UIView?
    /// The figure above the status. While the table lies here, it has one of its own.
    private var figure: UIView?
    private var opening: Task<Void, Never>?
    /// Counts the pages that began to load. The table is only taken away for the one it was meant for.
    private var loads = 0
    /// When the page process ended lately. iOS ends one that needs too much memory. Without a limit it would reload for ever.
    private var deaths: [Date] = []
    /// One more try after a load that found nobody there, before the hand is asked.
    private var tried = false

    /// Tables are light in the dark too.
    override var preferredStatusBarStyle: UIStatusBarStyle { table != nil || bars.isStarting ? .darkContent : .default }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.groundColor
        // Asked before the web view exists: it makes the folder that tells a new device from a known one.
        let tone = UIDevice.current.userInterfaceIdiom == .phone ? StartMemory.launchTone : nil
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(inbox, contentWorld: .page, name: "basedCapture")
        config.userContentController.addScriptMessageHandler(bars, contentWorld: .page, name: "basedBars")
        tell(config.userContentController)
        config.allowsInlineMediaPlayback = true
        // "Play" is a button of SwiftUI: the web view never sees the tap that asked for the sound.
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()
        browser = BasedWebView(frame: .zero, configuration: config)
        inbox.webView = browser
        bars.webView = browser
        bars.host = self
        bars.changed = { [weak self] in self?.settle() }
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
        for part in [figure, progress, message, retry] as [UIView] { status.addArrangedSubview(part) }
        status.setCustomSpacing(24, after: figure)
        status.axis = .vertical
        status.spacing = 12
        status.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(browser)
        if let tone { lay(tone) }
        view.addSubview(status)
        // On the table the figure is there already, and its paper is light.
        figure.isHidden = tone != nil
        self.figure = figure
        status.overrideUserInterfaceStyle = tone == nil ? .unspecified : .light
        NSLayoutConstraint.activate([
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 32),
            status.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -32),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            browser.topAnchor.constraint(equalTo: view.topAnchor), browser.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: view.leadingAnchor), browser.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(wake), name: UIApplication.willEnterForegroundNotification, object: nil)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (shell: BasedViewController, _: UITraitCollection) in shell.grow() }
        start()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        grow()
    }

    /// A wide iPad shows the workspace itself, and a web page knows nothing of the text size of the system. So it grows as a
    /// whole, as far as its layout for wide windows lasts: below that the screens for a phone would come up
    /// (phone/usePhoneLayout.ts). Those are drawn here and follow the text size by themselves.
    /// Not `pageZoom`: on an iPad it makes the page wider than the screen and leaves the letters as small as they were.
    private func grow() {
        let width = view.bounds.width, room = min(width / 660, view.bounds.height / 530)
        let most = UIDevice.current.userInterfaceIdiom == .pad ? max(room, 1) : 1
        let zoom = (min(Self.growth(traitCollection.preferredContentSizeCategory), most) * 20).rounded(.down) / 20
        let points = zoom > 1 ? Int((width / zoom).rounded(.up)) : nil
        guard points != window?.points || points != nil && width != window?.width else { return }
        window = points.map { (points: $0, width: width) }
        let control = browser.configuration.userContentController
        // Once for the next page that loads, and once for the one that is there.
        control.removeAllUserScripts()
        tell(control)
        browser.evaluateJavaScript(viewport)
    }
    /// How many of its own points the page is wide, and on how many of the screen. Nil as long as they are the same.
    private var window: (points: Int, width: CGFloat)?

    /// What the workspace has to know before it loads.
    private func tell(_ control: WKUserContentController) {
        // This shell draws Home, Inbox, Ask and Search itself (App/Screens).
        control.addUserScript(WKUserScript(source: "window.basedShell = { screens: true };", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if window != nil { control.addUserScript(WKUserScript(source: viewport, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
    }

    /// Sets the width of the page, as soon as it says one itself (index.html). The largest scale only holds until iOS has
    /// taken it on; after that two fingers may enlarge the page again.
    private var viewport: String {
        let scale = window.map { String(format: "%.4f", $0.width / CGFloat($0.points)) } ?? "1", width = window.map { String($0.points) } ?? "device-width"
        return """
        (() => {
          const next = "width=\(width), initial-scale=\(scale), minimum-scale=\(scale), viewport-fit=cover", held = next + ", maximum-scale=\(scale)";
          const set = () => {
            const tag = document.querySelector("meta[name=viewport]");
            if (!tag) return false;
            tag.content = held;
            setTimeout(() => { if (tag.content === held) tag.content = next; }, 500);
            return true;
          };
          if (set()) return;
          const watch = new MutationObserver(() => { if (set()) watch.disconnect(); });
          watch.observe(document, { childList: true, subtree: true });
        })();
        """
    }

    /// About as much as the body text of iOS grows, and never smaller than the design.
    private static func growth(_ size: UIContentSizeCategory) -> CGFloat {
        switch size {
        case .extraLarge: 1.1
        case .extraExtraLarge: 1.2
        case .extraExtraExtraLarge: 1.35
        case .accessibilityMedium: 1.5
        case .accessibilityLarge: 1.7
        case .accessibilityExtraLarge, .accessibilityExtraExtraLarge, .accessibilityExtraExtraExtraLarge: 1.9
        default: 1
        }
    }

    /// While the app slept, iOS may have closed the door the workspace loads its parts through.
    @objc private func wake() { host.whenOpen { _ in } }

    /// The first question comes up on the table that lies here since the first frame, with the figure at its place.
    private func lay(_ tone: String) {
        let made = UIHostingController(rootView: StartLaunch(tone: tone, figure: StartMemory.tone == nil ? "run" : nil))
        addChild(made)
        made.view.backgroundColor = Palette.desks[tone]
        made.overrideUserInterfaceStyle = .light
        made.view.frame = view.bounds
        made.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        made.view.isUserInteractionEnabled = false
        view.addSubview(made.view)
        made.didMove(toParent: self)
        table = made.view
    }

    /// The table goes when something else has covered it: the first step, a place with its bars, or the workspace itself.
    private func settle() {
        defer { setNeedsStatusBarAppearanceUpdate() }
        guard let table else { return }
        if bars.isStarting { clear(in: 0.25) }
        else if bars.isPlaced { clear() } else {
            // Bars without a place yet: the tour is still being read, and its table lies here.
            view.bringSubviewToFront(table)
            view.bringSubviewToFront(status)
        }
    }

    private func clear(in time: TimeInterval) {
        let load = loads
        DispatchQueue.main.asyncAfter(deadline: .now() + time) { [weak self] in if self?.loads == load { self?.clear() } }
    }

    private func clear() {
        guard let gone = table else { return }
        table = nil
        for child in children where child.view === gone {
            child.willMove(toParent: nil)
            gone.removeFromSuperview()
            child.removeFromParent()
        }
        status.overrideUserInterfaceStyle = .unspecified
        figure?.isHidden = false
        status.isHidden = !browser.isHidden
        setNeedsStatusBarAppearanceUpdate()
    }

    /// For good. The web view holds those who hear its messages, and the bars hold the web view: one of the two has to let go.
    func leave() {
        guard isViewLoaded else { return }
        // A start still under way would open the workspace once more.
        opening?.cancel()
        inbox.enabled = false
        bars.remove()
        bars.enabled = false
        browser.configuration.userContentController.removeAllScriptMessageHandlers()
        browser.stopLoading()
        host.stop()
    }

    @objc private func start() {
        browser.isHidden = true
        message.text = "Opening Based…"
        retry.isHidden = true
        progress.startAnimating()
        // A start is short. Only one that takes longer says so.
        status.isHidden = false
        status.alpha = 0
        UIView.animate(withDuration: 0.25, delay: 1.2, options: .allowUserInteraction) { [weak self] in self?.status.alpha = 1 }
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
            // On the window, so that taps in sheets are seen as well. It is there once the first screen stands.
            DispatchQueue.main.async { [view] in (view?.window ?? view)?.addGestureRecognizer(TouchWitness(first: 400)) }
            StandstillWitness.start()
            FocusWitness.start()
            ClipboardWitness.start()
        }
        #endif
        browser.load(URLRequest(url: AppRoutes.origin))
    }

    private func failed() {
        opening?.cancel()
        loads += 1
        inbox.enabled = false
        bars.enabled = false
        bars.remove()
        bars.pageReset()
        browser.stopLoading()
        host.stop()
        browser.isHidden = true
        progress.stopAnimating()
        message.text = "Based couldn’t load the local workspace. Your data is still on this device."
        retry.isHidden = false
        status.layer.removeAllAnimations()
        status.alpha = 1
        status.isHidden = false
        view.bringSubviewToFront(status)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        loads += 1
        bars.pageReset()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        tried = false
        inbox.pageReset()
        progress.stopAnimating()
        browser.isHidden = false
        status.isHidden = true
        // Whatever comes, comes soon. On a device where the workspace draws its start itself nothing would ever say so.
        clear(in: 2)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        lost(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        lost(error)
    }

    private func lost(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        guard inbox.enabled, !tried else { failed(); return }
        tried = true
        let mine = loads
        // After a long sleep iOS says a moment later that the socket is gone. Then the host opens it again.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let self, self.inbox.enabled, self.loads == mine else { return }
            self.load()
        }
    }

    /// The page once more, where it was.
    private func load() {
        host.whenOpen { [weak self] opened in
            guard let self, self.inbox.enabled else { return }
            guard opened else { self.failed(); return }
            if let place = self.browser.url, AppRoutes.isLocal(place) { self.browser.reload() } else { self.browser.load(URLRequest(url: AppRoutes.origin)) }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        inbox.pageReset()
        guard inbox.enabled else { return }
        deaths = deaths.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        guard deaths.count < 4 else {
            deaths = []
            failed()
            message.text = "This page kept closing, so Based stopped opening it. Your data is still on this device."
            return
        }
        load()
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
        // iOS itself asks for the microphone, with the name of the app. WebKit would ask once more, for “127.0.0.1”.
        let answer: WKPermissionDecision = !trusted ? .deny : type == .microphone ? .grant : .prompt
        settled { decisionHandler(answer) }
    }

    /// Runs once no sheet is on its way out: “Record a voice note” closes its sheet, and a question on top of a closing sheet never appears.
    private func settled(_ tries: Int = 20, _ run: @escaping () -> Void) {
        var top: UIViewController? = view.window?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        guard tries > 0, top?.presentedViewController != nil else { run(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            guard let self else { run(); return }
            self.settled(tries - 1, run)
        }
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
        guard !name.isEmpty, !name.hasPrefix("."), name != "/" else { completionHandler(nil); lost(); return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            let destination = directory.appendingPathComponent(name)
            downloads[ObjectIdentifier(download)] = destination
            completionHandler(destination)
        } catch { completionHandler(nil); lost() }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        Task { [weak self] in
            guard let top = await self?.free(300) else { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()); return }
            Self.share(url, over: top)
        }
    }

    /// Who can show something now. A sheet of SwiftUI may be open, and only the topmost one can show another. While one is
    /// still closing iOS refuses the next without a word, so this waits a moment for it.
    /// A finished file waits longer: it is there only once.
    private func free(_ tries: Int = 30) async -> UIViewController? {
        for _ in 0..<tries {
            var top: UIViewController = self
            while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
            if top.presentedViewController == nil, !top.isBeingPresented, top.viewIfLoaded?.window != nil { return top }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return nil
    }

    private static func share(_ url: URL, over top: UIViewController) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = top.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        sheet.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        top.present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        lost()
    }

    private func lost() {
        let alert = UIAlertController(title: "Couldn’t export the file", message: "Check the available storage and try again.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        Task { [weak self] in await self?.free()?.present(alert, animated: true) }
    }
}

#if DEBUG
/// Says what the first touches of a UI test landed on. On a new device the very first tap got lost now and then, and a tap
/// that no button felt leaves nothing else behind (testCalendar, 27.12.2026). A drag that moved nothing (testStart) says here
/// how many moves the app got. It never recognizes anything itself.
private final class TouchWitness: UIGestureRecognizer {
    private static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "touch")
    private var left: Int
    private var moves = 0
    /// What was shown above everything else when the finger came down.
    private weak var shown: UIViewController?

    init(first touches: Int) {
        left = touches
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { moves = 0; shown = top; tell("began", touches) }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { moves += 1 }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { tell("ended", touches); left -= 1; state = .failed }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { tell("cancelled", touches); why(touches); left -= 1; state = .failed }

    private var top: UIViewController? {
        var at = (view as? UIWindow ?? view?.window)?.rootViewController
        while let next = at?.presentedViewController { at = next }
        return at
    }

    /// A tap that iOS takes away says why: the app was no longer in front, something was shown, or a gesture won. If nothing
    /// in the app did it, the finger of the test itself went missing, and the test hears of it (`tap` in BasedUITests).
    private func why(_ touches: Set<UITouch>) {
        guard left > 0, let touch = touches.first else { return }
        let app = UIApplication.shared.applicationState, now = top
        let others = (touch.gestureRecognizers ?? []).filter { $0 !== self }
        let gestures = others.map { "\(type(of: $0)):\($0.state.rawValue)" }.joined(separator: " ")
        Self.log.fault("Cancelled in app state \(app.rawValue), shows \(now.map { String(describing: type(of: $0)) } ?? "nothing", privacy: .public) as before \(now === self.shown), window \(touch.window != nil), gestures \(gestures, privacy: .public)")
        // The gate of iOS for its own gestures at the edges ends with every touch, and glass gives way under every finger.
        let always = ["_UISystemGestureGate", "_UIFlexInteraction"]
        let won = others.contains { one in [.began, .changed, .ended].contains(one.state) && !always.contains { String(describing: type(of: one)).hasPrefix($0) } }
        guard moves == 0, app == .active, now === shown, !won, touch.view?.window != nil else { return }
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("com.friedrich-ulrich.based.next.finger-lost" as CFString), nil, nil, true)
    }

    private func tell(_ what: String, _ touches: Set<UITouch>) {
        guard left > 0, let touch = touches.first else { return }
        let at = touch.location(in: nil), on = touch.view.map { "\(type(of: $0)) \($0.accessibilityIdentifier ?? "")" } ?? "nothing"
        Self.log.fault("Touch \(what, privacy: .public) at \(Int(at.x)),\(Int(at.y)) after \(self.moves) moves on \(on, privacy: .public)")
    }
}

/// Says when the app stood still for more than two seconds, and when it stepped back for something of iOS. A test that waits
/// too long then shows whether the app or the machine was slow.
@MainActor
private enum StandstillWitness {
    nonisolated private static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "still")
    private static var watches: [NSObjectProtocol] = []

    static func start() {
        guard watches.isEmpty else { return }
        for name in [UIApplication.willResignActiveNotification, UIApplication.didBecomeActiveNotification] {
            watches.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
                log.fault("\(note.name.rawValue, privacy: .public)")
            })
        }
        Thread.detachNewThread {
            while true {
                Thread.sleep(forTimeInterval: 1)
                let asked = Date.now, answered = DispatchSemaphore(value: 0)
                DispatchQueue.main.async { answered.signal() }
                answered.wait()
                let still = -asked.timeIntervalSinceNow
                if still > 2 { log.fault("The app stood still for \(still, format: .fixed(precision: 1)) s") }
            }
        }
    }
}

/// Says which field began or stopped being written in, and who in the app ended it. A test that finds the keyboard gone
/// (testTable, testPasteInTitle, 2.1.2027) otherwise can't tell whether iOS, the workspace or the finger took it.
@MainActor
private enum FocusWitness {
    nonisolated private static let log = Logger(subsystem: "com.friedrich-ulrich.based.next", category: "focus")
    private static var watches: [NSObjectProtocol] = []

    static func start() {
        guard watches.isEmpty else { return }
        for (name, what) in [(UITextView.textDidBeginEditingNotification, "began"), (UITextView.textDidEndEditingNotification, "ended")] {
            // Without a queue the block runs inside the call that ended it, and the stack still shows who that was.
            watches.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { note in
                let field = (note.object as? UIView)?.accessibilityIdentifier ?? "a field"
                log.fault("Writing \(what, privacy: .public) in \(field, privacy: .public)")
                guard what == "ended" else { return }
                // Past about a thousand characters the log cuts a line off.
                let calls = Thread.callStackSymbols.dropFirst(2).prefix(32).map { String($0.split(separator: " ", maxSplits: 3).last ?? "").prefix(90) }
                for at in stride(from: 0, to: calls.count, by: 8) {
                    log.fault("  by \(calls[at..<min(at + 8, calls.count)].joined(separator: " < "), privacy: .public)")
                }
            })
        }
    }
}

/// Tells the test that the app knows of a new clipboard. iOS brings it from one app to the other a moment later. ⌘V in that
/// moment finds the clipboard of before, whose words can no longer be loaded, and nothing is pasted (2.1.2027). A person who
/// copies elsewhere and comes back is never that fast. Only the count is read, never what was copied.
@MainActor
private enum ClipboardWitness {
    private static var timer: Timer?

    static func start() {
        guard timer == nil else { return }
        var known = UIPasteboard.general.changeCount
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
            MainActor.assumeIsolated {
                let count = UIPasteboard.general.changeCount
                guard count != known else { return }
                known = count
                CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("com.friedrich-ulrich.based.next.clipboard" as CFString), nil, nil, true)
            }
        }
    }
}
#endif
