// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt: Was ein Fenster schreibt, steht am Ende im Worker
// und in allen Fenstern, egal was sich unterwegs überholt.
import { addRow, createTaskTracker, setRelation, type Block, type PropertyValue, type WorkspaceStore } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { StoreClient } from "./client.js";
import "./features.js"; // schon übersetzt, bevor ein Test läuft
import { StoreHost } from "./host.js";
import type { Event, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

const APART = 1_000_000;
const turn = () => new Promise<void>((done) => setImmediate(done));
const num = (n: number): PropertyValue => ({ number: { _0: n } }) as PropertyValue;
const idsIn = (v: PropertyValue | undefined): string[] => (v as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

async function setup(count: number) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>() }));
  const refused: string[] = [];
  const host = new StoreHost({
    post: (e) => {
      const c = structuredClone(e);
      if (c.type !== "reply") { for (const w of windows) w.down.push(c); return; }
      if (!c.ok) refused.push(c.error);
      windows[Math.floor(c.id / APART)]?.down.push({ ...c, id: c.id % APART });
    },
    open: async ({ device }) => ({ ...openWorkspace(openNodeDatabase(":memory:"), { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  /** Die nächste Nachricht eines Fensters kommt im Worker an. */
  const up = async (i: number) => { const m = windows[i]!.up.shift(); if (m) await host.handle(m); await turn(); };
  /** Die nächste Nachricht des Workers kommt im Fenster an. */
  const down = async (i: number) => { const e = windows[i]!.down.shift(); if (e) windows[i]!.hear.forEach((f) => f({ data: e })); await turn(); };
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  const clients = windows.map((w, i) => new StoreClient({
    postMessage: (m) => { w.up.push(structuredClone({ ...m, id: m.id + i * APART })); },
    addEventListener: (_t, f) => { w.hear.add(f); },
    removeEventListener: (_t, f) => { w.hear.delete(f); },
  }));
  await wait(clients[0]!.init({}));
  const worker = (host as unknown as { store: WorkspaceStore }).store;
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  const parents = ["Parent", "Other"].map((title) => addRow(worker, databaseID, { title })!);
  const tasks = ["One", "Two", "Three"].map((title) => addRow(worker, databaseID, { title })!);
  const page = worker.databases.get(databaseID)!.blockID, stores: WorkspaceStore[] = [];
  for (const c of clients) stores.push((await wait(c.openPage(page))).store);
  await settle();
  return { worker, stores, parents, tasks, databaseID, parent: properties.parent, refused, up, down, settle };
}

const put = (s: WorkspaceStore, id: string, column: string, n: number) => s.transact("t", (tx) => { const b = s.blocks.get(id)!; tx.put({ kind: "block", data: { ...b, values: { ...b.values, [column]: num(n) } } as Block }); });
const cells = (s: WorkspaceStore, id: string, ...columns: string[]) => columns.map((c) => (s.blocks.get(id)?.values?.[c] as { number?: { _0: number } } | undefined)?.number?._0);

it("kommt eine ältere Änderung nach einer neueren an, zeigt jedes Fenster sie, und die nächste nimmt sie nicht zurück", async () => {
  const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
  put(f0, row, "A", 1);
  put(f0, row, "B", 1);
  await t.settle();
  put(f0, row, "A", 2);
  await new Promise((done) => setTimeout(done, 3));
  put(f1, row, "B", 2);
  put(f1, row, "B", 1);
  await t.up(1);
  await t.up(1);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "A", "B"))).toEqual([[2, 1], [2, 1], [2, 1]]);
  put(f1, row, "C", 1);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "A", "B", "C"))).toEqual([[2, 1, 1], [2, 1, 1], [2, 1, 1]]);
});

/** Immer dieselbe Folge zu einem Startwert (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const sorted = (v: object | undefined) => Object.entries(v ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, idsIn(x as PropertyValue).length ? [...idsIn(x as PropertyValue)].sort() : x]);
const RUNS = Number(process.env.BASED_WINDOW_RUNS ?? 40), STEPS = 40;

it.each([["Felder und Relationen", false], ["dazu Rückgängig und Wiederholen", true]])("drei Fenster durcheinander, %s: Nichts geht still verloren, und alle zeigen dasselbe", async (_, undoing) => {
  const bad: string[] = [];
  let refusedRuns = 0, oneSided = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const t = await setup(3), next = random(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const rows = [...t.parents, ...t.tasks];
    for (let n = 1; n <= STEPS; n++) {
      const i = Math.floor(next() * 3), s = t.stores[i]!, what = next();
      if (what < 0.25) put(s, pick(rows), `W${i}`, n);
      else if (what < 0.4) setRelation(s, pick(t.tasks), t.parent, next() < 0.25 ? [] : [pick(t.parents)]);
      else if (what < 0.5 && undoing) { if (next() < 0.7) s.undo(); else s.redo(); }
      else if (what < 0.75) await t.up(i);
      else await t.down(i);
    }
    // Jede Spalte W0 bis W2 schreibt nur ein Fenster: Was es selbst zuletzt zeigt, muss bleiben.
    const own = t.stores.map((s, i) => rows.map((r) => cells(s, r, `W${i}`)[0]));
    await t.settle();
    const all = [t.worker, ...t.stores];
    const lost = t.stores.some((_s, i) => all.some((x) => rows.some((r, at) => cells(x, r, `W${i}`)[0] !== own[i]![at])));
    const apart = t.stores.some((s) => rows.some((r) => JSON.stringify(sorted(s.blocks.get(r)?.values)) !== JSON.stringify(sorted(t.worker.blocks.get(r)?.values))));
    if (t.refused.length) refusedRuns++;
    // Nur gezählt: Ein Fenster kennt manchmal erst eine Seite einer Relation und schreibt dann auch nur diese (#984).
    const links = (r: string) => Object.values(t.worker.blocks.get(r)?.values ?? {}).flatMap(idsIn);
    if (rows.some((r) => links(r).some((to) => !links(to).includes(r)))) oneSided++;
    // Abgelehnt wird mit Hinweis; still darf nichts fehlen.
    if ((lost || apart) && !t.refused.length) bad.push(`${seed}:${lost ? " verloren" : ""}${apart ? " verschieden" : ""}`);
    hosts.splice(0).forEach((h) => h.stop());
  }
  if (process.env.BASED_WINDOW_RUNS) process.stderr.write(`FUZZ ${JSON.stringify({ undoing, runs: RUNS, refusedRuns, oneSided, bad: bad.length, first: bad.slice(0, 15) })}\n`);
  expect(bad).toEqual([]);
}, 120_000);
