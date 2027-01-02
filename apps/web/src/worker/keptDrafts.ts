// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { databaseOfRow, mirrorOf, type Block, type PropertyValue, type WorkspaceStore } from "@based/core";
import type { RequestMessage } from "./protocol.js";

type Edit = Extract<RequestMessage, { type: "applyLocal" }>;
type Cell = { relation: { _0: string[] } };
function relation(value: PropertyValue | undefined): Cell | undefined {
  const cell = value as Cell | undefined;
  return Array.isArray(cell?.relation?._0) ? cell : undefined;
}

/**
 * Das Fenster hat T zurückgenommen, der Worker behält T z. B. wegen einer Erwähnung. Nur dieses Fenster darf
 * T gleich durch U ablösen. Der Schlüssel ist genau die gespeicherte Fassung von P, er verfällt bei einer Änderung.
 */
export class KeptDrafts {
  private readonly kept = new WeakMap<Block, { window: number; draft: string; property: string }>();

  remember(store: WorkspaceStore, msg: Edit, draft: string) {
    if (msg.window === undefined || msg.lww || !msg.deletions.includes(`block:${draft}`)) return;
    for (const before of msg.expected ?? []) {
      if (before.kind !== "block") continue;
      const parent = store.blocks.get(before.data.id);
      if (!parent || parent.parent !== before.data.parent) continue;
      const after = msg.upserts.find((r) => r.kind === "block" && r.data.id === parent.id);
      if (after?.kind !== "block") continue;
      for (const [property, value] of Object.entries(before.data.values ?? {})) {
        const ids = relation(value)?.relation._0;
        if (ids?.length === 1 && ids[0] === draft && !after.data.values?.[property]) {
          this.kept.set(parent, { window: msg.window, draft, property });
        }
      }
    }
  }

  /** Nur die alte Gegenseite lösen. Alle anderen Felder von T stammen aus dem aktuellen Stand. */
  detach(store: WorkspaceStore, msg: Edit, parent: Block, property: string, draft: string, next: string): Block | undefined {
    const kept = this.kept.get(parent);
    if (!kept || kept.window !== msg.window || kept.draft !== draft || kept.property !== property) return;
    if (msg.deletions.length || msg.restored || msg.lww || msg.derived || store.blocks.has(next) || store.persistence?.tombstone(`block:${next}`)) return;
    if (msg.upserts.some((r) => r.kind !== "block" || r.data.id === draft)) return;
    const db = databaseOfRow(store, parent.id);
    if (!db || db.properties.find((p) => p.id === property)?.relation?.databaseID !== db.id) return;
    const back = mirrorOf(store, db.id, property);
    const old = store.blocks.get(draft), made = msg.upserts.find((r) => r.data.id === next);
    if (!back || !old || made?.kind !== "block" || old.parent !== parent.parent || made.data.parent !== parent.parent) return;
    const to = relation(made.data.values?.[back.id])?.relation._0, cell = relation(old.values?.[back.id]);
    if (to?.length !== 1 || to[0] !== parent.id || !cell?.relation._0.includes(parent.id)) return;
    const { values, ...rest } = old, left = { ...values }, other = cell.relation._0.filter((id) => id !== parent.id);
    // Eine leere Zelle mit unbekannten Zusatzangaben muss auch eine ältere Version erhalten.
    if (other.length || Object.keys(cell).length > 1 || Object.keys(cell.relation).length > 1) left[back.id] = { ...cell, relation: { ...cell.relation, _0: other } };
    else delete left[back.id];
    return { ...rest, ...(Object.keys(left).length ? { values: left } : {}) };
  }
}
