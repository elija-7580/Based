// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Server kommt aus einer Sicherung zurück, während die Geräte weitergearbeitet haben: Was sie zuletzt gemeinsam
// hatten, wissen sie noch, also bleibt von beiden etwas übrig, wo das sicher zu sagen ist. Sonst gilt wie bisher der
// spätere Stand. Nichts, was alle Geräte schon hatten, darf dabei fehlen. Länger: BASED_MODEL_RUNS=200 BASED_MODEL_SEED=1
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { addOption, addRow, canonicalStringify, createDatabase, createPage, createTeamspace, deleteTeamspace, plainText, type Block, type PropertyValue, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const RUNS = Number(process.env.BASED_MODEL_RUNS ?? 6), SEED = Number(process.env.BASED_MODEL_SEED ?? 1);
let running: App | undefined;
const dirs: string[] = [];
const stop = async () => { await running?.close(); running = undefined; };
afterEach(async () => { await stop(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
type Has = { store: WorkspaceStore };
const pause = (ms = 3) => new Promise((r) => setTimeout(r, ms));

/** `forget`: Dieses Gerät vergisst beim Zurückspielen seine Ausgangsstände, wie es die Vorversion tut. */
async function setup(devices: number, rnd: () => number = Math.random, forget: (i: number) => boolean = () => false, skews: readonly number[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "based-restored-merge-")), db = join(dir, "based.sqlite"), copy = join(dir, "backup.sqlite"), line = { faults: false };
  dirs.push(dir);
  let port = 0;
  const start = async () => {
    running = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, mail: false, caldav: false, db });
    ({ port } = await running.listen(port, "127.0.0.1"));
    return running.sync.store;
  };
  const store = await start(), page = createPage(store, { title: "Protokoll" }), now = store.now();
  store.transact("t", (tx) => { for (const id of ["x", "y"]) tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk: id, text: "start", createdAt: now, updatedAt: now } as Block }); });
  const { databaseID } = createDatabase(store, { parent: "b:" + page, title: "Bäume" }), row = addRow(store, databaseID)!;
  const tags = store.databases.get(databaseID)!.properties.find((p) => p.type === "multiSelect")!.id;
  const device = async (i: number) => {
    const file = openNodeDatabase(":memory:");
    const open = () => {
      const ws = openWorkspace(file, { node: `RESTO00${i}`, propertyRecords: store.propertyRecords });
      ws.store.clock.wallClock = () => Date.now() + (skews[i] ?? 0);
      const kept = ws.persistence as { keepRestored?: unknown };
      if (forget(i)) kept.keepRestored = (and: Record<string, string | undefined>) => ws.persistence.clearBases(and);
      const sync = new SyncClient(ws.store, ws.persistence, { baseURL: `http://127.0.0.1:${port}`, token: TOKEN, fetch: async (input, init) => {
        if (line.faults && rnd() < 0.05) throw new TypeError("request lost");
        const reply = await fetch(input, init);
        if (line.faults && rnd() < 0.08) throw new TypeError("reply lost");
        return reply;
      } });
      return { ...ws, sync };
    };
    const d = { ...open(), reopen: () => { Object.assign(d, open()); } };
    /** Eine Runde; fragt sie nach dem Zurückspielen, stimmt der Nutzer zu. */
    const round = async (approve = true) => {
      try { await d.sync.syncOnce(); } catch (e) {
        if (!approve || !/behind/.test(String(e))) throw e;
        d.sync.approveServerChange();
        await d.sync.syncOnce();
      }
    };
    await d.sync.syncOnce();
    return Object.assign(d, { round });
  };
  const all = [];
  for (let i = 0; i < devices; i++) all.push(await device(i));
  type Device = (typeof all)[number];
  /** `offline`: Dazwischen ist der Server weg. */
  const backup = async () => { await stop(); copyFileSync(db, copy); await start(); };
  const restore = async () => { for (const end of ["-wal", "-shm"]) rmSync(db + end, { force: true }); copyFileSync(copy, db); await start(); };
  const cell = (d: Has) => ((d.store.blocks.get(row)?.values?.[tags] as { multiSelect?: { _0: string[] } } | undefined)?.multiSelect?._0 ?? []);
  const options = (d: Has) => d.store.databases.get(databaseID)!.properties.find((p) => p.id === tags)!.options ?? [];
  const tag = (d: Device, name: string) => { const id = addOption(d.store, databaseID, tags, name)!; d.store.transact("Set", (tx) => tx.setCell(row, tags, { multiSelect: { _0: [...cell(d), id] } } as PropertyValue)); };
  const text = (d: Has, id: string) => plainText(d.store.blocks.get(id)?.text);
  const teams = (d: Has) => (d.store.workspace.teamspaces ?? []).map((t) => t.name).sort();
  const settle = async (...order: Device[]) => {
    // Kein Hin und Her: Es kommt zur Ruhe (zwei ganze Runden ohne Änderung) und bleibt dabei. Gehen die Uhren
    // auseinander, dauert das nach dem Zurückspielen bis zu acht Runden
    const seq = () => running!.sync.persistence.maxSeq();
    let quiet = 0;
    for (let i = 0; i < 15 && quiet < 2; i++) {
      const before = seq();
      for (const d of order) await d.round();
      quiet = seq() === before ? quiet + 1 : 0;
    }
    expect(quiet).toBe(2);
    const all = (s: WorkspaceStore) => s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)).sort();
    for (const d of order) expect(all(d.store)).toEqual(all(running!.sync.store));
  };
  return { all, line, start, store: () => ({ store: running!.sync.store }), backup, restore, tag, cell, options, text, teams, settle, row, databaseID, tags, page };
}

for (const first of ["a", "b"]) it(`nach dem Zurückspielen bleibt von beiden alles, ${first} stimmt zuerst zu`, async () => {
  const t = await setup(2), [a, b] = t.all as [typeof t.all[number], typeof t.all[number]];
  createTeamspace(a.store, "Zuvor");
  t.tag(a, "alt");
  await t.settle(a, b);
  await t.backup();
  a.store.setText("y", "nach der Sicherung");
  await t.settle(a, b);
  await stop();
  t.tag(a, "von A"); createTeamspace(a.store, "Garten"); a.store.setText("x", "start Anna");
  a.store.transact("Set", (tx) => tx.setCell(t.row, "beds", { number: { _0: 7 } } as PropertyValue));
  await pause();
  t.tag(b, "von B"); createTeamspace(b.store, "Küche"); b.store.setText("x", "Bernd start");
  b.store.transact("Set", (tx) => tx.setCell(t.row, "note", { number: { _0: 1 } } as PropertyValue));
  await t.restore();
  await t.settle(...(first === "a" ? [a, b] : [b, a]));
  const s = t.store();
  expect(t.options(s).map((o) => o.name).sort()).toEqual(["alt", "von A", "von B"]);
  expect(t.cell(s)).toHaveLength(3);
  expect(t.teams(s)).toEqual(["Garten", "Küche", "Zuvor"]);
  expect(t.text(s, "x")).toBe("Bernd start Anna");
  expect(t.text(s, "y")).toBe("nach der Sicherung");
  expect(Object.keys(s.store.blocks.get(t.row)!.values!)).toEqual(expect.arrayContaining(["beds", "note"]));
});

it("hatte vorher niemand einen Teamspace, bleiben nach dem Zurückspielen trotzdem beide neuen", async () => {
  const t = await setup(2), [a, b] = t.all as [typeof t.all[number], typeof t.all[number]];
  await t.settle(a, b);
  await t.backup();
  a.store.setText("y", "nach der Sicherung");
  await t.settle(a, b);
  await stop();
  createTeamspace(a.store, "Garten");
  await pause();
  createTeamspace(b.store, "Küche");
  await t.restore();
  await t.settle(a, b);
  expect(t.teams(t.store())).toEqual(["Garten", "Küche"]);
});

async function run(seed: number, forget: boolean) {
  const rnd = random(seed), pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!, skews = [0, 1, 2].map(() => pick([0, 0, -2000, 3000]));
  const t = await setup(2 + (seed % 2), rnd, (i) => forget || (seed % 3 === 0 && i === 1), skews);
  type Device = (typeof t.all)[number];
  const have = (d: Has) => new Set([...["x", "y"].flatMap((id) => [...t.text(d, id)].filter((c) => c > "\u4dff").map((c) => `text ${c}`)), ...t.cell(d).map((x) => `cell ${x}`), ...t.options(d).map((o) => `option ${o.id}`), ...t.teams(d).map((x) => `team ${x}`)]);
  const made = new Set<string>(), gone = new Set<string>();
  let next = 0x4e00, n = 0;
  const ops: ((d: Device) => void)[] = [
    ...[0, 1, 2].map(() => (d: Device) => { const id = pick(["x", "y"]), chars = [...t.text(d, id)]; chars.splice(Math.floor(rnd() * (chars.length + 1)), 0, String.fromCharCode(next++)); d.store.setText(id, chars.join("")); }),
    (d) => { const id = pick(["x", "y"]), chars = [...t.text(d, id)]; if (chars.length > 6) { chars.splice(Math.floor(rnd() * chars.length), 1); d.store.setText(id, chars.join("")); } },
    (d) => { t.tag(d, `t${n++}`); },
    (d) => { const now = t.cell(d); if (now.length > 1) d.store.transact("Set", (tx) => tx.setCell(t.row, t.tags, { multiSelect: { _0: now.slice(1) } } as PropertyValue)); },
    (d) => { createTeamspace(d.store, `ts${n++}`); },
    (d) => { const all = d.store.workspace.teamspaces ?? []; if (all.length > 2) deleteTeamspace(d.store, pick(all).id); },
  ];
  const work = async (steps: number, online: boolean, restarts = false) => {
    if (restarts) { await stop(); await t.start(); }
    for (let i = 0; i < steps; i++) {
      const d = pick(t.all), dice = rnd();
      if (dice < 0.6 || !online) { const was = have(d); pick(ops)(d); const is = have(d); for (const x of is) if (!was.has(x)) made.add(x); for (const x of was) if (!is.has(x)) gone.add(x); }
      else if (dice < 0.95) await d.round().catch(() => undefined);
      else d.reopen();
      if (rnd() < 0.3) await pause(1);
    }
  };
  t.line.faults = true;
  await work(20, true);
  t.line.faults = false;
  await t.backup();
  t.line.faults = true;
  await work(Math.floor(rnd() * 25), true);
  t.line.faults = false;
  const together = rnd() < 0.6;
  if (together) await t.settle(...t.all);
  await stop();
  const server = t.all.map((d) => have(d)), everyone = [...server[0]!].filter((x) => server.every((s) => s.has(x)));
  await work(10, false);
  await t.restore();
  t.line.faults = true;
  await work(Math.floor(rnd() * 15), true);
  // Startet der Server noch einmal neu, weiß er nicht mehr, worauf ein Stand beruht
  if (seed % 4 === 0) await work(5, true, true);
  t.line.faults = false;
  await t.settle(...[...t.all].sort(() => rnd() - 0.5));
  const end = have(t.store()), result = { made: made.size, common: everyone.filter((x) => !gone.has(x) && !end.has(x)), lost: [...made].filter((x) => !gone.has(x) && !end.has(x)), back: [...gone].filter((x) => end.has(x)) };
  await stop();
  return result;
}

it("zufällig, zwei und drei Geräte, auch eines der Vorversion: gleicher Stand, und nichts fehlt, was alle schon hatten", async () => {
  const bad: unknown[] = [], sum = { made: 0, lost: 0, back: 0, before: 0, beforeBack: 0 };
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const r = await run(seed, false).catch((e: unknown) => { throw new Error(`seed ${seed}`, { cause: e }); });
    sum.made += r.made; sum.lost += r.lost.length; sum.back += r.back.length;
    if (r.common.length > 0) bad.push({ seed, common: r.common });
    if (!process.env.BASED_MODEL_RUNS) continue;
    const old = await run(seed, true);
    sum.before += old.lost.length; sum.beforeBack += old.back.length;
  }
  if (process.env.BASED_MODEL_RUNS) process.stderr.write(`restored-merge: ${RUNS} runs ${JSON.stringify(sum)} bad ${JSON.stringify(bad)}\n`);
  expect(bad).toEqual([]);
}, RUNS * 12_000 + 20_000);
