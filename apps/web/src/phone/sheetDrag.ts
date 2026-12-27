// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Blätter der iPhone-App folgen dem Finger: nach unten ziehen schließt sie, eine Zeile, die den ganzen Schirm füllt,
// geht wie eine Seite nach rechts weg. Geschlossen wird über den Knopf „Close“ des Blatts, damit ungesicherte
// Eingaben dieselbe Rückfrage bekommen wie sonst. Aussehen und Hereinfahren: phone/native.css.
import { MOTION, reducedMotion } from "../shell/motion.js";

const closer = (sheet: Element) => sheet.querySelector<HTMLButtonElement>("button[aria-label=Close]");
const sideways = (sheet: Element) => !!sheet.querySelector(".row-peek-body");
/** Ab hier gilt der Zug als gewollt: ein Viertel des Blatts oder ein kurzer Schwung. */
export const letsGo = (distance: number, size: number, speed: number) => distance > size / 4 && speed > -0.1 || distance > 24 && speed > 0.5;

export function installSheetDrag(doc: Document = document): () => void {
  let drag: { sheet: HTMLDialogElement; side: boolean; x: number; y: number; id: number; on: boolean; far: number; last: { far: number; time: number }; speed: number } | undefined;
  const leaving = new WeakSet<Element>();
  /** Das Blatt, dessen „Close“ gerade von hier gedrückt wird. */
  let ours: Element | undefined;
  const place = (sheet: HTMLElement, side: boolean, far: number) => { sheet.style.translate = side ? `${far}px 0` : `0 ${far}px`; };

  function glide(sheet: HTMLElement, side: boolean, from: number, to: number) {
    const at = (n: number) => side ? `${n}px 0` : `0 ${n}px`;
    const move = sheet.animate([{ translate: at(from) }, { translate: at(to) }],
      { duration: reducedMotion() ? 0 : Math.max(MOTION.fast, MOTION.page * Math.min(1, Math.abs(to - from) / (side ? innerWidth : sheet.offsetHeight))), easing: MOTION.easePage, fill: "both" });
    return move.finished.then(() => { if (to) place(sheet, side, to); else sheet.style.translate = ""; move.cancel(); }, () => undefined);
  }
  async function dismiss(sheet: HTMLDialogElement, side: boolean, from: number) {
    const far = side ? innerWidth : innerHeight - sheet.getBoundingClientRect().top + from;
    leaving.add(sheet);
    const meant = closer(sheet);
    await glide(sheet, side, from, far);
    ours = sheet;
    // Steht inzwischen ein anderer Knopf da, war der nicht gemeint: Das Blatt kommt zurück.
    try { if (meant && meant === closer(sheet)) meant.click(); } finally { ours = undefined; }
    // Bleibt es offen, wartet eine Rückfrage: Das Blatt kommt zurück.
    setTimeout(() => { leaving.delete(sheet); if (sheet.isConnected && sheet.open) void glide(sheet, side, far, 0); else sheet.style.translate = ""; }, 200);
  }

  function begin(e: TouchEvent) {
    // Ein zweiter Finger beendet den Zug: Das Blatt geht zurück, statt verschoben stehen zu bleiben.
    cancel();
    const p = e.touches[0], hit = e.target;
    if (!p || e.touches.length !== 1 || !(hit instanceof Element)) return;
    const sheet = hit.closest<HTMLDialogElement>("dialog[open]");
    if (!sheet || leaving.has(sheet) || !closer(sheet)) return;
    const side = sideways(sheet);
    if (side ? p.clientX > 20 : hit.closest("input, textarea, select, [contenteditable=true], [role=slider], [draggable=true]")) return;
    if (!side) for (let n: Element | null = hit; n; n = n === sheet ? null : n.parentElement) if (n.scrollTop > 0) return;
    drag = { sheet, side, x: p.clientX, y: p.clientY, id: p.identifier, on: false, far: 0, last: { far: 0, time: e.timeStamp }, speed: 0 };
  }
  function move(e: TouchEvent) {
    const d = drag, p = e.touches[0];
    if (!d) return;
    if (!p || p.identifier !== d.id || e.touches.length !== 1) return cancel();
    const x = p.clientX - d.x, y = p.clientY - d.y, along = d.side ? x : y, across = Math.abs(d.side ? y : x);
    if (!d.on) {
      if (Math.max(Math.abs(along), across) < 7) return;
      if (along < 2 * across || !e.cancelable) { drag = undefined; return; }
      d.on = true;
    }
    if (e.cancelable) e.preventDefault();
    d.far = Math.max(0, along);
    if (e.timeStamp > d.last.time) d.speed = (d.far - d.last.far) / (e.timeStamp - d.last.time);
    d.last = { far: d.far, time: e.timeStamp };
    place(d.sheet, d.side, d.far);
  }
  function end(e: TouchEvent) {
    const d = drag;
    drag = undefined;
    if (!d?.on) return;
    if (e.cancelable) e.preventDefault();
    const speed = e.timeStamp - d.last.time > 80 ? 0 : d.speed;
    if (letsGo(d.far, d.side ? innerWidth : d.sheet.offsetHeight, speed)) void dismiss(d.sheet, d.side, d.far);
    else void glide(d.sheet, d.side, d.far, 0);
  }
  function cancel() { const d = drag; drag = undefined; if (d?.on) void glide(d.sheet, d.side, d.far, 0); }
  // Auch der Knopf „Close“ lässt das Blatt dorthin fahren, woher es kam.
  function close(e: MouseEvent) {
    const button = e.target instanceof Element ? e.target.closest("button[aria-label=Close]") : null;
    // Ein zweiter Tipp, während das Blatt schon geht, schlösse es ein zweites Mal und überginge eine Rückfrage.
    const goes = button?.closest("dialog[open]");
    if (goes && goes === ours) return;
    if (goes && leaving.has(goes) && button === closer(goes)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    const sheet = button?.closest<HTMLDialogElement>("dialog[open]:is([data-testid=phone-ask-sheet], [data-testid=phone-note], :has(.row-peek-body))");
    if (!sheet || button !== closer(sheet) || reducedMotion()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void dismiss(sheet, sideways(sheet), 0);
  }
  doc.addEventListener("touchstart", begin, { capture: true, passive: true });
  doc.addEventListener("touchmove", move, { capture: true, passive: false });
  doc.addEventListener("touchend", end, { capture: true, passive: false });
  doc.addEventListener("touchcancel", cancel, true);
  doc.addEventListener("click", close, true);
  return () => {
    cancel();
    doc.removeEventListener("touchstart", begin, true);
    doc.removeEventListener("touchmove", move, true);
    doc.removeEventListener("touchend", end, true);
    doc.removeEventListener("touchcancel", cancel, true);
    doc.removeEventListener("click", close, true);
  };
}
