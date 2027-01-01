// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { createPipeline, deals, importContacts, overview, saveDeal } from "@based/brain/crm";
import { expect, it } from "vitest";
import { contactsFromCSV, peopleCSV } from "./csv.js";

it.runIf(process.env.BASED_CRM_SCALE === "1")("@perf stage 10,000 contacts with company links and roll back deals and import", () => {
  const store = new WorkspaceStore({ node: "staging", persistence: new MemoryPersistence() });
  const pipeline = createPipeline(store, "Sales", "company");
  const csv = ["Name,Email", ...Array.from({ length: 10_000 }, (_, i) => `Person ${i},buyer${i}@company${i % 100}.org`)].join("\n");
  const start = performance.now(), heap = process.memoryUsage().heapUsed;
  const parsed = contactsFromCSV(csv);
  if ("error" in parsed) throw new Error(parsed.error);
  expect(importContacts(store, parsed.rows)).toMatchObject({ added: 10_000, skipped: 0 });
  const data = overview(store);
  expect(data.companies).toHaveLength(100);
  const links = new Map(data.companies.map(c => [c.id, c.domains[0]]));
  expect(data.people.every(p => p.companyID && links.get(p.companyID) === p.email?.split("@")[1])).toBe(true);
  for (const c of data.companies) saveDeal(store, { pipelineID: pipeline.id, recordID: c.id }, { amount: 100 });
  expect(new Set(deals(store, Date.now()).map(d => d.recordID))).toEqual(new Set(links.keys()));
  const roundTrip = contactsFromCSV(peopleCSV(data.people));
  if ("error" in roundTrip) throw new Error(roundTrip.error);
  expect(importContacts(store, roundTrip.rows)).toMatchObject({ added: 0, skipped: 10_000 });
  console.info("CRM staging", { elapsedMs: performance.now() - start, heapDeltaBytes: process.memoryUsage().heapUsed - heap });
  for (let i = 0; i < 101; i++) store.undo();
  expect(overview(store)).toMatchObject({ companies: [], people: [] });
  expect(deals(store, Date.now())).toHaveLength(0);
}, 60_000);
