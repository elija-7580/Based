// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen einer anderen Datenbank (Widget eines Dashboards): Es gelten der Status und die Sperren ihrer Quelle.
import { describe, expect, it } from "vitest";
import { completionOf, createTaskTracker, addRow, ensureWorkspaceRuns, isCompleted, MemoryPersistence, setPageFormat, WorkspaceStore } from "@based/core";
import { checkRow, sourceLocked } from "./logic/appRows.js";
import { submitForm } from "./logic/form.js";

function tracker() {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "n", now: () => (now += 10) });
  createTaskTracker(store, { parent: "w" });
  const db = () => [...store.databases.values()][0]!, row = addRow(store, db().id, { title: "Task" })!;
  return { store, db, row, done: () => isCompleted(store.blocks.get(row)!, completionOf(db())!) };
}

describe("Zeile einer anderen Datenbank abhaken", () => {
  it("gilt für den Status ihrer eigenen Datenbank", () => {
    const t = tracker();
    checkRow(t.store, t.row, true);
    expect(t.done()).toBe(true);
  });
  it("ändert nichts, wenn die Datenbank oder ihre Seite gesperrt ist oder im Papierkorb liegt", () => {
    for (const lock of [
      (t: ReturnType<typeof tracker>) => t.store.transact("Lock", (tx) => tx.put({ kind: "database", data: { ...t.db(), locked: true } })),
      (t: ReturnType<typeof tracker>) => setPageFormat(t.store, t.db().blockID, { locked: true }),
      (t: ReturnType<typeof tracker>) => t.store.transact("Trash", (tx) => tx.update(t.db().blockID, (b) => { b.trashedAt = 1; })),
    ]) {
      const t = tracker();
      expect(sourceLocked(t.store, t.db())).toBe(false);
      lock(t);
      expect(sourceLocked(t.store, t.db())).toBe(true);
      checkRow(t.store, t.row, true);
      expect(t.done()).toBe(false);
    }
  });
});

it("ein Formular legt keine Läufe an: Diese Zeilen schreibt nur die App", () => {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "n", now: () => 1000 });
  ensureWorkspaceRuns(store);
  const db = [...store.databases.values()][0]!, view = [...store.views.values()].find((v) => v.databaseID === db.id)!;
  expect(submitForm(store, { ...view, type: "form" }, { title: "Fake" }).ok).toBe(false);
});
