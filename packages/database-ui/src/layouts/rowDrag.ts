// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Codex-Review F27/R9 (13.12.2026): Zeilen in Liste und Galerie ziehen wie Karten im Board – an eine andere Stelle
// (ohne Sortierung) und in eine andere Gruppe (Wert der Gruppen-Property). Dieselben Schritte wie im Board
// (`moveRowToGroup`, `moveRow` aus @based/core, ein Undo-Schritt); hier steht nur, wohin der Zeiger zeigt.
// Ziel ist die Zeile oder Karte unter dem Zeiger (`data-row-id`, Gruppe in `data-group-id`) oder ein Gruppenkopf
// (`data-group-head`): dann ans Ende dieser Gruppe.
import { moveRow, moveRowToGroup, type DatabaseView, type RowInsertPosition as InsertPosition, type PropertySchema, type WorkspaceStore } from "@based/core";
import { useState, type DragEvent } from "react";

export const ROW_DRAG_TYPE = "application/x-based-row";

/** Wohin die gezogene Zeile fällt: vor oder hinter eine Zeile, oder ans Ende einer Gruppe. */
export interface RowDrop { rowID?: string; side?: "before" | "after"; groupID: string | null }

let dragging: { rowID: string; groupID: string | null } | null = null;

/** Ziel unter dem Zeiger. `axis`: Liste vergleicht die Höhe, Galerie die Breite der Karte. */
export function dropTarget(e: { target: EventTarget | null; clientX: number; clientY: number }, axis: "x" | "y"): RowDrop | null {
  const el = e.target instanceof Element ? e.target : null;
  const row = el?.closest<HTMLElement>("[data-row-id]");
  if (row) {
    const r = row.getBoundingClientRect();
    const before = axis === "y" ? e.clientY < r.top + r.height / 2 : e.clientX < r.left + r.width / 2;
    return { rowID: row.dataset.rowId!, side: before ? "before" : "after", groupID: row.dataset.groupId ?? null };
  }
  const head = el?.closest<HTMLElement>("[data-group-head]");
  return head ? { groupID: head.dataset.groupHead ?? "" } : null;
}

/** Zug ausführen: Gruppe wechseln (mit Stelle, falls nicht sortiert) oder nur umsortieren. Gibt zurück, ob sich etwas tat. */
export function applyRowDrop(store: WorkspaceStore, view: DatabaseView, group: PropertySchema | undefined, rowID: string, from: string | null, drop: RowDrop): boolean {
  if (drop.rowID === rowID) return false;
  const sorted = (view.sorts?.length ?? 0) > 0;
  const position: InsertPosition | undefined = sorted || !drop.rowID ? undefined : drop.side === "before" ? { before: drop.rowID } : { after: drop.rowID };
  if (group && drop.groupID !== null && from !== null && drop.groupID !== from) return moveRowToGroup(store, rowID, group.id, from, drop.groupID, position);
  if (!position) return false;
  moveRow(store, rowID, position);
  return true;
}

/** Ziehen für eine Liste oder Galerie: Eigenschaften für jede Zeile und für den Behälter, dazu das aktuelle Ziel. */
export function useRowDrag(o: { store: WorkspaceStore; view: DatabaseView; group: PropertySchema | undefined; locked: boolean; axis: "x" | "y" }) {
  const [drop, setDrop] = useState<RowDrop | null>(null);
  const row = (rowID: string, groupID: string | null) => o.locked ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => { dragging = { rowID, groupID }; e.dataTransfer.setData(ROW_DRAG_TYPE, rowID); e.dataTransfer.effectAllowed = "move"; },
    onDragEnd: () => { dragging = null; setDrop(null); },
  };
  const container = o.locked ? {} : {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragging) return;
      const t = dropTarget(e, o.axis);
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (t.rowID !== drop?.rowID || t.side !== drop?.side || t.groupID !== drop?.groupID) setDrop(t);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const d = dragging;
      const t = dropTarget(e, o.axis);
      dragging = null;
      setDrop(null);
      if (!d || !t) return;
      e.preventDefault();
      applyRowDrop(o.store, o.view, o.group, d.rowID, d.groupID, t);
    },
  };
  /** `data-drop` für eine Zeile oder einen Gruppenkopf, solange dort abgelegt würde. */
  const marker = (rowID: string | undefined, groupID?: string | null) =>
    drop && (rowID ? drop.rowID === rowID : !drop.rowID && drop.groupID === groupID) ? (drop.side ?? "inside") : undefined;
  return { row, container, marker };
}
