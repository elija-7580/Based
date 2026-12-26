// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unteraufgaben in einer Aufgabe (Elija 11.12.2026): Liste aus „Sub-tasks“, neue Unteraufgabe mit „Parent task“.
import { addOption, addRow, createDatabase, createTaskTracker, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { addSubtask, fromMs, taskSubtasks } from "../src/index.js";

describe("Unteraufgaben", () => {
  it("anlegen, auflisten, Abschluss erkennen; fremde Datenbanken liefern nichts", () => {
    let t = fromMs(Date.UTC(2026, 11, 11, 8));
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const tr = createTaskTracker(store, { parent: "w" });
    const top = addRow(store, tr.databaseID, { title: "Launch" })!;
    expect(taskSubtasks(store, top)).toEqual([]);
    const a = addSubtask(store, top, " Write post ")!;
    addSubtask(store, top, "Record video");
    const list = taskSubtasks(store, top)!;
    expect(list.map((i) => i.title)).toEqual(["Write post", "Record video"]);
    expect(list.every((i) => !i.done)).toBe(true);
    const status = store.databases.get(tr.databaseID)!.properties.find((p) => p.id === tr.properties.status)!;
    setValue(store, a, status.id, pv("status", status.statusGroups!.at(-1)!.optionIDs[0]!));
    expect(taskSubtasks(store, top)![0]!.done).toBe(true);
    // 26.12.2026: im Projekt der Aufgabe, damit der Filter eines Projekts sie zeigt; ohne Projekt bleibt das Feld leer
    const project = store.databases.get(tr.databaseID)!.properties.find((p) => p.name === "Project")!;
    expect(store.blocks.get(a)!.values?.[project.id]).toBeUndefined();
    const garden = addOption(store, tr.databaseID, project.id, "Garden")!;
    setValue(store, top, project.id, pv("select", garden));
    const c = addSubtask(store, top, "Order seeds")!;
    expect(store.blocks.get(c)!.values?.[project.id]).toEqual(pv("select", garden));
    const other = createDatabase(store, { parent: "w" });
    const plain = addRow(store, other.databaseID)!;
    expect(taskSubtasks(store, plain)).toBeUndefined();
  });
});
