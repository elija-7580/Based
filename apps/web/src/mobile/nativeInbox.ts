// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Feel } from "@based/ui/native";
import { editorClient } from "../editorSlot.js";

/** WKScriptMessageHandlerWithReply in the bundled iOS application. No dependency on Tauri or a server. */
export interface NativeCapture {
  id: string;
  at: number;
  source: "watch" | "share";
  file: File;
  duration?: number;
}

interface Transfer extends Omit<NativeCapture, "file"> { mime: string; name: string }
type Request = { op: "pending" | "pair" } | { op: "feel"; kind: Feel } | { op: "read" | "done"; id: string }
  | { op: "recording"; id: string; state: "live" | "paused" | "ended"; seconds: number };
export type CapturePort = { postMessage(request: Request): Promise<unknown> };

export function nativePort(): CapturePort | undefined {
  return (window as Window & { webkit?: { messageHandlers?: { basedCapture?: CapturePort } } }).webkit?.messageHandlers?.basedCapture;
}

function isTransfer(value: unknown): value is Transfer {
  const item = value as Partial<Transfer> | null;
  return !!item && typeof item.id === "string" && /^[a-z0-9-]{1,64}$/i.test(item.id)
    && (item.source === "watch" || item.source === "share") && typeof item.name === "string" && !!item.name
    && typeof item.at === "number" && Number.isFinite(item.at) && typeof item.mime === "string"
    && (item.duration === undefined || (Number.isFinite(item.duration) && item.duration >= 0));
}

/** Large files cross the bridge as one text. Without an answer by then, the shell will not give one. */
const ANSWER_MS = 60_000;

/** Storage can disappear while WebKit reads the next file or waits for the worker's receipt. */
function storage() {
  const status = editorClient()?.getState().status;
  if (!status?.persistent || status.state === "readonly" || status.storageGone) return "none";
  return status.storageWarnings?.some(w => w.includes("assets:")) ? "text" : "all";
}

/** save must be idempotent by id. A suspended app may restart between committing the capture and acknowledging it. */
export function startNativeInbox(save: (capture: NativeCapture) => Promise<void>, port = nativePort()): () => void {
  if (!port) return () => {};
  let stopped = false, again = false, running = false;
  /** Got no answer: these wait behind everything else. */
  const silent = new Set<string>();
  const ask = (request: Request) => new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => { if ("id" in request) silent.add(request.id); reject(new Error("no answer")); }, ANSWER_MS);
    port!.postMessage(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
  async function drain() {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try {
      const pending = await ask({ op: "pending" });
      if (!Array.isArray(pending)) return;
      const seen = new Set<string>();
      for (const item of pending.filter(isTransfer).sort((a, b) => Number(silent.has(a.id)) - Number(silent.has(b.id)) || a.at - b.at)) {
        const mode = storage();
        if (stopped || mode === "none") return;
        if (seen.has(item.id) || (mode === "text" && item.mime !== "text/plain")) continue;
        seen.add(item.id);
        try {
          const raw = await ask({ op: "read", id: item.id });
          if (stopped || typeof raw !== "string" || !raw) continue;
          const binary = atob(raw);
          const data = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
          // saveCapture inlines only nonempty, short plain text. Other entries require an asset.
          const inline = item.mime === "text/plain" && data.length < 128 * 1024 && !!new TextDecoder().decode(data).trim();
          const canSave = () => {
            const current = storage();
            return !stopped && (current === "all" || (current === "text" && inline));
          };
          if (!canSave()) continue;
          const { name, mime, ...capture } = item;
          await save({ ...capture, file: new File([data], name, { type: mime, lastModified: item.at }) });
          if (canSave()) await ask({ op: "done", id: item.id });
        } catch {
          // Leave this file in the protected app group and continue with the other deliveries.
        }
      }
    } catch {
      // The WebKit process may be suspended in the background. Retry when the app is visible again.
    } finally {
      running = false;
      if (again) { again = false; void drain(); }
    }
  }
  const visible = () => { if (document.visibilityState === "visible") void drain(); };
  let mode = storage();
  const unsubscribe = editorClient()?.subscribe(() => {
    const before = mode;
    mode = storage();
    if (mode !== before && mode !== "none") void drain();
  });
  window.addEventListener("based:capture-inbox", drain);
  window.addEventListener("pageshow", drain);
  document.addEventListener("visibilitychange", visible);
  void drain();
  return () => {
    stopped = true;
    unsubscribe?.();
    window.removeEventListener("based:capture-inbox", drain);
    window.removeEventListener("pageshow", drain);
    document.removeEventListener("visibilitychange", visible);
  };
}
