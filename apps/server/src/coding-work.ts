// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Coding an einer Aufgabe (28.12.2026): Kennt dieser Server den Workspace, führt er den Lauf an der Aufgabe selbst nach,
// auch wenn keine App offen ist. Die Rechnung steht in @based/brain (`followCodingRun`). Ein lokaler Server ohne den
// Workspace (Mac-App, die mit einem anderen Server synchronisiert) tut hier nichts; dann führt ihn die App.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceStore } from "@based/core";
import { AgentStore, followCodingRun, isRunFinished, taskRowDatabase, type CodingSessions, type CodingWork } from "@based/brain";
import type { Logger } from "./log.js";

/** Aufgabe, an der eine neue Sitzung arbeitet: `{ rowID, runID }`, sonst nichts. */
export function workOf(v: unknown): CodingWork | undefined {
  const w = v && typeof v === "object" ? v as Record<string, unknown> : {};
  const id = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x);
  return id(w.rowID) && id(w.runID) ? { rowID: w.rowID, runID: w.runID } : undefined;
}

/** Bleibende Kennung dieses Servers: Nur er weiß, ob eine seiner Sitzungen noch lebt. Ohne Ordner gilt sie bis zum Neustart. */
export function workPlace(dir: string | undefined): string {
  const fresh = randomUUID();
  if (!dir) return fresh;
  const file = join(dir, "coding-place");
  try {
    const old = readFileSync(file, "utf8").trim();
    if (/^[0-9a-f-]{36}$/.test(old)) return old;
  } catch { /* erster Start */ }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, fresh, { mode: 0o600 });
  } catch { /* nicht beschreibbar: bis zum Neustart */ }
  return fresh;
}

export function trackCodingWork(coding: CodingSessions, store: WorkspaceStore, place: string, log: Logger): () => void {
  const agents = new AgentStore(store);
  coding.workspace = {
    place,
    hasTask: (rowID) => taskRowDatabase(store, store.blocks.get(rowID)) !== undefined,
    hasRun: (runID) => agents.run(runID) !== undefined,
  };
  /** Zuletzt eingetragener Stand je Sitzung: Ein Textstück der Antwort soll den Store nicht jedes Mal fragen. */
  const seen = new Map<string, string>();
  const safely = (f: () => void) => { try { f(); } catch (e) { log.warning("coding run not updated", { error: e instanceof Error ? e.name : "unknown" }); } };
  const follow = (id: string, force = false) => safely(() => {
    const s = coding.get(id);
    if (!s?.work) { seen.delete(id); return; }
    const asking = coding.inbox.pending().some((i) => i.sessionId === s.acpSessionId);
    const key = [s.state, asking, s.eventCount > 0].join();
    if (!force && seen.get(id) === key) return;
    const run = agents.run(s.work.runID);
    if (!run) return;
    // Eben in Based gestoppt: der Agent hört auf. Die Sitzung bleibt offen, man kann in ihr weiterschreiben.
    if (force && run.data.status === "cancelled" && s.state === "running") { coding.cancel(id); return; }
    seen.set(id, key);
    followCodingRun(agents, run.id, { id, agentName: s.agentName, state: s.state, eventCount: s.eventCount, asking });
  });
  const all = () => { for (const s of coding.list()) if (s.work) follow(s.id); };
  coding.onChanged.add(follow);
  const unsubscribe = coding.inbox.subscribe(all);
  // Der Lauf kommt meist erst nach der Sitzung über den Sync an.
  const unobserve = store.observe((change) => {
    const working = coding.list().filter((s) => s.work && change.keys.includes(`block:${s.work.runID}`));
    if (working.length) queueMicrotask(() => { for (const s of working) follow(s.id, true); });
  });
  // Sitzungen von vor dem Neustart gibt es nicht mehr.
  safely(() => {
    for (const r of agents.runs()) if (r.data.coding?.place === place && !r.data.coding.host && !isRunFinished(r.data.status) && !coding.get(r.data.coding.session)) followCodingRun(agents, r.id, undefined);
  });
  return () => { coding.onChanged.delete(follow); unsubscribe(); unobserve(); delete coding.workspace; };
}
