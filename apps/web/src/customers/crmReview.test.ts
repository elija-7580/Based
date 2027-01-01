// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore, appendTranscript, dbops, createMeeting, trashPages } from "@based/core";
import { importContacts, updateRecord, addEntry, companyStages, createCompany, createPipeline, linkedItems, salesSummary, saveDeal, textValue, customersRequest, overview, reviewCalls } from "@based/brain/crm";
import { contactConflicts, salesCSV, contactsFromCSV, mappedCSV, peopleCSV } from "./csv.js";
import { companyGroups } from "./companyGroups.js";
import { filterCompanies } from "./model.js";
import { expect, it } from "vitest";

const fresh = () => new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });

it("reviews only the selected call, deduplicates addresses and never copies transcript text", () => {
  const store = fresh();
  const id = createMeeting(store, { parent: "w", title: "Demo" });
  const other = createMeeting(store, { parent: "w", title: "Other" });
  appendTranscript(store, other, [{ id: "c", s: 0, e: 1, t: "personal@example.org" }]);
  appendTranscript(store, id, [
    { id: "a", s: 0, e: 2, t: "Private details for A@sampleco.org, a@sampleco.org." },
    { id: "b", s: 2, e: 4, t: "draft@sampleco.org", p: true },
  ]);
  expect(customersRequest(store, { op: "suggest", seen: [] })).toEqual([]);
  const result = customersRequest(store, { op: "suggest", seen: [], callID: id });
  expect(result).toEqual([expect.objectContaining({ email: "a@sampleco.org", count: 1, sources: [
    { email: "a@sampleco.org", title: "Demo", atMs: expect.any(Number), source: { kind: "call", id } },
  ] })]);
  expect(overview(store).people).toEqual([]);
  trashPages(store, [id]);
  expect(reviewCalls(store).map(c => c.id)).not.toContain(id);
  expect(customersRequest(store, { op: "suggest", seen: [], callID: id })).toEqual([]);
});

it("schedules only the confirmed rhythm and preserves manual edits on retry", () => {
  const store = fresh();
  const q = { op: "acceptSuggestion", name: "Ada", email: "ada@sampleco.org", linkCompany: false, rhythm: "crmEveryWeek" } as const;
  customersRequest(store, q);
  customersRequest(store, { ...q, name: "Other", rhythm: "crmEveryYear", linkCompany: true });
  expect(overview(store).people).toMatchObject([{ name: "Ada", rhythm: "crmEveryWeek" }]);
  expect(overview(store).companies).toEqual([]);
});

it("hands a won deal to one linked project, including after a retry", async () => {
  const store = fresh();
  const customer = createCompany(store, { name: "Alpha" });
  const p = createPipeline(store, "Deals", "company");
  const deal = saveDeal(store, { pipelineID: p.id, recordID: customer.id }, { amount: 10 });
  if ("error" in deal) throw new Error(deal.error);
  const q = { op: "handoffDeal", rowID: deal.rowID, name: "Delivery" } as const;
  await expect(customersRequest(store, q)).rejects.toThrow("won");
  saveDeal(store, deal, { outcome: "Won" });
  const id = await customersRequest(store, q);
  expect(await customersRequest(store, { ...q, name: "Changed" })).toBe(id);
  for (const source of [customer.id, deal.rowID]) {
    expect(linkedItems(store, source).filter(item => item.type === "project")).toMatchObject([{ id, title: "Delivery" }]);
  }
});

it("separates currency totals, owners, teams, close boundaries and source rows", () => {
  const store = fresh();
  const customer = createCompany(store, { name: "Alpha" });
  const p = createPipeline(store, "Sales", "company", ["Demo", "Proposal"]);
  const fields = ["Currency", "Team", "Owner"].map(name => dbops.addProperty(store, p.id, name, "text")!);
  const start = Date.UTC(2026, 11, 1), end = Date.UTC(2027, 0, 1);
  function add(currency: string, team: string, owner: string, amount: number, closeMs: number) {
    const d = saveDeal(store, { pipelineID: p.id, recordID: customer.id }, { amount, closeMs, stage: "Demo" });
    if ("error" in d) throw new Error(d.error);
    [currency, team, owner].forEach((value, i) => dbops.setValue(store, d.rowID, fields[i]!, textValue(value)));
    return d.rowID;
  }
  const rowID = add("eur", "West", "Jo", 100, start);
  add("USD", "West", "Jo", 200, start);
  add("EUR", "East", "Jo", 400, start);
  add("EUR", "West", "Mo", 800, start);
  add("EUR", "West", "Jo", 1600, end);
  add("", "West", "Jo", 25, start);
  const report = () => salesSummary(store, start, { pipelineID: p.id, currency: "EUR", state: "open", limit: 50 },
    { fromMs: start, untilMs: end, team: "West", owner: "Jo" });
  expect(salesCSV(report().pipelines)).toContain("Sales · EUR,EUR,1,100,40,0,0,0,0");
  expect(report().detail).toMatchObject({ total: 1, rows: [{ rowID }] });
  expect(Object.fromEntries(report().pipelines.map(s => [s.currency, s.open.weighted]))).toEqual({ EUR: 40, USD: 80, Unspecified: 10 });
  saveDeal(store, { rowID }, { stage: "Proposal" });
  expect(report().pipelines.find(s => s.currency === "EUR")?.open.weighted).toBe(50);
});

it("maps only selected CSV columns and fills blanks on an unambiguous reimport", () => {
  const store = fresh();
  const csv = "Ref,Buyer,Address,Ignore\nsource:001,Jo,jo@sampleco.org,private\nsource:002,No,invalid,private";
  const mapped = mappedCSV(csv, { "External ID": "0", Name: "1", Email: "2" });
  expect(mapped).not.toContain("private");
  expect(() => mappedCSV(csv, { Name: "1", Email: "1" })).toThrow("only once");
  const parsed = contactsFromCSV(mapped);
  if ("error" in parsed) throw new Error(parsed.error);
  expect(parsed.skipped).toBe(1);
  expect(importContacts(store, parsed.rows).added).toBe(1);
  const row = { ...parsed.rows[0]!, phone: "123456", title: "Buyer", name: "Changed" };
  expect(contactConflicts([row, row], overview(store).people)).toHaveLength(2);
  expect(contactConflicts([{ ...row, email: "other@sampleco.org" }], overview(store).people)).toEqual(["Record 1: external ID and email do not match"]);
  expect(importContacts(store, [row, row])).toEqual({ added: 0, skipped: 2 });
  expect(importContacts(store, [{ ...row, email: "other@sampleco.org" }])).toEqual({ added: 0, skipped: 1 });
  expect(importContacts(store, [row])).toEqual({ added: 0, skipped: 0, updated: 1 });
  expect(importContacts(store, [{ ...row, title: "Other" }])).toEqual({ added: 0, skipped: 1 });
  expect(contactsFromCSV(peopleCSV(overview(store).people))).toMatchObject({ rows: [
    { name: "Jo", externalID: "source:001", phone: "123456", title: "Buyer" },
  ] });
  store.undo();
  expect(overview(store).people[0]?.phone).toBeUndefined();
});

it("keeps two company pipelines independent across search, archive and board changes", () => {
  const store = fresh();
  const shared = createCompany(store, { name: "Sample A" });
  createCompany(store, { name: "Sample B" });
  const archived = createCompany(store, { name: "Sample C" });
  updateRecord(store, archived.id, { archived: true });
  const pipelines = ["Sales", "Renewals"].map(name => createPipeline(store, name, "company", ["Intro", "Demo"]));
  const rows = pipelines.map((p, i) => addEntry(store, p.id, shared.id, p.stages[i]!.id));
  const groups = (i: number, query = "", archived = false) => {
    const p = pipelines[i]!;
    const data = companyStages(store, p.id);
    if (!("grouping" in data)) throw new Error("Missing assignments");
    return companyGroups(filterCompanies(data.companies, { query, archived, contacted: "any", now: Date.now() }), p, data.grouping.assignments)
      .map(g => [g.label, g.rows.map(r => r.name)]);
  };
  expect(groups(0)).toEqual([["Intro", ["Sample A"]], ["Unassigned", ["Sample B"]]]);
  expect(groups(1, "Sample A")).toEqual([["Demo", ["Sample A"]]]);
  expect(groups(0, "", true)).toEqual([["Unassigned", ["Sample C"]]]);
  const row = rows[0]!;
  if ("error" in row) throw new Error(row.error);
  saveDeal(store, row, { stage: "Demo" });
  expect(groups(0, "Sample A")).toEqual([["Demo", ["Sample A"]]]);
});
