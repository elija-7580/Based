// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasten der ganzen Ansicht in Zeitachse und Kalender (22.12.2026): Zoom, heute, früher/später, Seiten ohne Datum.
// Sie gelten mit dem Fokus in der Ansicht; steht die Datenbank als ganze Seite da, auch ohne Fokus (dann hört nur die
// aktive Hälfte der geteilten Ansicht). In einer Datenbank mitten im Text gehören die Buchstaben sonst dem Text.
import { useContext, useEffect, useRef, type RefObject } from "react";
import { InlineView } from "../context.js";

export type DateViewAction = "zoomIn" | "zoomOut" | "today" | "earlier" | "later" | "undated" | "enter";

type KeyPress = Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">;

/** Welche Aktion meint die Taste? Rein, getestet. `[` und `]` liegen auf deutschen Tastaturen auf ⌥5/⌥6. */
export function dateViewAction(e: KeyPress): DateViewAction | undefined {
  if (e.metaKey || e.ctrlKey) return undefined;
  if (e.key === "[") return "earlier";
  if (e.key === "]") return "later";
  if (e.altKey) return undefined;
  if (e.shiftKey && e.key === "ArrowLeft") return "earlier";
  if (e.shiftKey && e.key === "ArrowRight") return "later";
  // „+“ liegt je nach Belegung mit oder ohne ⇧; auf der amerikanischen heißt die Taste ohne ⇧ „=“.
  if (e.key === "+" || e.key === "=") return "zoomIn";
  if (e.key === "-" || e.key === "_") return "zoomOut";
  if (e.shiftKey) return undefined;
  if (e.key === "ArrowDown") return "enter";
  const key = e.key.toLowerCase();
  return key === "t" ? "today" : key === "u" ? "undated" : undefined;
}

const OWN = "input, textarea, select, [contenteditable=''], [contenteditable=true], [role=menu], [role=dialog], [role=listbox], dialog, .dbui-popover";

export function useDateViewKeys(root: RefObject<HTMLElement | null>, run: (action: DateViewAction) => void) {
  const inline = useContext(InlineView);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = root.current, t = e.target;
      if (!el || !(t instanceof Element) || e.defaultPrevented || e.isComposing || document.documentElement.dataset.chord) return;
      // Zur Ansicht gehört auch ihr Kopf: Reiter, Filter und „New“ der Datenbank, in der sie steht.
      const inside = el.contains(t) || el.closest(".dbui-root")?.contains(t) === true;
      // „Kein Fokus“: body oder die Fläche selbst, die ihn auffängt
      const idle = !inline && (t === document.body || t.matches("main .panel")) && !el.closest("[data-pane]:not([data-active])")
        && !document.querySelector("dialog[open], [role=dialog][aria-modal=true]");
      if ((!inside && !idle) || t.closest(OWN)) return;
      const action = dateViewAction(e);
      // ↓ führt von der Seite oder vom Reiter der Ansicht zum ersten Eintrag; danach wandern die Pfeile in der Ansicht.
      if (action === "enter" && !idle && !t.matches("[role=tab]")) return;
      if (!action || (e.repeat && action !== "earlier" && action !== "later")) return;
      e.preventDefault();
      latest.current(action);
    };
    // Am Dokument, also vor den Pfeiltasten der Hülle (shell/arrowNav.ts am Fenster), aber nach Karten und Balken.
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root, inline]);
}
