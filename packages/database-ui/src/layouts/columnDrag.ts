// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Spalten im Tabellenkopf ziehen (Abnahme F1, 22.12.2026): bisher ging das nur in den Ansichts-Einstellungen. Gleiches
// Muster wie rowDrag.ts; geschrieben wird mit `placeProperty` (ein Undo-Schritt). Steht der Name vorn, bleibt er dort.
import { placeProperty, type DatabaseView, type WorkspaceStore } from "@based/core";
import { useState, type DragEvent } from "react";

const COLUMN_DRAG_TYPE = "application/x-based-column";

interface ColumnDrop { id: string; side: "before" | "after" }

export function useColumnDrag(o: { store: WorkspaceStore; view: DatabaseView; locked: boolean; first: string | undefined }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<ColumnDrop | null>(null);
  const targetOf = (e: DragEvent<HTMLElement>): ColumnDrop | null => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-column]") : null;
    if (!el) return null;
    const r = el.getBoundingClientRect(), id = el.dataset.column!;
    return { id, side: id !== o.first && e.clientX < r.left + r.width / 2 ? "before" : "after" };
  };
  /** `busy`: gerade wird die Breite gezogen, dann nicht die Spalte. */
  const column = (id: string, movable: boolean, busy: () => boolean) => o.locked || !movable ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      if (busy()) { e.preventDefault(); return; }
      e.dataTransfer.setData(COLUMN_DRAG_TYPE, id);
      e.dataTransfer.effectAllowed = "move";
      setDragging(id);
    },
    onDragEnd: () => { setDragging(null); setDrop(null); },
  };
  const container = o.locked ? {} : {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      const t = dragging ? targetOf(e) : null;
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (t.id !== drop?.id || t.side !== drop.side) setDrop(t);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const t = dragging ? targetOf(e) : null;
      if (t && dragging) {
        e.preventDefault();
        placeProperty(o.store, o.view, dragging, t.side === "before" ? { before: t.id } : { after: t.id });
      }
      setDragging(null);
      setDrop(null);
    },
  };
  const marker = (id: string) => drop?.id === id && dragging !== id ? drop.side : undefined;
  return { column, container, marker };
}
export type ColumnDrag = ReturnType<typeof useColumnDrag>;
