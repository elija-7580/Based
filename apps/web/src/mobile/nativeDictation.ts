// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef } from "react";
import type { TranscriptionServer } from "../meeting/servers.js";
import { readyServer, recordDictation } from "../components/serverDictation.js";

/** One request at a time for this native field. Only a display name and the transcript cross the Swift bridge. */
export function nativeDictation() {
  let current: { id: string; probe: AbortController; server?: TranscriptionServer;
    recording?: ReturnType<typeof recordDictation>; resolve?: (result: { text?: string; error?: string }) => void } | undefined;
  function cancel() {
    const old = current;
    current = undefined;
    old?.probe.abort();
    old?.recording?.abort();
    old?.resolve?.({});
  }
  async function dictate(action: string, id: string) {
    if (!id) return;
    if (action === "prepare") {
      cancel();
      if (typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof MediaRecorder === "undefined"
        || typeof OfflineAudioContext === "undefined" || document.hidden) return;
      const probe = new AbortController();
      current = { id, probe };
      const server = await readyServer(probe.signal).catch(() => undefined);
      if (probe.signal.aborted || current?.probe !== probe) return;
      if (!server) { cancel(); return; }
      current.server = server;
      return server.local ? "this device" : new URL(server.url).host;
    }
    const turn = current;
    if (!turn || turn.id !== id) return;
    if (action === "cancel") return cancel();
    if (action === "finish") { turn.recording?.stop(); return; }
    const server = turn.server;
    if (action !== "start" || !server || turn.resolve || document.hidden) return;
    return new Promise<{ text?: string; error?: string }>(resolve => {
      turn.resolve = resolve;
      const finish = (text: string, error?: string) => {
        if (current !== turn) return;
        current = undefined;
        resolve(error ? { error } : { text });
      };
      try {
        turn.recording = recordDictation(server, "auto", { preview() {}, finish });
      } catch { finish("", "Unable to start dictation."); }
    });
  }
  return { dictate, cancel };
}

export function useNativeDictation(scope: string, enabled: boolean) {
  const ref = useRef<ReturnType<typeof nativeDictation> | undefined>(undefined);
  useLayoutEffect(() => {
    if (!enabled) return;
    const session = ref.current = nativeDictation();
    const hide = () => { if (document.hidden) session.cancel(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", session.cancel);
    return () => {
      ref.current = undefined;
      session.cancel();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", session.cancel);
    };
  }, [scope, enabled]);
  return (action: string, id: string) => ref.current?.dictate(action, id);
}
