// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Erinnerungszeit je Termin (`remind`): ein zusätzliches, optionales Feld. Termine ohne das Feld bleiben, wie sie sind.

import { describe, expect, it } from "vitest";
import { getRecord, listRecords } from "../src/agents/records.js";
import { changeWorkspaceEvent, WORKSPACE_EVENT, workspaceEvents } from "../src/calendar/index.js";
import { memoryStore } from "./helpers.js";

const hour = 3_600_000;
const startMs = Date.UTC(2027, 2, 24, 9);
const window = { fromMs: startMs - 24 * hour, toMs: startMs + 15 * 24 * hour, zone: "UTC" };
const fields = { startMs, endMs: startMs + hour, title: "Review", allDay: false, zone: "UTC" };
const saved = (store: ReturnType<typeof memoryStore>) => listRecords<Record<string, unknown>>(store, WORKSPACE_EVENT).map((r) => r.data);

describe("Workspace event reminder", () => {
  it("writes no field unless the event gets its own reminder", () => {
    const store = memoryStore();
    changeWorkspaceEvent(store, { kind: "create", fields });
    expect("remind" in saved(store)[0]!).toBe(false);
    const [event] = workspaceEvents(store, window);
    expect(event!.remind).toBeUndefined();
    // an edit from an editor that knows nothing of the field leaves the record without it
    changeWorkspaceEvent(store, { kind: "update", ref: event!.ref!, fields: { ...fields, title: "Review 2" } });
    expect("remind" in saved(store)[0]!).toBe(false);
  });

  it("keeps the event's own reminder through other edits, and clears it with null", () => {
    const store = memoryStore();
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, remind: 30 } });
    let [event] = workspaceEvents(store, window);
    expect(event!.remind).toBe(30);
    changeWorkspaceEvent(store, { kind: "update", ref: event!.ref!, fields: { ...fields, title: "Moved", startMs: startMs + hour, endMs: startMs + 2 * hour } });
    [event] = workspaceEvents(store, window);
    expect(event).toMatchObject({ title: "Moved", remind: 30 });
    changeWorkspaceEvent(store, { kind: "update", ref: event!.ref!, fields: { ...fields, remind: -1 } });
    [event] = workspaceEvents(store, window);
    expect(event!.remind).toBe(-1);
    changeWorkspaceEvent(store, { kind: "update", ref: event!.ref!, fields: { ...fields, remind: null } });
    [event] = workspaceEvents(store, window);
    expect(event!.remind).toBeUndefined();
    expect("remind" in saved(store)[0]!).toBe(false);
  });

  it("rejects values outside whole minutes from -1 to four weeks", () => {
    const store = memoryStore();
    for (const remind of [-2, 1.5, 40_321, Number.NaN, "10" as unknown as number]) {
      expect(() => changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, remind } })).toThrow();
    }
    expect(saved(store)).toEqual([]);
  });

  it("gives one occurrence of a series its own reminder and leaves the others alone", () => {
    const store = memoryStore();
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, remind: 10, recurrence: { frequency: "weekly" } } });
    const list = () => workspaceEvents(store, window);
    expect(list().map((e) => e.remind)).toEqual([10, 10, 10]);
    const second = list()[1]!;
    changeWorkspaceEvent(store, { kind: "update", ref: second.ref!, scope: "occurrence",
      fields: { ...fields, startMs: second.startMs, endMs: second.endMs, remind: 60 } });
    expect(list().map((e) => e.remind)).toEqual([10, 60, 10]);
    expect(getRecord(store, WORKSPACE_EVENT, list()[0]!.seriesID!.slice("workspace:".length))).toBeTruthy();
  });
});
