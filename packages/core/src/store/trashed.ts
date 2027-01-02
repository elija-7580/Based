// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eigene Datei ohne die Abfragen (query/engine.ts): Der Editor fragt schon beim Start, ob eine Seite im Papierkorb liegt.
import type { WorkspaceStore } from "./store.js";

export function isTrashed(store: WorkspaceStore, id: string): boolean {
  let cur = store.blocks.get(id);
  for (let n = 0; cur && n < 1000; n++) {
    if (cur.trashedAt !== undefined) return true;
    const p = cur.parent;
    if (p === "w") return false;
    if (p.startsWith("b:")) {
      cur = store.blocks.get(p.slice(2));
      if (!cur) return true;
    } else {
      const owner = store.databases.get(p.slice(2))?.blockID;
      if (!owner) return true;
      cur = store.blocks.get(owner);
      if (!cur) return true;
    }
  }
  return false;
}
