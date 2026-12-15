// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { DragEvent } from "react";
import type { History } from "./router.js";

// Only tabs, areas and pages dragged from this window can split it. Never navigate
// from arbitrary text, files, dropped URLs or serialized routes from another app.
type Target = Parameters<History["dock"]>[0];
const TYPE = "application/x-based-dock";
let pending: Target | undefined;
function clear() {
  pending = undefined;
  document.querySelector(".main[data-dock]")?.removeAttribute("data-dock");
  window.removeEventListener("dragend", clear, true);
}

export function beginDock(e: DragEvent, target: Target) {
  pending = target;
  e.dataTransfer.setData(TYPE, "split");
  window.addEventListener("dragend", clear, true);
}

export function dockHandlers(history: History) {
  function accept(e: DragEvent<HTMLElement>) {
    if (!pending || !e.dataTransfer.types.includes(TYPE)) return;
    const main = e.currentTarget;
    const box = main.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    const side = x < 0.3 ? "left" : x > 0.7 ? "right" : undefined;
    if (!side || (e.target as Element).closest(".tabbar") || window.innerWidth < 800) {
      main.removeAttribute("data-dock");
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    main.dataset.dock = side;
    return side;
  }
  return {
    onDragOverCapture: accept,
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) e.currentTarget.removeAttribute("data-dock");
    },
    onDropCapture: (e: DragEvent<HTMLElement>) => {
      const side = accept(e);
      const target = pending;
      clear();
      if (target && side) history.dock(target, side);
    },
  };
}
