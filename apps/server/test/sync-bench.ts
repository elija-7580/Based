// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Messung des Abgleichs mit einem großen Workspace (kein Test, läuft nur von Hand):
//   pnpm --filter @based/server exec tsx test/sync-bench.ts [Einträge]
// Server und Gerät laufen in getrennten Prozessen mit eigenen Dateien in einem Temp-Ordner, damit CPU-Zeit und
// Speicher je Seite einzeln zählen. Ausgabe: eine Zeile je Schritt, zum Schluss alles als JSON.
import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase, keysBetween, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient, type SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { startApp, TOKEN } from "./helpers.js";

const self = fileURLToPath(import.meta.url);

/** Seiten mit Textblöcken und eine Datenbank mit Zeilen, grob im Verhältnis eines echten Workspace. */
function fill(store: ReturnType<typeof openWorkspace>["store"], total: number) {
  const rows = Math.floor(total * 0.4), pages = Math.floor(total * 0.02), blocks = total - rows - pages;
  const made = createDatabase(store, { parent: "w", title: "Bench", sampleRows: 0 });
  const text = "Notes from the weekly review: open questions, owners and the next step for each of them.";
  const batch: WireRecord[] = [];
  const flush = () => { if (batch.length > 0) store.transact("Seed", (tx) => { for (const r of batch) tx.put(r); }, { undoable: false }); batch.length = 0; };
  const add = (id: string, type: string, parent: string, sk: string, t: string, props?: Record<string, unknown>) => {
    batch.push({ kind: "block", data: { id, type, parent, sk, text: t, createdAt: 0, updatedAt: 0, ...(props ? { props } : {}) } } as WireRecord);
    if (batch.length >= 5000) flush();
  };
  const pageKeys = keysBetween(pages, undefined, undefined), rowKeys = keysBetween(rows, undefined, undefined);
  const per = Math.ceil(blocks / pages), blockKeys = keysBetween(per, undefined, undefined);
  for (let i = 0; i < pages; i++) add(`page-${i}`, "page", "w", pageKeys[i]!, `Page ${i}`);
  for (let i = 0; i < rows; i++) add(`row-${i}`, "page", `d:${made.databaseID}`, rowKeys[i]!, `Row ${i}`, { status: i % 3, note: text.slice(0, 40), estimate: i % 17 });
  for (let i = 0; i < blocks; i++) add(`block-${i}`, "paragraph", `b:page-${Math.floor(i / per)}`, blockKeys[i % per]!, `${i} ${text}`);
  flush();
}

if (process.argv[2] === "--server") {
  const app = await startApp({ db: openNodeDatabase(process.argv[3]!) } as Parameters<typeof startApp>[0]);
  process.on("message", () => { const m = process.memoryUsage(); process.send!({ cpu: process.cpuUsage(), rss: m.rss }); });
  process.on("disconnect", () => process.exit(0));
  process.send!({ url: app.url });
} else {
  const total = Number(process.argv[2] ?? 150_000);
  const dir = mkdtempSync(join(tmpdir(), "based-sync-bench-"));
  const server = fork(self, ["--server", join(dir, "server.sqlite")], { execArgv: process.execArgv });
  const next = <T,>() => new Promise<T>((res) => server.once("message", (m) => res(m as T)));
  const { url } = await next<{ url: string }>();
  const usage = async () => { const reply = next<{ cpu: NodeJS.CpuUsage; rss: number }>(); server.send("usage"); return reply; };
  const out: Record<string, Record<string, number>> = {};
  let requests = 0, commits = 0;
  const step = async (name: string, body: () => unknown, times = 1) => {
    requests = 0;
    commits = 0;
    const s0 = await usage(), c0 = process.cpuUsage(), t0 = performance.now();
    await body();
    const ms = performance.now() - t0, c1 = process.cpuUsage(c0), s1 = await usage();
    const cpu = (u: { user: number; system: number }) => (u.user + u.system) / 1000;
    const round = (n: number) => Math.round((n / times) * 100) / 100;
    out[name] = { ms: round(ms), deviceCpu: round(cpu(c1)), serverCpu: round(cpu(s1.cpu) - cpu(s0.cpu)), requests: round(requests), commits: round(commits), serverRssMB: Math.round(s1.rss / 1048576) };
    console.log(name.padEnd(34), JSON.stringify(out[name]));
  };
  const device = (name: string) => {
    const db = openNodeDatabase(join(dir, `${name}.sqlite`));
    const run = db.run, exec = db.exec;
    let open = false;
    db.exec = (sql) => { if (/^BEGIN/.test(sql)) open = true; if (/^(COMMIT|ROLLBACK)/.test(sql)) { open = false; commits += 1; } exec(sql); };
    db.run = (sql, params) => { if (!open) commits += 1; run(sql, params); };
    const ws = openWorkspace(db, { node: name });
    const client = new SyncClient(ws.store, ws.persistence, { baseURL: url, token: TOKEN, fetch: (i, init) => { requests += 1; return fetch(i, init); } });
    return { ...ws, client };
  };
  const edit = (d: { store: ReturnType<typeof openWorkspace>["store"] }, from: number, n: number, mark: string) =>
    d.store.transact("Edit", (tx) => { for (let i = 0; i < n; i++) tx.update(`block-${from + i}`, (b) => { b.text = `${mark} ${i}`; }); });
  const same = (a: SqlitePersistence, b: SqlitePersistence) => {
    const dump = (p: SqlitePersistence) => p.db.all("SELECT kind, id, data FROM records ORDER BY kind, id").map((r) => `${String(r.kind)}:${String(r.id)}:${Buffer.from(r.data as Uint8Array).toString()}`).join("\n");
    if (dump(a) !== dump(b)) throw new Error("devices differ after the benchmark");
  };

  const a = device("aaaa"), b = device("bbbb");
  await step("fill (local writes)", () => fill(a.store, total));
  await step("first push", () => a.client.syncOnce());
  await step("first pull", () => b.client.syncOnce());
  await step("idle round", async () => { for (let i = 0; i < 100; i++) await b.client.syncOnce(); }, 100);
  let n = 0;
  await step("one local edit (no sync)", () => { for (let i = 0; i < 300; i++) edit(a, 0, 1, `local ${n++}`); }, 300);
  await a.client.syncOnce();
  await b.client.syncOnce();
  await step("one edit: push round", async () => { for (let i = 0; i < 100; i++) { edit(a, i, 1, `push ${n++}`); await a.client.syncOnce(); } }, 100);
  await step("100 edits: pull round", () => b.client.syncOnce());
  await step("one edit: a to b", async () => { for (let i = 0; i < 50; i++) { edit(a, i, 1, `both ${n++}`); await a.client.syncOnce(); await b.client.syncOnce(); } }, 50);
  await step("5000 edits in one step", () => edit(a, 0, Math.min(5000, Math.floor(total / 2)), `bulk ${n++}`));
  await step("5000 edits: push", () => a.client.syncOnce());
  await step("5000 edits: pull", () => b.client.syncOnce());
  await a.client.syncOnce();
  same(a.persistence, b.persistence);
  await step("reopen device file", () => { const ws = openWorkspace(openNodeDatabase(join(dir, "bbbb.sqlite")), { node: "bbbb" }); if (ws.store.blocks.size < total) throw new Error("records missing"); });
  console.log(JSON.stringify(out));
  server.disconnect();
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}
