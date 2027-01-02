// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá 11.12.2026 („alles soll tastaturbasiert sein“): gemeinsame Tasten der Bereichs-Screens. In einer Liste wandern
// j/k und die Pfeile durch die Zeilen (der Fokus liegt auf der Zeile, Enter öffnet sie), Esc verlässt das
// Suchfeld („/“, g, c und s gehören der Hülle; ins Suchfeld des Bereichs führt ⌘F). Auf einer Detailseite führt Esc zurück zur Liste. Nichts davon greift, solange ein Dialog oder Menü
// offen ist oder getippt wird.
import { useContext, useEffect, useRef, type RefObject } from "react";
import { ActivePane } from "./areaSidebar.js";
import { composing } from "./composing.js";

const typingIn = (el: Element | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
};
// Menüs stehen auch geschlossen im DOM: offen heißt, der Fokus liegt darin oder ein Dialog/Popover ist geöffnet.
// Die eigene Liste eines Bereichs (`data-list-keys`: Home, Inbox, Agents) ist kein Menü: dort gelten ⌘Z, „/“ und alle Tasten weiter.
// Ein Tooltip ist auch ein Popover, aber kein Fenster: über einem Knopf mit Fokus schluckte er sonst ⌘Z und alle Tasten.
export const overlayOpen = () => {
  if (document.activeElement?.closest('[role="dialog"], [role="menu"], [role="listbox"]:not([data-list-keys]), dialog')) return true;
  try { return document.querySelector("dialog[open], :popover-open:not([role=tooltip])") !== null; } catch { return document.querySelector("dialog[open]") !== null; }
};

/** Flächen neben dem Bereich, die eigene Pfeiltasten haben. */
const OTHER_ARROWS = "nav.sidebar, [role=tree], [role=tablist], [role=radiogroup], [role=listbox], [role$=grid], .area-column, .tabbar, [data-list-keys]";

/** Nächste Zeile bei j/k/Pfeil/Home/End; -1 = keine Bewegung. Rein, getestet. */
export function nextRow(key: string, at: number, count: number, typing: boolean): number {
  if (count === 0) return -1;
  const down = key === "ArrowDown" || (!typing && key === "j");
  const up = key === "ArrowUp" || (!typing && key === "k");
  if (!typing && key === "Home") return 0;
  if (!typing && key === "End") return count - 1;
  if (!down && !up) return -1;
  if (at < 0) return down ? 0 : -1;
  return Math.max(0, Math.min(count - 1, at + (down ? 1 : -1)));
}

/**
 * Tasten einer Liste: `rows` = CSS-Auswahl der fokussierbaren Zeilen innerhalb von `root`. `letters`: nur j/k – auf
 * Seiten mit mehreren Abschnitten und auf Boards wandern die Pfeile weiter räumlich (arrowNav.ts, cardKeys.ts).
 */
export function useListKeys(root: RefObject<HTMLElement | null>, rows: string, letters = false) {
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const active = useContext(ActivePane);
  const lastRow = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // Pfeile und Esc in der Zeichenauswahl gehören der Eingabehilfe (Astra, E15-023).
      if (e.metaKey || e.ctrlKey || e.altKey || composing(e) || !root.current || overlayOpen()) return;
      const active = document.activeElement;
      const inSearch = active instanceof HTMLInputElement && active.type === "search" && root.current.contains(active);
      // Esc verlässt das Suchfeld (auch wenn das Feld die Taste selbst schon verbraucht hat) – zur zuletzt gewählten
      // Zeile oder der ersten (Audit A18/A-R7), nie ins Leere.
      if (e.key === "Escape" && inSearch) {
        const list = [...root.current.querySelectorAll<HTMLElement>(rows)];
        const to = (lastRow.current && list.includes(lastRow.current) ? lastRow.current : undefined) ?? list[0];
        if (to) { to.focus(); to.scrollIntoView({ block: "nearest" }); } else active.blur();
        return;
      }
      if (e.defaultPrevented) return;
      const typing = typingIn(active);
      if (typing && !inSearch) return;
      // Im Seitenbaum, in Reitern und in einer anderen Liste wandern die Pfeile dort weiter (Astra, E15-022); J und K führen in die Liste.
      if (e.key.length > 1 && active && !root.current.contains(active) && active.closest(OTHER_ARROWS)) return;
      // In einer Tabelle sind Buchstaben Text für die Zelle; nach „g“ und „s“ gehört die Taste der Hülle.
      if (letters && ((e.key !== "j" && e.key !== "k") || active?.closest("[role$=grid]") || document.documentElement.dataset.chord)) return;
      const list = [...root.current.querySelectorAll<HTMLElement>(rows)].filter((el) => !letters || el.getClientRects().length);
      // Auch von einem Knopf in der Zeile aus; ohne Fokus auf einer Seite von der gerade laufenden Stelle (data-active).
      let at = active ? list.findIndex((el) => el === active || el.contains(active)) : -1;
      if (at < 0 && letters) at = list.findIndex((el) => el.dataset.active !== undefined);
      const next = nextRow(e.key, at, list.length, typing);
      if (next < 0) return;
      e.preventDefault();
      e.stopPropagation();
      list[next]!.focus();
      list[next]!.scrollIntoView({ block: "nearest" });
    };
    const remember = (e: FocusEvent) => { const t = e.target; if (t instanceof HTMLElement && t.matches(rows)) lastRow.current = t; };
    document.addEventListener("focusin", remember);
    // In der Fangphase: die Pfeil-Navigation der Hülle (shell/arrowNav.ts) und das Suchfeld verbrauchen Tasten sonst vorher.
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("focusin", remember); };
  }, [root, rows, letters, active]);
}

/** Tasten einer Detailseite: Esc führt zurück; `keys` sind weitere Tasten ohne Zusatztaste (z. B. Leertaste = Abspielen). */
export function useDetailKeys(onBack: () => void, keys?: Readonly<Record<string, () => void>>) {
  const activePane = useContext(ActivePane);
  useEffect(() => {
    if (!activePane) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || composing(e) || overlayOpen()) return;
      const active = document.activeElement as HTMLElement | null;
      if (typingIn(active)) {
        if (e.key === "Escape") active?.blur();
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); onBack(); return; }
      // Leertaste und Enter gehören dem Knopf oder Link, auf dem der Fokus liegt.
      if ((e.key === " " || e.key === "Enter") && active && active !== document.body && (active.tagName === "BUTTON" || active.tagName === "A" || active.getAttribute("role") === "button")) return;
      const run = keys?.[e.key];
      if (run) { e.preventDefault(); run(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, keys, activePane]);
}
