// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Viele fällige Aufgaben: nichts verschwindet still, ein voller Tag verdrängt die folgenden nicht, Zahlen sagen „+“.
import { createDatabase, keysBetween, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs } from "../src/index.js";
import { datedPages } from "../src/home/dated.js";
import { dueItems, homeList, homeListSummary, type DueItem } from "../src/home/index.js";

const day = 86_400_000;
const at = (offset: number) => new Date(2026, 11, 11 + offset).getTime();
const NOW = at(0) + 10 * 3_600_000;

function database(rows: { title: string; ms: number }[], tasks = true) {
  let t = 0;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const made = createDatabase(store, { parent: "w", title: "Tasks", viewType: "board", sampleRows: 0, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  if (!tasks) db.properties = db.properties.filter((p) => p.type !== "status");
  db.properties.push({ id: "due", name: "Due", type: "date" });
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const keys = keysBetween(rows.length, undefined, undefined);
  store.transact("rows", (tx) => rows.forEach((r, i) => tx.put({ kind: "block", data: { id: "r" + String(i).padStart(4, "0"), type: "page", parent: "d:" + db.id, sk: keys[i]!,
    text: r.title, createdAt: 0, updatedAt: 0, values: { due: { date: { _0: { start: fromMs(r.ms), includeTime: false } } } } as never } })), { undoable: false });
  return { store, databaseID: db.id };
}
const many = (n: number, offset: number, title: string) => Array.from({ length: n }, (_, i) => ({ title: `${title} ${i + 1}`, ms: at(offset) }));
const due = (rowID: string, offset: number): DueItem => ({ rowID, title: rowID, databaseID: "db", databaseTitle: "Tasks", dueMs: at(offset), allDay: true });

describe("mehr fällige Aufgaben als eine Seite zeigt", () => {
  it("dueItems liefert ohne Grenze alles; mit Abschnitten gilt die Grenze je Tag", () => {
    const { store } = database([...many(60, 0, "Pay rent"), { title: "Dentist", ms: at(1) }]);
    expect(dueItems(store, at(0), at(2))).toHaveLength(61);
    const cut = dueItems(store, at(-7), at(7), 50, [at(0), at(1), at(2)]);
    expect(cut).toHaveLength(51);
    expect(cut.at(-1)!.title).toBe("Dentist");
    expect(dueItems(store, at(0), at(2), 50)).toHaveLength(50);
  });

  it("datedPages zeigt im Kalender auch die 301. Seite", () => {
    const { store, databaseID } = database(many(320, 1, "Note"), false);
    expect(datedPages(store, at(0), at(0) + 7 * day, [databaseID])).toHaveLength(320);
  });

  it("homeList merkt sich, welche Gruppe nicht ganz geladen ist, und die Zusammenfassung sagt „+“", () => {
    const items = [due("late", -2), due("a", 0), due("b", 1)];
    const cut = homeList({ nowMs: NOW, due: items, cutDays: [at(-30), at(1)] });
    expect(cut.groups.map((g) => [g.id, g.cut])).toEqual([["overdue", [at(-30)]], ["today", undefined], ["tomorrow", [at(1)]]]);
    expect(homeListSummary(cut)).toBe("1+ overdue · 3+ in your list");
    expect(homeListSummary(homeList({ nowMs: NOW, due: items, cutDays: [] }))).toBe("1 overdue · 3 in your list");
  });
});
