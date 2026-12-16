// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { appendTranscript, createMeeting, createPage, createTaskTracker, rowsOf, setMeetingStatus, trashPages } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, WorkspaceTools, domain } from "../src/index.js";
import { createContact, ensureSpace, personItem } from "../src/crm/index.js";
import { memoryStore } from "./helpers.js";

function fixture() {
  const store = memoryStore();
  const tools = new WorkspaceTools(store);
  ensureSpace(store);
  const email = "dana@example.org";
  const person = createContact(store, { name: "Dana", email }).id;
  const page = createPage(store, { title: "Demo" });
  const call = createMeeting(store, { parent: "b:" + page, info: { status: "processing", attendees: ["Dana <Dana@example.org>"] } });
  appendTranscript(store, call, [{ id: "a1", s: 67, e: 71, t: "I'll send pricing today and prepare onboarding." }]);
  setMeetingStatus(store, call, "done");
  const tracker = createTaskTracker(store, { parent: "w" });
  const args = { meeting_id: call, database_id: tracker.databaseID, title: "Send pricing", source_quote: "send pricing today", contact_email: email };
  const submit = (changes = {}) => tools.callSync("call_follow_up", { ...args, ...changes });
  return { store, tools, call, page, person, submit, count: () => rowsOf(store, tracker.databaseID).length };
}

describe("Call commitments", () => {
  it("links evidence, task and verified contact, deduplicates retries and keeps separate promises", () => {
    const { submit, store, tools, call, person, count } = fixture();
    expect(tools.callSync("read_meeting", { id: call }).text).toContain("Dana <Dana@example.org>");
    const result = submit();
    expect(result.isError, result.text).toBe(false);
    expect(result.text).toContain("1:07");
    expect(submit({ title: "Resend pricing" }).text).toContain("Found existing");
    expect(count()).toBe(1);
    const edges = domain.objectLinks(store).map((l) => l.data);
    expect(edges).toHaveLength(3);
    const taskID = edges.find((e) => e.a.id === call && e.b.type === "task")!.b.id;
    expect(domain.callTaskSource(store, call, taskID)).toEqual({ segmentID: "a1", seconds: 67 });
    expect(JSON.stringify(edges)).not.toContain("send pricing today");
    expect(edges.some((e) => e.a.id === call && e.b.id === person)).toBe(true);
    expect(submit({ title: "Prepare onboarding", source_quote: "prepare onboarding" }).isError).toBe(false);
    expect(count()).toBe(2);
  });
  it("refuses invented evidence, wrong recipients and trashed calls, and supports undo", () => {
    const { submit, store, tools, page, count } = fixture();
    expect(submit({ source_quote: "promise a discount" }).isError).toBe(true);
    expect(submit({ contact_email: "ana@example.org" }).isError).toBe(true);
    expect(count()).toBe(0);
    expect(submit().isError).toBe(false);
    expect(tools.callSync("undo_last", {}).isError).toBe(false);
    expect(count()).toBe(0);
    expect(domain.objectLinks(store)).toHaveLength(0);
    trashPages(store, [page]);
    expect(submit().isError).toBe(true);
  });
  it("requires access to both pages and databases", () => {
    const { store } = fixture();
    for (const group of ["pages", "databases"] as const) {
      expect(new WorkspaceTools(store, { groups: [group] }).specs.some((s) => s.name === "call_follow_up")).toBe(false);
    }
  });
});

describe("Confirmed sending", () => {
  it("respects existing reverse links and skips tasks with more than one linked contact", () => {
    const { store, person, call, submit } = fixture();
    domain.linkObjects(store, person, call);
    expect(submit().isError).toBe(false);
    const list = () => domain.openCallTasks(store, "dana@example.org");
    expect(list()).toHaveLength(1);
    const other = createContact(store, { name: "Team", email: "team@example.org" }).id;
    domain.linkObjects(store, list()[0]!.taskID, other);
    expect(list()).toEqual([]);
  });
  it("only updates the selected recipient and task once, in one undo step", () => {
    const { store, person, submit } = fixture();
    expect(submit().isError).toBe(false);
    const ctx: domain.CommandContext = { store, agents: new AgentStore(store), actor: { kind: "user" }, permissions: new Set(["tasks.write"]) };
    const email = "dana@example.org";
    const list = () => domain.openCallTasks(store, email);
    const selected = list()[0]!;
    expect(selected).toMatchObject({ title: "Send pricing", personID: person });
    const contact = () => personItem(store, store.blocks.get(person)!).lastMs;
    const before = contact();
    const at = Date.UTC(2026, 11, 14);
    expect(domain.finishCallTask(ctx, "other@example.org", selected, at)).toBe(false);
    expect(domain.finishCallTask({ ...ctx, actor: { kind: "agent" } }, email, selected, at)).toBe(false);
    expect(domain.finishCallTask(ctx, email, { ...selected, title: "different" }, at)).toBe(false);
    expect(contact()).toBe(before);
    expect(domain.finishCallTask(ctx, email, selected, at)).toBe(true);
    expect(contact()).toBe(at);
    expect(list()).toEqual([]);
    expect(domain.finishCallTask(ctx, email, selected, at + 1000)).toBe(false);
    store.undo();
    expect(list()).toHaveLength(1);
    expect(contact()).toBe(before);
  });
});
