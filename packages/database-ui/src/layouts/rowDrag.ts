// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Codex-Review F27/R9 (13.12.2026): Zeilen in Liste und Galerie ziehen wie Karten im Board – an eine andere Stelle
// (ohne Sortierung) und in eine andere Gruppe (Wert der Gruppen-Property). Dieselben Schritte wie im Board
// (`moveRowToGroup`, `moveRow` aus @based/core, ein Undo-Schritt); hier steht nur, wohin der Zeiger zeigt.
// Ziel ist die Zeile oder Karte unter dem Zeiger (`data-row-id`, Gruppe in `data-group-id`) oder ein Gruppenkopf
// (`data-group-head`): dann ans Ende dieser Gruppe.
import { moveRow, moveRowToGroup, type DatabaseView, type RowInsertPosition as InsertPosition, type PropertySchema, type WorkspaceStore } from "@based/core";
import type { RowSort } from "@based/ui/native";
import { useCallback, useState, type DragEvent } from "react";

export const ROW_DRAG_TYPE = "application/x-based-row";

/** Wohin die gezogene Zeile fällt: vor oder hinter eine Zeile, oder ans Ende einer Gruppe. */
export interface RowDrop { rowID?: string; side?: "before" | "after"; groupID: string | null }

/** `root`: die Liste, aus der gezogen wird. Eine andere Ansicht kann nach etwas anderem gruppiert sein, ihre Gruppen passen nicht zu dieser. */
let dragging: { rowID: string; groupID: string | null; root: Element | null } | null = null;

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

/** Der Kopf der eigenen Gruppe ist kein Ziel: Die Zeile liegt schon darin. */
const nowhere = (t: RowDrop, from: string | null) => !t.rowID && t.groupID === from;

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
export function useRowDrag(o: {
  store: WorkspaceStore; view: DatabaseView; group: PropertySchema | undefined; locked: boolean; axis: "x" | "y";
  /** Telefon: gezogen wird mit dem Finger (`lift`), das Ziehen des Systems bleibt aus. */
  touch?: boolean;
  /** Abgelegt in einer sortierten Ansicht, ohne die Gruppe zu wechseln: die Sortierung legt den Platz fest. */
  onSorted?: (rowID: string, drop: RowDrop) => void;
}) {
  const [drop, setDrop] = useState<RowDrop | null>(null);
  const fixed = o.locked || o.touch === true;
  // Bleibt dieselbe Funktion, damit gemerkte Zeilen (`memo`) nicht bei jedem Rendern der Ansicht neu zeichnen.
  const row = useCallback((rowID: string, groupID: string | null) => fixed ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => { dragging = { rowID, groupID, root: e.currentTarget.closest(".dbui-vlist") }; e.dataTransfer.setData(ROW_DRAG_TYPE, rowID); e.dataTransfer.effectAllowed = "move"; },
    onDragEnd: () => { dragging = null; setDrop(null); },
  }, [fixed]);
  const place = (rowID: string, from: string | null, to: RowDrop) => {
    if (!applyRowDrop(o.store, o.view, o.group, rowID, from, to) && to.rowID && to.rowID !== rowID && o.view.sorts?.length) o.onSorted?.(rowID, to);
  };
  const container = o.locked || o.touch ? {} : {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragging || dragging.root !== e.currentTarget) return;
      const t = dropTarget(e, o.axis);
      if (!t || nowhere(t, dragging.groupID)) { if (drop) setDrop(null); return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (t.rowID !== drop?.rowID || t.side !== drop?.side || t.groupID !== drop?.groupID) setDrop(t);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const d = dragging;
      const t = dropTarget(e, o.axis);
      setDrop(null);
      if (!d || d.root !== e.currentTarget) return;
      dragging = null;
      if (!t || nowhere(t, d.groupID)) return;
      e.preventDefault();
      place(d.rowID, d.groupID, t);
    },
  };
  /** Ziehen mit dem Finger: dieselben Ziele und derselbe Schritt wie mit der Maus. */
  const lift = (rowID: string, groupID: string | null, root: HTMLElement | null): RowSort => {
    let last: RowDrop | null = null;
    return {
      move(clientX, clientY) {
        const target = document.elementFromPoint(clientX, clientY);
        const t = target && root?.contains(target) ? dropTarget({ target, clientX, clientY }, o.axis) : null;
        if (!t || nowhere(t, groupID) || (last && t.rowID === last.rowID && t.side === last.side && t.groupID === last.groupID)) return;
        last = t;
        setDrop(t);
      },
      drop() {
        setDrop(null);
        if (!last || last.rowID === rowID) return;
        place(rowID, groupID, last);
      },
      cancel() { setDrop(null); },
    };
  };
  /** `data-drop` für eine Zeile oder einen Gruppenkopf, solange dort abgelegt würde. */
  const marker = (rowID: string | undefined, groupID?: string | null) =>
    drop && (rowID ? drop.rowID === rowID : !drop.rowID && drop.groupID === groupID) ? (drop.side ?? "inside") : undefined;
  return { row, container, marker, lift };
}
