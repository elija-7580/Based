// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion-Import im Hintergrund: was nicht gespeichert wurde, gilt nicht als gespeichert (Astra E18-010, 017, 018).
import { expect, it } from "vitest";
import type { StoreClient } from "./client.js";
import { HybridImportManager, HYBRID_STATE_KEY } from "./notionHybridClient.js";

const saved = { version: 1, phase: "content", totals: { content: 5 }, done: { fromZip: 1, viaApi: 1 } };
function storage(state?: object) {
  const map = new Map<string, string>(state ? [[HYBRID_STATE_KEY, JSON.stringify(state)]] : []);
  return { map, kv: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) } };
}
const tick = () => new Promise((r) => setTimeout(r));

it("eine Datei, die nicht aufs Gerät passte, wird dem Import als Fehler gemeldet", async () => {
  let toMain!: (e: { data: object }) => void;
  const sent: { type: string; error?: string }[] = [];
  const worker = { addEventListener: (t: string, f: typeof toMain) => { if (t === "message") toMain = f; }, postMessage: (m: { type: string }) => void sent.push(m), terminate: () => undefined };
  const client = { importRun: () => ({ asset: async () => { throw new Error("The disk is full"); } }) };
  new HybridImportManager(() => storage().kv as never).start({ client, transport: {}, token: "t", mode: "full", make: () => worker } as never);
  toMain({ data: { type: "asset", id: 7, asset: { id: "a", name: "plan.pdf", data: new Uint8Array(1) } } });
  await tick();
  expect(sent.find((m) => m.type === "ack")).toMatchObject({ id: 7, error: expect.stringContaining("plan.pdf") });
});

it("beim Start keine Antwort, was noch fehlt: „Continue“ bleibt, der Stand gilt nicht als fertig", async () => {
  const s = storage(saved), m = new HybridImportManager(() => s.kv as never);
  await m.restore({ hybridPending: async () => { throw new Error("busy"); } } as unknown as StoreClient);
  expect(m.getStatus()).toMatchObject({ k: "paused", remaining: 3 });
  expect(JSON.parse(s.map.get(HYBRID_STATE_KEY)!).phase).toBe("content");
});

it("vergessen, während die Frage noch läuft: die späte Antwort holt den Lauf nicht zurück", async () => {
  const s = storage(saved), m = new HybridImportManager(() => s.kv as never);
  let answer!: (p: object[]) => void;
  const asked = m.restore({ hybridPending: () => new Promise((r) => { answer = r as never; }) } as unknown as StoreClient);
  m.forget();
  answer([{ source: "api" }]);
  await asked;
  expect(m.getStatus().k).toBe("idle");
});

// #898: Vorschau vor dem Schreiben.
const preview = { source: "export", roots: ["Home"], rootCount: 1, pages: 1, rows: 0, databases: 0, atLeast: false, limits: [] };
function waiting(state?: object) {
  let toMain!: (e: { data: object }) => void;
  let discarded = 0;
  const s = storage(state), sent: { type: string; ok?: boolean }[] = [];
  const worker = { addEventListener: (t: string, f: typeof toMain) => { if (t === "message") toMain = f; }, postMessage: (m: { type: string }) => void sent.push(m), terminate: () => undefined };
  const client = { importRun: () => ({ discard: async () => { discarded += 1; return 0; } }), hybridPending: async () => [] };
  const m = new HybridImportManager(() => s.kv as never);
  m.start({ client, transport: {}, token: "t", mode: "full", make: () => worker } as never);
  toMain({ data: { type: "preview", preview } });
  return { m, s, sent, event: (data: object) => toMain({ data }), discarded: () => discarded };
}
const report = (phase: string, cancelled: boolean) => ({ type: "done", diagnostic: "", report: { remaining: 0, waitingForZip: 0, cancelled, state: { version: 1, phase } } });

it("Vorschau: der Lauf wartet, und „Start import“ gibt ihn frei", () => {
  const w = waiting();
  expect(w.m.getStatus()).toMatchObject({ k: "running", preview, structureReady: false });
  w.m.confirm(true);
  expect(w.sent.at(-1)).toEqual({ type: "confirm", ok: true });
  expect(w.m.getStatus().preview).toBeUndefined();
  expect(w.m.getStatus().k).toBe("running");
});

it("Vorschau abgelehnt: kein Bericht, abgelegte Dateien weg, der frühere Stand bleibt", () => {
  const w = waiting(saved), before = w.s.map.get(HYBRID_STATE_KEY);
  w.m.confirm(false);
  expect(w.sent.at(-1)).toEqual({ type: "confirm", ok: false });
  w.event(report("structure", true));
  expect(w.m.getStatus()).toMatchObject({ k: "idle", structureReady: false });
  expect(w.discarded()).toBe(1);
  expect(w.s.map.get(HYBRID_STATE_KEY)).toBe(before);
});

it("nach der Struktur angehalten: der Bericht bleibt", () => {
  const w = waiting();
  w.m.confirm(true);
  w.event(report("done", true));
  expect(w.m.getStatus().k).toBe("done");
});

it("der Stand gehört seinem Workspace: im anderen gibt es weder Bericht noch Zeitmarke", () => {
  const s = storage(), done = { ...saved, phase: "done", watermark: "2026-12-01T00:00:00.000Z" };
  let toMain!: (e: { data: object }) => void;
  const worker = { addEventListener: (t: string, f: typeof toMain) => { if (t === "message") toMain = f; }, postMessage: () => undefined, terminate: () => undefined };
  const first = new HybridImportManager(() => s.kv as never, 1);
  first.start({ client: { importRun: () => ({}) }, transport: {}, token: "t", mode: "full", make: () => worker } as never);
  toMain({ data: { type: "rpc", id: 1, method: "saveState", arg: done } });
  expect(new HybridImportManager(() => s.kv as never, 2).savedState()).toBeUndefined();
  new HybridImportManager(() => s.kv as never, 2).forget();
  expect(new HybridImportManager(() => s.kv as never, 1).savedState()).toEqual(done);
});

it("alter Stand ohne Workspace: nur übernommen, wenn es auf dem Gerät keinen zweiten gab", () => {
  const old = (more: [string, string][] = []) => { const s = storage(); for (const [k, v] of [["based:notion-hybrid:v1", JSON.stringify(saved)] as const, ...more]) s.map.set(k, v); return s; };
  const alone = old(), several = old([["w3-based.device", '"c"']]);
  expect(new HybridImportManager(() => alone.kv as never, 1).savedState()).toEqual(saved);
  for (const slot of [1, 2, 3] as const) expect(new HybridImportManager(() => several.kv as never, slot).savedState()).toBeUndefined();
});

it("voller Speicher: der Lauf sagt es, und „Continue“ kennt den Stand in dieser Sitzung weiter", () => {
  const s = storage({ ...saved, zipName: "Old.zip" });
  let toMain!: (e: { data: object }) => void;
  const worker = { addEventListener: (t: string, f: typeof toMain) => { if (t === "message") toMain = f; }, postMessage: () => undefined, terminate: () => undefined };
  const m = new HybridImportManager(() => ({ ...s.kv, setItem: () => { throw new Error("QuotaExceededError"); } }) as never, 1);
  m.start({ client: { importRun: () => ({}), hybridPending: async () => [] }, transport: {}, token: "t", mode: "full", make: () => worker } as never);
  const now = { ...saved, zipName: "New.zip" };
  toMain({ data: { type: "rpc", id: 1, method: "saveState", arg: now } });
  expect(m.getStatus()).toMatchObject({ k: "running", unsaved: true });
  toMain({ data: { type: "done", diagnostic: "", report: { remaining: 2, waitingForZip: 0, cancelled: true, state: now } } });
  expect(m.getStatus()).toMatchObject({ k: "paused", unsaved: true });
  expect(m.savedState()).toEqual(now);
});

it("alter Stand, der sich nicht zuordnen lässt: nur ein Workspace mit Importiertem braucht einen vollen Import", async () => {
  const s = storage();
  s.map.set("based:notion-hybrid:v1", JSON.stringify(saved));
  s.map.set("w2-based.device", '"b"');
  const client = (pageIDs: string[]) => ({ agents: async () => ({ pageIDs, rows: 0 }) }) as unknown as StoreClient;
  for (const slot of [1, 2] as const) {
    expect(await new HybridImportManager(() => s.kv as never, slot).needsFullImport(client(["a"]))).toBe(true);
    expect(await new HybridImportManager(() => s.kv as never, slot).needsFullImport(client([]))).toBe(false);
  }
  s.map.set(HYBRID_STATE_KEY, JSON.stringify(saved));
  expect(await new HybridImportManager(() => s.kv as never, 1).needsFullImport(client(["a"]))).toBe(false);
  s.map.delete("w2-based.device");
  s.map.delete(HYBRID_STATE_KEY);
  expect(await new HybridImportManager(() => s.kv as never, 1).needsFullImport(client(["a"]))).toBe(false); // übernommen
});

it("Abgleich abgebrochen: Der Dialog erfährt es; ein abgelehnter voller Import braucht keine Meldung", () => {
  const stop = (mode: string) => { const w = waiting(saved); w.event({ type: "done", diagnostic: "", report: { remaining: 0, waitingForZip: 0, cancelled: true, state: { version: 1, phase: "structure", mode } } }); return w.m; };
  expect(stop("full").getStatus().updateStopped).toBeUndefined();
  const m = stop("delta");
  expect(m.getStatus()).toMatchObject({ k: "idle", updateStopped: true });
  m.seen();
  expect(m.getStatus().updateStopped).toBeUndefined();
});
