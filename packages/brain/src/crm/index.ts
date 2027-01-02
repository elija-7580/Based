// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Customers: Datenschicht für Oberfläche (Store-Worker) und Agenten-Werkzeuge (tools/crm-tools.ts).
// customers.ts: Firmen, Personen, Pipelines. relations.ts: Beziehungen, Verlauf, In Kontakt bleiben, Dubletten.
// sales.ts: Deals, Prognose, nächste Schritte.
import { exportDeals, transferDeals, type TransferDeal } from "./dealTransfer.js";
export * from "./dealTransfer.js";
import type { ReviewAction, UnclearMatch } from "./review.js";
export type { ReviewAction, UnclearMatch } from "./review.js";
import { acceptContact, applySuggestion, dismissSuggestion, openContacts, openSuggestions, type AcceptContact } from "./suggestions.js";
export { acceptContact, applySuggestion, dismissSuggestion, openSuggestions, type ApplyResult, type Suggestions } from "./suggestions.js";
export { evidenceFor, type Evidence } from "./decisions.js";
import { canEmbedDatabase } from "../database-target.js";
import { createLinkedView, trashedRoot, type WorkspaceStore } from "@based/core";
import { COMPANIES_DB_ID, PEOPLE_DB_ID, P, liveRows, overview, related, selected, baseRequest, ensureSpace, listPipelines, type BaseQuery } from "./customers.js";
import { callEncounters, reviewCalls, duplicatesOf, link, merge, network, reconnects, relationsOf, timeline, touch, unlink, type ContactSuggestion, type Encounter } from "./relations.js";
import { addEntries, archiveRecords, mergeRecords, removeRecords } from "./bulk.js";
import { linkedItems } from "./linked.js";
import { salesSummary, saveDeal, type DealFilter, type SalesScope, type DealPatch } from "./sales.js";
import { privateNote, setPrivateNote } from "./notes.js";
import { peopleSourceChoices, peopleSource, setPeopleSource, type PeopleSource, type PeopleSourceChoice } from "./peopleSource.js";

export * from "./customers.js";
export * from "./relations.js";
export * from "./sales.js";
export * from "./bulk.js";
export * from "./linked.js";
export * from "./notes.js";
export * from "./history.js";
export * from "./peopleSource.js";
export * from "./contacts-vcard.js";
export * from "./contacts-carddav.js";
export * from "./contacts-sync.js";

export type CustomersQuery =
  | BaseQuery
  | { op: "exportDeals"; pipelineID: string }
  | { op: "transferDeals"; pipelineID: string; rows: TransferDeal[]; previewRevision?: number }
  | { op: "companyStages"; pipelineID: string }
  /** Öffnet die Originaldatenbank (Block-ID) oder bettet eine eigene Ansicht in eine Seite ein. */
  | { op: "openDatabase"; databaseID: string }
  | { op: "embedDatabase"; databaseID: string; pageID: string }
  /** Beziehungen, Verlauf und mögliche Dubletten einer Person oder Firma (Antwort: RecordExtras). */
  | { op: "extras"; id: string }
  | { op: "link"; fromID: string; toID: string; type?: string; note?: string }
  | { op: "unlink"; edgeID: string }
  /** „Heute Kontakt gehabt“. */
  | { op: "touch"; id: string }
  | { op: "merge"; keepID: string; dropID: string }
  /** Mehrere auf einmal, je ein Undo-Schritt (Antwort: BulkResult). */
  | { op: "archiveMany"; ids: string[]; archived: boolean }
  | { op: "removeMany"; ids: string[] }
  | { op: "addEntries"; pipelineID: string; ids: string[] }
  | { op: "mergeMany"; keepID: string; dropIDs: string[] }
  /** Verbundene Aufgaben, Projekte, Dateien und Seiten (Antwort: LinkedItem[]). */
  | { op: "linked"; id: string }
  /** Wer aus diesen Terminen (oder Mails) noch nicht in Customers steht (Antwort: ContactSuggestion[]). Legt nichts an. */
  | { op: "reviewCalls" }
  /** Dazu Kollegen, Änderungen an Deals und unklare Zuordnungen (Antwort: Suggestions). */
  | { op: "reviewSuggestions"; seen: Encounter[]; callID?: string }
  | { op: "suggest"; seen: Encounter[]; callID?: string }
  /** Person aus einem Vorschlag anlegen; mit `sources` bleibt der Beleg, und die Quellen sind erledigt (Antwort: Created oder `error`, etwa `outdated` nach einer Ablehnung oder wenn Firma oder Adresse nicht mehr eindeutig sind). Wird die Adresse berichtigt, ist auch die vorgeschlagene aus `sources` erledigt. */
  | ({ op: "acceptSuggestion" } & AcceptContact)
  /** Kollegen verbinden oder einen Wert am Deal setzen, solange die Quelle noch genau dazu führt (Antwort: ApplyResult). */
  | { op: "applySuggestion"; item: ReviewAction }
  /** Kommt aus denselben Quellen nicht wieder (Antwort: `dismissed` oder `error`, etwa `outdated`, wenn der Vorschlag so nicht mehr dasteht). */
  | { op: "dismissSuggestion"; item: ContactSuggestion | ReviewAction | UnclearMatch }
  /** Deal ändern: Stage, Ergebnis, Betrag, Abschluss, nächster Schritt (Antwort: SaveDealResult). */
  | { op: "handoffDeal"; rowID: string; name: string; kickoffDay?: string }
  | { op: "saveDeal"; rowID: string; patch: DealPatch }
  /** Prognose, nächste Schritte, fällige Kontakte (Antwort: SalesOverview). */
  | { op: "sales"; filter?: DealFilter; scope?: SalesScope }
  /** Etappe 5: private Notiz einer Person (Antwort: PrivateNote); `saveNote` ändert Text oder Erlaubnis für Agenten. */
  | { op: "note"; id: string }
  | { op: "saveNote"; id: string; body?: string; agents?: boolean }
  /** Etappe 4b: deine Personen-Datenbank (Antwort: PeopleSourceState); `setPeopleSource` ohne `source` = keine. */
  | { op: "peopleSource" }
  | { op: "setPeopleSource"; source?: PeopleSource };

export interface PeopleSourceState {
  source?: PeopleSource;
  /** Datenbanken zur Wahl, mit vorgeschlagener Zuordnung. */
  choices: PeopleSourceChoice[];
}

export interface RecordExtras {
  relations: ReturnType<typeof relationsOf>;
  timeline: ReturnType<typeof timeline>;
  duplicates: ReturnType<typeof duplicatesOf>;
  /** Nur bei Personen gefüllt. */
  network: ReturnType<typeof network>;
}

export interface SalesOverview extends ReturnType<typeof salesSummary> {
  reconnects: ReturnType<typeof reconnects>;
}

/** Only return assignments for companies in this overview. A company can have several deals. */
export function companyStages(store: WorkspaceStore, pipelineID: string) {
  const data = overview(store);
  const pipeline = data.pipelines.find(p => p.id === pipelineID && p.tracks === "company");
  if (!pipeline) return data;
  const visible = new Set(data.companies.map(c => c.id));
  const stages = new Set(pipeline.stages.map(s => s.id));
  const assignments = new Map<string, Set<string>>();
  for (const row of liveRows(store, pipeline.id)) {
    const stage = selected(row, P.stage);
    if (!stage || !stages.has(stage)) continue;
    for (const id of related(row, P.record)) {
      if (!visible.has(id)) continue;
      const ids = assignments.get(id) ?? new Set<string>();
      ids.add(stage);
      assignments.set(id, ids);
    }
  }
  return { ...data, grouping: { pipelineID, assignments: [...assignments].map(([id, ids]) => [id, [...ids]] as const) } };
}

export function customersRequest(store: WorkspaceStore, q: CustomersQuery): unknown {
  switch (q.op) {
    case "exportDeals": return exportDeals(store, q.pipelineID);
    case "transferDeals": return transferDeals(store, q.pipelineID, q.rows, q.previewRevision);
    case "companyStages": return companyStages(store, q.pipelineID);
    case "openDatabase":
    case "embedDatabase": {
      if (q.op === "embedDatabase" && !canEmbedDatabase(store, q.pageID)) throw new Error("Choose an editable document page.");
      const id = q.databaseID;
      const builtIn = id === PEOPLE_DB_ID || id === COMPANIES_DB_ID;
      if (!builtIn && !listPipelines(store).some(p => p.id === id)) throw new Error("Unknown pipeline.");
      if (builtIn && !store.databases.has(id) && !store.isReadOnly) ensureSpace(store);
      const source = store.databases.get(id)?.blockID;
      if (!source || store.blocks.get(source)?.props?.databaseID !== id || trashedRoot(store, source)) throw new Error("The database is unavailable.");
      if (q.op === "openDatabase") return source;
      const linked = createLinkedView(store, id, "b:" + q.pageID);
      if (!linked) throw new Error("Could not embed this database.");
      return linked.blockID;
    }
    case "extras": return { relations: relationsOf(store, q.id), timeline: timeline(store, q.id), duplicates: duplicatesOf(store, q.id), network: network(store, q.id) } satisfies RecordExtras;
    case "link": return link(store, q);
    case "unlink": return unlink(store, q.edgeID);
    case "touch": return touch(store, q.id, Date.now());
    case "merge": return merge(store, q.keepID, q.dropID);
    case "archiveMany": return archiveRecords(store, q.ids, q.archived);
    case "removeMany": return removeRecords(store, q.ids);
    case "addEntries": return addEntries(store, q.pipelineID, q.ids);
    case "mergeMany": return mergeRecords(store, q.keepID, q.dropIDs);
    case "linked": return linkedItems(store, q.id);
    case "reviewCalls": return reviewCalls(store);
    case "reviewSuggestions": {
      const seen = q.seen.filter(e => e.source?.kind !== "call");
      if (q.callID) seen.push(...callEncounters(store, q.callID));
      return openSuggestions(store, seen);
    }
    case "suggest": return openContacts(store, q.callID ? [...q.seen, ...callEncounters(store, q.callID)] : q.seen);
    case "acceptSuggestion": return acceptContact(store, q);
    case "applySuggestion": return applySuggestion(store, q.item);
    case "dismissSuggestion": return dismissSuggestion(store, q.item);
    case "handoffDeal": return import("./handoff.js").then(({ handoffDeal }) => handoffDeal(store, q.rowID, q.name, q.kickoffDay));
    case "saveDeal": return saveDeal(store, { rowID: q.rowID }, q.patch);
    case "sales": return { ...salesSummary(store, Date.now(), q.filter, q.scope), reconnects: reconnects(store, Date.now()) } satisfies SalesOverview;
    case "note": return privateNote(store, q.id);
    case "peopleSource": { const source = peopleSource(store); return { ...(source ? { source } : {}), choices: peopleSourceChoices(store, new Set(listPipelines(store).map((p) => p.id))) } satisfies PeopleSourceState; }
    case "setPeopleSource": return setPeopleSource(store, q.source) ?? null;
    case "saveNote": return setPrivateNote(store, q.id, { ...(q.body !== undefined ? { body: q.body } : {}), ...(q.agents !== undefined ? { agents: q.agents } : {}) });
    default: return baseRequest(store, q);
  }
}
