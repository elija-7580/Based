// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Polish 12.12.2026: Offene Aufgaben ohne Datum aus Tasks stehen auf Home unter „No date“.
import { addRow, ensureWorkspaceTasks, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { homeItemTime, homeList, openTasks } from "../src/home/index.js";

describe("openTasks", () => {
  it("liefert offene Aufgaben ohne Datum aus dem Tracker, neueste zuerst; mit Datum oder erledigt nicht", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const t = ensureWorkspaceTasks(store)!;
    const db = store.databases.get(t.databaseID)!;
    const status = db.properties.find((p) => p.type === "status")!;
    const due = db.properties.find((p) => p.type === "date" && /due/i.test(p.name))!;
    const doneOption = status.statusGroups!.at(-1)!.optionIDs[0]!;
    addRow(store, t.databaseID, { title: "First" });
    const dated = addRow(store, t.databaseID, { title: "Dated" })!;
    setValue(store, dated, due.id, pv("date", { start: 0, includeTime: false }));
    const finished = addRow(store, t.databaseID, { title: "Finished" })!;
    setValue(store, finished, status.id, pv("status", doneOption));
    addRow(store, t.databaseID, { title: "Second" });
    const open = openTasks(store);
    expect(open.map((o) => o.title)).toEqual(["Second", "First"]);
    expect(open.every((o) => o.undated)).toBe(true);

    const l = homeList({ nowMs: Date.now(), open });
    expect(l.groups.map((g) => [g.id, g.label])).toEqual([["open", "No date"]]);
    expect(l.items.map((i) => i.title)).toEqual(["Second", "First"]);
    expect(l.items[0]).toMatchObject({ kind: "due", canDone: true });
    expect(homeItemTime(l.items[0]!, Date.now())).toBe("");
  });
});
