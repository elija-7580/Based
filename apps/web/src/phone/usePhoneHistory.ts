// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef } from "react";
import type { History, Route } from "../shell/router.js";

// The browser only restores the document. Based scrolls inside a persistent panel and
// remounts its content, including virtual tables, when the history entry changes.
const surfaces = [".panel", ".home", ".lib", ".inbox", ".dbui-scroll", ".dbui-vlist"];
const elements = (selector: string) => document.querySelectorAll<HTMLElement>(".shell[data-phone] .main " + selector);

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
    else frame = requestAnimationFrame(apply);
  }
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  window.addEventListener("wheel", stop, { capture: true, passive: true });
  apply();
  return stop;
}

function edgeBack(history: History) {
  let start: Touch | undefined;
  let horizontal = false;
  function reset() {
    start = undefined;
    horizontal = false;
    document.removeEventListener("touchmove", move, true);
  }
  function begin(e: TouchEvent) {
    reset();
    const point = e.touches[0];
    const target = e.target;
    if (!history.canBack || e.touches.length !== 1 || !point || point.clientX > 20 ||
        !(target instanceof Element) || !target.closest(".shell[data-phone] .panel") ||
        target.closest("input, textarea, select, [contenteditable], [role=slider], [role=separator], [role=dialog], [role=menu], [role=alertdialog]") ||
        document.querySelector('dialog[open], [aria-modal="true"], .sidebar.peek, :popover-open') ||
        (window.visualViewport?.scale ?? 1) !== 1) return;
    // A sideways swipe within a scrolled table first reveals the hidden columns.
    for (let n: Element | null = target; n && !n.matches(".panel"); n = n.parentElement) {
      if (n.scrollLeft > 0) return;
    }
    start = point;
    document.addEventListener("touchmove", move, { capture: true, passive: false });
  }
  function move(e: TouchEvent) {
    const point = e.touches[0];
    if (!start || !point || e.touches.length !== 1 || !e.cancelable) return reset();
    const dx = point.clientX - start.clientX, dy = Math.abs(point.clientY - start.clientY);
    if (!horizontal && Math.max(Math.abs(dx), dy) < 6) return;
    if (dx < 2 * dy || dx <= 0) return reset();
    horizontal = true;
    e.preventDefault();
  }
  function end(e: TouchEvent) {
    const point = e.changedTouches[0];
    const back = horizontal && start && point && !e.touches.length && point.identifier === start.identifier &&
      point.clientX - start.clientX >= 64 && point.clientX - start.clientX > 2 * Math.abs(point.clientY - start.clientY);
    reset();
    if (back) history.back();
  }
  document.addEventListener("touchstart", begin, { capture: true, passive: true });
  document.addEventListener("touchend", end, true);
  document.addEventListener("touchcancel", reset, true);
  const unsubscribe = history.subscribe(reset);
  return () => {
    reset();
    unsubscribe();
    document.removeEventListener("touchstart", begin, true);
    document.removeEventListener("touchend", end, true);
    document.removeEventListener("touchcancel", reset, true);
  };
}

export function usePhoneHistory(history: History, route: Route) {
  // Identity, not URL: opening the same page again creates a fresh stop. Discarded
  // entries can be collected with their offsets. Never keep a detached editor alive.
  const saved = useRef(new WeakMap<Route, ReturnType<typeof position>>());
  useLayoutEffect(() => edgeBack(history), [history]);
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
