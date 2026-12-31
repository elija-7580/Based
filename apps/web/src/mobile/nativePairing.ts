// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { nativePort } from "./nativeInbox.js";
import { parsePairingLink } from "../shell/pairing.js";
// The existing browser E2E hook is available at boot without importing the desktop server.
import "../desktop/localServerTestHook.js";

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

let asking = false, again = false;
/** One question at a time: of two answers on their way the older link could arrive last and win. */
async function receive() {
  again = true;
  if (asking) return;
  asking = true;
  try {
    while (again) {
      again = false;
      try {
        const link = await nativePort()?.postMessage({ op: "pair" });
        if (typeof link !== "string" || !parsePairingLink(link)?.token.startsWith("bdp_")) continue;
        pending = link;
        deliver();
      } catch {
        // A subsequent foreground event can retry an interrupted WebKit request.
      }
    }
  } finally { asking = false; }
}

export function subscribeNativePairing(onPair: (link: string) => void): () => void {
  listener = onPair;
  deliver();
  window.addEventListener("based:pair", receive);
  window.addEventListener("pageshow", receive);
  void receive();
  return () => {
    // Hört inzwischen ein anderer zu, gehören ihm auch die beiden Ereignisse.
    if (listener !== onPair) return;
    listener = undefined;
    window.removeEventListener("based:pair", receive);
    window.removeEventListener("pageshow", receive);
  };
}
