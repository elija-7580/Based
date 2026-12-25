// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Messung des Store-Workers mit einem großen Workspace (kein Test, läuft nur von Hand):
//   cd apps/web && ../server/node_modules/.bin/tsx src/worker/host-bench.ts [Einträge]
// Je Schritt: CPU-Zeit im Worker, Zahl und Größe der Nachrichten an den Hauptthread nach Art, CPU-Zeit der Replik.
import { serialize } from "node:v8";
import { createDatabase, keysBetween, type WireRecord } from "@based/core";
import { AgentStore } from "@based/brain";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

const total = Number(process.argv[2] ?? 150_000);
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

let mainCPU = 0, posts = new Map<string, { n: number; bytes: number }>();
const listeners = new Set<(e: { data: Event }) => void>();
const db = openNodeDatabase(":memory:");
const host = new StoreHost({
  post: (e) => {
    const bytes = serialize(e).length, t1 = cpu();
    const kind = e.type === "reply" ? "reply" : e.type;
    const p = posts.get(kind) ?? { n: 0, bytes: 0 };
    posts.set(kind, { n: p.n + 1, bytes: p.bytes + bytes });
    for (const l of listeners) l({ data: e });
    mainCPU += cpu() - t1;
  },
  open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
  migrateDelayMs: 1e9,
});
const end: Endpoint<Event, RequestMessage> = {
  postMessage: (m) => void host.handle(m),
  addEventListener: (_t, fn) => void listeners.add(fn),
  removeEventListener: (_t, fn) => void listeners.delete(fn),
};
const client = new StoreClient(end);
const idle = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const step = async (name: string, times: number, body: () => unknown, wait = 0) => {
  posts = new Map();
  mainCPU = 0;
  const c0 = cpu(), t0 = performance.now();
  await body();
  await idle(wait);
  const all = cpu() - c0, ms = performance.now() - t0 - wait;
  console.log(name.padEnd(40), `${(ms / times).toFixed(2)} ms`, `cpu ${(all / times).toFixed(2)}`, `main thread ${(mainCPU / times).toFixed(2)}`,
    [...posts].map(([k, p]) => `${k} ${p.n}× ${(p.bytes / 1024).toFixed(1)} KB`).join(", "));
};

await client.init({});
const store = host.ws!.store;
const rows = Math.floor(total * 0.4), pages = Math.floor(total * 0.02), blocks = total - rows - pages;
const made = createDatabase(store, { parent: "w", title: "Bench", sampleRows: 0 });
const text = "Notes from the weekly review: open questions, owners and the next step for each of them.";
const put = (list: WireRecord[]) => { for (let i = 0; i < list.length; i += 5000) store.transact("Seed", (tx) => { for (const r of list.slice(i, i + 5000)) tx.put(r); }, { undoable: false }); };
const block = (id: string, type: string, parent: string, sk: string, t: string, more: object = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk, text: t, createdAt: 0, updatedAt: 0, ...more } } as WireRecord);
const per = Math.ceil(blocks / pages);
const pk = keysBetween(pages, undefined, undefined), rk = keysBetween(rows, undefined, undefined), bk = keysBetween(per, undefined, undefined);
const seed: WireRecord[] = [];
for (let i = 0; i < pages; i++) seed.push(block(`page-${i}`, "page", "w", pk[i]!, `Page ${i}`));
for (let i = 0; i < rows; i++) seed.push(block(`row-${i}`, "page", `d:${made.databaseID}`, rk[i]!, `Row ${i}`));
for (let i = 0; i < blocks; i++) seed.push(block(`block-${i}`, "text", `b:page-${Math.floor(i / per)}`, bk[i % per]!, `${i} ${text}`));
put(seed);
const agents = new AgentStore(store);
for (let i = 0; i < 300; i++) agents.createRun({ agentID: "main", trigger: "chat", title: `Run ${i}`, prompt: `Task ${i}: ${text}`, status: "done", result: text.repeat(5) } as never);
await idle(1500);
await client.request({ type: "agents", action: { op: "snapshot" } });
await client.request({ type: "chat", action: { op: "list" } });

const remote = (r: WireRecord, n: number): WireRecord => ({ ...r, data: { ...r.data, stamp: { millis: Date.now() + n, counter: 0, node: "remote" } } } as WireRecord);
const page = await client.openPage("page-0");
const edit = (s: typeof store, id: string, t: string) => s.transact("Edit", (tx) => tx.update(id, (b) => { b.text = t; }), { coalesce: id });
await step("Typing: 200 single edits", 200, async () => { for (let i = 0; i < 200; i++) { edit(page.store, "block-3", `typing ${i}`); await idle(); } });
await step("200 edits at once", 1, async () => { for (let i = 0; i < 200; i++) edit(page.store, `block-${i % 40}`, `burst ${i}`); await client.settled(); });
await step("Delete a text block (20 times)", 20, async () => { for (let i = 10; i < 30; i++) { page.store.transact("Delete", (tx) => tx.remove(`block:block-${i}`)); await idle(); } });
await step("Rename a page", 20, async () => { for (let i = 0; i < 20; i++) { await client.command({ op: "rename", id: `page-${i + 5}`, title: `Renamed ${i}` }); } });
let n = 0;
await step("5000 text blocks from server", 1, () => store.applyRemote(seed.slice(-5000).map((r) => remote(r, ++n))));
const rowRecords = () => Array.from({ length: 5000 }, (_, i) => remote({ kind: "block", data: { ...store.blocks.get(`row-${i}`)!, text: `Remote ${n} ${i}` } } as WireRecord, ++n));
await step("5000 rows from server", 1, () => store.applyRemote(rowRecords()));
await step("20 pull rounds with 20 new pages each", 1, async () => {
  for (let p = 0; p < 20; p++) { store.applyRemote(Array.from({ length: 20 }, (_, i) => remote(block(`new-${p}-${i}`, "page", "w", `z${p}${i}5`, `New ${p} ${i}`), ++n))); await idle(); }
}, 400);
const inner = host as unknown as { onSyncStatus(s: string): void };
await step("Idle: status after a sync round", 1000, () => { for (let i = 0; i < 1000; i++) { store.applyRemote([]); inner.onSyncStatus("Synced"); } });
page.close();
await idle(5);
let table!: Awaited<ReturnType<typeof client.openPage>>;
await step(`Open database with ${rows} rows`, 1, async () => { table = await client.openPage(made.blockID); });
await step("Edit a cell (open database)", 100, async () => { for (let i = 0; i < 100; i++) { edit(table.store, `row-${i}`, `cell ${i}`); await idle(); } });
await step("5000 rows from server (open database)", 1, () => store.applyRemote(rowRecords()));
await step("5000 text blocks from server (database)", 1, () => store.applyRemote(seed.slice(-5000).map((r) => remote(r, ++n))));
await step("Delete a row (open database)", 20, async () => { for (let i = 0; i < 20; i++) { table.store.transact("Delete", (tx) => tx.remove(`block:row-${rows - 1 - i}`)); await idle(); } });
host.stop();
process.exit(0);
