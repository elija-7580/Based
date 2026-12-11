// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ per Tastatur (Elija 11.12.2026: alles tastaturbasiert). Dieselben Tasten wie in den Listen von Home
// und Benachrichtigungen: j/k von Zeile zu Zeile, Enter öffnet die Zeile (die Pfeiltasten wandern wie überall zwischen
// den Knöpfen, shell/arrowNav.ts). Dazu im Bereich: n = Neu,
// r = Run now, p = Pause/Resume, a = Assign task, 1–4 = Reiter. Die Zeilen bleiben, was sie sind (Listeneinträge mit
// Knöpfen): eine Taste drückt den Knopf der Zeile, der so heißt – nichts geht nur per Tastatur oder nur per Maus.
import { useEffect, type RefObject } from "react";

/** Knopf einer Zeile, den eine Taste meint (nach Beschriftung, erste Übereinstimmung gewinnt). */
export const ROW_KEYS: Readonly<Record<string, readonly string[]>> = {
  Enter: ["Edit", "Open", "Add", "Settings"],
  r: ["Run now"],
  p: ["Pause", "Resume"],
  a: ["Assign task"],
};

/** Welche Beschriftung drückt `key` in einer Zeile mit diesen Knöpfen? */
export function rowAction(key: string, labels: readonly string[]): string | undefined {
  return ROW_KEYS[key]?.find((l) => labels.includes(l));
}

/** Nächste Zeile für j/k: ohne Auswahl die erste bzw. letzte, am Rand bleibt sie stehen. */
export function nextRow(count: number, current: number, delta: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

const typing = (el: Element | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);

/** Tasten des Bereichs, solange er sichtbar ist und niemand tippt oder ein Dialog/Menü offen ist. */
export function useTeamKeys(root: RefObject<HTMLElement | null>, o: { tabs: readonly string[]; onTab: (id: string) => void }) {
  const { tabs, onTab } = o;
  useEffect(() => {
    let chordAt = 0; // „g“ und „s“ beginnen eine Tastenfolge der Hülle (g h, s s …): die Taste danach gehört ihr
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const doc = el.ownerDocument;
      // ein sichtbarer Dialog oder ein offenes Menü hat die Tasten (geschlossene bleiben teils im Dokument stehen)
      if (typing(doc.activeElement) || [...doc.querySelectorAll("[role=dialog], [role=menu], [role=listbox], dialog[open]")].some((x) => x.getClientRects().length > 0)) return;
      const now = Date.now();
      if (e.key === "g" || e.key === "s") { chordAt = now; return; }
      if (now - chordAt < 1000) { chordAt = 0; return; }
      const rows = [...el.querySelectorAll<HTMLElement>(".group > .row")];
      const row = (doc.activeElement as HTMLElement | null)?.closest<HTMLElement>(".group > .row") ?? undefined;
      const down = e.key === "j", up = e.key === "k";
      if (down || up) {
        const next = rows[nextRow(rows.length, row ? rows.indexOf(row) : -1, down ? 1 : -1)];
        if (!next) return;
        e.preventDefault();
        next.tabIndex = -1;
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === "n") {
        const create = el.querySelector<HTMLButtonElement>("header button:not(:disabled)");
        if (create) { e.preventDefault(); create.click(); }
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const id = tabs[Number(e.key) - 1];
        if (id) { e.preventDefault(); onTab(id); }
        return;
      }
      // Enter auf einem Knopf drückt den Knopf selbst; nur auf der Zeile öffnet es sie
      if (!row || (e.key === "Enter" && doc.activeElement !== row)) return;
      const buttons = [...row.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const label = rowAction(e.key, buttons.map((b) => b.textContent?.trim() ?? ""));
      const button = label ? buttons.find((b) => b.textContent?.trim() === label) : undefined;
      if (!button) return;
      e.preventDefault();
      button.click();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root, tabs, onTab]);
}
