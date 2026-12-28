// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Zwischen Berühren und Klick trägt `:root` `data-finger`: So lange zeigt `:hover` nichts Neues, sonst hielte iOS den Tipp
 * für ein Überfahren (apps/web/scripts/tap-first.ts). Mit dem Klick fällt es weg, und die Knöpfe der Zeile stehen da.
 */
export function installFinger(doc: Document = document): () => void {
  const root = doc.documentElement;
  const off = () => root.removeAttribute("data-finger");
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch") { off(); return; }
    if (root.hasAttribute("data-finger")) return;
    root.setAttribute("data-finger", "");
    // Der Finger liegt auf einem Knopf, den das Überfahren zeigt: Der bleibt, sonst ginge der Tipp ins Leere.
    if (e.target instanceof Element && doc.elementFromPoint(e.clientX, e.clientY) !== e.target) off();
  };
  const over = (e: PointerEvent) => { if (e.pointerType !== "touch") off(); };
  doc.addEventListener("pointerdown", down, true);
  doc.addEventListener("pointerover", over, { capture: true, passive: true });
  doc.addEventListener("click", off, true);
  return () => {
    off();
    doc.removeEventListener("pointerdown", down, true);
    doc.removeEventListener("pointerover", over, true);
    doc.removeEventListener("click", off, true);
  };
}
