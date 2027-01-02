// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { drawEverything } from "@based/ui";
import { useLayoutEffect } from "react";
import type { Route } from "./router.js";

// The browser only restores the document. Based scrolls inside a persistent panel and
// remounts its content, including virtual tables, when the history entry changes.
const SURFACES = [".panel", ".home", ".home-list", ".home-side", ".lib", ".inbox", ".dbui-scroll", ".dbui-vlist", ".dbui-board-scroll"];

interface Place { selector: string; index: number; top: number; left: number }
/** Die Flächen zu einem Selektor, am Telefon die des ganzen Schirms, am Desktop die einer Hälfte. */
type Find = (selector: string) => readonly HTMLElement[];

// Identity, not URL: opening the same page again creates a fresh stop. Discarded
// entries can be collected with their offsets. Never keep a detached editor alive.
const places = new WeakMap<Route, readonly Place[]>();

const read = (find: Find): Place[] =>
  SURFACES.flatMap((selector) => find(selector).map((el, index) => ({ selector, index, top: el.scrollTop, left: el.scrollLeft })))
    .filter((p) => p.selector === ".panel" || p.top || p.left);

const RESTORE_LIMIT_MS = 3000;

/** Stellt die Rollstellen wieder her. `waiting`, solange die Seite dafür noch zu kurz ist. */
function restore(find: Find, saved: readonly Place[]): { stop(): void; waiting(): boolean } {
  // The worker and Suspense can both deliver the page after the route has committed.
  // Stop as soon as it fits, on user input, or when leaving this entry.
  const deadline = performance.now() + RESTORE_LIMIT_MS;
  let frame = 0, waiting = true;
  function stop() {
    waiting = false;
    cancelAnimationFrame(frame);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("wheel", stop, true);
  }
  function later() {
    // Eine lange Seite zeichnet zuerst nur ihren Anfang. Die gemerkte Stelle kann weiter unten liegen.
    drawEverything();
    apply();
  }
  function apply() {
    let ready = true;
    for (const { selector, index, top, left } of saved) {
      const el = find(selector)[index];
      if (!el) { ready = false; continue; }
      el.scrollTop = top;
      el.scrollLeft = left;
      if (Math.abs(el.scrollTop - top) >= 1 || Math.abs(el.scrollLeft - left) >= 1) ready = false;
    }
    if (ready || performance.now() > deadline) stop();
    else frame = requestAnimationFrame(later);
  }
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  window.addEventListener("wheel", stop, { capture: true, passive: true });
  apply();
  return { stop, waiting: () => waiting };
}

/** Merkt sich je Verlaufseintrag, wie weit gerollt war, und stellt es beim Zurückkommen wieder her. `find` bleibt gleich. */
export function useScrollPlaces(subscribe: (fn: () => void) => () => unknown, route: Route, find: Find): void {
  useLayoutEffect(() => {
    const saved = places.get(route);
    places.delete(route);
    const restoring = saved && restore(find, saved);
    // History notifies before React replaces the old page, including on popstate.
    const unsubscribe = subscribe(() => {
      // Wer weitergeht, bevor die Seite wieder lang genug ist, behält die alte Stelle (siehe unten).
      if (!restoring?.waiting()) places.set(route, read(find));
    });
    return () => {
      unsubscribe();
      if (saved && restoring?.waiting()) places.set(route, saved);
      restoring?.stop();
    };
  }, [subscribe, route, find]);
}
