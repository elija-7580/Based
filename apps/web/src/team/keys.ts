// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ per Tastatur (Elija 11.12.2026: alles tastaturbasiert). Dieselben Tasten wie in den Listen von Home
// und Benachrichtigungen: j/k von Zeile zu Zeile, Enter öffnet die Zeile (die Pfeiltasten wandern wie überall zwischen
// den Knöpfen, shell/arrowNav.ts). Dazu im Bereich: n = Neu,
// r = Run now, p = Pause/Resume, a = Assign task, w = Watch (der laufende Lauf), 1–7 = Reiter. Die Zeilen bleiben, was sie sind (Listeneinträge mit
// Knöpfen): eine Taste drückt den Knopf der Zeile, der so heißt – nichts geht nur per Tastatur oder nur per Maus.
import { useContext, useEffect, type RefObject } from "react";
import { areaAction } from "../shell/AreaActions.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { ownsPlainKeys } from "../shell/goKeys.js";

/** Knopf einer Zeile, den eine Taste meint (nach Beschriftung, erste Übereinstimmung gewinnt). */
export const ROW_KEYS: Readonly<Record<string, readonly string[]>> = {
  Enter: ["Edit", "Open", "Add", "Settings"],
  r: ["Run now"],
  p: ["Pause", "Resume"],
  a: ["Assign task"],
  w: ["Watch", "Last run"],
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

/** Zeilen für j/k – Listen mit eigenen Tasten (shell/listKeys.ts, z. B. die Pläne) bewegen sich selbst. */
const ROWS = ".group:not([data-list-keys]) > .row, .team-rows > .based-row, .squad-map[data-item]";

/** Tasten des Bereichs, solange er sichtbar ist und niemand tippt oder ein Dialog/Menü offen ist. */
export function useTeamKeys(root: RefObject<HTMLElement | null>, o: {
  tabs: readonly string[]; onTab: (id: string) => void;
  /** Der Reiter „Agents“ hat eine eigene Aufgabenliste mit Vorschau: ihre Tasten kommen vor denen der Zeilen (true = erledigt). */
  own?: RefObject<((e: KeyboardEvent) => boolean) | undefined>;
}) {
  const { tabs, onTab, own } = o;
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const active = useContext(ActivePane);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const doc = el.ownerDocument;
      // Textfelder, Menüs, Dialoge und Tabellen behalten ihre Tasten (dieselbe Prüfung wie die Hülle)
      if (ownsPlainKeys(e.target) || el.querySelector(".based-form")) return;
      // Gehalten bewegt nur: „Run now“ oder „Stop“ laufen je Druck genau einmal.
      if (e.repeat && !/^([hjkl]|Arrow\w+)$/.test(e.key)) return;
      // „g“ und „s“ beginnen eine Tastenfolge der Hülle; die Taste danach nimmt sie selbst (shell/goKeys.ts).
      if (e.key === "g" || e.key === "s") return;
      if (own?.current && !/^[n1-9]$/.test(e.key)) {
        if (own.current(e)) e.preventDefault();
        return;
      }
      const rows = [...el.querySelectorAll<HTMLElement>(ROWS)];
      const row = (doc.activeElement as HTMLElement | null)?.closest<HTMLElement>(ROWS) ?? undefined;
      const down = e.key === "j", up = e.key === "k";
      if (down || up) {
        // Fokus auf einem Knopf in der Zeile (z. B. nach einem Dialog zurück am Auslöser): erst die Zeile selbst wählen
        const next = row && doc.activeElement !== row ? row : rows[nextRow(rows.length, row ? rows.indexOf(row) : -1, down ? 1 : -1)];
        if (!next) return;
        e.preventDefault();
        next.tabIndex = -1;
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === "n") {
        // nur die Kopfzeile des Bereichs („Assign task“, „New plan“ …), nie die Knöpfe im Kopf eines Plans (Start, Cancel)
        const create = areaAction(el);
        if (create) { e.preventDefault(); create.click(); }
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const id = tabs[Number(e.key) - 1];
        if (id) { e.preventDefault(); onTab(id); }
        return;
      }
      // Enter auf einem Knopf drückt den Knopf selbst; nur auf der Zeile öffnet es sie
      if (e.key === "Enter" && (!row || doc.activeElement !== row)) return;
      const actionIn = (r: HTMLElement) => {
        const buttons = [...r.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const label = rowAction(e.key, buttons.map((b) => b.textContent?.trim() ?? ""));
        return label ? buttons.find((b) => b.textContent?.trim() === label) : undefined;
      };
      // Ohne Auswahl gilt die Taste der ersten Zeile, die sie kennt (Polish 12.12.: „A assign task“ in der Tastenleiste
      // tat sonst nichts, bis man mit j eine Zeile gewählt hatte).
      // Nur Tasten, die etwas öffnen (Dialog, Ansicht) – nie „Run now“ oder „Pause“ an einer Zeile, die man nicht gewählt hat.
      const button = row ? actionIn(row) : e.key === "a" || e.key === "w" ? rows.map(actionIn).find(Boolean) : undefined;
      if (!button) return;
      e.preventDefault();
      button.click();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root, tabs, onTab, active, own]);
}
