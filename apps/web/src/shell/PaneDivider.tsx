// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useRef } from "react";

/** Resize the two panels without re-rendering either document on pointer moves. */
export function PaneDivider() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const handle = ref.current!;
    const container = handle.parentElement!;
    let ratio = 0.5;
    const update = (next: number) => {
      const room = container.clientWidth - handle.offsetWidth;
      if (room <= 0) return;
      const min = Math.min(0.5, 360 / room);
      ratio = Math.max(0.25, Math.min(0.75, next));
      const shown = Math.max(min, Math.min(1 - min, ratio));
      container.style.setProperty("--pane-share", String(shown));
      handle.setAttribute("aria-valuenow", String(Math.round(100 * shown)));
      handle.setAttribute("aria-valuemin", String(Math.round(100 * Math.max(min, 0.25))));
      handle.setAttribute("aria-valuemax", String(Math.round(100 * Math.min(1 - min, 0.75))));
    };
    const observer = new ResizeObserver(() => update(ratio));
    observer.observe(container);
    update(ratio);
    handle.onpointermove = (e) => {
      if (!handle.hasPointerCapture(e.pointerId)) return;
      const rect = container.getBoundingClientRect();
      update((e.clientX - rect.left - handle.offsetWidth / 2) / Math.max(1, rect.width - handle.offsetWidth));
    };
    handle.onkeydown = (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const value = Number(handle.getAttribute("aria-valuenow")) / 100;
      update(e.key === "Home" ? 0 : e.key === "End" ? 1 : e.key === "Enter" ? 0.5 : value + (e.key === "ArrowRight" ? 0.05 : -0.05));
    };
    handle.ondblclick = () => update(0.5);
    return () => {
      observer.disconnect();
      container.style.removeProperty("--pane-share");
      handle.onpointermove = handle.onkeydown = handle.ondblclick = null;
    };
  }, []);
  return <div ref={ref} className="pane-divider" role="separator" aria-label="Resize panes" aria-orientation="vertical" aria-valuenow={50}
    tabIndex={0} title="Resize panes · Double-click to reset" onPointerDown={(e) => {
      if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
    }} />;
}
