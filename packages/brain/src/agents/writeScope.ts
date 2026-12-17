// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { databaseOfRow, isTaskTracker, isTrashed, type Database, type WorkspaceStore } from "@based/core";
import { AGENT_TYPE, getRecord, MAIN_AGENT_ID, type AgentData } from "./records.js";

/** Only the owner edits grants. IDs are exact, never titles, prefixes or paths. */
export interface AgentWriteScope {
  pages: string[];
  databases: { id: string; resultPropertyID?: string }[];
}

export function cleanScope(input: AgentWriteScope): AgentWriteScope {
  if (!Array.isArray(input?.pages) || !Array.isArray(input?.databases)) throw new Error("Invalid agent write scope.");
  const id = (value: string) => {
    if (typeof value !== "string" || !value.trim() || value.length > 256) throw new Error("Invalid write target.");
    return value;
  };
  return {
    pages: [...new Set(input.pages.map(id))],
    databases: input.databases.map(d => ({ id: id(d.id), ...(d.resultPropertyID ? { resultPropertyID: id(d.resultPropertyID) } : {}) })),
  };
}

const closed: AgentWriteScope = { pages: [], databases: [] };
export function writeScope(store: WorkspaceStore, agentID: string): AgentWriteScope | undefined {
  const profile = getRecord<AgentData>(store, AGENT_TYPE, agentID);
  if (!profile && agentID !== MAIN_AGENT_ID) return closed;
  const scope = profile?.data.writeScope;
  if (scope === undefined) return undefined;
  return Array.isArray(scope?.pages) && Array.isArray(scope?.databases) ? scope : closed;
}

/** Without a grant, only return the answer to the assigned task in a tracker. */
export function taskGrant(store: WorkspaceStore, agentID: string, db: Database): AgentWriteScope["databases"][number] | undefined {
  if (db.locked || isTrashed(store, db.blockID)) return;
  const scope = writeScope(store, agentID);
  if (scope === undefined) return isTaskTracker(store.blocks.get(db.blockID)) ? { id: db.id } : undefined;
  return scope.databases.find(d => d?.id === db.id);
}

/** Append is the only free-form page mutation. Property writes are host-controlled on delivery. */
export function mayAppend(store: WorkspaceStore, agentID: string, id: string) {
  const scope = writeScope(store, agentID);
  const page = store.blocks.get(id);
  if (!scope || !page || page.props?.isTemplate || isTrashed(store, id)) return false;
  const db = databaseOfRow(store, id);
  return db ? !db.locked && scope.databases.some(d => d?.id === db.id) : page.type === "page" && scope.pages.includes(id);
}
