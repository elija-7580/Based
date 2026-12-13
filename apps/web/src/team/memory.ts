// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etappe 7 (Plan „Based benutzbar machen“, 12.12.2026): Gedächtnis je Agent. Memories liegen weiter in der einen
// Datenbank „Memories“ im Agent Brain; ein Agenten-Lauf schreibt „Saved by:“ dazu (brain memory/attribution.ts).
// Hier nur die reine Gruppierung für den Reiter „Memory“: je Agent seine Memories, neueste zuerst, mit Quelle.
import { MAIN_AGENT_ID, type AgentSnapshot, type MemoryRecord } from "@based/brain";

export interface MemoryRow {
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

/** Je Agent (Hauptagent zuerst, dann nach Name) die Memories, die er gemerkt hat; `only`: nur dieser Agent. */
export function memoryGroups(memories: readonly MemoryRecord[], snap: AgentSnapshot | undefined, only?: string): MemoryGroup[] {
  const names = new Map<string, string>([[MAIN_AGENT_ID, "Main agent"], ...(snap?.agents ?? []).map((a) => [a.id, a.name] as [string, string])]);
  const by = new Map<string, MemoryRow[]>();
  // `memories()` liefert schon die neuesten zuerst
  for (const m of memories) {
    if (!m.by || (only && m.by !== only)) continue;
    const source = sourceOf(m.body);
    const row: MemoryRow = { id: m.id, title: m.title || "Untitled", kind: m.kind, status: m.status ?? "Active", ...(source ? { source } : {}) };
    by.set(m.by!, [...(by.get(m.by!) ?? []), row]);
  }
  const groups = [...by].map(([agentID, rows]) => ({ agentID, name: names.get(agentID) ?? "Removed agent", rows }));
  if (only && !groups.length) groups.push({ agentID: only, name: names.get(only) ?? "Agent", rows: [] });
  return groups.sort((a, b) => (a.agentID === MAIN_AGENT_ID ? -1 : b.agentID === MAIN_AGENT_ID ? 1 : a.name.localeCompare(b.name)));
}
