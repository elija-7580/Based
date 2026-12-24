// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { addRow, ensureWorkspaceTasks, type JSONValue } from "@based/core";
import { AgentStore, Permissions, WorkspaceTools, openToolRequests } from "../src/index.js";
import { executeTool } from "../src/engine.js";
import { workspaceEvents } from "../src/calendar/workspace.js";
import { memoryStore } from "./helpers.js";

const start = "2026-12-18T09:30+01:00", end = "2026-12-18T10:30+01:00";
const draft = { title: "Client review", location: "Wien", start, end };
const date = "2026-12-18";
const find = "workspace_calendar_find", free = "workspace_calendar_free";
const create = "workspace_calendar_create_event", edit = "workspace_calendar_update_event", remove = "workspace_calendar_delete_event";

function setup() {
  const store = memoryStore();
  const tools = new WorkspaceTools(store, { groups: ["pages"] });
  const call = (name: string, args: JSONValue) => {
    const r = tools.callSync(name, args);
    expect(r.isError, r.text).toBe(false);
    return JSON.parse(r.text) as { event: { ref: string }; events: { ref: string }[]; slots: { start: string; end: string }[] };
  };
  return { store, tools, call };
}

describe("Based calendar tools shared by chat, background agents and MCP", () => {
  it("finds linked tasks, preserves untouched fields and rejects stale or foreign refs", () => {
    const { call, tools, store } = setup();
    const db = ensureWorkspaceTasks(store)!;
    const taskID = addRow(store, db.databaseID, { title: "Prepare report" })!;
    const { ref } = call(create, { ...draft, taskID }).event;
    const from = "2026-12-18T08:55Z";
    expect(call(find, { from, taskID, query: "WIE" }).events).toMatchObject([{ ref, start: "2026-12-18T08:30:00.000Z", taskID }]);
    expect(call(find, { from, taskID: "unrelated" }).events).toEqual([]);
    const after = call(edit, { ref, title: "Prep" }).event;
    expect(after).toMatchObject({ title: "Prep", taskID, location: "Wien" });
    expect(after.ref).not.toEqual(ref);
    expect(tools.callSync(edit, { ref, title: "stale" }).isError).toBe(true);
    expect(tools.callSync(remove, { ref: "https://server.invalid/foo.ics" }).isError).toBe(true);
    call(edit, { ref: after.ref, taskID: "", location: "" });
    expect(workspaceEvents(store)[0]).not.toHaveProperty("taskID");
    expect(workspaceEvents(store)[0]).not.toHaveProperty("location");
    expect(tools.callSync(create, { ...draft, taskID: "unknown" }).isError).toBe(true);
  });

  // Elija, 24.12.2026: der Agent soll alles können, was die Oberfläche kann – auch die Erinnerung je Termin (PR 353).
  it("sets, changes and clears the reminder of an event", () => {
    const { call, tools, store } = setup();
    const made = call(create, { ...draft, remind: 30 }).event as unknown as { ref: string; remind?: number };
    expect(made.remind).toBe(30);
    const off = call(edit, { ref: made.ref, remind: -1 }).event as unknown as { ref: string; remind?: number };
    expect(off.remind).toBe(-1);
    const cleared = call(edit, { ref: off.ref, remindDefault: true }).event as unknown as { ref: string; remind?: number };
    expect(cleared).not.toHaveProperty("remind");
    expect(workspaceEvents(store)[0]).not.toHaveProperty("remind");
    expect(tools.callSync(edit, { ref: cleared.ref, remind: 99999 }).isError).toBe(true);
  });

  it("merges overlapping events within half-open bounds and returns exact non-overlapping UTC suggestions", () => {
    const { call } = setup();
    call(create, { ...draft, start: "2026-12-18T07:00Z", end: "2026-12-18T08:00Z" });
    call(create, draft);
    call(create, { ...draft, start: "2026-12-18T09:00Z", end: "2026-12-18T10:00Z" });
    call(create, { ...draft, start: "2026-12-18T10:30Z", end: "2026-12-18T13:00Z" });
    const range = { from: "2026-12-18T08:00Z", to: "2026-12-18T12:00Z" };
    expect(call(free, range).slots).toEqual([
      { start: "2026-12-18T08:00:00.000Z", end: "2026-12-18T08:30:00.000Z" },
      { start: "2026-12-18T10:00:00.000Z", end: "2026-12-18T10:30:00.000Z" },
    ]);
    expect(call(free, { ...range, durationMinutes: 31 }).slots).toEqual([]);
    expect(call(find, { ...range, limit: 1, offset: 1 })).toMatchObject({ events: [{ start: "2026-12-18T09:00:00.000Z" }], nextOffset: 2 });
  });

  it("respects local all-day bounds and rejects missing offsets, invalid days, mixed types and nonpositive ranges", () => {
    const { call, store, tools } = setup();
    for (const invalid of [{ start: "2026-02-30", end: "2026-03-01" }, { start: "2026-12-18T09:30" }, { start: date }, { start: end }, { title: "   " }]) {
      expect(tools.callSync(create, { ...draft, ...invalid }).isError).toBe(true);
    }
    expect(tools.callSync(free, { from: start, to: end, durationMinutes: 0 }).isError).toBe(true);
    expect(workspaceEvents(store)).toHaveLength(0);
    const next = "2026-12-19";
    expect(call(create, { ...draft, start: date, end: next }).event).toMatchObject({ allDay: true, start: date, end: next });
    expect(call(free, { from: date, to: next }).slots).toEqual([]);
    expect(call(find, { from: next }).events).toEqual([]);
  });

  it("previews and undoes changes and checks the revision again when a deletion is approved", () => {
    const { call, tools, store } = setup();
    expect(tools.callSync(create, { ...draft, dry_run: true }).isError).toBe(false);
    expect(workspaceEvents(store)).toHaveLength(0);
    const { ref } = call(create, draft).event;
    const undo = tools.callSync(edit, { ref, title: "Scratch" }).undo!;
    expect(tools.undoByToken(undo).isError).toBe(false);
    expect(workspaceEvents(store)[0]?.title).toBe(draft.title);
    expect(tools.callSync(remove, { ref }).text).toContain("Asked the user");
    const request = () => openToolRequests(new AgentStore(store).runs())[0]!;
    const first = request();
    expect(first.question).toContain(draft.title);
    const updated = call(edit, { ref, title: "Rescheduled" }).event;
    tools.resolveRequest(first.id, true);
    expect(workspaceEvents(store)[0]?.title).toBe("Rescheduled");
    tools.callSync(remove, { ref: updated.ref });
    expect(tools.resolveRequest(request().id, true).isError).toBe(false);
    expect(workspaceEvents(store)).toHaveLength(0);
  });

  it("respects restrictions on overlapping calendar reads without extending grants", () => {
    const deny = Permissions.from("deny based.calendar_events");
    for (const tool of [find, free]) expect(deny.ruleVerdict({ tool: "based." + tool })?.effect).toBe("deny");
    const ask = Permissions.from("ask based.workspace_calendar_*");
    expect(ask.ruleVerdict({ tool: "based.calendar_events" })?.effect).toBe("ask");
    expect(Permissions.from("allow based.calendar_events").ruleVerdict({ tool: "based." + find })).toBeUndefined();
  });

  it("unwraps the gateway before project rules, asks for edits and never silently deletes", async () => {
    const { store, tools } = setup();
    const host = tools.host();
    expect(tools.callSync("more_tools", { query: "calendar" }).text).toContain(free);
    const invoke = (name: string, args: JSONValue, policy: Parameters<typeof executeTool>[2]) =>
      executeTool(host, { id: "call", name: "run_tool", arguments: { name, args } }, policy, new AbortController().signal, () => {});
    expect((await invoke(find, { from: date }, { mode: "askEdits" })).isError).toBe(false);
    expect((await invoke(find, {}, { mode: "free", rules: (c) => c.name === find ? "deny" : "allow" })).isError).toBe(true);
    expect((await invoke(create, draft, { mode: "askEdits" })).isError).toBe(true);
    expect(workspaceEvents(store)).toHaveLength(0);
    expect((await invoke(create, draft, { mode: "askEdits", approve: async () => true })).isError).toBe(false);
    const deletion = await invoke(remove, { ref: workspaceEvents(store)[0]!.ref! }, { mode: "free", rules: () => "allow" });
    expect(deletion.text).toContain("Asked the user");
    expect(workspaceEvents(store)).toHaveLength(1);
  });
});
