// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { FEEL, feelOf, type Feel } from "@based/ui/native";
import { phoneHaptics } from "../phone/phonePrefs.js";
import { nativePort, type CapturePort } from "./nativeInbox.js";

const STRENGTH: readonly Feel[] = ["selection", "soft", "light", "medium", "success", "warning", "error"];

/**
 * Übersetzt Tipps und `feel(…)` in die Haptik des iPhones. Ein Tipp, der etwas Stärkeres auslöst (abhaken, senden),
 * ergibt ein Gefühl und nicht zwei: Was im selben Augenblick zusammenkommt, wird zum stärksten davon.
 */
export function installFeel(port: CapturePort | undefined = nativePort(), doc: Document = document): () => void {
  if (!port) return () => undefined;
  let next: Feel | undefined;
  const play = (kind: Feel) => {
    // Erst nach dem Tipp gefragt: Wer die Haptik gerade einschaltet, spürt es, wer sie ausschaltet, nicht mehr.
    if (!next) setTimeout(() => { const kind = next!; next = undefined; if (phoneHaptics.get() !== "off") void port.postMessage({ op: "feel", kind }).catch(() => undefined); }, 0);
    if (!next || STRENGTH.indexOf(kind) > STRENGTH.indexOf(next)) next = kind;
  };
  const told = (e: Event) => play((e as CustomEvent<Feel>).detail);
  // Nur Finger: Was die Leiste von iOS drückt (`click()`), spürt man schon dort.
  const tapped = (e: Event) => { const kind = e.isTrusted && e.target instanceof Element ? feelOf(e.target) : undefined; if (kind) play(kind); };
  window.addEventListener(FEEL, told);
  doc.addEventListener("click", tapped, true);
  return () => { window.removeEventListener(FEEL, told); doc.removeEventListener("click", tapped, true); };
}
