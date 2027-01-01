// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore, dbops, trashPages } from "@based/core";
import { addEntry, companyStages, createCompany, createPipeline, importContacts, overview, suggestContacts, type Encounter } from "@based/brain/crm";
import { expect, it } from "vitest";
import { companyGroups } from "./companyGroups.js";

const fresh = () => new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });

it("groups only visible rows and handles repeated deals, renames and removed pipelines", () => {
  const store = fresh();
  const a = createCompany(store, { name: "Alpha" });
  const b = createCompany(store, { name: "Beta" });
  const c = createCompany(store, { name: "Hidden" });
  const p = createPipeline(store, "Sales", "company", ["Intro", "Demo"]);
  const other = createPipeline(store, "Hiring", "contact");
  addEntry(store, p.id, a.id, p.stages[0]!.id);
  addEntry(store, p.id, a.id, p.stages[1]!.id);
  addEntry(store, p.id, b.id, p.stages[1]!.id);
  addEntry(store, p.id, b.id, p.stages[1]!.id);
  addEntry(store, p.id, c.id, p.stages[0]!.id);
  dbops.setDatabaseTitle(store, p.id, "Renamed");
  const data = companyStages(store, p.id);
  if (!("grouping" in data)) throw new Error("Missing assignments");
  expect(data.pipelines.find(x => x.id === p.id)?.name).toBe("Renamed");
  const groups = companyGroups(data.companies.filter(x => x.id !== c.id), p, data.grouping.assignments);
  expect(groups.map(g => [g.label, g.rows.map(r => r.name)])).toEqual([["Demo", ["Beta"]], ["Multiple stages", ["Alpha"]]]);
  expect(companyStages(store, other.id)).not.toHaveProperty("grouping");
  trashPages(store, [p.blockID]);
  expect(companyStages(store, p.id)).not.toHaveProperty("grouping");
});

it("deduplicates meeting and inbox sources without changing 100 contacts or linking a personal domain", () => {
  const store = fresh();
  importContacts(store, Array.from({ length: 100 }, (_, i) => ({ email: `buyer${i}@sampleco.org`, name: `Buyer ${i}` })));
  const before = overview(store);
  expect(before.people).toHaveLength(100);
  expect(before.companies).toHaveLength(1);
  const event: Encounter = { email: "new@sampleco.org", title: "Intro", atMs: 42, source: { kind: "calendar", id: "ev" } };
  const mail: Encounter = { ...event, source: { kind: "mail", id: "thread" } };
  const rows = suggestContacts(store, [event, event, mail, mail, { ...event, email: "BUYER3@sampleco.org" }, { ...event, email: "personal@gmail.com" }]);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ count: 2, sources: [event, mail] });
  expect(rows[1]).not.toHaveProperty("companyName");
  expect(overview(store)).toEqual(before);
});
