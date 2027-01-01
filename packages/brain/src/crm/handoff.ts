// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createTask } from "../agents/taskCreate.js";
import { dbops, pv, derivedID, isTrashed, type WorkspaceStore } from "@based/core";
import { AgentStore } from "../agents/store.js";
import { linkObjects } from "../domain/links.js";
import { COMPANIES_DB_ID, PEOPLE_DB_ID, isRow } from "./customers.js";
import { deals } from "./sales.js";

/** Only link existing context. Notes and attachments retain the permissions of their source. */
export function handoffDeal(store: WorkspaceStore, rowID: string, name: string, kickoffDay?: string) {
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
    if (kickoffDay !== undefined) {
      if (!store.userID || !/^\d{4}-\d{2}-\d{2}$/.test(kickoffDay) || !Number.isFinite(Date.parse(kickoffDay)) ||
          new Date(kickoffDay).toISOString().slice(0, 10) !== kickoffDay) throw new Error("Choose a valid kickoff date.");
      const task = createTask(store, { id: derivedID("crm-kickoff-v1", rowID), title: "Follow up with " + deal.title, projectID: id, due: kickoffDay });
      if (!task.ok) throw new Error(task.message);
      const owner = store.databases.get(task.databaseID)?.properties.find(p => p.type === "person" && p.name === "Assignee");
      if (!owner || !task.created) throw new Error("Check the Tasks assignee field and existing follow-up.");
      dbops.setValue(store, task.rowID, owner.id, pv("person", [store.userID]));
      for (const target of [rowID, customer.id, id]) {
        if ("error" in linkObjects(store, task.rowID, target)) throw new Error("Couldn’t link this follow-up.");
      }
    }
    for (const target of [rowID, customer.id]) {
      if ("error" in linkObjects(store, id, target)) throw new Error("Couldn’t link this project.");
    }
    return id;
  });
}
