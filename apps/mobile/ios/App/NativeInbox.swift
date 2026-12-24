// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import WebKit
import WatchConnectivity

final class WatchReceiver: NSObject, WCSessionDelegate {
    static let received = Notification.Name("BasedWatchDelivery")

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {}
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }

    // Live requests only. A locked or suspended iPhone never queues a decision for later.
    func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                 replyHandler reply: @escaping ([String: Any]) -> Void) {
        guard message["kind"] as? String == "inbox.v1", let action = message["action"] as? String,
              ["list", "allow", "decline"].contains(action) else { reply([:]); return }
        let ticket = message["ticket"] as? String ?? ""
        DispatchQueue.main.async {
            guard let inbox = NativeInbox.active, inbox.enabled, let view = inbox.webView,
                  view.window?.windowScene?.activationState == .foregroundActive,
                  let url = view.url, AppRoutes.isLocal(url) else { reply([:]); return }
            view.callAsyncJavaScript("return await window.basedWatchInbox(action, ticket)",
                                     arguments: ["action": action, "ticket": ticket], in: nil, in: .page) { result in
                guard case .success(let value) = result, let payload = value as? String,
                      payload.utf8.count <= 48 * 1024 else { reply([:]); return }
                reply(["payload": payload])
            }
        }
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // WatchConnectivity deletes the temporary URL as soon as this method returns.
        guard let capture = Capture(watch: file.metadata ?? [:]) else { return }
        do {
            let queue = try CaptureQueue.shared()
            let batch = try CaptureQueue.Batch(in: queue)
            try batch.append(capture, data: Data(contentsOf: file.fileURL, options: .mappedIfSafe))
            try batch.commit()
            DispatchQueue.main.async { NotificationCenter.default.post(name: Self.received, object: nil) }
        } catch {
            NSLog("Based could not store a Watch delivery.")
        }
    }
}

/// Expose the durable queue, one-time pairing URL and selection feedback, only to the bundled main frame.
/// Reply values go through WebKit's serializer. No untrusted strings are interpolated into scripts.
final class NativeInbox: NSObject, WKScriptMessageHandlerWithReply {
    @MainActor static weak var active: NativeInbox?
    private let worker = DispatchQueue(label: "based.delivery", qos: .userInitiated)
    private var link: String?
    private var lastSelection: TimeInterval = 0
    private let recording = RecordingStatus()
    weak var webView: WKWebView?
    var enabled = false

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(notify), name: WatchReceiver.received, object: nil)
        // Called on the main thread by the Stop button of the Live Activity.
        StopRecordingIntent.stop = { [weak self] in self?.stopRecording() ?? false }
    }

    /// Stop on the Lock Screen. The web app stops, saves the note and reports "ended", which removes the activity.
    private func stopRecording() -> Bool {
        guard enabled, recording.running, let webView else { recording.end(); return false }
        webView.evaluateJavaScript("window.dispatchEvent(new Event('based:recording-stop'))")
        return true
    }

    /// The page was loaded again or its process ended: no recording can be running in it.
    func pageReset() { recording.end() }

    @objc func notify() {
        guard enabled else { return }
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('based:capture-inbox'))")
    }

    func receive(_ url: URL) {
        guard let valid = AppRoutes.pairingLink(url) else { return }
        link = valid
        if enabled { webView?.evaluateJavaScript("window.dispatchEvent(new Event('based:pair'))") }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard enabled, message.webView === webView, message.frameInfo.isMainFrame, origin.protocol == "http",
              origin.host == AppRoutes.host, origin.port == Int(AppRoutes.port),
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            reply(nil, "Invalid request.")
            return
        }
        if op == "selection" {
            let now = ProcessInfo.processInfo.systemUptime
            if now - lastSelection >= 0.08, UIApplication.shared.applicationState == .active {
                lastSelection = now
                UISelectionFeedbackGenerator().selectionChanged()
            }
            reply(true, nil)
            return
        }
        if op == "recording" {
            recording.report(state: body["state"] as? String ?? "", seconds: (body["seconds"] as? NSNumber)?.intValue ?? 0)
            reply(true, nil)
            return
        }
        if op == "pair" {
            let pending = link
            link = nil
            reply(pending ?? "", nil)
            return
        }
        let id = (body["id"] as? String).flatMap(UUID.init(uuidString:))
        worker.async {
            do {
                let queue = try CaptureQueue.shared()
                let result: Any
                switch op {
                case "pending":
                    if let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
                        // A locked or damaged legacy folder must not block the shared inbox.
                        do {
                            try queue.restoreLegacyWatch(from: directory.appendingPathComponent("watch-inbox", isDirectory: true))
                        } catch {
                            NSLog("Based will retry importing older Watch notes.")
                        }
                    }
                    result = try JSONSerialization.jsonObject(with: JSONEncoder().encode(queue.pending()))
                case "read" where id != nil: result = try queue.read(id!).base64EncodedString()
                case "done" where id != nil:
                    try queue.done(id!)
                    result = true
                default: throw CaptureError.unsupported
                }
                DispatchQueue.main.async { reply(result, nil) }
            } catch {
                DispatchQueue.main.async { reply(nil, "Inbox unavailable.") }
            }
        }
    }
}
