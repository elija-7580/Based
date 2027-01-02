// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Reproduzierbare Messungen mit synthetischen Daten (docs/architecture/automation-reliability.md, Abschnitt
// Performance). Läuft nur mit BASED_BENCH=1, damit die normale Testsuite schnell bleibt:
//
//   BASED_BENCH=1 pnpm --filter @based/brain exec vitest run test/domain-bench.test.ts
//
// Größen: 1.000, 10.000 und 50.000 Records unter der Workspace-Wurzel (Läufe, Benachrichtigungen, Kommentare,
// Aufträge, Vorschläge, Seiten) plus Aufgaben-Zeilen im Tracker. Fester Zufall (Seed), keine echten Daten.
import { fixed } from "../src/index.js";
import { addRow, agentPerson, createTaskTracker, makeBlock, MemoryPersistence, keysBetween, pv, setValue, WorkspaceStore, type Block, type JSONValue } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, fromMs, InboxStore, listRecords, MAIN_AGENT_ID, RUN_TYPE, TaskRowAgents } from "../src/index.js";
import { assignTask } from "../src/agents/taskAssignment.js";

const BENCH = process.env.BASED_BENCH === "1";
const SIZES = (process.env.BASED_BENCH_SIZES ?? "1000,10000,50000").split(",").map(Number);
const T0 = Date.UTC(2026, 11, 12, 9);

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
const uuid = (n: number, tag: string) => `00000000-0000-4000-8${tag}-${n.toString(16).padStart(12, "0")}`;

/** Synthetischer Workspace: `n` Records unter „w“ und n/10 Aufgaben-Zeilen. */
export function synthetic(n: number) {
  const r = rng(42);
  let t = fromMs(T0 - 30 * 86_400_000);
  const store = new WorkspaceStore({ node: "bench", persistence: new MemoryPersistence(), now: () => (t += 0.01) });
  const agents = new AgentStore(store, () => T0);
  const tracker = createTaskTracker(store, { parent: "w" });
  const profiles = Array.from({ length: 8 }, (_, i) => agents.createAgent({ name: `Agent ${i}` }));
  const rows: string[] = [];
  const nRows = Math.max(10, Math.floor(n / 10));
  store.transact("Rows", (tx) => {
    const keys = keysBetween(nRows, undefined, undefined);
    for (let i = 0; i < nRows; i++) {
      const id = uuid(i, "aaa");
      rows.push(id);
      tx.put({ kind: "block", data: makeBlock({ id, type: "page", parent: "d:" + tracker.databaseID, sk: keys[i]!, text: `Task ${i}` }, store.now()) });
    }
  }, { undoable: false });
  const keys = keysBetween(n, undefined, "zzzz");
  const blocks: Block[] = [];
  const at = (ago: number) => fromMs(T0 - ago);
  for (let i = 0; i < n; i++) {
    const x = r();
    const id = uuid(i, "bbb");
    let b: Block;
    if (x < 0.45) {
      const status = (["done", "done", "done", "failed", "queued", "needsYou", "cancelled"] as const)[Math.floor(r() * 7)]!;
      const started = at(r() * 30 * 86_400_000);
      const data: Record<string, unknown> = { v: 1, kind: r() < 0.2 ? "chat" : "subagent", status, agentID: profiles[Math.floor(r() * 8)]!.id, title: `Run ${i}`, startedAt: started, usage: { inputTokens: 100, outputTokens: 50, costUSD: 0.01 }, costEUR: 0.01, result: "ok" };
      if (status !== "queued" && status !== "needsYou") data.endedAt = started + 60;
      if (status === "needsYou") data.approval = { callID: "c" + i, name: "trash_page", arguments: {} };
      if (r() < 0.3) { data.taskRowID = rows[Math.floor(r() * rows.length)]; data.assignee = agentPerson(data.agentID as string); }
      b = makeBlock({ id, type: RUN_TYPE, parent: "w", sk: keys[i]!, text: `Run ${i}`, props: { run: data as JSONValue } }, started);
    } else if (x < 0.65) {
      b = makeBlock({ id, type: "notification", parent: "w", sk: keys[i]!, props: { notification: { v: 1, kind: "runFinished", state: r() < 0.5 ? "done" : "seen", at: at(r() * 30 * 86_400_000), key: `run:${i}`, title: "Finished" } } }, store.now());
    } else if (x < 0.72) {
      b = makeBlock({ id, type: "taskComment", parent: "w", sk: keys[i]!, props: { comment: { v: 1, rowID: rows[Math.floor(r() * rows.length)]!, author: "me", body: "Note " + i } } }, store.now());
    } else if (x < 0.77) {
      b = makeBlock({ id, type: "agentTask", parent: "w", sk: keys[i]!, text: `Ask ${i}`, props: { task: { v: 1, state: r() < 0.1 ? "question" : "done", input: `Ask ${i}`, createdAt: at(r() * 1e9), updatedAt: at(r() * 1e9), attempts: 1 } } }, store.now());
    } else if (x < 0.8) {
      b = makeBlock({ id, type: "suggestion", parent: "w", sk: keys[i]!, text: `Idea ${i}`, props: { suggestion: { v: 1, kind: "entity", status: r() < 0.5 ? "open" : "done", source: "agent", title: `Idea ${i}`, importance: 50, createdAt: at(1000), stateChangedAt: at(1000) } } }, store.now());
    } else {
      b = makeBlock({ id, type: "page", parent: "w", sk: keys[i]!, text: `Page ${i}` }, store.now());
    }
    blocks.push(b);
  }
  store.transact("Bulk", (tx) => { for (const b of blocks) tx.put({ kind: "block", data: b }); }, { undoable: false });
  return { store, agents, tracker, rows, profiles };
}

/** Median von `rounds` Durchläufen in ms. */
function measure(f: () => unknown, rounds = 5): number {
  f();
  const ts: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const a = performance.now();
    f();
    ts.push(performance.now() - a);
  }
  ts.sort((a, b) => a - b);
  return Math.round(ts[Math.floor(ts.length / 2)]! * 100) / 100;
}

describe.runIf(BENCH)("Messungen", () => {
  it("1k / 10k / 50k", { timeout: 600_000 }, async () => {
    const table: Record<string, Record<number, number>> = {};
    const put = (k: string, n: number, ms: number) => { (table[k] ??= {})[n] = ms; };
    for (const n of SIZES) {
      const s = synthetic(n);
      expect(s.store.children("w").length).toBeGreaterThanOrEqual(n);
      const inbox = new InboxStore(s.store, s.agents, () => T0);
      put("listRecords(agentRun)", n, measure(() => listRecords(s.store, RUN_TYPE)));
      put("AgentStore.snapshot()", n, measure(() => s.agents.snapshot()));
      // Zuweisung über das Personen-Feld (TaskRowAgents.assignRow → assignTask) für eine bestehende Zeile
      const row = s.rows[0]!;
      put("assignTask (duplicate check)", n, measure(() => assignTask(s.store, s.agents, { type: "assignTask", rowID: row, assignee: agentPerson(MAIN_AGENT_ID), source: { kind: "field" }, brief: () => fixed`x` })));
      const link = new TaskRowAgents(s.store, s.agents);
      setValue(s.store, row, s.tracker.properties.assignee, pv("person", s.profiles.slice(0, 3).map((p) => agentPerson(p.id))));
      put("TaskRowAgents.assignRow (3 assignees)", n, measure(() => link.assignRow(row)));
      put("InboxStore.sync()", n, measure(() => inbox.sync(), 3));
      put("inboxItems + queryInbox", n, measure(() => domain.queryInbox(domain.inboxItems(s.store, T0))));
      put("listTasks (rows+requests+assignments)", n, measure(() => domain.listTasks(s.store)));
      put("getTask", n, measure(() => domain.getTask(s.store, { kind: "row", id: row })));
      put("listProjects", n, measure(() => domain.listProjects(s.store)));
      const ix = new domain.RelationIndex(s.store);
      put("RelationIndex build + relationsOf", n, measure(() => { ix.noteChange({ keys: [`database:${s.tracker.databaseID}`] } as never); return domain.relationsOf(ix, { type: "task", id: row }); }));
      put("relationsOf (Index steht)", n, measure(() => domain.relationsOf(ix, { type: "task", id: row })));
      void addRow;
    }
    const lines = ["| Messung | " + SIZES.map((n) => n.toLocaleString("de-DE")).join(" | ") + " |", "|---|" + SIZES.map(() => "---:").join("|") + "|"];
    for (const [k, v] of Object.entries(table)) lines.push(`| ${k} | ${SIZES.map((n) => `${v[n]} ms`).join(" | ")} |`);
    console.log("\n" + lines.join("\n") + "\n");
  });
});
