// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Sicherungen in Portionen: derselbe Inhalt wie am Stück, auch wenn währenddessen weitergeschrieben wird.
// `sliceMs: 0` unterbricht an jeder möglichen Stelle; `pause` ändert den Store genau dort (ohne Zeitgrenzen).
import { describe, expect, it } from "vitest";
import {
  applyRestore, ARCHIVE_VERSION, canonicalStringify, createDatabase, createPage, encodeArchive, keyOf, planRestore, planRestoreInSteps, pruneBackups, readSnapshot,
  snapshotAssetIDs, snapshotAssetIDsInSteps, writeSnapshot, WorkspaceStore, type BackupTarget, type SnapshotAssetCache, type StepOptions, type WireRecord,
} from "../src/index.js";
import { runAtOnce, sortSteps } from "../src/backup/steps.js";

const HASH = "a".repeat(64);
function memoryTarget(streaming: boolean) {
  const files = new Map<string, Uint8Array>();
  const t: BackupTarget & { files: Map<string, Uint8Array>; reads: number } = {
    files, reads: 0,
    async list(dir) { return [...files.keys()].filter((k) => k.startsWith(dir + "/")).map((k) => k.slice(dir.length + 1)); },
    async exists(p) { return files.has(p); },
    async write(p, d) { files.set(p, d.slice()); },
    async read(p) { t.reads += 1; const d = files.get(p); if (!d) throw new Error("missing " + p); return d; },
    async remove(p) { files.delete(p); },
  };
  if (streaming) t.writeChunks = async (p, chunks) => {
    const parts: Uint8Array[] = [];
    for await (const c of chunks) parts.push(c);
    files.set(p, new Uint8Array(Buffer.concat(parts)));
  };
  return t;
}
function workspace(pages: number) {
  const s = new WorkspaceStore({ node: "n" });
  const ids = Array.from({ length: pages }, (_, i) => createPage(s, { title: `Seite ${i} „ü“ 😀 \n"` }));
  createDatabase(s, { parent: "w", title: "Rows", sampleRows: 2 });
  s.transact("img", (tx) => tx.put({ kind: "block", data: { id: "img1", type: "image", parent: "b:" + ids[0], sk: "a", createdAt: 0, updatedAt: 0, props: { asset: { id: HASH, name: "cat.png" } } } } as WireRecord));
  return { s, ids };
}
const at = new Date("2026-11-12T05:00:00Z");
const text = (t: { files: Map<string, Uint8Array> }, name: string) => new TextDecoder().decode(t.files.get("snapshots/" + name)!);
const content = (s: WorkspaceStore) => s.exportRecords().filter((r) => r.kind !== "workspace").map((r) => { const { stamp: _a, updatedAt: _b, updatedBy: _c, ...rest } = r.data as Record<string, unknown>; return canonicalStringify([r.kind, rest]); }).sort();
/** Unterbricht überall und führt an den ersten `times` Stellen (jede `every`-te) `work` aus. */
const between = (work: (n: number) => void, times = 20, every = 1): StepOptions => {
  let n = 0;
  return { sliceMs: 0, pause: async () => { n += 1; if (n % every === 0 && n / every <= times) work(n / every); } };
};

describe("Sicherungen in Portionen", () => {
  it("canonicalStringify: gleiche Texte wie die einfache Fassung", () => {
    const simple = (v: unknown): string => {
      if (v === null || typeof v !== "object") return JSON.stringify(v);
      if (Array.isArray(v)) return "[" + v.map((x) => (x === undefined ? "null" : simple(x))).join(",") + "]";
      return "{" + Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => JSON.stringify(k) + ":" + simple(x)).join(",") + "}";
    };
    const many = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`k${(i * 37) % 90}`, i]));
    for (const v of [{ b: 1, a: undefined, 10: "x", 9: "y", "ä\"\n": "\u2028\ud800/" }, many, { a: undefined }, [undefined, null, [], {}], -0, 1e21, 1e-7, 0.1, true, "\\", { "": { z: [{ y: 1, x: 2 }] }, Z: 1, a: 1, _: 1 }]) expect(canonicalStringify(v)).toBe(simple(v));
    for (const v of [undefined, Number.NaN, { a: Number.POSITIVE_INFINITY }, [() => 1]]) expect(() => canonicalStringify(v)).toThrow();
  });

  it("sortSteps sortiert wie Array.sort (stabil)", () => {
    let x = 7;
    const list = Array.from({ length: 9_001 }, (_, i) => ({ key: (x = (x * 1103515245 + 12345) & 0x7fffffff) % 500, i }));
    const cmp = (a: { key: number }, b: { key: number }) => a.key - b.key;
    expect(runAtOnce(sortSteps(list, cmp))).toEqual([...list].sort(cmp));
    expect(runAtOnce(sortSteps([], cmp))).toEqual([]);
  });

  for (const streaming of [true, false]) {
    it(`Stand = Archiv des Augenblicks, obwohl währenddessen geändert, angelegt und gelöscht wird (${streaming ? "stückweise" : "am Stück"} geschrieben)`, async () => {
      const { s, ids } = workspace(1_500);
      const t = memoryTarget(streaming);
      const records = s.exportRecords();
      const expected = encodeArchive(records, "W", ARCHIVE_VERSION, 1, at);
      let changes = 0;
      const steps = between((n) => {
        changes += 1;
        s.setText(ids[n]!, "changed while writing");
        s.transact("rm", (tx) => tx.remove(keyOf("block", ids[1_000 + n]!)));
        createPage(s, { title: "new while writing" });
      });
      const info = (await writeSnapshot(t, { records, workspaceName: "W", assets: [{ id: HASH, read: () => new Uint8Array([1]) }], now: at, steps }))!;
      expect(changes).toBe(20);
      expect(text(t, info.name)).toBe(expected);
      expect(info.records).toBe(records.length);
    });
  }

  it("unveränderter Inhalt: gleicher Fingerabdruck, keine Datei; jede Änderung ergibt einen anderen", async () => {
    const { s, ids } = workspace(300);
    const t = memoryTarget(true);
    const write = (now: Date, previousDigest?: string) => writeSnapshot(t, { records: s.exportRecords(), workspaceName: "W", assets: [], now, ...(previousDigest ? { previousDigest } : {}), steps: { sliceMs: 0, pause: async () => undefined } });
    const first = (await write(at))!;
    const later = new Date(at.getTime() + 60_000);
    expect(await write(later, first.digest)).toBeUndefined();
    expect([...t.files.keys()]).toEqual([`snapshots/${first.name}`]);
    s.setText(ids[299]!, "x");
    const second = (await write(later, first.digest))!;
    expect(second.digest).not.toBe(first.digest);
  });

  it("Datei-IDs: in Portionen dieselben; ein eben geschriebener Stand wird zum Aufräumen nicht wieder gelesen", async () => {
    const { s } = workspace(400);
    const ids = await snapshotAssetIDsInSteps(s.exportRecords(), { sliceMs: 0 });
    expect(ids).toEqual(snapshotAssetIDs(s.exportRecords()));
    expect(ids).toEqual([HASH]);
    const t = memoryTarget(true), cache: SnapshotAssetCache = new Map();
    for (let h = 0; h < 3; h++) await writeSnapshot(t, { records: s.exportRecords(), workspaceName: "W", assets: ids.map((id) => ({ id, read: () => new Uint8Array([1]) })), now: new Date(at.getTime() + h * 3_600_000), cache });
    t.files.set("assets/" + "c".repeat(64), new Uint8Array([2]));
    expect(await pruneBackups(t, { recent: 2, hourly: 0, daily: 0, monthly: 0 }, cache)).toEqual({ snapshots: 1, assets: 1 });
    expect(t.reads).toBe(0);
    expect(await t.list("assets")).toEqual([HASH]);
    // ohne Gemerktes (neuer Serverlauf): aus den Dateien gelesen, mit demselben Ergebnis
    await writeSnapshot(t, { records: s.exportRecords(), workspaceName: "W", assets: [], now: new Date(at.getTime() + 9 * 3_600_000) });
    expect(await pruneBackups(t, { recent: 2, hourly: 0, daily: 0, monthly: 0 }, new Map(), { sliceMs: 0 })).toEqual({ snapshots: 1, assets: 0 });
    expect(t.reads).toBe(2);
  });

  it("Lesen mit `reuse`: gleiche Records sind die des Stores, der Plan bleibt derselbe; Schäden werden weiter erkannt", async () => {
    const { s, ids } = workspace(300);
    const t = memoryTarget(true);
    const info = (await writeSnapshot(t, { records: s.exportRecords(), workspaceName: "W", assets: [], now: at }))!;
    s.setText(ids[3]!, "edited");
    s.transact("rm", (tx) => tx.remove(keyOf("block", ids[4]!)));
    createPage(s, { title: "later" });
    const plain = await readSnapshot(t, info.name), reused = await readSnapshot(t, info.name, { reuse: s });
    expect(reused.records.length).toBe(plain.records.length);
    expect(reused.records.find((r) => r.data.id === ids[5])!.data).toBe(s.blocks.get(ids[5]!));
    expect(reused.records.find((r) => r.data.id === ids[3])).toEqual(plain.records.find((r) => r.data.id === ids[3]));
    const plan = planRestore(s, plain.records);
    expect(plan.pages).toEqual({ added: 1, changed: 1, removed: 1 });
    expect(planRestore(s, reused.records)).toEqual(plan);
    const lines = text(t, info.name).split("\n");
    lines[7] = lines[7]!.slice(0, -4);
    t.files.set(`snapshots/${info.name}`, new TextEncoder().encode(lines.join("\n")));
    expect((await readSnapshot(t, info.name, { reuse: s })).damaged).toEqual({ readable: plain.records.length - 1, expected: plain.records.length, skipped: 1 });
  });

  it("Plan in Portionen: Änderungen während des Vergleichens werden neu geplant – danach entspricht der Store dem Stand", async () => {
    const { s, ids } = workspace(1_500);
    const wanted = content(s);
    const t = memoryTarget(true);
    const info = (await writeSnapshot(t, { records: s.exportRecords(), workspaceName: "W", assets: [], now: at }))!;
    s.setText(ids[0]!, "before");
    const { databaseID } = createDatabase(s, { parent: "w", title: "Later", sampleRows: 1 });
    const read = await readSnapshot(t, info.name, { reuse: s });
    const live = await planRestoreInSteps(s, read.records, {
      steps: between((n) => {
        s.setText(ids[n]!, "changed " + n); // schon verglichen
        s.setText(ids[1_499 - n]!, "changed " + n); // noch nicht
        s.transact("rm", (tx) => tx.remove(keyOf("block", ids[700 + n]!)));
        createPage(s, { title: "new " + n });
        if (n === 5) s.transact("undone", (tx) => tx.update(ids[0]!, (b) => { b.text = read.records.find((r) => r.data.id === ids[0])!.data.text as string; }));
        if (n === 6) s.transact("rm db", (tx) => tx.remove(keyOf("database", databaseID)));
      }),
    });
    s.setText(ids[30]!, "after settle");
    await live.settle();
    s.setText(ids[31]!, "right before");
    const plan = live.current();
    live.close();
    // genau das, was ein Vergleich am Stück jetzt ergäbe
    const direct = planRestore(s, read.records);
    expect(plan.pages).toEqual(direct.pages);
    expect(new Set(plan.removals)).toEqual(new Set(direct.removals));
    expect(new Set(plan.upserts)).toEqual(new Set(direct.upserts));
    applyRestore(s, plan);
    expect(content(s)).toEqual(wanted);
  });
});
