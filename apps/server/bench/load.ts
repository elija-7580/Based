// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Lastmessung des Servers: startet einen eigenen Serverprozess mit Testdaten und misst Start, Speicher, jede wichtige
// Anfrage einzeln, viele Clients gleichzeitig und wie lange der Server bei schweren Arbeiten nicht antwortet.
//   pnpm --filter @based/server bench -- [--records 150000] [--clients 50] [--seconds 8] [--parts single,load,heavy] [--only mcp] [--json out.json]
// Nie gegen einen echten Server: die Adresse ist nicht wählbar.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, request } from "node:http";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { seedFile, type SeedResult } from "./seed.js";

const TOKEN = "bench-token-0123456789abcdef";
const arg = (name: string, fallback: string) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1]! : fallback; };
const RECORDS = Number(arg("records", "150000")), CLIENTS = Number(arg("clients", "50")), SECONDS = Number(arg("seconds", "8"));
const ONLY = arg("only", ""), OUT = arg("json", ""), PROFILE = arg("profile", "");
const PARTS = new Set(arg("parts", "single,load,heavy").split(","));
const dir = join(tmpdir(), "based-bench"), seedDir = join(dir, `seed-${RECORDS}`), run = join(dir, `run-${process.pid}`);

const agent = new Agent({ keepAlive: true, maxSockets: 1_000 });
let port = 0;
interface Reply { status: number; ms: number; body: Buffer; bytes: number }
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, via = agent, again = true): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const started = performance.now(), data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = request({ host: "127.0.0.1", port, method, path, agent: via, headers: { Authorization: `Bearer ${TOKEN}`, "X-Based-Protocol": "3", "Accept-Encoding": "gzip", ...(data ? { "Content-Type": "application/json", "Content-Length": String(data.length) } : {}), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => { const raw = Buffer.concat(chunks); resolve({ status: res.statusCode!, ms: performance.now() - started, bytes: raw.length, body: res.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw }); });
      res.on("error", reject);
    });
    // Stand der Server länger als die Haltezeit, schließt er die Verbindung gerade, während sie wieder benutzt wird.
    req.on("error", (e: NodeJS.ErrnoException) => { if (again && req.reusedSocket && e.code === "ECONNRESET") call(method, path, body, headers, via, false).then(resolve, reject); else reject(e); });
    req.end(data);
  });
}
const mcp = (method: string, params: unknown) => call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, { Accept: "application/json, text/event-stream" });
const tool = async (name: string, args: unknown = {}) => {
  const r = await mcp("tools/call", { name, arguments: args });
  const out = JSON.parse(r.body.toString()) as { result?: { isError?: boolean; content?: { text?: string }[] }; error?: { message: string } };
  if (out.error || out.result?.isError) throw new Error(`${name}: ${out.error?.message ?? out.result?.content?.[0]?.text}`);
  return r;
};
const quantile = (v: number[], q: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };
const round = (n: number) => Math.round(n * 10) / 10;

/** Längste Zeit, in der `/health` während `work` keine Antwort gab. */
async function blocked(work: () => Promise<unknown>): Promise<{ ms: number; blocked: number }> {
  let on = true, worst = 0;
  const own = new Agent({ keepAlive: true });
  const probe = (async () => { while (on) { worst = Math.max(worst, (await call("GET", "/health", undefined, {}, own)).ms); await new Promise((r) => setTimeout(r, 2)); } })();
  await new Promise((r) => setTimeout(r, 50));
  worst = 0;
  const started = performance.now();
  await work();
  const ms = performance.now() - started;
  await new Promise((r) => setTimeout(r, 50));
  on = false;
  await probe;
  own.destroy();
  return { ms: round(ms), blocked: round(worst) };
}

const seedInfo = join(seedDir, "seed.json");
if (!existsSync(seedInfo)) {
  mkdirSync(seedDir, { recursive: true });
  writeFileSync(seedInfo, JSON.stringify(seedFile(join(seedDir, "based.sqlite"), RECORDS)));
}
const data = JSON.parse(readFileSync(seedInfo, "utf8")) as SeedResult;
rmSync(run, { recursive: true, force: true });
cpSync(seedDir, run, { recursive: true });

const report: Record<string, unknown> = { records: data.records };
const started = performance.now();
const child = spawn(process.execPath, [...(PROFILE ? ["--cpu-prof", "--cpu-prof-dir", PROFILE] : []), "--import", "tsx", fileURLToPath(new URL("../src/main.ts", import.meta.url))], {
  env: { PATH: process.env.PATH, HOME: run, BASED_TOKEN: TOKEN, BASED_DB: join(run, "based.sqlite"), BASED_HOST: "127.0.0.1", BASED_PORT: "0", BASED_BACKUP_DIR: "", BASED_LOG_DIR: "off", ...(arg("backups", "on") === "on" ? { BASED_BACKUP_DIR: join(run, "backups") } : {}) },
  stdio: ["ignore", "ignore", "pipe"],
});
let log = "";
await new Promise<void>((resolve, reject) => {
  child.stderr.on("data", (c: Buffer) => { log += c; const m = /127\.0\.0\.1:(\d+)/.exec(log) ?? /"?port"?[=:]\s*"?(\d+)/.exec(log); if (m && !port) { port = Number(m[1]); resolve(); } });
  child.on("exit", (code) => reject(new Error(`server exited (${code})\n${log}`)));
});
const memory = () => { const s = readFileSync(`/proc/${child.pid}/status`, "utf8"); return { rssMB: Math.round(Number(/VmRSS:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024), peakMB: Math.round(Number(/VmHWM:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024) }; };
try {
  await call("GET", "/health");
  report.start = { ms: Math.round(performance.now() - started), ...memory() };
  console.log("start", report.start);
  // In diese Zeit fallen Modelle, Aufräumen und die erste Sicherung (10 s nach dem Start).
  report.settle = await blocked(() => new Promise((r) => setTimeout(r, 14_000)));
  console.log("first seconds after start", report.settle);

  let n = 0;
  const page = () => data.pages[(n = n + 7919) % data.pages.length]!;
  const push = (count: number) => {
    const records = Array.from({ length: count }, () => ({ kind: "block", data: { id: `bench-${++n}`, type: "paragraph", parent: `b:${page()}`, sk: "a0", text: `Neue Zeile ${n}`, createdAt: 800_000_000, updatedAt: 800_000_000, stamp: { millis: Date.now(), counter: n % 1000, node: "bench" } } }));
    return call("POST", "/sync/v2/push", { records, deletions: [] });
  };
  // Kunden, Projekte und verlinkte Seiten stehen nicht in den Testdaten: beim ersten Fall, der sie braucht, über die
  // Werkzeuge angelegt (die Testdaten selbst bleiben gleich, damit alte Messungen vergleichbar sind).
  const made = async (name: string, args: unknown) => { const text = (await tool(name, args)).body.toString(); return /\bid: ([^),\s"]+)/.exec(text)?.[1] ?? /[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}/.exec(text)![0]; };
  const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= make()); };
  const crm = once(async () => {
    const people: string[] = [], companies: string[] = [];
    for (let i = 0; i < 20; i++) companies.push(await made("crm_save", { kind: "company", name: `Firma ${i}`, domain: `firma${i}.example` }));
    for (let i = 0; i < 200; i++) people.push(await made("crm_save", { kind: "person", name: `Person ${i}`, email: `p${i}@firma${i % 20}.example`, company: companies[i % 20] }));
    return { people, companies };
  });
  const projects = once(async () => { const out: string[] = []; for (let i = 0; i < 20; i++) out.push(await made("create_project", { name: `Projekt ${i}`, goal: "Ziel" })); return out; });
  const next = (list: readonly string[]) => list[++n % list.length]!;
  const rowIDs = once(async () => JSON.stringify(JSON.parse((await tool("query_database", { id: data.databases[0], limit: 500 })).body.toString())).match(/[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}/g)!);
  const cases: Record<string, () => Promise<Reply>> = {
    "health": () => call("GET", "/health"),
    "server info": () => call("GET", "/server/info"),
    "sync info": () => call("GET", "/sync/v2/info"),
    "pull 500": () => call("GET", `/sync/v2/pull?after=${(n += 500) % 100_000}&limit=500`),
    "push 1": () => push(1),
    "push 100": () => push(100),
    "devices": () => call("GET", "/devices"),
    "agents background": () => call("GET", "/agents/v1/background"),
    "agents providers": () => call("GET", "/agents/v1/providers"),
    "capture ideas": () => call("GET", "/agents/v1/capture-ideas"),
    "connections": () => call("GET", "/connections/v1"),
    "backups list": () => call("GET", "/backups"),
    "mcp tools/list": () => mcp("tools/list", {}),
    "mcp resources/list": () => mcp("resources/list", {}),
    "mcp search": () => tool("search", { query: "budget launch" }),
    "mcp recall": () => tool("recall", { query: "vertrag angebot kunde" }),
    "mcp list_pages": () => tool("list_pages"),
    "mcp read_page": () => tool("read_page", { id: page() }),
    "mcp get_workspace": () => tool("get_workspace"),
    "mcp overview": () => tool("overview"),
    "mcp query_database": () => tool("query_database", { database_id: data.databases[0], limit: 20 }),
    "mcp query filter": () => tool("query_database", { id: data.databases[0], limit: 20, filters: [{ property: "Name", op: "contains", value: "budget" }] }),
    "mcp query sort": () => tool("query_database", { id: data.databases[0], limit: 20, sort: "Name", descending: true }),
    "mcp database_schema": () => tool("database_schema", { id: data.databases[0] }),
    "mcp workspace tree": () => tool("get_workspace", { view: "tree" }),
    "mcp backlinks": () => tool("backlinks", { id: page() }),
    "mcp open_link": () => tool("open_link", { link: `based://page/${page()}` }),
    "mcp list_files": () => tool("list_files"),
    "mcp list_meetings": () => tool("list_meetings"),
    "mcp read_blocks": () => tool("read_blocks", { id: page() }),
    "mcp due": () => tool("due"),
    "mcp task_list": () => tool("task_list"),
    "mcp crm_search": async () => { await crm(); return tool("crm_search", { query: "Person 15" }); },
    "mcp crm_get": async () => tool("crm_get", { id: next((await crm()).people) }),
    "mcp person_context": async () => tool("person_context", { person: next((await crm()).people) }),
    "mcp crm_save": async () => tool("crm_save", { kind: "person", name: `Neu ${++n}`, email: `neu${n}@firma.example`, company: next((await crm()).companies) }),
    "mcp list_projects": async () => { await projects(); return tool("list_projects"); },
    "mcp get_project": async () => tool("get_project", { project_id: next(await projects()) }),
    "mcp list_databases": () => tool("list_databases"),
    "mcp list_runs": () => tool("list_runs"),
    "mcp inbox": () => tool("inbox"),
    "mcp create_page": () => tool("create_page", { title: `Bench ${++n}`, markdown: "# Titel\n\nText mit **fett**.\n\n- eins\n- zwei" }),
    "mcp append_markdown": () => tool("append_markdown", { id: page(), markdown: "Noch ein Absatz." }),
    "mcp edit_blocks": () => tool("edit_blocks", { id: page(), script: "text: Neuer Text" }),
    "mcp update_rows 50": async () => { const ids = await rowIDs(); return tool("update_rows", { rows: Array.from({ length: 50 }, () => ({ id: next(ids), title: `Geändert ${n}` })) }); },
    "mcp trash + restore": async () => { const id = page(); const r = await tool("trash_page", { id }); await tool("restore_page", { id }); return r; },
    "mcp undo_last": async () => { await tool("append_markdown", { id: page(), markdown: "weg" }); return tool("undo_last"); },
  };
  const single: Record<string, unknown> = {};
  report.single = single;
  for (const [name, go] of PARTS.has("single") ? Object.entries(cases) : []) {
    if (ONLY && !name.includes(ONLY)) continue;
    try {
      const first = await go(), times: number[] = [];
      const until = performance.now() + 1_500;
      if (first.status >= 400) throw new Error(`status ${first.status} ${first.body.toString().slice(0, 200)}`);
      let bytes = first.bytes;
      while (times.length < 100 && performance.now() < until) { const r = await go(); times.push(r.ms); bytes = r.bytes; }
      single[name] = { first: round(first.ms), p50: round(quantile(times, 0.5)), p95: round(quantile(times, 0.95)), n: times.length, kB: round(bytes / 1024) };
    } catch (e) { single[name] = { error: String(e).slice(0, 200) }; }
    console.log(name.padEnd(24), JSON.stringify(single[name]));
  }

  if (PARTS.has("load")) {
    // Viele Clients: Geräte, die abgleichen, und Agenten, die lesen und schreiben.
    const mix = ["push 1", "pull 500", "sync info", "server info", "mcp search", "mcp read_page", "mcp append_markdown", "mcp query_database", "agents background"];
    const times: Record<string, number[]> = {}, errors: Record<string, number> = {};
    const until = performance.now() + SECONDS * 1_000;
    await Promise.all(Array.from({ length: CLIENTS }, async (_, c) => {
      for (let i = c; performance.now() < until; i++) {
        const name = mix[i % mix.length]!;
        try { const r = await cases[name]!(); if (r.status >= 400) errors[name] = (errors[name] ?? 0) + 1; else (times[name] ??= []).push(r.ms); } catch { errors[name] = (errors[name] ?? 0) + 1; }
      }
    }));
    const all = Object.values(times).flat();
    report.load = { clients: CLIENTS, perSecond: Math.round(all.length / SECONDS), p50: round(quantile(all, 0.5)), p95: round(quantile(all, 0.95)), p99: round(quantile(all, 0.99)), max: round(Math.max(...all)), errors, ...memory() };
    console.log("load", report.load);
  }
  if (PARTS.has("heavy")) {
    const heavy: Record<string, unknown> = {};
    report.heavy = heavy;
    const step = async (name: string, work: () => Promise<unknown>) => { heavy[name] = { ...(await blocked(work)), ...memory() }; console.log(name.padEnd(24), JSON.stringify(heavy[name])); };
    let snapshot = "";
    await step("backup", async () => { snapshot = (JSON.parse((await call("POST", "/backups")).body.toString()) as { snapshot: { name: string } }).snapshot.name; });
    await push(1);
    await step("backup preview", () => call("GET", `/backups/${snapshot}/preview`));
    // Rund ein Drittel der Records ändert sich, wie beim Einspielen eines alten Stands.
    for (let i = 0; i < 10; i++) await push(5_000);
    await step("backup restore", async () => { const r = await call("POST", `/backups/${snapshot}/restore`); if (r.status !== 200) throw new Error(r.body.toString()); });
    await step("full pull", async () => { for (let after = 0; ;) { const p = JSON.parse((await call("GET", `/sync/v2/pull?after=${after}&limit=5000`)).body.toString()) as { next: number; more: boolean }; if (!p.more) break; after = p.next; } });
  }
} finally {
  const stop = performance.now();
  child.removeAllListeners("exit");
  child.kill("SIGTERM");
  await Promise.race([new Promise((r) => child.on("exit", r)), new Promise((r) => setTimeout(r, 20_000))]);
  report.stop = Math.round(performance.now() - stop);
  child.kill("SIGKILL");
  if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2));
  if (!PROFILE) rmSync(run, { recursive: true, force: true });
  agent.destroy();
}
if (log.includes("handler failed")) console.log(log.split("\n").filter((l) => l.includes("handler failed")).slice(0, 5).join("\n"));
