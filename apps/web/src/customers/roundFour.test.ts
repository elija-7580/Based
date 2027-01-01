// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore, dbops, trashPages } from "@based/core";
import { dealHeaders, dealsCSV, dealsFromCSV, mappedCSV } from "./csv.js";
import { P, companyStages, deals, transferDeals, exportDeals, createPipeline, customersRequest, importContacts, linkedItems, overview, raw, saveDeal, type ReviewAction } from "@based/brain/crm";
import { expect, it } from "vitest";

function fixture() {
  const store = new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() });
  importContacts(store, ["jo", "bea"].map(name => ({ name, email: name + "@lunora.org" })));
  const customer = overview(store).companies[0]!;
  const pipeline = createPipeline(store, "Sales", "company", ["Lead", "Demo"]);
  const deal = saveDeal(store, { pipelineID: pipeline.id, recordID: customer.id }, { stage: "Lead" });
  if ("error" in deal) throw new Error(deal.error);
  return { store, customer, pipeline, deal };
}

it("reviews one colleague pair and one stage hint without editing the deal or copying a message", () => {
  const { store, deal, pipeline } = fixture();
  const seen = ["jo", "bea", "bea"].map(name => ({ email: name + "@lunora.org", source: { kind: "calendar" as const, id: "ev" }, title: "Demo", atMs: 42 }));
  const review = () => (customersRequest(store, { op: "reviewSuggestions", seen }) as { actions: ReviewAction[] }).actions;
  const before = store.revision;
  const actions = review();
  expect(actions).toHaveLength(2);
  expect(actions[0]?.deal).toMatchObject({ rowID: deal.rowID, stage: "Lead", candidate: "Demo" });
  expect(store.revision).toBe(before);
  const pair = actions[1]!;
  customersRequest(store, { op: "link", fromID: pair.person.id, toID: pair.colleague!.id, type: "crmRelColleague" });
  expect(review()).toHaveLength(1);
  saveDeal(store, { pipelineID: pipeline.id, recordID: overview(store).companies[0]!.id }, {});
  expect(review()).toEqual([]);
});

it("creates one assigned, dated kickoff task and respects edits and cancellation on retries", async () => {
  const { store, customer, deal } = fixture();
  saveDeal(store, deal, { outcome: "Won" });
  const q = { op: "handoffDeal", rowID: deal.rowID, name: "Delivery", kickoffDay: "2027-01-03" } as const;
  await expect(customersRequest(store, { ...q, kickoffDay: "2027-02-31" })).rejects.toThrow("valid");
  expect(linkedItems(store, customer.id)).toEqual([]);
  const id = await customersRequest(store, q);
  const tasks = () => linkedItems(store, customer.id).filter(r => r.type === "task");
  expect(tasks()).toMatchObject([{ dueMs: expect.any(Number) }]);
  const row = store.blocks.get(tasks()[0]!.id)!;
  const assignee = store.databases.get(row.parent.slice(2))!.properties.find(p => p.type === "person")!;
  expect(raw(row.values?.[assignee.id], "person")).toEqual(["me"]);
  dbops.setRowTitle(store, row.id, "Changed");
  expect(await customersRequest(store, q)).toBe(id);
  expect(tasks()).toMatchObject([{ title: "Changed" }]);
  trashPages(store, [row.id]);
  expect(await customersRequest(store, q)).toBe(id);
  expect(tasks()).toEqual([]);
});

it("previews mapped deals, rechecks relationships, round trips currency and undoes the batch", () => {
  const { store, pipeline, customer } = fixture();
  const csv = "Record ID,Deal Name,Company domain,Deal Stage,Amount,Deal Owner,Currency,Status,Private\n7,Renewal,lunora.org,Demo,250,Jo,eur,Won,hidden\n8,Missing,nobody.org,Demo,125,Mo,USD,Open,hidden";
  const rows = dealsFromCSV(mappedCSV(csv, Object.fromEntries(dealHeaders.map((name, i) => [name, String(i)]))));
  const before = store.revision;
  const preview = transferDeals(store, pipeline.id, rows);
  expect(store.revision).toBe(before);
  expect(preview).toMatchObject({ added: 1, skipped: 1, conflicts: ["Record 2: missing or ambiguous customer"] });
  expect(transferDeals(store, pipeline.id, rows, preview.revision)).toMatchObject({ added: 1, skipped: 1 });
  expect(() => transferDeals(store, pipeline.id, rows, preview.revision)).toThrow("Refresh");
  expect(deals(store, 0).find(d => d.title === "Renewal")).toMatchObject({ amount: 250, owner: "Jo", currency: "EUR", state: "won", recordID: customer.id });
  const result = dealsCSV(exportDeals(store, pipeline.id));
  expect(result).not.toContain("hidden");
  expect(transferDeals(store, pipeline.id, dealsFromCSV(result), store.revision)).toMatchObject({ added: 0, updated: 0, conflicts: [] });
  expect(transferDeals(store, pipeline.id, [{ ...rows[0]!, owner: "Other" }], store.revision).conflicts).toHaveLength(1);
  store.undo();
  expect(deals(store, 0)).toHaveLength(1);
});

it("uses the board's live stage name and drops deleted stage assignments without dropping companies", () => {
  const { store, pipeline, customer } = fixture();
  const id = pipeline.stages[0]!.id;
  dbops.updateOption(store, pipeline.id, P.stage, id, option => { option.name = "Discovery"; });
  expect(companyStages(store, pipeline.id)).toMatchObject({
    pipelines: [{ stages: [{ id, name: "Discovery" }, { name: "Demo" }] }],
    grouping: { assignments: [[customer.id, [id]]] },
  });
  dbops.deleteOption(store, pipeline.id, P.stage, id);
  expect(companyStages(store, pipeline.id)).toMatchObject({ companies: [{ id: customer.id }], grouping: { assignments: [] } });
});

it("reviews explicit amounts and known owners with their own source, without changing manual values", () => {
  const { store, pipeline, deal, customer } = fixture();
  const currency = dbops.addProperty(store, pipeline.id, "Currency", "text")!;
  const owner = dbops.addProperty(store, pipeline.id, "Owner", "select")!;
  const current = dbops.addOption(store, pipeline.id, owner, "Ada")!;
  dbops.addOption(store, pipeline.id, owner, "Jo");
  dbops.setValue(store, deal.rowID, currency, dbops.pv("text", "EUR"));
  dbops.setValue(store, deal.rowID, owner, dbops.pv("select", current));
  saveDeal(store, deal, { amount: 25 });
  const review = (...titles: string[]) => {
    const seen = titles.map((title, i) => ({ email: "jo@lunora.org", source: { kind: "mail" as const, id: "m" + i }, title, atMs: i + 1 }));
    return (customersRequest(store, { op: "reviewSuggestions", seen }) as { actions: ReviewAction[] }).actions;
  };
  const before = store.revision;
  const amount = "Deal amount: EUR 50.25", proposed = "Deal owner: Jo";
  expect(review(amount, proposed, amount)).toMatchObject([
    { event: { source: { id: "m2" }, atMs: 3 }, deal: { field: "amount", current: "Amount: EUR 25", candidate: "EUR 50.25" } },
    { event: { source: { id: "m1" }, atMs: 2 }, deal: { field: "owner", current: "Owner: Ada", candidate: "Jo" } },
  ]);
  expect(review("Deal amount: USD 50", "Deal amount: EUR 1,000", "Deal amount: EUR 25", "Deal owner: Ada", "Deal owner: Alex")).toEqual([]);
  expect(store.revision).toBe(before);
  expect(deals(store, 0)[0]).toMatchObject({ amount: 25, owner: "Ada" });
  const other = dbops.addOption(store, pipeline.id, owner, "Other")!;
  dbops.updateOption(store, pipeline.id, owner, other, option => { option.name = "JO"; });
  expect(review(proposed)).toEqual([]);
  saveDeal(store, { pipelineID: pipeline.id, recordID: customer.id }, {});
  expect(review(amount)).toEqual([]);
});

it("does not attribute one shared meeting to separate companies' deals", () => {
  const { store, pipeline, customer } = fixture();
  importContacts(store, [{ name: "Sam", email: "sam@otherfirm.org" }]);
  const second = overview(store).companies.find(c => c.id !== customer.id)!;
  saveDeal(store, { pipelineID: pipeline.id, recordID: second.id }, { stage: "Lead" });
  const seen = ["jo@lunora.org", "sam@otherfirm.org"].map(email => ({
    email, title: "Demo", atMs: 42, source: { kind: "calendar" as const, id: "shared" },
  }));
  expect(customersRequest(store, { op: "reviewSuggestions", seen })).toMatchObject({ actions: [] });
});
