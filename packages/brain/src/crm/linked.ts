// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was mit einer Person oder Firma verbunden ist (28.12.2026): Aufgaben, Projekte, Dateien und Seiten, für die Reiter
// „Tasks“ und „Files“ und für `crm_get`. Beim Lesen aus vorhandenen Kanten zusammengesetzt (von Hand verbunden,
// Relation, Erwähnung), nichts wird gespeichert. Bei einer Firma zählen ihre Personen mit; `via` nennt sie dann.
import { heldLinks, isTrashed, plainText, type WorkspaceStore } from "@based/core";
import { RelationIndex, objectRefOf, objectTitle, relationsOf as edgesOf } from "../domain/relations.js";
import { TaskIndex, getTask, type TaskPhase } from "../domain/tasks.js";
import { COMPANIES_DB_ID, CRM_BLOCK_ID, P, isRow, personItem, related } from "./customers.js";

export type LinkedType = "task" | "project" | "file" | "folder" | "page";

export interface LinkedItem {
  type: LinkedType;
  id: string;
  title: string;
  /** Von Hand verbunden: lässt sich an der Person wieder lösen. */
  linked?: boolean;
  /** Bei einer Firma: die Person, über die es dazugehört. */
  via?: { id: string; name: string };
  /** Nur Aufgaben. */
  phase?: TaskPhase;
  status?: string;
  dueMs?: number;
}

const TYPES: Readonly<Record<string, LinkedType>> = { task: "task", project: "project", file: "file", folder: "folder", page: "page", row: "page" };
const CLOSED: ReadonlySet<TaskPhase> = new Set<TaskPhase>(["done", "cancelled"]);

/** Zeilen der Kontakte selbst (Deals, Beziehungen) stehen schon an ihrem eigenen Platz. */
function ofCRM(store: WorkspaceStore, id: string): boolean {
  const b = store.blocks.get(id);
  const db = b?.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2)) : undefined;
  return db !== undefined && store.blocks.get(db.blockID)?.parent === "b:" + CRM_BLOCK_ID;
}

/** Offene Aufgaben zuerst (nächste Fälligkeit oben), dann Erledigtes; alles andere nach Titel. */
export function linkedItems(store: WorkspaceStore, id: string): LinkedItem[] {
  const b = store.blocks.get(id);
  if (!isRow(b)) return [];
  const people = b.parent === "d:" + COMPANIES_DB_ID ? related(b, P.people).map((p) => store.blocks.get(p)).filter(isRow) : [];
  const names = new Map(people.map((p) => { const x = personItem(store, p); return [p.id, x.name || x.email || "Untitled"] as const; }));
  const index = new RelationIndex(store), links = heldLinks(store)?.index;
  const out = new Map<string, LinkedItem>();
  for (const from of [id, ...names.keys()]) {
    const ref = objectRefOf(store, from);
    if (!ref) continue;
    const edges = edgesOf(index, ref, links ? { links } : {});
    for (const [e, other] of [...edges.outgoing.map((x) => [x, x.to] as const), ...edges.incoming.map((x) => [x, x.from] as const)]) {
      const type = TYPES[other.type];
      if (!type || other.id === id || isTrashed(store, other.id) || ofCRM(store, other.id)) continue;
      const known = out.get(other.id);
      if (known) { if (e.label === "linked" && !known.via && from === id) known.linked = true; continue; }
      const item: LinkedItem = { type, id: other.id, title: objectTitle(store, other) || "Untitled" };
      if (from !== id) item.via = { id: from, name: names.get(from)! };
      else if (e.label === "linked") item.linked = true;
      out.set(other.id, item);
    }
  }
  const items = [...out.values()];
  if (items.some((i) => i.type === "task")) {
    const tasks = new TaskIndex(store);
    for (const item of items) {
      if (item.type !== "task") continue;
      const t = getTask(store, { kind: "row", id: item.id }, tasks);
      if (!t) continue;
      item.phase = t.phase;
      if (t.status) item.status = plainText(t.status.name);
      if (t.dueMs !== undefined) item.dueMs = t.dueMs;
    }
  }
  const closed = (i: LinkedItem) => (i.phase !== undefined && CLOSED.has(i.phase) ? 1 : 0);
  return items.sort((x, y) => closed(x) - closed(y) || (x.dueMs ?? Infinity) - (y.dueMs ?? Infinity) || x.title.localeCompare(y.title));
}
