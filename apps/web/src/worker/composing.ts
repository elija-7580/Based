// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schreibt gerade eine Eingabemethode (Japanisch, Chinesisch, Tottasten)? Bis sie fertig ist, steht ihr Text nur im Feld.
// Bekäme der Block darunter in dieser Zeit einen anderen Stand, landete er mitten im fremden Text.
const AGAIN_MS = 50;
let target: Node | undefined;

if (typeof document !== "undefined") {
  document.addEventListener("compositionstart", (e) => { target = e.target as Node; }, true);
  const over = () => { target = undefined; };
  document.addEventListener("compositionend", over, true);
  // Nicht jede Eingabemethode meldet ihr Ende: Ohne Fokus oder im Hintergrund schreibt sie auch nicht weiter.
  document.addEventListener("focusout", (e) => { if (e.target === target) over(); }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) over(); });
  window.addEventListener("pagehide", over);
}

/** Ein Feld, das mitten in der Eingabe verschwindet, meldet gar nichts mehr. */
const composing = (): boolean => target?.isConnected === true;

/** `false`: Niemand schreibt so. Sonst läuft `then`, sobald die Eingabe fertig und im Store ist. */
export function afterComposing(then: () => void): boolean {
  if (!composing()) return false;
  const wait = () => { if (composing()) setTimeout(wait, AGAIN_MS); else then(); };
  setTimeout(wait, AGAIN_MS);
  return true;
}
