// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Aufgabe nennt ihre Termine (Astra, 26.12.2026, Befund 14).
import { addRow, ensureWorkspaceTasks } from "@based/core";
import { describe, expect, it } from "vitest";
import { changeWorkspaceEvent, workspaceEventByID, workspaceEventsOfTask } from "../src/calendar/index.js";
import { memoryStore } from "./helpers.js";

const hour = 3_600_000, startMs = Date.UTC(2027, 2, 24, 9);
const fields = { startMs, endMs: startMs + hour, title: "Write", allDay: false, zone: "UTC" };

describe("Termine einer Aufgabe", () => {
  it("nach Beginn sortiert, eine Reihe einmal, fremde nicht", () => {
    const store = memoryStore();
    const { databaseID } = ensureWorkspaceTasks(store)!;
    const task = addRow(store, databaseID, { title: "Post" })!, other = addRow(store, databaseID, { title: "Other" })!;
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, title: "Later", startMs: startMs + 48 * hour, endMs: startMs + 49 * hour, taskID: task, recurrence: { frequency: "weekly" } } });
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, taskID: task } });
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, title: "Else", taskID: other } });
    changeWorkspaceEvent(store, { kind: "create", fields });
    const list = workspaceEventsOfTask(store, task, startMs);
    expect(list.map((e) => e.title)).toEqual(["Write", "Later"]);
    expect(workspaceEventByID(store, list[0]!.id)?.title).toBe("Write");
    expect(workspaceEventsOfTask(store, "nothing", startMs)).toEqual([]);
  });
});
