// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { dbops, isTrashed, plainText, type WorkspaceStore } from "@based/core";
import { P, ensureColumns, listPipelines, liveRows, overview, prop, raw, related, selected, textOf, textValue } from "./customers.js";
import { saveDeal } from "./sales.js";

export interface TransferDeal {
  externalID: string; title: string; customer: string; stage: string; amount: string; owner: string; currency: string; outcome?: string;
}

const columns = [
  ["externalID", "External ID", P.externalID], ["currency", "Currency", "crmCurrency"], ["owner", "Owner", "crmOwner"],
] as const;

function context(store: WorkspaceStore, pipelineID: string) {
  const pipeline = listPipelines(store).find(p => p.id === pipelineID);
  const db = store.databases.get(pipelineID);
  if (!pipeline || !db || isTrashed(store, db.blockID)) throw new Error("Choose an available pipeline.");
  const fields = { externalID: "", currency: "", owner: "" };
  const missing = [];
  for (const [key, name, id] of columns) {
    const matches = db.properties.filter(p => p.name.trim().toLowerCase() === name.toLowerCase());
    if (matches.length > 1 || (matches[0] && matches[0].type !== "text") || db.properties.some(p => p.id === id && p.name !== name))
      throw new Error("Check the " + name + " column. Deal transfer needs a single text column.");
    fields[key] = matches[0]?.id ?? id;
    if (!matches.length) missing.push(prop(id, name, "text"));
  }
  const data = overview(store);
  const records = new Map<string, string | null>();
  const addresses = new Map<string, string>();
  const add = (address: string, id: string) => {
    const key = address.trim().toLowerCase();
    if (!key) return;
    records.set(key, records.has(key) && records.get(key) !== id ? null : id);
    if (!addresses.has(id)) addresses.set(id, key);
  };
  // Viele Exporte nennen den Kunden nur beim Namen. Er zählt, wenn es ihn genau einmal gibt; die Adresse geht vor.
  const names = new Map<string, string | null>();
  const addName = (name: string, id: string) => {
    const key = name.trim().toLowerCase();
    if (key) names.set(key, names.has(key) && names.get(key) !== id ? null : id);
  };
  if (pipeline.tracks === "company") {
    for (const c of data.companies) { addName(c.name, c.id); for (const d of c.domains) add(d, c.id); }
  } else {
    for (const p of data.people) if (!p.source) { addName(p.name, p.id); if (p.email) add(p.email, p.id); }
  }
  const rows = liveRows(store, pipelineID);
  const existing = new Map<string, typeof rows[number] | null>();
  for (const row of rows) {
    const key = textOf(row, fields.externalID) || "based:" + row.id;
    existing.set(key, existing.has(key) ? null : row);
  }
  const outcomes = db.properties.find(p => p.id === P.outcome)?.options ?? [];
  return { pipeline, fields, missing, records, names, addresses, rows, existing, outcomes };
}

export function exportDeals(store: WorkspaceStore, pipelineID: string): TransferDeal[] {
  const { pipeline, fields, rows, addresses, outcomes } = context(store, pipelineID);
  return rows.map(row => {
    const id = related(row, P.record);
    const customer = addresses.get(id[0] ?? "");
    const stage = pipeline.stages.find(s => s.id === selected(row, P.stage));
    if (id.length !== 1 || !customer || !stage) throw new Error("Check the customer address and stage on every deal before exporting.");
    return { externalID: textOf(row, fields.externalID) || "based:" + row.id, title: plainText(row.text ?? ""), customer,
      outcome: outcomes.find(o => o.id === selected(row, P.outcome))?.name ?? "",
      stage: stage.name, amount: String(raw(row.values?.[P.revenue], "number") ?? ""), owner: textOf(row, fields.owner), currency: textOf(row, fields.currency) };
  });
}

/** Re-evaluate the preview inside the write request. Never overwrite a non-empty field. */
export function transferDeals(store: WorkspaceStore, pipelineID: string, rows: TransferDeal[], previewRevision?: number) {
  if (previewRevision !== undefined && previewRevision !== store.revision) throw new Error("The workspace changed. Refresh the preview before importing.");
  if (store.isReadOnly || store.databases.get(pipelineID)?.locked) throw new Error("Choose an editable pipeline.");
  if (!rows.length || rows.length > 10_000) throw new Error("Choose between 1 and 10,000 deals.");
  const { pipeline, fields, missing, records, names, existing, outcomes } = context(store, pipelineID);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.externalID, (counts.get(row.externalID) ?? 0) + 1);
  const conflicts: string[] = [];
  const writes: (() => void)[] = [];
  let added = 0, updated = 0;
  const occupied = new Set<string>();
  for (const row of liveRows(store, pipelineID)) for (const id of related(row, P.record)) occupied.add(id);
  rows.forEach((value, i) => {
    const reject = (reason: string) => { conflicts.push("Record " + (i + 1) + ": " + reason); };
    const { externalID, title, customer, stage, amount, owner, currency } = value;
    const wanted = customer.trim().toLowerCase();
    const recordID = records.has(wanted) ? records.get(wanted) : names.get(wanted);
    if (!externalID || !title || counts.get(externalID) !== 1) return reject("missing title or missing or repeated external ID");
    if (!recordID || isTrashed(store, recordID)) return reject("missing or ambiguous customer");
    const stages = pipeline.stages.filter(s => s.name.toLowerCase() === stage.toLowerCase());
    if (stages.length !== 1) return reject("unknown or ambiguous stage");
    const stageID = stages[0]!.id;
    const outcome = value.outcome && outcomes.find(o => o.name.toLowerCase() === value.outcome!.toLowerCase());
    if (value.outcome && !outcome) return reject("unknown outcome");
    if (amount && (!/^-?\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)))) return reject("invalid amount");
    if (currency && !/^[a-z]{3}$/i.test(currency)) return reject("expected a three-letter currency");
    const current = existing.get(externalID);
    if (current === null) return reject("ambiguous external ID");
    const previous = current && raw(current.values?.[P.revenue], "number");
    const fillAmount = !!amount && previous === undefined;
    if (current) {
      const links = related(current, P.record);
      if ((outcome && selected(current, P.outcome) !== outcome.id) || links.length !== 1 || links[0] !== recordID || plainText(current.text ?? "").trim() !== title || selected(current, P.stage) !== stageID ||
          (amount && !fillAmount && previous !== Number(amount)) ||
          (owner && textOf(current, fields.owner) && textOf(current, fields.owner) !== owner) ||
          (currency && textOf(current, fields.currency) && textOf(current, fields.currency).toUpperCase() !== currency.toUpperCase()))
        return reject("existing deal differs");
      if (!fillAmount && !(owner && !textOf(current, fields.owner)) && !(currency && !textOf(current, fields.currency))) return;
      updated++;
    } else {
      if (pipeline.tracks === "contact" && occupied.has(recordID)) return reject("contact already in pipeline");
      occupied.add(recordID);
      added++;
    }
    writes.push(() => {
      const target = current ? { rowID: current.id } : saveDeal(store, { pipelineID, recordID }, { title, stage: stageID, ...(outcome ? { outcome: outcome.id } : {}) });
      if ("error" in target) throw new Error("Couldn’t create a deal. Check the pipeline.");
      if (fillAmount) dbops.setValue(store, target.rowID, P.revenue, dbops.pv("number", Number(amount)));
      if (!current) dbops.setValue(store, target.rowID, fields.externalID, textValue(externalID));
      if (owner && (!current || !textOf(current, fields.owner))) dbops.setValue(store, target.rowID, fields.owner, textValue(owner));
      if (currency && (!current || !textOf(current, fields.currency))) dbops.setValue(store, target.rowID, fields.currency, textValue(currency.toUpperCase()));
    });
  });
  if (previewRevision !== undefined && writes.length) store.atomic("Import deals", () => {
    ensureColumns(store, pipelineID, missing);
    for (const write of writes) write();
  });
  return { revision: store.revision, added, updated, skipped: rows.length - writes.length, conflicts };
}
