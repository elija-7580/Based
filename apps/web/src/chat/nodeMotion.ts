// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { agentDuration } from "@based/ui/astryx";
import { useLayoutEffect, useRef } from "react";
import { followFreeSpace } from "./nodeSpace.js";

const calm = "(prefers-reduced-motion: reduce)";
// Unit step of a damped spring, sampled once. The browser only composites transforms.
const spring = Array.from({ length: 24 }, (_, i) => {
  const t = i / 23 * .35;
  return i === 23 ? 1 : 1 - Math.exp(-16 * t) * (Math.cos(8 * t) + 2 * Math.sin(8 * t));
});

function grow(plate: HTMLElement, from: number, to: number) {
  if (!plate.animate || !from || !to || document.hidden || matchMedia(calm).matches) return;
  const duration = agentDuration(getComputedStyle(plate));
  plate.getAnimations().forEach(a => a.cancel());
  plate.animate(spring.map(t => ({ transform: `scaleX(${1 + (from / to - 1) * (1 - t)})` })), { duration });
}

/** Position from the active pane, including the area column, split view and a resized sidebar. */
export function useNodePosition(enabled: boolean, route: object, expanded = false) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const pane = document.querySelector<HTMLElement>(".main .panel[data-active], .main .panel:not([data-pane])") ?? document.querySelector("main");
    if (!pane) return;
    if (!expanded && typeof ResizeObserver !== "undefined" && typeof IntersectionObserver !== "undefined") {
      return followFreeSpace(el, pane, matchMedia(calm));
    }
    const align = () => {
      const r = pane.getBoundingClientRect();
      if (!r.width) return;
      el.style.setProperty("--node-x", (r.left + r.width / 2) + "px");
      el.style.setProperty("--node-room", r.width + "px");
    };
    align();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(align);
    observer.observe(pane);
    window.addEventListener("resize", align);
    return () => { observer.disconnect(); window.removeEventListener("resize", align); };
  }, [enabled, route, expanded]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el || expanded || typeof ResizeObserver === "undefined") return;
    let width = el.offsetWidth;
    const plate = el.querySelector<HTMLElement>(".agent-plate");
    const observer = new ResizeObserver(() => {
      const next = el.offsetWidth;
      if (plate && next !== width) {
        const scale = new DOMMatrixReadOnly(getComputedStyle(plate).transform.replace("none", "") || undefined).a;
        grow(plate, width * scale, next);
        width = next;
      }
    });
    observer.observe(el);
    const reduce = matchMedia(calm);
    const stop = () => {
      if (document.hidden || reduce.matches) plate?.getAnimations().forEach(a => a.cancel());
    };
    reduce.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      observer.disconnect();
      reduce.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [enabled, expanded]);
  return ref;
}

/** Only the little drawing follows the pointer. Distant movement never measures layout. */
export function useNearNode(ref: React.RefObject<HTMLElement | null>, enabled: boolean, quiet: (value: boolean) => void) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const reduced = window.matchMedia?.(calm);
    let frame = 0, near = false, x = 0, y = 0;
    const reset = () => {
      near = false;
      el.style.removeProperty("--node-look");
      el.removeAttribute("data-near");
    };
    const follow = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
      const distance = Math.hypot(Math.max(0, Math.abs(dx) - r.width / 2), dy);
      if (distance > 110) { if (near) reset(); return; }
      near = true;
      quiet(false);
      if (reduced?.matches) return;
      el.dataset.near = "";
      const offset = Math.max(-2, Math.min(2, dx / 32));
      el.style.setProperty("--node-look", `translate(${offset}px, ${Math.max(-2, Math.min(2, dy / 30))}px)`);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const top = parseFloat(el.style.getPropertyValue("--node-y"));
      if (!near && Math.abs(event.clientY - (Number.isFinite(top) ? top + 20 : window.innerHeight)) > 140) return;
      x = event.clientX; y = event.clientY;
      if (!frame) frame = requestAnimationFrame(follow);
    };
    const inPage = (e: Event) => e.target instanceof Element && e.target.closest("main") && !el.contains(e.target);
    const typing = (e: Event) => { if (inPage(e)) quiet(true); };
    // Calendar jumps to "now" and the editor restores scroll on mount. Neither is reading downward.
    let intent = -Infinity;
    const reading = (e: Event) => { if (inPage(e)) intent = performance.now(); };
    const positions = new WeakMap<Element, number>();
    const scroll = (e: Event) => {
      if (!(e.target instanceof Element) || !inPage(e)) return;
      const top = e.target.scrollTop, before = positions.get(e.target) ?? 0;
      positions.set(e.target, top);
      if (performance.now() - intent > 1000) return;
      if (top < before - 2 || top < 4) quiet(false);
      else if (top > before + 2 && top > 18) quiet(true);
    };
    document.addEventListener("pointermove", move, { passive: true });
    const inputEvents = ["wheel", "pointerdown", "touchmove", "keydown"];
    for (const type of inputEvents) document.addEventListener(type, reading, { passive: true, capture: true });
    document.addEventListener("scroll", scroll, true);
    // Let React commit the field value first. Updating the node during capture can restore
    // the previous value before the controlled field receives its input event.
    document.addEventListener("input", typing);
    document.documentElement.addEventListener("pointerleave", reset);
    reduced?.addEventListener("change", reset);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      reset();
      document.removeEventListener("pointermove", move);
      for (const type of inputEvents) document.removeEventListener(type, reading, true);
      document.removeEventListener("scroll", scroll, true);
      document.removeEventListener("input", typing);
      document.documentElement.removeEventListener("pointerleave", reset);
      reduced?.removeEventListener("change", reset);
    };
  }, [enabled, quiet, ref]);
}
