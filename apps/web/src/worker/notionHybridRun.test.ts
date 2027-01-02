// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Hybridimport vom Verwalter über den echten Worker-Code bis zum Ziel (#898): Was vor „Start import“ scheitert oder endet,
// hinterlässt weder Dateien noch einen falschen Bericht. Alle Daten sind erfunden.
import { expect, it, vi } from "vitest";
import type { NotionTransport } from "@based/core";
import { smallWorld, IDS, type World } from "../../../../packages/core/test/fixtures/hybrid-world.js";
import type { HybridWorkerEvent, HybridWorkerLike, HybridWorkerRequest } from "./notionHybridClient.js";
import { HybridImportManager, HYBRID_STATE_KEY } from "./notionHybridClient.js";

vi.mock("./importer.js", async (load) => ({ ...(await load<object>()), blobSource: (b: { bytes: Uint8Array }) => ({ size: b.bytes.length, read: (o: number, n: number) => b.bytes.slice(o, o + n) }) }));

/** Der echte Worker-Code, im selben Prozess. */
async function makeWorker(): Promise<HybridWorkerLike> {
  let toWorker!: (e: { data: HybridWorkerRequest }) => void, alive = true;
  const listeners: ((e: { data: HybridWorkerEvent }) => void)[] = [];
  vi.stubGlobal("self", {
    addEventListener: (_t: string, f: typeof toWorker) => { toWorker = f; },
    postMessage: (data: HybridWorkerEvent) => void setTimeout(() => { if (alive) for (const f of listeners) f({ data }); }),
  });
  vi.resetModules();
  await import("./notionHybrid.worker.js");
  return {
    postMessage: (data) => void setTimeout(() => { if (alive) toWorker({ data }); }),
    addEventListener: (type: string, f: unknown) => { if (type === "message") listeners.push(f as (typeof listeners)[0]); },
    terminate: () => { alive = false; },
  };
}

function world() {
  const w = smallWorld();
  w.pages.get(IDS.HOME)!.icon = { type: "file", file: { url: "https://files.notion.test/icon.png" } };
  w.pages.get(IDS.HOME)!.cover = { type: "file", file: { url: "https://files.notion.test/cover.png" } };
  return w;
}

function setup(w: World, earlier?: object) {
  const map = new Map<string, string>(earlier ? [[HYBRID_STATE_KEY, JSON.stringify(earlier)]] : []), stored: string[] = [], written: string[] = [];
  const kv = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  const api = w.transport();
  const transport: NotionTransport = { send: (method, url, headers, body) => url.startsWith("https://files.notion.test/") ? Promise.resolve({ status: 200, headers: {}, body: new Uint8Array([1, 2, 3, url.length]) })
    : headers["Authorization"] === "Bearer ntn_good" ? api.send(method, url, headers, body)
    : Promise.resolve({ status: 401, headers: {}, body: new TextEncoder().encode(JSON.stringify({ code: "unauthorized", message: "API token is invalid." })) }) };
  const client = {
    importRun: () => ({
      asset: async (a: { name: string }) => { stored.push(a.name); }, discard: async () => 0,
      structure: async () => { written.push("structure"); return { pending: 0, deviations: [], report: { warnings: [] } }; }, content: async () => { throw new Error("no content expected"); },
    }),
    hybridPending: async () => [],
  };
  const m = new HybridImportManager(() => kv, 1);
  const start = async (token = "ntn_good") => { const worker = await makeWorker(); m.start({ client, token, mode: "full", zips: [{ bytes: w.zip() }], zipName: "New export.zip", transport, requestsPerSecond: 0, make: () => worker } as never); };
  const until = (k: string) => expect.poll(() => m.getStatus().k, { timeout: 5000 }).toBe(k);
  const preview = () => expect.poll(() => m.getStatus().preview, { timeout: 5000 }).toBeDefined();
  return { m, map, stored, written, start, until, preview };
}
const earlier = { version: 1, phase: "done", mode: "full", startedAt: "2026-10-01T10:00:00.000Z", watermark: "2026-10-01T09:58:00.000Z", zipName: "Old export.zip", totals: { pages: 77, rows: 0, databases: 0, content: 77 },
  done: { fromZip: 77, viaApi: 0, blocks: 9, conflicts: 0 }, requests: 12, deviations: [], warnings: ["From last time"], finishedAt: "2026-10-01T11:00:00.000Z" };

it("erster Import mit ungültigem Token: Der Bericht dieses Laufs liegt bei, fortzusetzen gibt es nichts", async () => {
  const t = setup(world());
  await t.start("ntn_bad");
  await t.until("error");
  const s = t.m.getStatus();
  expect(s.diagnostic).toContain("New export.zip");
  expect(s.diagnostic).toContain("API token is invalid");
  expect(s.structureReady).toBe(false);
  expect(t.map.has(HYBRID_STATE_KEY)).toBe(false);
});

it("früherer fertiger Import, neuer Lauf mit ungültigem Token: der Bericht ist der neue, der frühere Stand bleibt", async () => {
  const t = setup(world(), earlier), before = t.map.get(HYBRID_STATE_KEY);
  await t.start("ntn_bad");
  await t.until("error");
  const s = t.m.getStatus();
  expect(s.diagnostic).toContain("New export.zip");
  expect(s.diagnostic).not.toContain("From last time");
  expect(s.structureReady).toBe(false); // sonst stünde da „Nothing is lost“ mit „Continue“
  expect(s.state).toMatchObject({ phase: "structure", zipName: "New export.zip" });
  expect(t.map.get(HYBRID_STATE_KEY)).toBe(before);
});

it("Dateien gehen erst nach „Start import“ an den Store", async () => {
  const t = setup(world());
  await t.start();
  await t.preview();
  await new Promise((r) => setTimeout(r, 30));
  expect(t.stored).toEqual([]);
  t.m.confirm(true);
  await t.until("done");
  expect(t.stored).toHaveLength(2);
  expect(t.written).toEqual(["structure"]);
});

it.each(["decline", "cancel", "close"] as const)("Vorschau ohne Bestätigung (%s): keine Datei, kein Schreibschritt", async (how) => {
  const t = setup(world());
  await t.start();
  await t.preview();
  if (how === "decline") t.m.confirm(false);
  if (how === "cancel") t.m.cancel();
  // „close“: App zu, der Worker wird nicht mehr gefragt.
  if (how !== "close") await t.until("idle");
  await new Promise((r) => setTimeout(r, 30));
  expect([t.stored, t.written]).toEqual([[], []]);
  expect(t.map.has(HYBRID_STATE_KEY)).toBe(false);
});
