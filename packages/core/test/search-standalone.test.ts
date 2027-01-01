// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";

// Der Index arbeitet auch ohne Store. Schon ein indirekter Import von
// database-ops würde die Datenbankoperationen und den WorkspaceStore laden.
vi.mock("../src/store/database-ops.js", () => { throw new Error("Search must work without database operations"); });
vi.mock("../src/store/store.js", () => { throw new Error("Search must work without WorkspaceStore"); });

it("erkennt Aufgaben allein aus den Records, ohne den Store zu laden", async () => {
  const { SearchIndex } = await import("../src/search/search.js");
  const times = { createdAt: 0, updatedAt: 0 };
  const index = SearchIndex.fromRecords([
    { kind: "block", data: { id: "board", type: "databasePage", parent: "w", sk: "a0", props: { databaseID: "db", tracker: "tasks" }, ...times } },
    { kind: "database", data: { id: "db", blockID: "board", title: "Tasks", properties: [], stamp: { millis: 1, counter: 0, node: "test" }, ...times } },
    { kind: "block", data: { id: "task", type: "page", parent: "d:db", sk: "a0", text: "Projekt", ...times } },
  ]);
  expect(index.search("Projekt", { pageKind: "task" }).map(hit => hit.pageID)).toEqual(["task"]);
});
