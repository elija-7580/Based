// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Gerät löscht, was ein anderes inzwischen geändert hat, und holt es zurück (Issue 999), über den echten Server und
// eine Leitung, die Anfragen und Antworten verliert. Am Ende zeigen alle dasselbe, nichts steht doppelt da, und wer
// seine Spalte zuletzt geschrieben hat, findet den Wert wieder. Länger: BASED_SEEDS=200 BASED_SEED=1
import { afterEach, describe, expect, it } from "vitest";
import { addRow, createDatabase, keyOf, type PropertyValue, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const SEEDS = Number(process.env.BASED_SEEDS ?? 12), FROM = Number(process.env.BASED_SEED ?? 1), STEPS = 24;
let running: App | undefined;
const stop = async () => { await running?.close(); running = undefined; };
afterEach(stop);

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const pause = (ms = 2) => new Promise((r) => setTimeout(r, ms));

/** Zwei oder drei Geräte mit derselben Zeile und demselben Absatz; jedes schreibt nur in seine eigene Spalte. */
async function setup(propertyRecords: boolean, nodes: readonly string[], rnd: () => number = Math.random) {
  const app = (running = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, mail: false, caldav: false, propertyRecords }));
  const { port } = await app.listen(0, "127.0.0.1"), line = { faults: false };
  const server = app.sync.store, { databaseID } = createDatabase(server, { parent: "w", title: "Aufgaben" }), row = addRow(server, databaseID)!;
  server.transact("Text", (tx) => tx.put({ kind: "block", data: { id: "text", type: "paragraph", parent: `b:${row}`, sk: "a", text: "start", createdAt: 0, updatedAt: 0 } } as WireRecord));
  const devices = nodes.map((node) => {
    const ws = openWorkspace(openNodeDatabase(), { node: node.repeat(8), propertyRecords });
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: `http://127.0.0.1:${port}`, token: TOKEN, fetch: async (input, init) => {
      if (line.faults && rnd() < 0.08) throw new TypeError("request lost");
      const reply = await fetch(input, init);
      if (line.faults && rnd() < 0.1) throw new TypeError("reply lost");
      return reply;
    } });
    const round = async () => {
      await pause();
      try { await sync.syncOnce(); } catch (e) { if (!line.faults) throw e; }
    };
    const set = (n: number) => ws.store.transact("Set", (tx) => tx.setCell(row, node, { number: { _0: n } } as unknown as PropertyValue), { undoable: false });
    const write = (word: string) => ws.store.transact("Text", (tx) => tx.put({ kind: "block", data: { ...ws.store.blocks.get("text")!, text: `${ws.store.blocks.get("text")!.text} ${word}` } } as WireRecord), { undoable: false });
    const remove = (id: string) => ws.store.transact("Delete", (tx) => tx.remove(keyOf("block", id)));
    return { ...ws, node, round, set, write, remove };
  });
  for (const d of devices) await d.round();
  const shown = ({ store }: { store: WorkspaceStore }) => ({
    row: store.blocks.has(row) ? Object.fromEntries(nodes.map((n) => [n, (store.blocks.get(row)!.values?.[n] as { number?: { _0: number } } | undefined)?.number?._0])) : undefined,
    text: store.blocks.get("text")?.text as string | undefined,
  });
  /** Ohne Störung, bis nichts mehr dazukommt: Alle zeigen dasselbe. */
  const settle = async () => {
    line.faults = false;
    for (let quiet = 0, i = 0; quiet < 2; i++) {
      expect(i, "kein Hin und Her").toBeLessThan(15);
      const seq = app.sync.persistence.maxSeq();
      for (const d of devices) await d.round();
      quiet = app.sync.persistence.maxSeq() === seq ? quiet + 1 : 0;
    }
    for (const d of devices) expect(shown(d)).toEqual(shown({ store: server }));
    return shown({ store: server });
  };
  return { devices, row, line, settle, shown };
}

describe.each([{ propertyRecords: false }, { propertyRecords: true }])("Zurückgeholt, was anderswo geändert wurde (Spalten als Records: $propertyRecords)", ({ propertyRecords }) => {
  it("die fremde Änderung an Zeile und Text steht wieder da, ob sie vor oder nach dem Löschen ankam", async () => {
    for (const order of ["change first", "delete first"] as const) {
      const { devices: [a, b], row, settle } = await setup(propertyRecords, ["A", "B"]);
      a!.set(1);
      for (const d of [a!, b!, a!]) await d.round();
      b!.set(9);
      b!.write("vier");
      if (order === "change first") await b!.round();
      await pause();
      a!.remove("text");
      a!.remove(row);
      await a!.round();
      await b!.round();
      await pause();
      a!.store.undo();
      a!.store.undo();
      expect(await settle(), order).toEqual({ row: { A: 1, B: 9 }, text: "start vier" });
      await stop();
    }
  });

  it("C löscht, was A eben geändert hat, und B belebt die Zeile, ohne davon zu wissen: Nach ⌘Z stehen alle Werte darin", async () => {
    const { devices: [a, b, c], row, settle } = await setup(propertyRecords, ["A", "B", "C"]);
    a!.set(1);
    a!.write("eins");
    await pause();
    c!.remove(row);
    c!.remove("text");
    await a!.round();
    await c!.round();
    b!.set(2);
    b!.write("zwei");
    await b!.round();
    c!.store.undo();
    c!.store.undo();
    const end = await settle();
    expect(end.row).toEqual({ A: 1, B: 2, C: undefined });
    expect(end.text?.split(" ").sort()).toEqual(["eins", "start", "zwei"]);
  });

  it("dieselbe Zelle: Das Verdrängte kommt nach ⌘Z nicht gegen einen Wert an, der nach dem Löschen geschrieben wurde", async () => {
    const { devices: [a, b, c], row, settle } = await setup(propertyRecords, ["A", "B", "C"]);
    const write = (d: typeof a, n: number) => d!.store.transact("Set", (tx) => tx.setCell(row, "shared", { number: { _0: n } } as unknown as PropertyValue), { undoable: false });
    write(b, 9);
    await b!.round();
    await pause();
    a!.remove(row);
    await a!.round();
    await pause();
    write(c, 14); // kennt weder das Löschen noch die 9
    await c!.round();
    a!.store.undo();
    b!.set(3); // offline, mit der 9 davor
    expect((await settle()).row).toEqual({ A: undefined, B: 3, C: undefined });
    for (const d of [a, b, c]) expect(d!.store.blocks.get(row)!.values!.shared).toEqual({ number: { _0: 14 } });
  });

  const seeds = Array.from({ length: SEEDS }, (_, i) => FROM + i);
  it.each(seeds)("Zufallsablauf %i", { timeout: 30_000 }, async (seed) => {
    const rnd = random(seed), { devices, row, line, settle, shown } = await setup(propertyRecords, seed % 3 === 0 ? ["A", "B", "C"] : ["A", "B"], rnd);
    const last: Record<string, number> = {}, words: string[] = [], log: string[] = [], waiting = new Map<string, string>();
    // Offen (Issue 999): Belebt jemand den Record, der einen schon hochgeladenen Stand des Löschenden nie gesehen hat, fehlt dieser
    const known = (d: (typeof devices)[number]) => devices.every((x) => {
      const mine = shown(d), theirs = shown(x);
      return Object.entries(mine.row ?? {}).every(([n, v]) => n === x.node || v === undefined || theirs.row?.[n] === v)
        && (mine.text?.split(" ") ?? []).every((w) => theirs.text?.split(" ").includes(w));
    });
    line.faults = true;
    for (let i = 1; i <= STEPS; i++) {
      const d = devices[Math.floor(rnd() * devices.length)]!, r = rnd(), id = rnd() < 0.5 ? row : "text";
      // ⌘Z nimmt den letzten Schritt zurück: Wer gelöscht hat, gleicht bis dahin nur ab
      if (waiting.has(d.node)) {
        if (r < 0.4) { d.store.undo(); waiting.delete(d.node); log.push(`${d.node} undo`); }
        else { await d.round(); log.push(`${d.node} sync`); }
      } else if (r < 0.25 && d.store.blocks.has(row)) { d.set(i); last[d.node] = i; log.push(`${d.node} set ${i}`); }
      else if (r < 0.4 && d.store.blocks.has("text")) { const word = `${d.node}${i}`; d.write(word); words.push(word); log.push(`${d.node} write ${word}`); }
      else if (r < 0.55 && d.store.blocks.has(id) && ![...waiting.values()].includes(id) && known(d)) { d.remove(id); waiting.set(d.node, id); log.push(`${d.node} remove ${id === row ? "row" : id}`); }
      else { await d.round(); log.push(`${d.node} sync`); }
      await pause(1);
    }
    // Jedes Löschen wird am Ende zurückgenommen: Dann darf nichts fehlen, was jemand geschrieben hat
    for (const d of devices) if (waiting.has(d.node)) { d.store.undo(); log.push(`${d.node} undo`); }
    const end = await settle(), why = log.join("\n"), got = end.text?.split(" ") ?? [];
    expect(new Set(got).size, why).toBe(got.length); // nichts doppelt
    expect(words.filter((w) => !got.includes(w)), why).toEqual([]);
    expect(end.row, why).toEqual(Object.fromEntries(devices.map((d) => [d.node, last[d.node]])));
  });
});
