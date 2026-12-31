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
            let receipt = try queue.receiveWatch(capture, file: file.fileURL)
            // This also works when the watch is no longer reachable. A lost reply leads to a safe replay.
            if session.activationState == .activated { session.transferUserInfo(receipt) }
            DispatchQueue.main.async { NotificationCenter.default.post(name: Self.received, object: nil) }
        } catch {
            NSLog("Based could not store a Watch delivery.")
            // Older watches release the file on transport success. Keep their notes here for the next import.
            do {
                guard let folder = CaptureQueue.watchFolder else { throw CaptureError.unavailable }
                try CaptureQueue.keep(watch: file.metadata ?? [:], file: file.fileURL, in: folder)
                DispatchQueue.main.async { NotificationCenter.default.post(name: Self.received, object: nil) }
            } catch {
                NSLog("Based could not keep a Watch delivery for later.")
            }
        }
    }
}

/// Expose the durable queue, one-time pairing URL and haptics, only to the bundled main frame.
/// Reply values go through WebKit's serializer. No untrusted strings are interpolated into scripts.
final class NativeInbox: NSObject, WKScriptMessageHandlerWithReply {
    @MainActor static weak var active: NativeInbox?
    private let worker = DispatchQueue(label: "based.delivery", qos: .userInitiated)
    private var link: String?
    private let recording = RecordingStatus()
    weak var webView: WKWebView?
    var enabled = false

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(notify), name: WatchReceiver.received, object: nil)
        // Called on the main thread by the Stop button of the Live Activity.
        StopRecordingIntent.stop = { [weak self] recording in await self?.stopRecording(recording) ?? false }
    }

    /// Stop on the Lock Screen. The web app stops, saves the note and reports "ended", which removes the activity.
    /// False: the recording of that button no longer runs. True: it stops, or the page gave no answer and it may still run.
    @MainActor private func stopRecording(_ id: String?) async -> Bool {
        guard enabled, let webView else { recording.end(); return false }
        // Without a name (run as a shortcut) it is the one that runs now.
        guard let id = id ?? recording.current, recording.current == id else { return false }
        // The page takes the event only for the recording it names.
        let taken: Bool? = await withCheckedContinuation { (done: CheckedContinuation<Bool?, Never>) in
            webView.callAsyncJavaScript("return !window.dispatchEvent(new CustomEvent('based:recording-stop', { cancelable: true, detail: id }))",
                                        arguments: ["id": id], in: nil, in: .page) { result in
                if case .success(let value) = result { done.resume(returning: value as? Bool ?? false) } else { done.resume(returning: nil) }
            }
        }
        guard let taken else { return true }
        // Nothing records under this name in the page, and only the page records.
        if !taken, recording.current == id { recording.end() }
        return taken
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
        if op == "feel" {
            // The workspace sends nothing while haptics are off, so a kind that arrives says they are on.
            if let kind = Haptics.Kind(rawValue: body["kind"] as? String ?? "") { Haptics.shared.enabled = true; Haptics.shared.play(kind) }
            reply(true, nil)
            return
        }
        if op == "recording" {
            recording.report(id: body["id"] as? String ?? "", state: body["state"] as? String ?? "", seconds: (body["seconds"] as? NSNumber)?.intValue ?? 0)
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
                    queue.sweep()
                    if let folder = CaptureQueue.watchFolder {
                        // A locked or damaged legacy folder must not block the shared inbox.
                        do {
                            try queue.restoreLegacyWatch(from: folder)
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
