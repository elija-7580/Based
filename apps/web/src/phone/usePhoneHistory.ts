// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { drawEverything } from "@based/ui";
import { useLayoutEffect, useRef } from "react";
import type { History, Route } from "../shell/router.js";

// The browser only restores the document. Based scrolls inside a persistent panel and
// remounts its content, including virtual tables, when the history entry changes.
const surfaces = [".panel", ".home", ".lib", ".inbox", ".dbui-scroll", ".dbui-vlist"];
// Ein Abbild, das gerade wegfährt (pageSlide.ts), ist kein Ort zum Rollen.
const elements = (selector: string) => [...document.querySelectorAll<HTMLElement>(".shell[data-phone] .main " + selector)].filter((el) => !el.closest("[data-slide]"));

function position() {
  return surfaces.flatMap(selector => Array.from(elements(selector), (el, index) =>
    ({ selector, index, top: el.scrollTop, left: el.scrollLeft }))).filter(p => p.selector === ".panel" || p.top || p.left);
}

function restore(saved: ReturnType<typeof position>) {
  // The worker and Suspense can both deliver the page after the route has committed.
  // Stop as soon as it fits, on user input, or when leaving this entry.
  const deadline = performance.now() + 3000;
  let frame = 0;
  function stop() {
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
      const el = elements(selector)[index];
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
  return stop;
}

export function usePhoneHistory(history: History, route: Route) {
  // Identity, not URL: opening the same page again creates a fresh stop. Discarded
  // entries can be collected with their offsets. Never keep a detached editor alive.
  const saved = useRef(new WeakMap<Route, ReturnType<typeof position>>());
  useLayoutEffect(() => {
    const positions = saved.current;
    const offsets = positions.get(route);
    const stop = offsets && restore(offsets);
    // History notifies before React replaces the old page, including on popstate.
    const unsubscribe = history.subscribe(() => {
      if (history.route !== route) positions.set(route, position());
    });
    return () => { unsubscribe(); stop?.(); };
  }, [history, route]);
}
