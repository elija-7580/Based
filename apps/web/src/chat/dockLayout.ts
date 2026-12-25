// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-607 (Entscheidung Elija 19.11.: „wie die seitenleiste links“): Würde das offene Chat-Panel die Hauptspalte unter
// MAIN_MIN stauchen (z. B. 900 × 600 mit Seitenleiste: nur ~236 px), schwebt es über dem Inhalt – wie die
// eingeklappte Seitenleiste unter 860 px (BSD-309, components/Sidebar.tsx) – statt Platz zu nehmen. Die Hauptspalte
// behält dann ihre Breite. Unter 760 px deckt das Panel ohnehin das ganze Fenster (chat.css), dort gilt das nicht.
import { useEffect, useState } from "react";
import { RAIL_WIDTH } from "../shell/sidebarSize.js";

/** Mindestbreite der Hauptspalte neben dem Panel – so breit wie ein Seitenblatt (`BasedSheet`, elements.md) bzw.
 *  die breiteste Seitenleiste (SIDEBAR_MAX). */
export const MAIN_MIN = 480;
/** Fensterbreite, ab der das Panel das ganze Fenster deckt (chat.css, @media max-width: 760px). */
export const FULL_WINDOW = "(max-width: 760px)";

/** So schmal darf das Panel werden, um neben der Hauptspalte zu bleiben, bevor es schwebt. */
export const DOCK_MIN = 360;

/** Breite, die das Panel neben der Hauptspalte bekommt. Wird es breiter gezogen (oder das Fenster kleiner), endet es dort,
 *  wo der Hauptspalte MAIN_MIN bleibt (25. 12. 2026): vorher sprang es über den Inhalt, verlor den Griff und ließ sich
 *  nicht mehr schmaler ziehen. Reicht der Platz nicht einmal für DOCK_MIN, gilt die gewünschte Breite, und es schwebt. */
export function dockWidth(windowWidth: number, sidebar: number, chat: number, fullWindow = false): number {
  const room = windowWidth - sidebar - MAIN_MIN;
  return fullWindow || room < DOCK_MIN ? chat : Math.min(chat, room);
}

/** Schwebt das Panel? `sidebar` ist die Breite, die die Seitenleiste gerade einnimmt (0 = eingeklappt). */
export function chatFloats(windowWidth: number, sidebar: number, chat: number, fullWindow = false): boolean {
  if (fullWindow) return false;
  return windowWidth - sidebar - chat < MAIN_MIN;
}

/** Breite, die die Seitenleiste einnimmt – aus dem, was Sidebar.tsx auf <html> schreibt (applySidebar). */
export function sidebarSpace(root: HTMLElement): number {
  if (root.dataset.sidebar === "hidden") return 0;
  if (root.dataset.sidebar === "rail") return RAIL_WIDTH;
  const w = parseFloat(root.style.getPropertyValue("--sidebar-current"));
  return Number.isFinite(w) ? w : 0;
}

/** Liest Fensterbreite und Seitenleiste laufend nach und meldet, wie breit das Panel wird, das `chat` breit sein will,
 *  und ob es schwebt. */
export function useChatDock(chat: number): { width: number; floats: boolean } {
  const compute = () => {
    const doc = globalThis.document;
    if (!doc) return { width: chat, floats: false };
    const sidebar = sidebarSpace(doc.documentElement), full = globalThis.matchMedia?.(FULL_WINDOW).matches ?? false;
    const width = dockWidth(globalThis.innerWidth, sidebar, chat, full);
    return { width, floats: chatFloats(globalThis.innerWidth, sidebar, width, full) };
  };
  const [dock, setDock] = useState(compute);
  useEffect(() => {
    const f = () => setDock((old) => { const next = compute(); return next.width === old.width && next.floats === old.floats ? old : next; });
    f();
    globalThis.addEventListener("resize", f);
    const mo = new MutationObserver(f);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-sidebar"] });
    return () => {
      globalThis.removeEventListener("resize", f);
      mo.disconnect();
    };
  }, [chat]);
  return dock;
}
