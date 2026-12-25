// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { createDatabase, keysBetween, WorkspaceStore } from "@based/core";
import { dueItems } from "../src/home/due.js";
import { isDayTitle } from "../src/home/dayPage.js";

test("Ein Name, der nur ein Datum ist, ist die Seite eines Tages", () => {
  for (const t of ["@May 14, 2026", "May 14", "June 2026", "Thursday, May 14, 2026", "Do, 14. Mai 2026", "14. März", "2026-05-14", "14.05.2026", "5/14/2026", "@May 14, 2026 9:00 AM", "@May 14, 2026 → May 16, 2026", "1st January 2027"])
    expect(isDayTitle(t), t).toBe(true);
  for (const t of ["", "Untitled", "May", "2026", "Tax return 2025", "Review May 14", "May 14 launch", "14", "1.2", "Call Mai Nguyen", "Sun protection", "March 3 miles", "Pay rent"])
    expect(isDayTitle(t), t).toBe(false);
});

test("Tagesseiten einer Datenbank mit Datum und Status sind nicht überfällig, die übrigen Zeilen schon", () => {
  const store = new WorkspaceStore({ node: "test" });
  const { databaseID } = createDatabase(store, { parent: "w", title: "Daily", viewType: "board", sampleRows: 0, undoable: false });
  const db = structuredClone(store.databases.get(databaseID)!);
  db.properties.push({ id: "day", name: "Date", type: "date" });
  const at = Date.now() - 3 * 86_400_000, keys = keysBetween(2, undefined, undefined);
  store.transact("rows", (tx) => {
    tx.put({ kind: "database", data: db });
    ["@May 14, 2026", "File the tax return"].forEach((text, i) => tx.put({ kind: "block", data: { id: "r" + i, type: "page", parent: "d:" + databaseID, sk: keys[i]!, text, createdAt: 0, updatedAt: 0,
      values: { day: { date: { _0: { start: (at - 978_307_200_000) / 1000, includeTime: false } } } } as never } }));
  }, { undoable: false });
  expect(dueItems(store, 0, Date.now()).map((d) => d.title)).toEqual(["File the tax return"]);
});
