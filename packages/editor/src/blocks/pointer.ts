// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ziehen mit dem Zeiger: einem gedrückten Zeiger folgen, und darauf aufbauend eine Geste mit Schwelle, Escape und
// Mitrollen am Rand (Griffe, Breiten und Mehrfachauswahl der einfachen Tabelle).
import { scrollParent } from "./controller.js";

/**
 * Einem gedrückten Zeiger folgen, bis er loslässt. Bricht das System die Geste ab oder verliert das Fenster den Fokus,
 * kommt `end(undefined)`: Dann gilt nichts von dem, was unterwegs zu sehen war.
 */
export function followPointer(doc: Document, pointerId: number, move: (e: PointerEvent) => void, end: (e: PointerEvent | undefined) => void) {
  const mine = (fn: (e: PointerEvent) => void) => (e: PointerEvent) => { if (e.pointerId === pointerId) fn(e); };
  const onMove = mine(move), onUp = mine((e) => stop(e)), onCancel = mine(() => stop(undefined)), onBlur = () => stop(undefined);
  const stop = (e: PointerEvent | undefined) => {
    doc.removeEventListener("pointermove", onMove);
    doc.removeEventListener("pointerup", onUp);
    doc.removeEventListener("pointercancel", onCancel);
    doc.defaultView?.removeEventListener("blur", onBlur);
    end(e);
  };
  doc.addEventListener("pointermove", onMove);
  doc.addEventListener("pointerup", onUp);
  doc.addEventListener("pointercancel", onCancel);
  doc.defaultView?.addEventListener("blur", onBlur);
}

/** Rollt `el` mit, solange der Zeiger nah an seinem Rand steht. */
function edgeScroll(el: HTMLElement | null, at: { x: number; y: number }, axis: "x" | "y"): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect(), edge = 32;
  const [lo, hi, p] = axis === "x" ? [r.left, r.right, at.x] : [r.top, r.bottom, at.y];
  const by = p < lo + edge ? -Math.ceil((lo + edge - p) / 4) : p > hi - edge ? Math.ceil((p - (hi - edge)) / 4) : 0;
  const key = axis === "x" ? "scrollLeft" : "scrollTop", before = el[key];
  if (by) el[key] += Math.max(-24, Math.min(24, by));
  return el[key] !== before;
}

export interface DragGesture {
  /** Waagerecht rollender Bereich (die Tabelle); senkrecht rollt die Seite mit. */
  scroll?: HTMLElement | null | undefined;
  /** Ab hier ist es ein Ziehen und kein Klick mehr. */
  start?: () => void;
  move: (at: { x: number; y: number }) => void;
  /** `false`: abgebrochen (Escape, Fokusverlust), nichts gilt. */
  end: (done: boolean) => void;
  click?: () => void;
}

/** Eine Geste vom Drücken bis zum Loslassen: unter 4 px ist sie ein Klick. */
export function startDrag(e: { clientX: number; clientY: number; pointerId: number; currentTarget: EventTarget | null }, g: DragGesture): void {
  const el = e.currentTarget as HTMLElement, doc = el.ownerDocument, page = scrollParent(el);
  let at = { x: e.clientX, y: e.clientY }, on = false, over = false, frame = 0;
  const tick = () => {
    frame = 0;
    const x = edgeScroll(g.scroll ?? null, at, "x"), y = edgeScroll(page, at, "y");
    if (x || y) g.move(at);
    if ((x || y) && !over) frame = requestAnimationFrame(tick);
  };
  const finish = (done: boolean) => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    doc.removeEventListener("keydown", key, true);
    if (on) g.end(done);
    else if (done) g.click?.();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !on) return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  doc.addEventListener("keydown", key, true);
  followPointer(doc, e.pointerId, (ev) => {
    if (over) return;
    at = { x: ev.clientX, y: ev.clientY };
    if (!on) {
      if (Math.hypot(at.x - e.clientX, at.y - e.clientY) < 4) return;
      on = true;
      g.start?.();
    }
    g.move(at);
    if (!frame) frame = requestAnimationFrame(tick);
  }, (ev) => finish(ev !== undefined));
}
