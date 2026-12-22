// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wischen nach links erledigt eine Zeile im Eingang (Elija, 22.12.2026: Eingang wie bei Linear). Der Finger zieht die
// Zeile mit, dahinter erscheint „Done“; ab der Schwelle löst das Loslassen den Knopf „Mark done“ der Zeile aus, es gibt
// also keinen zweiten Weg neben dem Knopf. Senkrechtes Rollen und ein Abbruch (touchcancel) lösen nichts aus.
import { useEffect, type RefObject } from "react";

/** Ab dieser Strecke in CSS-Pixeln gilt das Loslassen als „erledigt“. */
export const SWIPE_DONE = 96;

/** Was eine Bewegung bedeutet: noch offen, senkrecht (Rollen) oder waagrecht (Wischen). */
export function swipeAxis(dx: number, dy: number): "wait" | "scroll" | "swipe" {
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return "wait";
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? "swipe" : "scroll";
}

export function useSwipeDone(list: RefObject<HTMLElement | null>, enabled: boolean, row = ".inbox-row", action = 'button[aria-label="Mark done"]') {
  useEffect(() => {
    const el = list.current;
    if (!el || !enabled) return;
    let target: HTMLElement | undefined, x = 0, y = 0, axis: ReturnType<typeof swipeAxis> = "wait", dx = 0;
    const reset = () => {
      target?.style.removeProperty("--swipe");
      target?.removeAttribute("data-swipe");
      target = undefined; axis = "wait"; dx = 0;
    };
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      const hit = (e.target as HTMLElement | null)?.closest<HTMLElement>(row);
      if (!t || e.touches.length !== 1 || !hit || !hit.querySelector(action)) return;
      target = hit; x = t.clientX; y = t.clientY; axis = "wait"; dx = 0;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!target || !t) return;
      if (axis === "wait") axis = swipeAxis(t.clientX - x, t.clientY - y);
      if (axis === "scroll") { reset(); return; }
      if (axis !== "swipe") return;
      dx = Math.min(0, t.clientX - x);
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      target.style.setProperty("--swipe", dx + "px");
      target.setAttribute("data-swipe", dx <= -SWIPE_DONE ? "ready" : "");
    };
    const end = () => {
      const hit = target, fire = axis === "swipe" && dx <= -SWIPE_DONE;
      reset();
      if (fire) hit?.querySelector<HTMLElement>(action)?.click();
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", reset);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", reset);
      reset();
    };
  }, [list, enabled, row, action]);
}
