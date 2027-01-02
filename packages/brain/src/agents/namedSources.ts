// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text, der neben jedem Namen die Kennung seines Records nennt, etwa die Übersicht des Tages oder was gerade offen ist.
import type { WorkspaceStore } from "@based/core";
import { fromOrigins, type Brief, type Origin } from "./brief.js";
import { dataOf, MAIN_AGENT_ID, RUN_TYPE, type RunData } from "./records.js";

const RECORD_ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** Ein Record und was eine solche Zeile sonst von ihm zeigt: seine Datenbank, sein Agent, sein Projekt, seine Aufgabe. */
function shownWith(store: WorkspaceStore, id: string): Origin[] {
  const block = store.blocks.get(id);
  if (!block) return [];
  const run = dataOf<RunData>(block, RUN_TYPE);
  const also = [run?.agentID, run?.projectID, run?.taskRowID].filter((x): x is string => typeof x === "string" && x !== MAIN_AGENT_ID);
  return [`b:${id}`, ...(block.parent.startsWith("d:") ? [`d:${block.parent.slice(2)}` as const] : []), ...also.map((x): Origin => `b:${x}`)];
}

/** Quellen sind die genannten Records; nennt der Text keinen, `otherwise`. */
export function fromNamed(store: WorkspaceStore, text: string, otherwise: (text: string) => Brief): Brief {
  const origins = [...new Set(text.match(RECORD_ID) ?? [])].flatMap(id => shownWith(store, id));
  return origins.length ? fromOrigins(origins, text) : otherwise(text);
}
