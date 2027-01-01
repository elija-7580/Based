// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kommentare aus Notion im Hintergrund (#900): anhalten, fortsetzen, zusammenlegen, auf den Seitenimport warten.
import { expect, it } from "vitest";
import type { NotionTransport } from "@based/core";
import type { AgentAction } from "./agents.js";
import type { StoreClient } from "./client.js";
import type { HybridStatus } from "./notionHybridClient.js";
import { COMMENTS_STATE_KEY, NotionCommentsManager } from "./notionCommentsClient.js";

const P = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const settled = async (m: NotionCommentsManager) => { await expect.poll(() => m.getStatus().k).not.toBe("running"); return m.getStatus(); };

function world(opts: { status?: number } = {}) {
  const map = new Map<string, string>(), asked: string[] = [], written: string[] = [];
  let hold: Promise<void> | undefined;
  const kv = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  const transport: NotionTransport = {
    send: async (_method, url) => {
      const page = new URL(url).searchParams.get("block_id") ?? "";
      asked.push(page);
      await hold;
      const body = opts.status ? { code: "restricted_resource", message: "Insufficient permissions" } : { results: [{ id: page.replace("4000", "4001"), parent: { page_id: page }, discussion_id: page.replace("4000", "4002"), created_time: "2026-05-01T10:00:00.000Z", rich_text: [{ type: "text", plain_text: "Hi" }], display_name: { resolved_name: "Ada" } }], has_more: false };
      return { status: opts.status ?? 200, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) } as never;
    },
  };
  const client = {
    agents: (a: Extract<AgentAction, { op: "notionComments" }>) => {
      const c = a.call;
      if (c.k === "pages") return Promise.resolve({ pageIDs: c.ids ?? [P(8), P(9)], rows: 0 });
      if (c.k === "page") return Promise.resolve({ title: "Page", blockIDs: [], unknownBlocks: 0 });
      written.push(c.pageID);
      return Promise.resolve({ added: c.comments.length, updated: 0, unanchored: 0 });
    },
  } as unknown as StoreClient;
  const run = { client, token: "ntn_secret", transport, baseURL: "http://notion.test/v1", requestsPerSecond: 1000 };
  return { map, kv, asked, written, run, holdUntil: (p: Promise<void> | undefined) => { hold = p; } };
}

it("liest die Seiten des Imports, merkt sich den Stand und nie das Token", async () => {
  const w = world(), m = new NotionCommentsManager(() => w.kv);
  await m.start({ ...w.run, begin: { scope: "pages", pageIDs: [P(1), P(2)] } });
  expect(m.getStatus()).toMatchObject({ k: "done", state: { added: 2, todo: [] } });
  expect(w.written).toEqual([P(1), P(2)]);
  expect(JSON.stringify([...w.map])).not.toContain("ntn_secret");
  // Fertig ist fertig: nach einem Neustart steht kein alter Hinweis im Dialog.
  expect(new NotionCommentsManager(() => w.kv).getStatus().k).toBe("idle");
});

it("angehalten und neu geladen: „Continue“ liest nur, was noch fehlt", async () => {
  const w = world(), m = new NotionCommentsManager(() => w.kv);
  let release!: () => void;
  const stop = m.subscribe(() => { if (m.getStatus().state?.todo.length === 2) { stop(); w.holdUntil(new Promise((r) => { release = r; })); } });
  const running = m.start({ ...w.run, begin: { scope: "pages", pageIDs: [P(1), P(2), P(3)] } });
  await expect.poll(() => w.asked).toEqual([P(1), P(2)]);
  m.pause();
  release();
  await running;
  expect(m.getStatus()).toMatchObject({ k: "paused", state: { todo: expect.arrayContaining([P(3)]) as string[] } });
  w.holdUntil(undefined);

  const after = new NotionCommentsManager(() => w.kv);
  expect(after.getStatus()).toMatchObject({ k: "paused", state: { total: 3 } });
  await after.start(w.run);
  expect(after.getStatus()).toMatchObject({ k: "done", state: { added: 3, todo: [] } });
  expect(w.written).toEqual([P(1), P(2), P(3)]);
});

it("ein zweiter Import verliert die offenen Seiten des ersten nicht", async () => {
  const w = world(), m = new NotionCommentsManager(() => w.kv);
  let release!: () => void;
  w.holdUntil(new Promise((r) => { release = r; }));
  const first = m.start({ ...w.run, begin: { scope: "pages", pageIDs: [P(1), P(2)] } });
  await expect.poll(() => w.asked).toEqual([P(1)]);
  const second = m.start({ ...w.run, begin: { scope: "pages", pageIDs: [P(3)] } });
  w.holdUntil(undefined);
  release();
  await Promise.all([first, second]);
  expect(m.getStatus()).toMatchObject({ k: "done", state: { todo: [] } });
  expect([...new Set(w.written)].sort()).toEqual([P(1), P(2), P(3)]); // ohne Zusammenlegen fehlte P(2)
});

it("fehlendes Recht: eine Anfrage, verständlicher Stand, später fortsetzbar", async () => {
  const w = world({ status: 403 }), m = new NotionCommentsManager(() => w.kv);
  await m.start({ ...w.run, begin: { scope: "pages", pageIDs: [P(1), P(2)] } });
  expect(m.getStatus()).toMatchObject({ k: "blocked", state: { todo: [P(1), P(2)] } });
  expect(w.asked).toHaveLength(1);
  expect(new NotionCommentsManager(() => w.kv).getStatus().k).toBe("blocked");
  m.dismiss();
  expect(w.map.has(COMMENTS_STATE_KEY)).toBe(false);
});

it("wartet auf den Hybridimport; hält er an, gibt es keine Anfrage und der Wunsch bleibt", async () => {
  const w = world();
  let status = { k: "running" } as HybridStatus;
  const fns = new Set<() => void>();
  const hybrid = { subscribe: (f: () => void) => { fns.add(f); return () => void fns.delete(f); }, getStatus: () => status };
  const set = (k: HybridStatus["k"]) => { status = { ...status, k }; for (const f of [...fns]) f(); };
  const m = new NotionCommentsManager(() => w.kv, hybrid);
  m.want("blocks");
  m.afterHybrid({ ...w.run, begin: { scope: "blocks" } });
  set("paused");
  expect(w.asked).toEqual([]);
  expect(m.wanted).toBe("blocks");

  set("running");
  m.afterHybrid({ ...w.run, begin: { scope: "blocks" } });
  set("done");
  expect(await settled(m)).toMatchObject({ k: "done", state: { scope: "blocks" } });
  expect(w.written).toEqual([P(8), P(9)]);
  expect(m.wanted).toBeUndefined();
});
