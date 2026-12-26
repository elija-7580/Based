// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal-Werkzeug, meldet sich als eigenes Sync-Gerät an:
//   plan  – alles holen, nichts senden; schreibt plan.json (alt und neu je Record) und zeigt Zahlen
//   apply – nochmals holen, dann nur die Records aus plan.json schreiben (--pages n: nur die ersten n Seiten)
//   undo  – dasselbe zurück; was seither jemand geändert hat, bleibt
// Der Server und das Token kommen aus BASED_URL und BASED_TOKEN.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keyOf, type Stamp, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { blockFix, databaseFix, swap, type Fields } from "./decode.js";

export interface PlanItem { kind: "block" | "database"; id: string; type: string; page: string; trashed: boolean; before: Fields; after: Fields }
export interface Options { dir: string; url: string; token: string; mode: "plan" | "apply" | "undo"; pages?: number; fetch?: typeof fetch; log?: (s: string) => void }

export async function run(o: Options) {
  const say = o.log ?? console.log, base = o.fetch ?? fetch, planFile = join(o.dir, "plan.json");
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  if (o.mode === "plan" && existsSync(planFile)) throw new Error("plan.json exists already, use a new folder");
  // Hinaus darf nur, was hier ausdrücklich freigegeben ist: Ein frisches Gerät räumt nach dem ersten Abgleich selbst auf
  // (verwaiste Blöcke in den Papierkorb) und würde das beim nächsten senden. Solches wird aus dem Paket genommen.
  let allowed = new Set<string>(), sent = 0, held = 0;
  const lost: string[] = [];
  const guarded: typeof fetch = async (input, init) => {
    const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
    const method = init?.method ?? "GET";
    if (method === "GET") {
      const res = await base(input, init);
      if (path.endsWith("/sync/v2/pull") && res.ok) {
        // Stehen Spalten noch in der Datenbank selbst (Protokoll 2), gingen sie beim Zurückschreiben des Titels verloren.
        const page = (await res.clone().json()) as { records?: { kind: string; data: { properties?: unknown[] } }[] };
        if (page.records?.some((r) => r.kind === "database" && r.data.properties?.length)) throw new Error("the server keeps columns inside databases (protocol 2); not supported");
      }
      if (!path.endsWith("/sync/v2/info") || !res.ok) return res;
      // Ohne gzip bleibt jedes Paket lesbar und damit prüfbar.
      const info = (await res.json()) as { sync?: Record<string, unknown> };
      if (info.sync) info.sync.gzip = false;
      return new Response(JSON.stringify(info), { status: 200, headers: { "Content-Type": "application/json", ...(res.headers.get("date") ? { date: res.headers.get("date")! } : {}) } });
    }
    if (!path.endsWith("/sync/v2/push") || typeof init?.body !== "string") throw new Error(`blocked: ${method} ${path}`);
    const body = JSON.parse(init.body) as { records: WireRecord[]; deletions: unknown[] };
    const records = body.records.filter((r) => allowed.has(keyOf(r.kind, r.data.id)));
    held += body.records.length - records.length + body.deletions.length;
    const res = await base(input, { ...init, body: JSON.stringify({ records, deletions: [] }) });
    if (res.ok) {
      const reply = (await res.clone().json()) as { newer?: { kind: string; data: { id: string } }[]; rejected?: unknown[] };
      sent += records.length;
      for (const r of reply.newer ?? []) if (allowed.has(`${r.kind}:${r.data.id}`)) lost.push(r.data.id);
      if (reply.rejected?.length) throw new Error(`the server rejected ${reply.rejected.length} records`);
    }
    return res;
  };
  const db = openNodeDatabase(join(o.dir, "device.sqlite"));
  chmodSync(join(o.dir, "device.sqlite"), 0o600);
  // Protokoll 3 (Spalten als Records) wie ein neues Gerät; ein alter Server lehnt das mit 409 ab.
  const { store, persistence } = openWorkspace(db, { lazy: false });
  const client = new SyncClient(store, persistence, { baseURL: o.url, token: o.token, fetch: guarded, log: (l, m) => { if (l !== "info") say(`${l}: ${m}`); } });
  const done = () => { client.stop(); db.close?.(); };
  try {
    const got = await client.syncOnce();
    say(`received ${got.received}, pushed ${sent}, blocks ${store.blocks.size}, databases ${store.databases.size}`);
    if (o.mode === "plan") {
      const items: PlanItem[] = [];
      const add = (kind: PlanItem["kind"], id: string, type: string, page: string, trashed: boolean, fix: { before: Fields; after: Fields } | undefined) => { if (fix && !trashed) items.push({ kind, id, type, page, trashed, ...fix }); };
      for (const b of store.blocks.values()) {
        const page = store.containingPage(b.id) ?? b.id;
        add("block", b.id, b.type, page, b.trashedAt !== undefined || store.blocks.get(page)?.trashedAt !== undefined, blockFix(b));
      }
      for (const d of store.databases.values()) add("database", d.id, "database", d.blockID, false, databaseFix(d));
      items.sort((a, b) => (a.page < b.page ? -1 : a.page > b.page ? 1 : 0));
      writeFileSync(planFile, JSON.stringify(items, null, 1), { mode: 0o600 });
      const by: Record<string, number> = {};
      for (const i of items) by[i.type] = (by[i.type] ?? 0) + 1;
      const pages = new Set(items.map((i) => i.page)).size;
      say(`plan: ${items.length} records on ${pages} pages, trash left out ${JSON.stringify(by)}`);
      return { changed: 0, skipped: 0, planned: items.length, pages };
    }
    let items = JSON.parse(readFileSync(planFile, "utf8")) as PlanItem[];
    if (o.pages !== undefined) {
      const first = new Set([...new Set(items.map((i) => i.page))].slice(0, o.pages));
      items = items.filter((i) => first.has(i.page));
    }
    const forward = o.mode === "apply", puts: WireRecord[] = [];
    // Der Stempel liegt nur einen Schritt hinter dem gelesenen Stand: Schreibt jemand in diesem Moment dieselbe Stelle,
    // ist dessen Stempel neuer und gewinnt überall.
    const after = (old: Stamp | undefined): Stamp => (old ? { millis: old.millis, counter: old.counter + 1, node: store.clock.now().node } : store.clock.now());
    let already = 0, skipped = 0;
    for (const i of items) {
      const r = store.record(keyOf(i.kind, i.id));
      if (!r) { skipped++; continue; }
      const from = forward ? i.before : i.after, to = forward ? i.after : i.before;
      const next = swap(r.data, from, to);
      if (next) puts.push({ kind: i.kind, data: { ...next, stamp: after(r.data.stamp as Stamp | undefined) } } as WireRecord);
      else if (swap(r.data, to, to)) already++;
      else skipped++;
    }
    allowed = new Set(puts.map((r) => keyOf(r.kind, r.data.id)));
    // `keepStamps`: Bearbeitungszeit und Autor bleiben, sonst stünden 150 alte Seiten unter „Recent“.
    if (puts.length) store.transact("Decode HTML characters", (tx) => { for (const r of puts) tx.put(r); }, { keepStamps: true });
    await client.syncOnce();
    say(`${o.mode}: changed ${puts.length}, already done ${already}, skipped ${skipped}, pushed ${sent}, newer on the server ${lost.length}, held back ${held}`);
    if (sent !== puts.length) throw new Error("not everything was pushed");
    return { changed: puts.length, skipped, already, pushed: sent };
  } finally { done(); }
}

if (process.argv[1]?.endsWith("entity-fix.mjs") || process.argv[1]?.endsWith("entity-fix/run.ts")) {
  const [mode, dir, flag, n] = process.argv.slice(2);
  const url = process.env.BASED_URL, token = process.env.BASED_TOKEN;
  if (!dir || !url || !token || !["plan", "apply", "undo"].includes(mode ?? "")) { console.error("usage: BASED_URL=… BASED_TOKEN=… entity-fix plan|apply|undo <folder> [--pages n]"); process.exit(2); }
  run({ mode: mode as Options["mode"], dir, url, token, ...(flag === "--pages" ? { pages: Number(n) } : {}) }).catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
