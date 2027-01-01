// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, isTrashed, type WorkspaceStore } from "@based/core";
import { AgentStore } from "../agents/store.js";
import { linkObjects } from "../domain/links.js";
import { COMPANIES_DB_ID, PEOPLE_DB_ID, isRow } from "./customers.js";
import { deals } from "./sales.js";

/** Only link existing context. Notes and attachments retain the permissions of their source. */
export function handoffDeal(store: WorkspaceStore, rowID: string, name: string) {
  if (store.isReadOnly || !name.trim()) throw new Error("Choose a project name in an editable workspace.");
  const row = store.blocks.get(rowID);
  if (!isRow(row) || isTrashed(store, rowID)) throw new Error("This deal is unavailable.");
  const deal = deals(store, Date.now(), row.parent.slice(2)).find(d => d.rowID === rowID);
  if (deal?.state !== "won") throw new Error("Only won deals can become projects.");
  const customer = store.blocks.get(deal.recordID ?? "");
  if (!isRow(customer) || isTrashed(store, customer.id) ||
      ![COMPANIES_DB_ID, PEOPLE_DB_ID].some(id => customer.parent === "d:" + id)) throw new Error("The customer is unavailable.");
  const id = derivedID("crm-deal-project-v1", rowID);
  const projects = new AgentStore(store);
  if (store.blocks.has(id)) {
    if (!projects.projects().some(p => p.id === id)) throw new Error("Restore the linked project first.");
    return id;
  }
  return store.atomic("Create project from won deal", () => {
    projects.createProject(name, { id });
    for (const target of [rowID, customer.id]) {
      if ("error" in linkObjects(store, id, target)) throw new Error("Couldn’t link this project.");
    }
    return id;
  });
}
