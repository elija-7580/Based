// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrfachauswahl in Liste und Board mit denselben Tasten wie in der Tabelle, auf Home und in Mail (Elijá 25.12.2026:
// „bei so Listen wie den Tasks hätte ich gerne bulk actions wie ⌘A und dann alle tun“): ⌘-Klick, Umschalt-Klick, X, ⇧X,
// ⌘A, Esc; E erledigt alle Gewählten. Die Leiste darüber ist die der Tabelle (`SelectionBar`).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

/** Eine Stelle in der Ansicht: nach Tags gruppiert steht dieselbe Zeile mehrmals da. `lane`: Bahn eines Boards. */
export interface RowSpot { id: string; group: string | null; lane?: string | undefined }
const sameSpot = (a: RowSpot, b: RowSpot) => a.id === b.id && (a.group ?? "") === (b.group ?? "") && (a.lane ?? "") === (b.lane ?? "");

/** Zeilen von einer Stelle bis zur anderen, wie sie zu sehen sind, jede einmal. Steht eine nicht mehr da, nur die zweite. */
export function spotsBetween(shown: readonly RowSpot[], from: RowSpot, to: RowSpot): string[] {
  const at = (s: RowSpot) => { const k = shown.findIndex((x) => sameSpot(x, s)); return k >= 0 ? k : shown.findIndex((x) => x.id === s.id); };
  const a = at(from), b = at(to);
  return a < 0 || b < 0 ? [to.id] : [...new Set(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((s) => s.id))];
}

/** Stelle einer Zeile oder Karte aus dem DOM: die Gruppe steht an der Zeile, im Board an der Spalte. */
function spotOf(target: EventTarget | null): RowSpot | undefined {
  const row = (target as Element | null)?.closest?.<HTMLElement>("[data-row-id]");
  const at = row?.closest<HTMLElement>("[data-group-id]");
  return row ? { id: row.dataset.rowId!, group: at?.dataset.groupId ?? null, lane: at?.dataset.laneId } : undefined;
}
/** Alle gezeichneten Stellen, von oben nach unten: für Ansichten, in denen jede sichtbare Zeile im DOM steht. */
export const drawnSpots = (root: HTMLElement): RowSpot[] => [...root.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => spotOf(el)!);

export interface RowPick {
  ids: string[];
  has: (id: string) => boolean;
  clear: () => void;
  /** An das Element, in dem die Zeilen (`data-row-id`) liegen. */
  props: { onMouseDownCapture?: (e: MouseEvent<HTMLElement>) => void; onClickCapture?: (e: MouseEvent<HTMLElement>) => void; onKeyDownCapture?: (e: KeyboardEvent<HTMLElement>) => void };
}

/** Hier gehören Klick und Buchstabe dem Feld. */
const OWN = "input, textarea, select, a, [contenteditable=true], .dbui-popover, [role=menu], [role=dialog]";

/** `order`: alle Zeilen der Ansicht, jede einmal (⌘A). `shown`: was davon zu sehen ist, in dieser Reihenfolge und mit Gruppe
 *  (⇧ wählt daraus); zugeklappte Gruppen fehlen. Beide erst gefragt, wenn etwas gewählt wird. `onDone`: E mit einer Auswahl. */
export function useRowPick(order: () => readonly string[], shown: (root: HTMLElement) => readonly RowSpot[], enabled: boolean, onDone?: (ids: string[]) => void): RowPick {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<RowSpot | undefined>(undefined);
  const ids = useMemo(() => (picked.size ? order().filter((id) => picked.has(id)) : []), [order, picked]);
  // Gelöschte oder herausgefilterte Zeilen fallen aus der Auswahl und kommen nicht unbemerkt zurück.
  useEffect(() => { if (picked.size !== ids.length) setPicked(new Set(ids)); }, [ids, picked]);
  // Ohne Auswahl gibt es keinen Anfang: Sonst holte ⇧ die eben abgewählten Zeilen zurück.
  useEffect(() => { if (!picked.size) anchor.current = undefined; }, [picked]);
  const clear = () => { setPicked(new Set()); anchor.current = undefined; };
  const mark = (to: RowSpot, range: boolean, root: HTMLElement) => {
    const between = range ? (anchor.current ? spotsBetween(shown(root), anchor.current, to) : [to.id]) : undefined;
    setPicked((old) => {
      const next = new Set(old);
      if (between) for (const x of between) next.add(x);
      else if (!next.delete(to.id)) next.add(to.id);
      return next;
    });
    anchor.current = to;
  };
  if (!enabled) return { ids: [], has: () => false, clear, props: {} };
  return {
    ids, clear, has: (id) => picked.has(id),
    props: {
      onMouseDownCapture(e) {
        if (e.shiftKey && spotOf(e.target) && !(e.target as Element).closest(OWN)) e.preventDefault();
      },
      onClickCapture(e) {
        const spot = spotOf(e.target);
        if (!spot || !(e.metaKey || e.ctrlKey || e.shiftKey) || (e.target as Element).closest(OWN)) return;
        e.preventDefault();
        e.stopPropagation();
        // Die Zeile, auf der der Fokus stand, ist der Anfang des Bereichs, wenn noch nichts gewählt ist.
        if (e.shiftKey && !anchor.current) anchor.current = spotOf(document.activeElement);
        mark(spot, e.shiftKey, e.currentTarget);
        (e.target as Element).closest("[data-row-id]")?.querySelector<HTMLElement>(".dbui-list-title, .dbui-card-open")?.focus({ preventScroll: true });
      },
      onKeyDownCapture(e) {
        if (e.nativeEvent.isComposing || e.altKey || (e.target as Element).closest(OWN)) return;
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, mod = e.metaKey || e.ctrlKey, spot = spotOf(e.target);
        if (mod && !e.shiftKey && key === "a") setPicked(new Set(order()));
        else if (mod) return;
        else if (key === "x" && spot) { if (!e.repeat) mark(spot, e.shiftKey, e.currentTarget); }
        else if (key === "Escape" && ids.length) clear();
        else if (key === "e" && !e.shiftKey && ids.length && onDone) { if (!e.repeat) onDone(ids); }
        else return;
        e.preventDefault();
        e.stopPropagation();
      },
    },
  };
}
