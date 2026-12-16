// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { domain } from "@based/brain";
import { createContact, timeline } from "@based/brain/crm";
import {
  appendTranscript, createMeeting, createPage, meetingTranscript, MemoryPersistence, replaceTranscript, rowsOf,
  setMeetingStatus, trashPages, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore,
} from "@based/core";
import { describe, expect, it } from "vitest";
import { matchCalls } from "../customers/model.js";
import { callsRequest, type CallListItem } from "../worker/calls.js";
import { setJump, takeJump } from "./jump.js";

function fixture() {
  const store = new WorkspaceStore({ node: "meeting", persistence: new MemoryPersistence() });
  const email = "dana@example.org";
  const person = createContact(store, { email, name: "Dana" });
  const page = createPage(store, { title: "Meeting" });
  const id = createMeeting(store, { title: "Pilot", parent: "b:" + page, info: {
    status: "done", attendees: ["Dana <DANA@example.org>", "Dana", "No match <unknown@example.org>"],
  } });
  const quote = "Ich schicke das Angebot für sechs Plätze.";
  const first = { id: "a", s: 0, e: 2, sp: "me", t: quote };
  const last = { ...first, id: "b", s: 4, e: 8 };
  appendTranscript(store, id, [first, last]);
  const request = { op: "followUp" as const, id, segmentID: last.id, quote, title: "Angebot schicken", contact: { id: person.id, email } };
  const submit = () => callsRequest(store, request) as { taskID: string; created: boolean; title: string };
  const source = (taskID: string) => callsRequest(store, { op: "followUpSource", id, taskID });
  return { store, email, person, page, id, first, last, request, submit, source };
}

describe("Meeting follow-ups in the worker", () => {
  it("keeps the exact segment, task and contact connected through retries and undo, even for two identical phrases", () => {
    const { store, id, request, person, email, submit, source, first, last } = fixture();
    expect(callsRequest(store, { op: "contacts", id })).toEqual([{ id: person.id, email, name: "Dana" }]);
    const saved = submit();
    expect(saved).toMatchObject({ created: true, title: request.title });
    expect(source(saved.taskID)).toEqual({ segmentID: "b", seconds: 4 });
    expect(submit()).toEqual({ ...saved, created: false });
    expect(rowsOf(store, WORKSPACE_TASKS_DATABASE_ID)).toHaveLength(1);
    expect(domain.openCallTasks(store, email)).toEqual([expect.objectContaining({
      taskID: saved.taskID, personID: person.id, source: "Pilot · Follow-up · 0:04",
    })]);
    expect(JSON.stringify(domain.objectLinks(store))).not.toContain(request.quote);
    expect(meetingTranscript(store, id)).toEqual([first, last]);
    store.undo();
    expect(domain.openCallTasks(store, email)).toHaveLength(0);
    expect(source(saved.taskID)).toBeUndefined();
    expect(store.blocks.has(saved.taskID)).toBe(false);
    expect(meetingTranscript(store, id)).toEqual([first, last]);
  });

  it("rejects partial or stale sources and changed contacts without leaving tasks or links", () => {
    const { store, id, request, submit, email, page } = fixture();
    expect(() => callsRequest(store, { ...request, quote: "sechs Plätze" })).toThrow("transcript changed");
    expect(() => callsRequest(store, { ...request, segmentID: "not-real" })).toThrow("transcript changed");
    expect(() => callsRequest(store, { ...request, contact: { id: "other", email } })).toThrow("contact changed");
    setMeetingStatus(store, id, "processing");
    expect(submit).toThrow("final transcript");
    setMeetingStatus(store, id, "done");
    trashPages(store, [page]);
    expect(submit).toThrow("final transcript");
    expect(domain.objectLinks(store)).toEqual([]);
    expect(store.databases.has(WORKSPACE_TASKS_DATABASE_ID)).toBe(false);
  });

  it("does not guess a source when a replacement transcript reuses a segment ID", () => {
    const { store, id, last, submit, source } = fixture();
    const { taskID } = submit();
    replaceTranscript(store, id, [{ ...last, t: "Eine völlig andere Aussage." }]);
    expect(source(taskID)).toBeUndefined();
  });

  it("restores the original source from Connected without undoing a later edit", () => {
    const { store, id, email, submit, source } = fixture();
    const { taskID } = submit();
    const token = domain.unlinkWithUndo(store, taskID, id)!;
    expect(source(taskID)).toBeUndefined();
    expect(domain.openCallTasks(store, email)).toEqual([]);
    const later = createPage(store, { title: "Later edit" });
    expect(domain.undoUnlink(fixture().store, token)).toBe(false);
    expect(domain.undoUnlink(store, token)).toBe(true);
    expect(domain.undoUnlink(store, token)).toBe(false);
    expect(source(taskID)).toEqual({ segmentID: "b", seconds: 4 });
    expect(domain.openCallTasks(store, email)[0]?.taskID).toBe(taskID);
    expect(store.blocks.has(later)).toBe(true);
  });

  it("does not overwrite a new relationship when an old Undo toast is clicked", () => {
    const { store, id, submit, source } = fixture();
    const { taskID } = submit();
    const token = domain.unlinkWithUndo(store, id, taskID)!;
    domain.linkObjects(store, taskID, id, "New link");
    expect(domain.undoUnlink(store, token)).toBe(false);
    expect(source(taskID)).toBeUndefined();
    expect(domain.objectLinks(store).some((l) => l.data.label === "New link")).toBe(true);
  });

  it("keeps imported attendee labels, rejects stale edits and hides removed attendees’ tasks in Mail", () => {
    const { store, id, email, submit, first, last } = fixture();
    const { taskID } = submit();
    const expected = [...store.blocks.get(id)!.props!.meeting!.attendees!];
    const edit = (attendees: string[]) => callsRequest(store, { op: "attendees", id, expected, attendees });
    expect(() => edit([...expected, "invalid"])).toThrow("email");
    expect(() => edit([...expected, email])).toThrow("email");
    const attendees = [...expected.slice(1), "new@example.org"];
    expect(edit(attendees)).toBe(true);
    expect(() => edit([])).toThrow("Attendees changed");
    expect(store.blocks.get(id)?.props?.meeting?.attendees).toEqual(attendees);
    expect(meetingTranscript(store, id)).toEqual([first, last]);
    expect(domain.openCallTasks(store, email)).toEqual([]);
    store.undo();
    expect(store.blocks.get(id)?.props?.meeting?.attendees).toEqual(expected);
    expect(domain.openCallTasks(store, email)[0]?.taskID).toBe(taskID);
  });

  it("supports a first utterance at zero without assigning a contact", () => {
    const { store, id, request, source, email } = fixture();
    const { taskID } = callsRequest(store, {
      op: "followUp", id, segmentID: "a", quote: request.quote, title: request.title,
    }) as { taskID: string };
    expect(source(taskID)).toEqual({ segmentID: "a", seconds: 0 });
    expect(domain.openCallTasks(store, email)).toHaveLength(0);
    setJump(id, { taskID });
    expect(takeJump("other")).toBeUndefined();
    expect(takeJump(id)).toEqual({ taskID });
    expect(takeJump(id)).toBeUndefined();
    setJump(id, 0);
    expect(takeJump(id)).toBe(0);
  });
});

describe("Event notes", () => {
  const q = { op: "eventNotes" as const, eventID: "not-saved-private-event-id", startMs: Date.UTC(2026, 11, 18, 11), title: "Pilot review" };
  const open = (s: WorkspaceStore, patch: Partial<typeof q> = {}) => callsRequest(s, { ...q, ...patch }) as { id: string; pageID: string } | undefined;

  it("matches attendees added to new notes by full address in the meeting and both CRM views", () => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const { id } = open(store)!;
    const p = { name: "Dana", email: "dana@example.org" };
    const person = createContact(store, p);
    const list = () => matchCalls(callsRequest(store, { op: "list" }) as CallListItem[], [p]);
    const history = () => timeline(store, person.id).filter((e) => e.kind === "call");
    const wrong = ["xdana@example.org"];
    callsRequest(store, { op: "attendees", id, expected: [], attendees: wrong });
    expect(callsRequest(store, { op: "contacts", id })).toEqual([]);
    expect(list()).toEqual([]);
    expect(history()).toEqual([]);
    callsRequest(store, { op: "attendees", id, expected: wrong, attendees: [p.email] });
    expect(callsRequest(store, { op: "contacts", id })).toEqual([{ ...p, id: person.id }]);
    expect(list()).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(store.blocks.get(id)?.props?.meeting?.status).toBe("ready");
  });

  it("reopens the same occurrence on every click, preserves edits and starts no recording", () => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const initial = open(store)!;
    expect(store.blocks.get(initial.id)?.props?.meeting).toEqual({ status: "ready" });
    expect(store.containingPage(initial.id)).toBe(initial.pageID);
    expect(JSON.stringify([...store.blocks.values()])).not.toContain(q.eventID);
    callsRequest(store, { op: "rename", id: initial.id, title: "Edited title" });
    const revision = store.revision;
    expect(open(store, { title: "Changed event" })).toEqual(initial);
    expect(store.revision).toBe(revision);
    expect(store.blocks.get(initial.id)?.text).toBe("Edited title");
    expect(open(store, { startMs: q.startMs + 86400000 })).not.toEqual(initial);
    expect(open(store, { eventID: "different" })).not.toEqual(initial);
    expect(callsRequest(store, { op: "list" })).toHaveLength(3);
  });

  it("never duplicates or restores trashed notes and creation is a single undo", () => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const initial = open(store)!;
    trashPages(store, [initial.pageID]);
    const revision = store.revision;
    expect(open(store)).toBeUndefined();
    expect(store.revision).toBe(revision);
    store.undo();
    expect(open(store)).toEqual(initial);
    store.undo();
    expect(store.blocks.has(initial.id)).toBe(false);
    expect(store.blocks.has(initial.pageID)).toBe(false);
    expect(() => open(store, { startMs: NaN })).toThrow();
    expect(() => open(store, { eventID: " " })).toThrow();
  });
});
