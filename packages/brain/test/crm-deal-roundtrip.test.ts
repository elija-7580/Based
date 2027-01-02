// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Deals einlesen, ausgeben und wieder einlesen (#735): Kein Deal wechselt dabei still den Kunden. Alle Fälle laufen für
// Firmen (Adresse = Domain) und Personen (Adresse = E-Mail).
import { MemoryPersistence, WorkspaceStore, dbops } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  P, createCompany, createContact, createPipeline, deals, exportDeals, removeRecords, saveDeal, transferDeals, updateRecord, type Tracks, type TransferDeal,
} from "../src/crm/index.js";

interface Kit {
  tracks: Tracks;
  /** Gültige Adresse zu einem kurzen Wort. */
  address(word: string): string;
  create(store: WorkspaceStore, name: string, address?: string): string;
  setAddress(store: WorkspaceStore, id: string, address: string): void;
}

const kits: Kit[] = [
  {
    tracks: "company",
    address: (word) => word + ".org",
    create: (store, name, address) => createCompany(store, { name, ...(address ? { domain: address } : {}) }).id,
    setAddress: (store, id, address) => updateRecord(store, id, { domains: address }),
  },
  {
    tracks: "contact",
    address: (word) => word + "@lunora.org",
    create: (store, name, address) => createContact(store, { name, linkCompany: false, ...(address ? { email: address } : {}) }).id,
    setAddress: (store, id, address) => updateRecord(store, id, { email: address }),
  },
];

const MISSING = "missing or ambiguous customer";
const MISMATCH = "customer and Based customer ID do not match";
const UNKNOWN_ID = "Based customer ID not found here. Use a domain or email, or clear the ID to match by name";

const fresh = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });
const row = (over: Partial<TransferDeal>): TransferDeal =>
  ({ externalID: "1", title: "Renewal", customer: "", stage: "Demo", amount: "", owner: "", currency: "", ...over });
const withoutID = (rows: readonly TransferDeal[]): TransferDeal[] => rows.map((r) => ({ ...r, customerID: "" }));
const read = (store: WorkspaceStore, pipelineID: string, rows: TransferDeal[]) => transferDeals(store, pipelineID, rows, store.revision);
/** Titel → Kunde. */
const customers = (store: WorkspaceStore, pipelineID: string) =>
  Object.fromEntries(deals(store, 0, pipelineID).map((d) => [d.title, d.recordID]));

describe.each(kits)("Deals hin und zurück ($tracks)", ({ tracks, address, create, setAddress }) => {
  const newPipeline = (store: WorkspaceStore, name = "Sales") => createPipeline(store, name, tracks, ["Lead", "Demo"]).id;
  const addDeal = (store: WorkspaceStore, pipelineID: string, recordID: string, title: string): string => {
    const deal = saveDeal(store, { pipelineID, recordID }, { title });
    if ("error" in deal) throw new Error(deal.error);
    return deal.rowID;
  };
  /** Zwei Kunden mit je einem Deal. */
  const pair = (store: WorkspaceStore, one: string, two: string) => {
    const pipelineID = newPipeline(store);
    addDeal(store, pipelineID, one, "One");
    addDeal(store, pipelineID, two, "Two");
    return pipelineID;
  };
  const expectUnchanged = (store: WorkspaceStore, pipelineID: string, rows = exportDeals(store, pipelineID)) => {
    const before = store.revision;
    expect(read(store, pipelineID, rows)).toMatchObject({ added: 0, updated: 0, conflicts: [] });
    expect(store.revision).toBe(before);
  };
  /** In eine leere Pipeline gelesen hängen die Deals wieder an denselben Kunden. */
  const expectSameCustomers = (store: WorkspaceStore, pipelineID: string) => {
    const copy = newPipeline(store, "Copy");
    expect(read(store, copy, exportDeals(store, pipelineID)).conflicts).toEqual([]);
    expect(customers(store, copy)).toEqual(customers(store, pipelineID));
  };

  it("liest einen Import mit Name und mit Adresse vollständig wieder ein", () => {
    const store = fresh();
    const named = create(store, "Solo"), addressed = create(store, "Acme", address("acme"));
    const pipelineID = newPipeline(store);
    const rows = [
      row({ externalID: "7", title: "By name", customer: " SOLO ", amount: "250.5", owner: "Jo", currency: "eur", outcome: "Won" }),
      row({ externalID: "8", title: "By address", customer: address("acme"), stage: "Lead" }),
    ];
    expect(read(store, pipelineID, rows)).toMatchObject({ added: 2, updated: 0, conflicts: [] });
    expect(customers(store, pipelineID)).toEqual({ "By name": named, "By address": addressed });

    const exported = exportDeals(store, pipelineID);
    expect(exported).toEqual([
      { externalID: "7", title: "By name", customer: "Solo", customerID: "based:" + named, stage: "Demo", amount: "250.5", owner: "Jo", currency: "EUR", outcome: "Won" },
      { externalID: "8", title: "By address", customer: address("acme"), customerID: "based:" + addressed, stage: "Lead", amount: "", owner: "", currency: "", outcome: "Open" },
    ]);
    expectUnchanged(store, pipelineID, exported);
    // Auch ohne die Spalte mit der Kennung bleibt diese Datei eindeutig.
    expectUnchanged(store, pipelineID, withoutID(exported));
    expectSameCustomers(store, pipelineID);
  });

  it("unterscheidet zwei Kunden mit gleichem Namen an der Kennung", () => {
    const store = fresh();
    const pipelineID = pair(store, create(store, "Twin"), create(store, "twin"));
    expectUnchanged(store, pipelineID);
    expectSameCustomers(store, pipelineID);
    expect(read(store, pipelineID, withoutID(exportDeals(store, pipelineID)))).toMatchObject({ added: 0, updated: 0, conflicts: ["Record 1: " + MISSING, "Record 2: " + MISSING] });
  });

  it("gibt einen Namen nicht aus, der zugleich die Adresse eines anderen ist", () => {
    const store = fresh();
    const owner = create(store, "Owner", address("acme")), namesake = create(store, address("acme"));
    const pipelineID = pair(store, owner, namesake);
    expect(exportDeals(store, pipelineID).map((r) => r.customer)).toEqual([address("acme"), ""]);
    expectUnchanged(store, pipelineID);
    expectSameCustomers(store, pipelineID);
    expect(read(store, newPipeline(store, "Copy 2"), withoutID(exportDeals(store, pipelineID)))).toMatchObject({ added: 1, conflicts: ["Record 2: " + MISSING] });
  });

  it("weicht aus, wenn sich zwei Kunden ihre Adresse teilen", () => {
    const store = fresh();
    const one = create(store, "Alpha", address("alpha")), two = create(store, "Beta", address("beta"));
    setAddress(store, one, address("shared"));
    setAddress(store, two, address("shared"));
    const pipelineID = pair(store, one, two);
    expect(exportDeals(store, pipelineID).map((r) => r.customer)).toEqual(["Alpha", "Beta"]);
    expectUnchanged(store, pipelineID);
    expectSameCustomers(store, pipelineID);
    expect(read(store, pipelineID, [row({ externalID: "new", customer: address("shared") })])).toMatchObject({ added: 0, conflicts: ["Record 1: " + MISSING] });
  });

  it("folgt der Kennung nach einer Umbenennung, bis jemand anderes so heißt", () => {
    const store = fresh();
    const solo = create(store, "Solo");
    const pipelineID = newPipeline(store);
    addDeal(store, pipelineID, solo, "Deal");
    const file = exportDeals(store, pipelineID);
    updateRecord(store, solo, { name: "Renamed" });
    expectUnchanged(store, pipelineID, file);

    create(store, "Solo");
    for (const target of [pipelineID, newPipeline(store, "Copy")])
      expect(read(store, target, file)).toMatchObject({ added: 0, updated: 0, conflicts: ["Record 1: " + MISMATCH] });
    expect(customers(store, pipelineID)).toEqual({ Deal: solo });
    expectUnchanged(store, pipelineID);
  });

  it("hängt nichts um, wenn die Adresse inzwischen jemand anderem gehört", () => {
    const store = fresh();
    const before = create(store, "Before", address("acme"));
    const pipelineID = newPipeline(store);
    addDeal(store, pipelineID, before, "Deal");
    const file = exportDeals(store, pipelineID);
    setAddress(store, before, "");
    create(store, "After", address("acme"));
    expect(read(store, pipelineID, file)).toMatchObject({ added: 0, updated: 0, conflicts: ["Record 1: " + MISMATCH] });
    expect(read(store, pipelineID, withoutID(file))).toMatchObject({ added: 0, updated: 0, conflicts: ["Record 1: existing deal differs"] });
    expect(customers(store, pipelineID)).toEqual({ Deal: before });
  });

  it("nimmt für einen gelöschten Kunden keinen gleichnamigen neuen", () => {
    const store = fresh();
    const solo = create(store, "Solo");
    const pipelineID = newPipeline(store);
    addDeal(store, pipelineID, solo, "Deal");
    const file = exportDeals(store, pipelineID);
    removeRecords(store, [solo]);
    create(store, "Solo");
    expect(read(store, newPipeline(store, "Copy"), file)).toMatchObject({ added: 0, conflicts: ["Record 1: " + UNKNOWN_ID] });
    expect(() => exportDeals(store, pipelineID)).toThrow("Choose one customer and a stage for these deals before exporting: Deal.");
  });

  it("findet den Kunden in einem anderen Workspace nur über die Adresse", () => {
    const from = fresh("from"), to = fresh("to");
    const pipelineID = pair(from, create(from, "Solo"), create(from, "Acme", address("acme")));
    create(to, "Solo");
    const acme = create(to, "Other name", address("acme"));
    const target = newPipeline(to);
    expect(read(to, target, exportDeals(from, pipelineID))).toMatchObject({ added: 1, conflicts: ["Record 1: " + UNKNOWN_ID] });
    expect(customers(to, target)).toEqual({ Two: acme });
  });

  it("weist eine fremde oder widersprüchliche Kennung ab", () => {
    const store = fresh();
    const one = create(store, "Alpha", address("alpha")), two = create(store, "Beta");
    const pipelineID = newPipeline(store);
    const rows = [
      row({ externalID: "1", customer: "Alpha", customerID: "hubspot-7" }),
      row({ externalID: "2", customer: address("alpha"), customerID: "based:" + two }),
      row({ externalID: "3", customer: "Beta", customerID: "based:" + one }),
    ];
    expect(read(store, pipelineID, rows)).toMatchObject({ added: 0, conflicts: ["Record 1: invalid Based customer ID", "Record 2: " + MISMATCH, "Record 3: " + MISMATCH] });
    expect(deals(store, 0, pipelineID)).toEqual([]);
  });

  it("nimmt einen Import mit einem Undo ganz zurück", () => {
    const store = fresh();
    create(store, "Solo");
    create(store, "Acme", address("acme"));
    const pipelineID = newPipeline(store);
    const columns = store.databases.get(pipelineID)!.properties.map((p) => p.id);
    read(store, pipelineID, [row({ externalID: "1", customer: "Solo" }), row({ externalID: "2", customer: address("acme") })]);
    expect(deals(store, 0, pipelineID)).toHaveLength(2);
    store.undo();
    expect(deals(store, 0, pipelineID)).toEqual([]);
    expect(store.databases.get(pipelineID)!.properties.map((p) => p.id)).toEqual(columns);
  });
});

describe("Export einer Pipeline", () => {
  const filled = (titles: readonly string[]) => {
    const store = fresh();
    const pipelineID = createPipeline(store, "Sales", "company", ["Lead", "Demo"]).id;
    const recordID = createCompany(store, { name: "Solo" }).id;
    const rowIDs = titles.map((title) => {
      const deal = saveDeal(store, { pipelineID, recordID }, { title });
      if ("error" in deal) throw new Error(deal.error);
      return deal.rowID;
    });
    return { store, pipelineID, rowIDs };
  };

  it("nennt die Deals, die vorher einen Kunden oder eine Phase brauchen", () => {
    const { store, pipelineID, rowIDs } = filled(["A", "B", "C", "D", "E", "F", "G", "Complete"]);
    for (const id of rowIDs.slice(0, 7)) dbops.setValue(store, id, P.stage, null);
    dbops.setRowTitle(store, rowIDs[1]!, "");
    expect(() => exportDeals(store, pipelineID)).toThrow("Choose one customer and a stage for these deals before exporting: A, Untitled, C, D, E and 2 more.");
  });

  it("nimmt die zweite Domain, wenn die erste auch einer anderen Firma gehört", () => {
    const store = fresh();
    const alpha = createCompany(store, { name: "Alpha", domain: "alpha.org" }).id, beta = createCompany(store, { name: "Beta", domain: "beta.org" }).id;
    updateRecord(store, alpha, { domains: "shared.org, alpha.org" });
    updateRecord(store, beta, { domains: "shared.org" });
    const pipelineID = createPipeline(store, "Sales", "company", ["Lead", "Demo"]).id;
    for (const recordID of [alpha, beta]) expect(saveDeal(store, { pipelineID, recordID }, { title: "Deal" })).not.toHaveProperty("error");
    const file = exportDeals(store, pipelineID);
    expect(file.map((r) => r.customer)).toEqual(["alpha.org", "Beta"]);
    expect(read(store, pipelineID, file)).toMatchObject({ added: 0, updated: 0, conflicts: [] });
    expect(read(store, pipelineID, withoutID(file))).toMatchObject({ added: 0, updated: 0, conflicts: [] });
  });

  it("liest einen Deal ohne Titel unverändert zurück, legt aber keinen an", () => {
    const { store, pipelineID, rowIDs } = filled(["A"]);
    dbops.setRowTitle(store, rowIDs[0]!, "");
    const file = exportDeals(store, pipelineID);
    expect(read(store, pipelineID, file)).toMatchObject({ added: 0, updated: 0, conflicts: [] });
    const copy = createPipeline(store, "Copy", "company", ["Lead", "Demo"]).id;
    expect(read(store, copy, file)).toMatchObject({ added: 0, conflicts: ["Record 1: missing title or missing or repeated external ID"] });
  });
});
