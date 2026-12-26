// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrfachauswahl in Liste und Board mit denselben Tasten wie in der Tabelle, auf Home und in Mail (Elijá 25.12.2026:
// „bei so Listen wie den Tasks hätte ich gerne bulk actions wie ⌘A und dann alle tun“): ⌘-Klick, Umschalt-Klick, X, ⇧X,
// ⌘A, Esc; E erledigt alle Gewählten. Die Leiste darüber ist die der Tabelle (`SelectionBar`).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

export interface RowPick {
  ids: string[];
  has: (id: string) => boolean;
  clear: () => void;
  /** An das Element, in dem die Zeilen (`data-row-id`) liegen. */
  props: { onClickCapture?: (e: MouseEvent<HTMLElement>) => void; onKeyDownCapture?: (e: KeyboardEvent<HTMLElement>) => void };
}

const rowIDOf = (e: { target: EventTarget }) => (e.target as Element).closest?.<HTMLElement>("[data-row-id]")?.dataset.rowId;
/** Hier gehören Klick und Buchstabe dem Feld. */
const OWN = "input, textarea, select, a, [contenteditable=true], .dbui-popover, [role=menu], [role=dialog]";

/** `order`: die Zeilen in der Reihenfolge, in der sie zu sehen sind (erst gefragt, wenn etwas gewählt wird). `onDone`: E mit einer Auswahl. */
export function useRowPick(order: () => readonly string[], enabled: boolean, onDone?: (ids: string[]) => void): RowPick {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | undefined>(undefined);
  const ids = useMemo(() => (picked.size ? order().filter((id) => picked.has(id)) : []), [order, picked]);
  // Gelöschte oder herausgefilterte Zeilen fallen aus der Auswahl und kommen nicht unbemerkt zurück.
  useEffect(() => { if (picked.size !== ids.length) setPicked(new Set(ids)); }, [ids, picked]);
  const clear = () => { setPicked(new Set()); anchor.current = undefined; };
  const mark = (id: string, range: boolean) => {
    const ids = range ? order() : [];
    const a = anchor.current ? ids.indexOf(anchor.current) : -1, b = ids.indexOf(id);
    setPicked((old) => {
      const next = new Set(old);
      if (a >= 0 && b >= 0) for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
      else if (range || !next.delete(id)) next.add(id);
      return next;
    });
    anchor.current = id;
  };
  if (!enabled) return { ids: [], has: () => false, clear, props: {} };
  return {
    ids, clear, has: (id) => picked.has(id),
    props: {
      onClickCapture(e) {
        const id = rowIDOf(e);
        if (!id || !(e.metaKey || e.ctrlKey || e.shiftKey) || (e.target as Element).closest(OWN)) return;
        e.preventDefault();
        e.stopPropagation();
        // Die Zeile, auf der der Fokus stand, ist der Anfang des Bereichs, wenn noch nichts gewählt ist.
        if (e.shiftKey && !anchor.current) anchor.current = rowIDOf({ target: document.activeElement ?? e.target });
        mark(id, e.shiftKey);
        (e.target as Element).closest("[data-row-id]")?.querySelector<HTMLElement>(".dbui-list-title, .dbui-card-open")?.focus({ preventScroll: true });
      },
      onKeyDownCapture(e) {
        if (e.nativeEvent.isComposing || e.altKey || (e.target as Element).closest(OWN)) return;
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, mod = e.metaKey || e.ctrlKey, id = rowIDOf(e);
        if (mod && !e.shiftKey && key === "a") setPicked(new Set(order()));
        else if (mod) return;
        else if (key === "x" && id) { if (!e.repeat) mark(id, e.shiftKey); }
        else if (key === "Escape" && ids.length) clear();
        else if (key === "e" && !e.shiftKey && ids.length && onDone) { if (!e.repeat) onDone(ids); }
        else return;
        e.preventDefault();
        e.stopPropagation();
      },
    },
  };
}
