// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Lastmessung für alles, was bench/load.ts nicht misst: Teilen und Gäste, veröffentlichte Seiten, Dateien, Geräte,
// Mitglieder, Protokoll, viele offene Verbindungen und falsche Tokens. Eigener Serverprozess mit eigenen Testdaten.
//   cd apps/server && node --import tsx bench/share.ts [--records 150000] [--only audit] [--parts single,heavy,many] [--json out.json]
// Nie gegen einen echten Server: die Adresse ist nicht wählbar.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { Block } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { AuditLog, type AuditAction } from "../src/audit.js";
import { OwnerDevices } from "../src/devices.js";
import { MemberAccounts } from "../src/members.js";
import { META_KEY, sha256, type ShareState } from "../src/share.js";
import { seedFile, type SeedResult } from "./seed.js";

const TOKEN = "bench-token-0123456789abcdef";
const arg = (name: string, fallback: string) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1]! : fallback; };
const RECORDS = Number(arg("records", "150000")), ONLY = arg("only", ""), OUT = arg("json", "");
const PARTS = new Set(arg("parts", "single,heavy,many").split(","));
/** Gäste, Links, eigene Geräte, Protokolleinträge, Seiten mit Dateien. */
const GUESTS = 1_000, LINKS = 1_000, DEVICES = 200, MEMBERS = 200, AUDIT = 100_000, FILES = 2_000;
const guest = (n: number) => `bdu_bench-guest-${String(n).padStart(6, "0")}-xxxxxxxxxxxxxxxxxxxxx`;
const access = (n: number) => `bdl_bench-link-${String(n).padStart(6, "0")}-xxxxxx`;
const fileBody = (n: number) => (n === 0 ? Buffer.alloc(32 << 20, "bench") : Buffer.from(`bench file ${n}`));
const hashOf = (b: Buffer) => createHash("sha256").update(b).digest("hex");

interface ShareSeed extends SeedResult { bigPage: string; tablePage: string; files: string[] }

/** Zum Bestand aus seed.ts: Freigaben, Dateien, Geräte, Mitglieder und ein langes Protokoll. */
function prepare(dir: string): ShareSeed {
  const path = join(dir, "based.sqlite"), seeded = seedFile(path, RECORDS), db = openNodeDatabase(path);
  const { store, persistence } = openWorkspace(db, { node: "seed", propertyRecords: true });
  const at = 780_000_000, pages = seeded.pages, tablePage = store.databases.get(seeded.databases[0]!)!.blockID, bigPage = "bench-big-page";
  const files: string[] = [];
  store.transact("Seed", (tx) => {
    tx.put({ kind: "block", data: { id: bigPage, type: "page", parent: "w", sk: "zz", text: "Big page", createdAt: at, updatedAt: at } as unknown as Block });
    for (let i = 0; i < 3_000; i++) tx.put({ kind: "block", data: { id: `bench-big-${i}`, type: "text", parent: `b:${bigPage}`, sk: "a" + String(i).padStart(5, "0") + "1", text: [{ t: `Zeile ${i} mit etwas Text und einem ` }, { t: "Verweis", mention: { page: { _0: pages[i % pages.length]! } } }], createdAt: at, updatedAt: at } as unknown as Block });
    for (let i = 0; i < FILES; i++) {
      const id = hashOf(fileBody(i));
      files.push(id);
      tx.put({ kind: "block", data: { id: `bench-file-${i}`, type: "image", parent: `b:${i < 50 ? bigPage : pages[(i * 13) % pages.length]!}`, sk: "zz" + String(i).padStart(5, "0") + "1", props: { asset: { id, name: `bild-${i}.png`, mime: "image/png", size: 20 } }, createdAt: at, updatedAt: at } as unknown as Block });
    }
  }, { undoable: false });
  const state: ShareState = { users: [], grants: [], links: [] };
  for (let i = 0; i < GUESTS; i++) {
    state.users.push({ id: `guest-${i}`, name: `Guest ${i}`, createdAt: at, tokenHashes: [sha256(guest(i)), sha256(guest(i) + "-tablet")] });
    // Gast 0 hat 300 einzelne Seiten, alle anderen drei.
    for (let g = 0; g < (i === 0 ? 300 : 3); g++) state.grants.push({ id: `grant-${i}-${g}`, userID: `guest-${i}`, pageID: pages[(i * 31 + g * 7) % pages.length]!, role: g % 2 ? "view" : "edit", createdAt: at });
  }
  for (let i = 0; i < LINKS; i++) state.links.push({ id: `link-${i}`, kind: i % 2 ? "publish" : "access", pageID: i < 2 ? bigPage : i < 4 ? tablePage : pages[(i * 17) % pages.length]!, role: "view", secretHash: sha256(access(i)), createdAt: at });
  persistence.setMeta(META_KEY, JSON.stringify(state));
  db.exec("BEGIN");
  const devices = new OwnerDevices(db), members = new MemberAccounts(db), audit = new AuditLog(db);
  for (let i = 0; i < DEVICES; i++) devices.add(`Device ${i}`);
  const put = "INSERT INTO member_accounts(id, login, name, role, salt, hash, params, created, updated, share_user) VALUES(?, ?, ?, ?, '', '', '{}', ?, ?, ?)";
  for (let i = 0; i < MEMBERS; i++) db.run(put, [`member-${i}`, `m${i}@example.com`, `Member ${i}`, i % 10 ? "member" : "admin", i, i, i % 10 ? `guest-${i}` : null]);
  void members;
  const usual: AuditAction[] = ["sign_in", "agent_request_allowed", "agent_request_denied", "share_link_created", "device_added"];
  for (let i = 0; i < AUDIT; i++) audit.add(i < 20 ? "member_invited" : usual[i % usual.length]!, { actor: { kind: "owner", id: "owner", label: "owner@example.com" }, target: { kind: "run", id: `run-${i}` }, detail: { tool: "append_markdown", n: i } });
  db.exec("COMMIT");
  db.close();
  for (const [i, id] of files.entries()) { const d = join(dir, "based.assets", id.slice(0, 2)); mkdirSync(d, { recursive: true }); writeFileSync(join(d, id), fileBody(i)); }
  return { ...seeded, bigPage, tablePage, files };
}

// MARK: Serverprozess

if (process.argv.includes("--serve")) {
  const { createApp } = await import("../src/app.js");
  const { createLogger } = await import("../src/log.js");
  const app = createApp({ token: TOKEN, db: arg("serve", ""), log: createLogger({ minimum: "error" }), compactEvery: false, mail: false, caldav: false, web: false, scheduleEvery: false });
  const { port } = await app.listen(0, "127.0.0.1");
  const loop = monitorEventLoopDelay({ resolution: 1 });
  loop.enable();
  process.on("message", (m: { id: number; do: string }) => {
    let out: unknown;
    const started = performance.now(), cpu = process.cpuUsage();
    if (m.do === "gc") out = app.collectAssets();
    else if (m.do === "reset") { loop.reset(); (globalThis as { gc?: () => void }).gc?.(); }
    else if (m.do === "stats") out = { blockedMs: loop.max / 1e6, cpu, ...process.memoryUsage(), waiting: app.sync.waiting, resources: process.getActiveResourcesInfo().length };
    else if (m.do === "stop") { void app.close().then(() => process.exit(0)); return; }
    process.send!({ id: m.id, ms: performance.now() - started, out });
  });
  process.send!({ port });
} else await main();

// MARK: Messung

async function main() {
  const dir = join(tmpdir(), "based-bench"), seedDir = join(dir, `share-${RECORDS}`), run = join(dir, `share-run-${process.pid}`), info = join(seedDir, "seed.json");
  if (!existsSync(info)) { rmSync(seedDir, { recursive: true, force: true }); mkdirSync(seedDir, { recursive: true }); writeFileSync(info, JSON.stringify(prepare(seedDir))); }
  const data = JSON.parse(readFileSync(info, "utf8")) as ShareSeed;
  cpSync(seedDir, run, { recursive: true });
  const child = spawn(process.execPath, ["--expose-gc", ...(arg("profile", "") ? ["--cpu-prof", "--cpu-prof-dir", arg("profile", "")] : []), "--import", "tsx", fileURLToPath(import.meta.url), "--serve", join(run, "based.sqlite")], { stdio: ["ignore", "inherit", "inherit", "ipc"], env: { PATH: process.env.PATH, HOME: run } });
  const answers = new Map<number, (v: { ms: number; out: unknown }) => void>();
  let port = 0, asked = 0;
  await new Promise<void>((resolve, reject) => {
    child.on("message", (m: { port?: number; id?: number; ms: number; out: unknown }) => { if (m.port) { port = m.port; resolve(); } else answers.get(m.id!)?.(m); });
    child.on("exit", (code) => reject(new Error(`server exited (${code})`)));
  });
  const ask = (what: string) => new Promise<{ ms: number; out: unknown }>((resolve) => { const id = ++asked; answers.set(id, resolve); child.send({ id, do: what }); });
  interface Stats { blockedMs: number; cpu: { user: number; system: number }; rss: number; heapUsed: number; waiting: number; resources: number }
  const stats = async () => (await ask("stats")).out as Stats;
  const fds = () => readdirSync(`/proc/${child.pid}/fd`).length;
  const rssOf = (pid: number) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;

  const agent = new Agent({ keepAlive: true, maxSockets: 2_000 });
  interface Reply { status: number; ms: number; body: Buffer; bytes: number }
  const call = (method: string, path: string, o: { token?: string | undefined; body?: unknown; raw?: Buffer; agent?: Agent } = {}) => new Promise<Reply>((resolve, reject) => {
    const started = performance.now(), body = o.raw ?? (o.body === undefined ? undefined : Buffer.from(JSON.stringify(o.body)));
    const token = "token" in o ? o.token : TOKEN;
    const req = request({ host: "127.0.0.1", port, method, path, agent: o.agent ?? agent, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "X-Based-Protocol": "3", "Accept-Encoding": "gzip", ...(body ? { "Content-Length": String(body.length) } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => { const raw = Buffer.concat(chunks); resolve({ status: res.statusCode!, ms: performance.now() - started, bytes: raw.length, body: res.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw }); });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
  const quantile = (v: number[], q: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };
  const round = (n: number) => Math.round(n * 10) / 10;
  const report: Record<string, unknown> = { records: data.records };
  const show = (name: string, value: unknown) => { report[name] = value; console.log(name.padEnd(30), JSON.stringify(value)); };

  let n = 0;
  const pull = (token: string, after: number) => call("GET", `/sync/v2/pull?after=${after}&limit=500`, { token });
  const small = data.pages[(3 * 31) % data.pages.length]!;
  const push = () => call("POST", "/sync/v2/push", { body: { records: [{ kind: "block", data: { id: `bench-${++n}`, type: "text", parent: `b:${data.pages[n % 99]}`, sk: "a0", text: `Neu ${n}`, createdAt: 8e8, updatedAt: 8e8, stamp: { millis: Date.now(), counter: n % 1000, node: "bench" } } }], deletions: [] } });
  const cases: Record<string, () => Promise<Reply>> = {
    "health": () => call("GET", "/health", { token: undefined }),
    "first guest file": () => call("GET", `/sync/v2/asset/${data.files[60]}/status`, { token: guest(3) }),
    "guest me": () => call("GET", "/share/v1/me", { token: guest(n++ % GUESTS) }),
    "guest me (300 grants)": () => call("GET", "/share/v1/me", { token: guest(0) }),
    "guest snapshot": () => call("GET", "/share/v1/snapshot", { token: guest(3) }),
    "guest snapshot (300 grants)": () => call("GET", "/share/v1/snapshot", { token: guest(0) }),
    "guest pull 500": () => pull(guest(3), (n += 500) % 100_000),
    "guest pull (300 grants)": () => pull(guest(0), (n += 500) % 100_000),
    "guest comments": () => call("GET", `/share/v1/pages/${small}/comments`, { token: guest(3) }),
    "access list": () => call("GET", `/share/v1/pages/${small}`),
    "/s/ small page": () => call("GET", `/s/${access(10)}`, { token: undefined }),
    "/p/ big page": () => call("GET", `/p/link-1`, { token: undefined }),
    "/p/ table 5000 rows": () => call("GET", `/p/link-3`, { token: undefined }),
    "/p/ file": () => call("GET", `/p/link-1/asset/${data.files[1 + (n++ % 40)]}`, { token: undefined }),
    "devices": () => call("GET", "/devices"),
    "members": () => call("GET", "/members/v1"),
    "audit": () => call("GET", "/audit/v1"),
    "audit rare category": () => call("GET", "/audit/v1?category=members"),
    "booking slots (gone)": () => call("POST", "/share/v1/booking/slots", { token: undefined, body: { secret: "x".repeat(43) } }),
    "not found": () => call("GET", "/nothing/here/at/all"),
  };
  try {
    if (PARTS.has("single")) for (const [name, go] of Object.entries(cases)) {
      if (ONLY && !name.includes(ONLY)) continue;
      await ask("reset");
      const first = await go(), times: number[] = [], until = performance.now() + 900;
      if (first.status >= 500) throw new Error(`${name}: ${first.status}`);
      while (times.length < 300 && performance.now() < until) times.push((await go()).ms);
      const s = await stats();
      show(name, { status: first.status, first: round(first.ms), p50: round(quantile(times, 0.5)), p95: round(quantile(times, 0.95)), n: times.length, kB: round(first.bytes / 1024), blocked: round(s.blockedMs) });
    }
    /** Einmaliges mit Blockade, Rechenzeit und Speicher. */
    const step = async (name: string, work: () => Promise<Record<string, unknown> | void>) => {
      if (ONLY && !name.includes(ONLY)) return;
      await ask("reset");
      const before = await stats(), started = performance.now();
      let peak = 0;
      const timer = setInterval(() => { peak = Math.max(peak, rssOf(child.pid!)); }, 5);
      const extra = await work();
      clearInterval(timer);
      const ms = performance.now() - started, s = await stats();
      show(name, { ms: round(ms), blocked: round(s.blockedMs), cpuMs: Math.round((s.cpu.user + s.cpu.system - before.cpu.user - before.cpu.system) / 1000), grewMB: Math.round(Math.max(0, peak - before.rss / 1048576)), ...(extra ?? {}) });
    };
    if (PARTS.has("heavy")) {
      await step("collect assets", async () => { await ask("gc"); });
      await step("collect assets again", async () => { await ask("gc"); });
      await step("audit export csv", async () => ({ kB: Math.round((await call("GET", "/audit/v1/export?format=csv")).bytes / 1024) }));
      await step("audit export json", async () => ({ kB: Math.round((await call("GET", "/audit/v1/export?format=json")).bytes / 1024) }));
      const big = randomBytes(96 << 20), hash = hashOf(big), piece = 8 << 20;
      await step("upload 96 MB", async () => { for (let o = 0; o < big.length; o += piece) { const r = await call("PUT", `/sync/v2/asset/${hash}?offset=${o}&total=${big.length}`, { raw: big.subarray(o, o + piece) }); if (r.status > 202) throw new Error(String(r.status)); } });
      await step("20 public tables at once", async () => { await Promise.all(Array.from({ length: 20 }, () => call("GET", "/p/link-3", { token: undefined }))); });
      await step("40 files left halfway", async () => {
        const before = fds();
        await Promise.all(Array.from({ length: 40 }, () => new Promise<void>((resolve) => { const s = connect(port, "127.0.0.1", () => s.write(`GET /p/link-1/asset/${data.files[0]} HTTP/1.1\r\nHost: x\r\n\r\n`)); s.once("data", () => { s.destroy(); resolve(); }); s.on("error", () => resolve()); })));
        await new Promise((r) => setTimeout(r, 200));
        return { openFiles: fds() - before };
      });
    }
    if (PARTS.has("many")) {
      // 500 wartende Clients (Gäste) und nebenher ein Gerät, das schreibt.
      await step("500 waiting + 40 pushes", async () => {
        let on = true, wakes = 0;
        const seq = async () => (JSON.parse((await call("GET", "/sync/v2/info")).body.toString()) as { seq: number }).seq;
        const start = await seq(), lag: number[] = [], failures: number[] = [];
        let pushed = 0;
        const waiters = Array.from({ length: 500 }, async (_, i) => {
          let after = start;
          while (on) {
            const r = await call("GET", `/sync/v2/wait?after=${after}&timeout=2`, { token: guest(i) });
            if (r.status !== 200) { failures.push(r.status); break; }
            const now = (JSON.parse(r.body.toString()) as { seq: number }).seq;
            if (now > after) { wakes++; lag.push(performance.now() - pushed); }
            after = now;
          }
        });
        await new Promise((r) => setTimeout(r, 300));
        const times: number[] = [];
        for (let i = 0; i < 40; i++) { pushed = performance.now(); times.push((await push()).ms); await new Promise((r) => setTimeout(r, 60)); }
        on = false;
        await push();
        await Promise.all(waiters);
        return { pushP50: round(quantile(times, 0.5)), pushP95: round(quantile(times, 0.95)), wakes, wakeP95: round(quantile(lag, 0.95)), failures: failures.length };
      });
      await step("4000 guest me, 50 at once", async () => { let left = 4_000; const t: number[] = []; await Promise.all(Array.from({ length: 50 }, async (_, i) => { while (left-- > 0) t.push((await call("GET", "/share/v1/me", { token: guest(i + 5) })).ms); })); return { p95: round(quantile(t, 0.95)) }; });
      await step("3000 wrong tokens", async () => {
        const seen: Record<string, number> = {};
        await Promise.all(Array.from({ length: 60 }, async () => { for (let i = 0; i < 50; i++) { const r = await call("GET", "/sync/v2/info", { token: "bdu_" + randomBytes(24).toString("hex") }); seen[r.status] = (seen[r.status] ?? 0) + 1; } }));
        return { seen };
      });
      const s = await stats();
      show("end", { rssMB: Math.round(s.rss / 1048576), heapMB: Math.round(s.heapUsed / 1048576), waiting: s.waiting, resources: s.resources });
    }
  } finally {
    child.removeAllListeners("exit");
    child.send({ id: 0, do: "stop" });
    await Promise.race([new Promise((r) => child.on("exit", r)), new Promise((r) => setTimeout(r, 15_000))]);
    child.kill("SIGKILL");
    agent.destroy();
    rmSync(run, { recursive: true, force: true });
    if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2));
  }
}
