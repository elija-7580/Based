// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { nativePort } from "./nativeInbox.js";
import { parsePairingLink } from "../desktop/localServer.js";

// Keep the one-time link out of the web URL, history, diagnostics and local storage. Swift holds the
// most recent link until this listener requests it. Only the settings UI can confirm the connection.
let pending: string | undefined;
let listener: ((link: string) => void) | undefined;
function deliver() {
  if (!listener || !pending) return;
  const link = pending;
  pending = undefined;
  listener(link);
}

export function subscribeNativePairing(onPair: (link: string) => void): () => void {
  const port = nativePort();
  listener = onPair;
  deliver();
  const receive = async () => {
    try {
      const link = await port?.postMessage({ op: "pair" });
      if (typeof link !== "string" || !parsePairingLink(link)?.token.startsWith("bdp_")) return;
      pending = link;
      deliver();
    } catch {
      // A subsequent foreground event can retry an interrupted WebKit request.
    }
  };
  window.addEventListener("based:pair", receive);
  window.addEventListener("pageshow", receive);
  void receive();
  return () => {
    if (listener === onPair) listener = undefined;
    window.removeEventListener("based:pair", receive);
    window.removeEventListener("pageshow", receive);
  };
}
