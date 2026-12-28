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
