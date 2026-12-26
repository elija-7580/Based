// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drei Geräte schreiben zufällig in dieselben zwei Zeilen: mit verlorenen Anfragen und Antworten, falsch gehenden Uhren,
// Abstürzen und Tippen, während ein Push unterwegs ist. Jedes Zeichen gibt es nur einmal, also ist zählbar, ob eines
// fehlt oder doppelt steht. Länger: BASED_MODEL_RUNS=200 BASED_MODEL_SEED=1
import { createPage, plainText, type Block, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

const RUNS = Number(process.env.BASED_MODEL_RUNS ?? 6), SEED = Number(process.env.BASED_MODEL_SEED ?? 1);
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

/** Mulberry32: wiederholbar je Startwert. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

async function run(seed: number) {
  const rnd = random(seed), pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!;
  const app = await startApp();
  close = () => app.close();
  const page = createPage(app.sync.store, { title: "Modell" }), now = app.sync.store.now(), lines = ["x", "y"];
  app.sync.store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "start", createdAt: now, updatedAt: now } as Block }));
  let next = 0x4e00, faults = true;
  const typed = new Set<string>(), removed = new Set<string>();
  const device = async (i: number) => {
    const db = openNodeDatabase(":memory:"), skew = pick([0, 0, -2000, 3000, -30_000]);
    const open = () => {
      const ws = openWorkspace(db, { node: `MODEL00${i}` });
      ws.store.clock.wallClock = () => Date.now() + skew;
      const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: async (input, init) => {
        if (faults && rnd() < 0.08) throw new TypeError("request lost");
        const reply = await fetch(input, init);
        if (faults && rnd() < 0.3 && String(input).includes("/push")) edit(d);
        if (faults && rnd() < 0.15) throw new TypeError("reply lost");
        return reply;
      } });
      return { ...ws, sync };
    };
    const d = { ...open(), reopen: () => { Object.assign(d, open()); } };
    await d.sync.syncOnce().catch(() => undefined);
    return d;
  };
  type Device = Awaited<ReturnType<typeof device>>;
  const edit = (d: Device) => {
    const id = pick(lines), b = d.store.blocks.get(id);
    if (!b) {
      if (id === "y" && !typed.has("y")) {
        typed.add("y"); // nur ein Gerät legt die neue Zeile an
        d.store.transact("New", (tx) => tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk: "a1", text: "neu", createdAt: 0, updatedAt: 0 } } as unknown as WireRecord));
      }
      return;
    }
    const chars = [...plainText(b.text)], mine = chars.filter((c) => typed.has(c));
    if (mine.length > 4 && rnd() < 0.15) {
      const c = pick(mine);
      removed.add(c);
      chars.splice(chars.indexOf(c), 1);
    } else {
      const c = String.fromCharCode(next++);
      typed.add(c);
      chars.splice(Math.floor(rnd() * (chars.length + 1)), 0, c, ...(rnd() < 0.4 ? [" "] : []));
    }
    d.store.setText(id, chars.join(""));
  };
  const all = [await device(0), await device(1), await device(2)];
  for (let i = 0; i < 90; i++) {
    const d = pick(all), dice = rnd();
    if (dice < 0.55) edit(d);
    else if (dice < 0.93) await d.sync.syncOnce().catch(() => undefined);
    else d.reopen();
    if (rnd() < 0.2) await new Promise((r) => setTimeout(r, 1));
  }
  faults = false;
  for (let i = 0; i < 8; i++) for (const d of all) await d.sync.syncOnce();
  const text = (s: { blocks: { get(id: string): Block | undefined } }) => lines.map((id) => plainText(s.blocks.get(id)?.text)).join("|");
  const end = text(app.sync.store);
  for (const d of all) expect(text(d.store)).toBe(end);
  typed.delete("y");
  const count = (c: string) => [...end].filter((x) => x === c).length;
  await close();
  close = undefined;
  return { typed: typed.size, lost: [...typed].filter((c) => !removed.has(c) && count(c) === 0), // Ein anderswo gelöschtes Wort, das zwei Geräte gerade ändern, holen beide zurück: dann steht es doppelt da, nichts fehlt
    doubled: [...typed].filter((c) => !removed.has(c) && count(c) > 1) };
}

it("nichts fehlt, nichts steht doppelt da", async () => {
  const bad: unknown[] = [];
  let typed = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = await run(SEED + i);
    typed += r.typed;
    if (r.lost.length > 0 || r.doubled.length > 0) bad.push({ seed: SEED + i, lost: r.lost.length, doubled: r.doubled.length });
  }
  if (process.env.BASED_MODEL_RUNS) process.stderr.write(`concurrent-model: ${RUNS} runs, ${typed} typed, bad ${JSON.stringify(bad)}\n`);
  expect(bad).toEqual([]);
}, RUNS * 5000 + 20_000);
