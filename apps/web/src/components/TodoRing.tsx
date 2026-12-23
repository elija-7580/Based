// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seite mit Aufgaben am Telefon wie bei Things (Elijá, 22.12.2026: „sehr geil“): Neben dem Titel zeigt ein Ring, wie
// viele To-dos der Seite erledigt sind. Ohne To-dos steht dort nichts.
import type { WorkspaceStore } from "@based/core";
import { BasedRing } from "@based/ui/astryx";

/** To-dos einer Seite samt eingerückter; Unterseiten und Datenbanken zählen für sich. */
export function countTodos(store: WorkspaceStore, pageID: string): { done: number; total: number } {
  let done = 0, total = 0;
  const walk = (parent: string) => {
    for (const id of store.children("b:" + parent)) {
      const b = store.blocks.get(id);
      if (!b || b.trashedAt !== undefined || b.type === "page" || b.type === "databasePage" || b.type === "databaseInline") continue;
      if (b.type === "todo") { total++; if (b.props?.checked === true) done++; }
      walk(id);
    }
  };
  walk(pageID);
  return { done, total };
}

/** `store` läuft mit der Seite mit: Die Seite zeichnet bei jeder Änderung neu, der Ring zählt dann mit. */
export function TodoRing({ store, pageID }: { store: WorkspaceStore; pageID: string }) {
  const { done, total } = countTodos(store, pageID);
  return total ? <span className="page-todo-ring" data-testid="todo-ring"><BasedRing done={done} total={total} /></span> : null;
}
