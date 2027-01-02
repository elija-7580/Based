// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Datei dazwischen (#735): Was der Export schreibt, liest der Import mit denselben Kunden wieder. Die Regeln selbst
// prüft packages/brain/test/crm-deal-roundtrip.test.ts.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { createCompany, createPipeline, deals, exportDeals, transferDeals } from "@based/brain/crm";
import { expect, it } from "vitest";
import { customerIDHeader, dealFields, dealHeaders, dealsCSV, dealsFromCSV, mappedCSV } from "./csv.js";

const FILE = "External ID,Deal,Customer,Stage\n1,Renewal,Solo,Demo";

function fixture() {
  const store = new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() });
  const customerID = createCompany(store, { name: "Solo, “Inc.”" }).id;
  const pipelineID = createPipeline(store, "Sales", "company", ["Lead", "Demo"]).id;
  return { store, customerID, pipelineID };
}

it("reads its own export of a customer that only has a name", () => {
  const { store, customerID, pipelineID } = fixture();
  const file = 'External ID,Deal,Customer,Stage\n1,Renewal,"Solo, “Inc.”",Demo';
  transferDeals(store, pipelineID, dealsFromCSV(file), store.revision);
  const exported = dealsCSV(exportDeals(store, pipelineID));
  expect(dealsFromCSV(exported)).toEqual(exportDeals(store, pipelineID));
  expect(transferDeals(store, pipelineID, dealsFromCSV(exported), store.revision)).toMatchObject({ added: 0, updated: 0, conflicts: [] });
  expect(deals(store, 0)).toMatchObject([{ title: "Renewal", recordID: customerID }]);
});

it("keeps the customer when a second company has the same name", () => {
  const { store, customerID, pipelineID } = fixture();
  transferDeals(store, pipelineID, [{ externalID: "1", title: "Renewal", customer: "", customerID: "based:" + customerID, stage: "Demo", amount: "", owner: "", currency: "" }], store.revision);
  createCompany(store, { name: "Solo, “Inc.”" });
  const exported = dealsCSV(exportDeals(store, pipelineID));
  const copy = createPipeline(store, "Copy", "company", ["Lead", "Demo"]).id;
  expect(transferDeals(store, copy, dealsFromCSV(exported), store.revision)).toMatchObject({ added: 1, conflicts: [] });
  expect(deals(store, 0, copy)).toMatchObject([{ recordID: customerID }]);

  // Ohne die Kennung in der Zuordnung entscheidet nur noch der Name, und der ist doppelt.
  const header = [...dealHeaders, customerIDHeader];
  const mapping = Object.fromEntries(dealHeaders.map((name) => [name, String(header.indexOf(name))]));
  expect(transferDeals(store, pipelineID, dealsFromCSV(mappedCSV(exported, mapping))).conflicts).toEqual(["Record 1: missing or ambiguous customer"]);
});

it("offers the customer ID only for files that have the column", () => {
  expect(dealFields(["Record ID", "Deal name"])).toEqual(dealHeaders);
  expect(dealFields(["Deal", " based customer id "])).toEqual([...dealHeaders, customerIDHeader]);
  expect(dealsFromCSV(FILE)).toEqual([{ externalID: "1", title: "Renewal", customer: "Solo", stage: "Demo", amount: "", owner: "", currency: "", outcome: "" }]);
});

it("refuses a file with two customer ID columns", () => {
  const twice = `External ID,Deal,Customer,Stage,${customerIDHeader},${customerIDHeader}\n1,Renewal,Solo,Demo,based:a,based:b`;
  expect(() => dealsFromCSV(twice)).toThrow("Keep only one Based customer ID column.");
});
