// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { dbops, isTrashed, plainText, type PropertyValue, type WorkspaceStore } from "@based/core";
import { P, ensureColumns, listPipelines, liveRows, overview, prop, raw, related, selected, textOf, textValue } from "./customers.js";
import { BASED_ID_PREFIX, customerDirectory } from "./dealCustomer.js";

export interface TransferDeal {
  externalID: string; title: string; customer: string; stage: string; amount: string; owner: string; currency: string; outcome?: string;
  /** Feste Kennung des Kunden aus einem Export von Based („based:<ID>“); Dateien anderer Anbieter haben keine. */
  customerID?: string;
}

/** So viele Deals nennt die Meldung, wenn ein Export nicht möglich ist. */
const NAMED_IN_ERROR = 5;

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
  const customers = customerDirectory(overview(store), pipeline.tracks);
  const rows = liveRows(store, pipelineID);
  const existing = new Map<string, typeof rows[number] | null>();
  for (const row of rows) {
    const key = textOf(row, fields.externalID) || BASED_ID_PREFIX + row.id;
    existing.set(key, existing.has(key) ? null : row);
  }
  const outcomes = db.properties.find(p => p.id === P.outcome)?.options ?? [];
  return { pipeline, fields, missing, customers, rows, existing, outcomes };
}

/**
 * Alle Deals einer Pipeline, wieder einlesbar: Jeder nennt seinen Kunden lesbar und mit fester Kennung. Fehlt einem Deal
 * der Kunde oder die Phase, gibt es keine Datei, denn sie wäre unvollständig; die Meldung nennt die Deals.
 */
export function exportDeals(store: WorkspaceStore, pipelineID: string): TransferDeal[] {
  const { pipeline, fields, rows, customers, outcomes } = context(store, pipelineID);
  const incomplete: string[] = [];
  const out = rows.flatMap((row): TransferDeal[] => {
    const title = plainText(row.text ?? "").trim();
    const ids = related(row, P.record);
    const reference = ids.length === 1 ? customers.describe(ids[0]!) : undefined;
    const stage = pipeline.stages.find(s => s.id === selected(row, P.stage));
    if (!reference || !stage) { incomplete.push(title || "Untitled"); return []; }
    return [{ externalID: textOf(row, fields.externalID) || BASED_ID_PREFIX + row.id, title, ...reference,
      outcome: outcomes.find(o => o.id === selected(row, P.outcome))?.name ?? "",
      stage: stage.name, amount: String(raw(row.values?.[P.revenue], "number") ?? ""), owner: textOf(row, fields.owner), currency: textOf(row, fields.currency) }];
  });
  if (incomplete.length) {
    const more = incomplete.length - NAMED_IN_ERROR;
    throw new Error("Choose one customer and a stage for these deals before exporting: " + incomplete.slice(0, NAMED_IN_ERROR).join(", ") + (more > 0 ? " and " + more + " more." : "."));
  }
  return out;
}

/** Re-evaluate the preview inside the write request. Never overwrite a non-empty field. */
export function transferDeals(store: WorkspaceStore, pipelineID: string, rows: TransferDeal[], previewRevision?: number) {
  if (previewRevision !== undefined && previewRevision !== store.revision) throw new Error("The workspace changed. Refresh the preview before importing.");
  if (store.isReadOnly || store.databases.get(pipelineID)?.locked) throw new Error("Choose an editable pipeline.");
  if (!rows.length || rows.length > 10_000) throw new Error("Choose between 1 and 10,000 deals.");
  const { pipeline, fields, missing, customers, rows: present, existing, outcomes } = context(store, pipelineID);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.externalID, (counts.get(row.externalID) ?? 0) + 1);
  const conflicts: string[] = [];
  const writes: (() => void)[] = [];
  let added = 0, updated = 0;
  const occupied = new Set<string>();
  for (const row of present) for (const id of related(row, P.record)) occupied.add(id);
  rows.forEach((value, i) => {
    const reject = (reason: string) => { conflicts.push("Record " + (i + 1) + ": " + reason); };
    const { externalID, title, stage, amount, owner, currency } = value;
    const current = existing.get(externalID);
    // Ein Deal ohne Titel aus dem eigenen Export passt zu seinem Gegenstück; neu angelegt wird keiner ohne Titel.
    const untitled = !title && !(current && !plainText(current.text ?? "").trim());
    if (!externalID || untitled || counts.get(externalID) !== 1) return reject("missing title or missing or repeated external ID");
    const match = customers.find(value.customer, value.customerID);
    if ("error" in match) return reject(match.error);
    const recordID = match.id;
    if (isTrashed(store, recordID)) return reject("missing or ambiguous customer");
    const stages = pipeline.stages.filter(s => s.name.toLowerCase() === stage.toLowerCase());
    if (stages.length !== 1) return reject("unknown or ambiguous stage");
    const stageID = stages[0]!.id;
    const outcome = value.outcome && outcomes.find(o => o.name.toLowerCase() === value.outcome!.toLowerCase());
    if (value.outcome && !outcome) return reject("unknown outcome");
    if (amount && (!/^-?\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)))) return reject("invalid amount");
    if (currency && !/^[a-z]{3}$/i.test(currency)) return reject("expected a three-letter currency");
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
    const values: Record<string, PropertyValue> = {};
    const fill = (id: string, next: PropertyValue | null) => { if (next) values[id] = next; };
    if (fillAmount) fill(P.revenue, dbops.pv("number", Number(amount)));
    if (!current || !textOf(current, fields.owner)) fill(fields.owner, textValue(owner));
    if (!current || !textOf(current, fields.currency)) fill(fields.currency, textValue(currency.toUpperCase()));
    if (current) {
      writes.push(() => { for (const [id, next] of Object.entries(values)) dbops.setValue(store, current.id, id, next); });
      return;
    }
    fill(P.record, dbops.pv("relation", [recordID]));
    fill(P.stage, dbops.pv("select", stageID));
    const result = outcome || outcomes[0];
    if (result) fill(P.outcome, dbops.pv("select", result.id));
    fill(fields.externalID, textValue(externalID));
    // Alle Werte auf einmal: `saveDeal` zählte für jeden Deal die ganze Pipeline neu, das wuchs quadratisch.
    writes.push(() => {
      if (!dbops.addRow(store, pipelineID, { title, values })) throw new Error("Couldn’t create a deal. Check the pipeline.");
    });
  });
  if (previewRevision !== undefined && writes.length) store.atomic("Import deals", () => {
    ensureColumns(store, pipelineID, missing);
    for (const write of writes) write();
  });
  return { revision: store.revision, added, updated, skipped: rows.length - writes.length, conflicts };
}
