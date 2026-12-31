// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etappe 7 (Plan „Based benutzbar machen“, 12.12.2026): Gedächtnis je Agent. Memories liegen weiter in der einen
// Datenbank „Memories“ im Agent Brain; ein Agenten-Lauf schreibt „Saved by:“ dazu (brain memory/attribution.ts).
// Hier nur die reine Gruppierung für den Reiter „Memory“: je Agent seine Memories, neueste zuerst, mit Quelle.
import { MAIN_AGENT_ID, type AgentSnapshot, type MemoryEdit, type MemoryRecord } from "@based/brain";

import { parseObjectLink } from "@based/core";

export type Entry = MemoryRecord & { createdAt?: number | undefined; pinned?: boolean; edit?: MemoryEdit };

export function origins(body: string) {
  return body.split("\n").flatMap(line => {
    const match = /^(?:Source|Learned from|Chat|Run):\s*\[([^\]]*)\]\((based:\/\/[^)\s]+)\)/.exec(line.trim());
    const ref = match && parseObjectLink(match[2]!);
    return ref ? [{ ...ref, title: match[1] || ref.type }] : [];
  });
}

export function matchesMemory(m: Entry, snap: AgentSnapshot | undefined, query: string, kind: string, source: string, squad: string) {
  if (kind && kind !== m.kind) return false;
  const links = origins(m.body);
  if (source && !(source === "unknown" ? !links.length : links.some(l => l.type === source))) return false;
  if (squad) {
    const team = snap?.squads?.find(q => q.id === squad)?.data;
    const run = links.find(l => l.type === "run");
    const work = run && snap?.runs?.find(r => r.id === run.id);
    if (work ? work.data.squadID !== squad : !team || !m.by || (team.leaderID !== m.by && !team.memberIDs.includes(m.by))) return false;
  }
  return (m.title + "\n" + m.body).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

export interface MemoryRow {
  entry: Entry;
  id: string;
  title: string;
  kind: string;
  status: string;
  /** Seite, aus der die Tatsache stammt (Zeile „Source:“). */
  source?: { id: string; title: string };
}

export interface MemoryGroup {
  agentID: string;
  name: string;
  rows: MemoryRow[];
}

/** „Source: [Titel](based://page/<id>)“ aus dem Rumpf. */
export function sourceOf(body: string): MemoryRow["source"] {
  for (const line of body.split("\n")) {
    const m = /^Source:\s*\[([^\]]*)\]\(based:\/\/page\/([^)\s]+)\)/.exec(line.trim());
    if (m) return { id: m[2]!, title: m[1] || "Untitled" };
  }
  return undefined;
}

/** Je Agent und je verbundener App (Hauptagent zuerst, dann nach Name) die Memories, die sie gemerkt haben; `only`: nur dieser Agent. */
export function memoryGroups(memories: readonly Entry[], snap: AgentSnapshot | undefined, only?: string, includeShared = false): MemoryGroup[] {
  const names = new Map<string, string>([[MAIN_AGENT_ID, "Main agent"], ...(snap?.agents ?? []).map((a) => [a.id, a.name] as [string, string])]);
  const by = new Map<string, MemoryRow[]>();
  // `memories()` liefert schon die neuesten zuerst
  for (const m of memories) {
    const author = m.by ?? (m.app ? "app:" + m.app : origins(m.body).some(l => l.type === "chat") ? "chat"
      : includeShared ? (m.own ? "user" : "shared") : undefined);
    if (!author || (only && author !== only)) continue;
    if (author === "user") names.set(author, "You");
    else if (author === "shared") names.set(author, "Workspace");
    else if (author === "chat") names.set(author, "Chat");
    else if (!m.by && m.app) names.set(author, m.app);
    const source = sourceOf(m.body);
    const row: MemoryRow = { entry: m, id: m.id, title: m.title || "Untitled", kind: m.kind, status: m.status ?? "Active", ...(source ? { source } : {}) };
    const group = by.get(author);
    if (group) group.push(row);
    else by.set(author, [row]);
  }
  const groups = [...by].map(([agentID, rows]) => ({ agentID, name: names.get(agentID) ?? "Removed agent", rows: rows.sort((a, b) => Number(!!b.entry.pinned) - Number(!!a.entry.pinned)) }));
  if (only && !groups.length) groups.push({ agentID: only, name: names.get(only) ?? "Agent", rows: [] });
  return groups.sort((a, b) => (a.agentID === MAIN_AGENT_ID ? -1 : b.agentID === MAIN_AGENT_ID ? 1 : a.name.localeCompare(b.name)));
}
