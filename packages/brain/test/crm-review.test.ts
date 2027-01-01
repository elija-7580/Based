// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createMeeting, MemoryPersistence, WorkspaceStore } from "@based/core";
import { customersRequest, importContacts, overview, suggestContacts, timeline, updateRecord } from "../src/crm/index.js";
import { expect, it } from "vitest";

const fresh = () => new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });

it("reviews a 100-person company without merging names, private recordings or manual changes", () => {
  const store = fresh();
  const people = Array.from({ length: 100 }, (_, i) => ({
    name: i < 2 ? "Jo Example" : "Contact " + i, company: "Lunora", email: "person" + i + "@lunora.org",
  }));
  expect(importContacts(store, [...people, people[0]!])).toMatchObject({ added: 100, skipped: 1 });
  const directory = overview(store);
  expect(directory.companies).toMatchObject([{ name: "Lunora", people: 100 }]);
  const person = (i: number) => directory.people.find(p => p.email === people[i]!.email)!;
  const call = (title: string, attendees: string[], voiceNote = false) =>
    createMeeting(store, { parent: "w", title, info: { status: "ready", attendees, voiceNote } });
  call("Unclear", ["Jo Example"]);
  const privateID = call("Personal", [person(0).email!, "private@lunora.org"], true);
  const id = call("Proposal", [person(0).email!, person(2).name, "new@lunora.org"]);
  const calls = (i: number) => timeline(store, person(i).id).filter(e => e.kind === "call").map(e => e.target?.id);
  expect(calls(0)).toEqual([id]);
  expect(calls(1)).toEqual([]);
  expect(calls(2)).toEqual([id]);
  expect(customersRequest(store, { op: "suggest", seen: [], callID: privateID })).toEqual([]);

  const mail = { source: { kind: "mail" as const, id: "thread" }, email: "new@lunora.org", title: "Re: Proposal", atMs: 200 };
  const seen = [mail, { ...mail, email: person(0).email! }, { ...mail, atMs: 100, title: "Old" }, { ...mail, email: "NEW@lunora.org" }];
  expect(customersRequest(store, { op: "suggest", seen, callID: id })).toEqual([expect.objectContaining({
    email: mail.email, companyName: "Lunora", count: 2, sources: [
      mail, { email: mail.email, title: "Proposal", atMs: expect.any(Number), source: { kind: "call", id } },
    ],
  })]);
  const q = { op: "acceptSuggestion", name: "New", email: mail.email, linkCompany: true, rhythm: "crmEveryWeek" } as const;
  customersRequest(store, q);
  const added = overview(store).people.find(p => p.email === mail.email)!;
  updateRecord(store, added.id, { name: "Manual", rhythm: "crmEveryYear", companyID: null });
  expect(customersRequest(store, q)).toEqual({ id: added.id, existed: true });
  const after = overview(store);
  expect(after.people).toHaveLength(101);
  expect(after.people.find(p => p.id === added.id)).toMatchObject({ name: "Manual", rhythm: "crmEveryYear" });
  expect(after.people.find(p => p.id === added.id)?.companyID).toBeUndefined();
  expect(customersRequest(store, { op: "suggest", seen, callID: id })).toEqual([]);
});

it("keeps recurring dates distinct and ignores invalid provenance and superseded senders", () => {
  const source = { kind: "calendar", id: "series" } as const;
  const date = { email: "jo@lunora.org", title: "Weekly", source, atMs: 1 };
  const next = { ...date, atMs: 2 };
  const thread = { ...date, source: { kind: "mail", id: "series" } as const };
  expect(suggestContacts(fresh(), [
    date, date, next, { ...thread, email: "old@lunora.org" }, { ...thread, atMs: 2 },
    { ...date, atMs: NaN }, { ...date, source: { ...source, id: "" } },
  ])).toMatchObject([{ count: 3, sources: [date, next, { ...thread, atMs: 2 }] }]);
});
