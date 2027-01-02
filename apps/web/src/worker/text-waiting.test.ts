// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Abgleich in mehreren Teilen: Jedes Fenster erfährt mit der Seite selbst, ob ihr Text noch unterwegs ist. Auch ein
// zweites, ein spät geöffnetes und nach einem Neustart des Workers.
import type { WireRecord } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft
import { StoreHost } from "./host.js";
import type { Event, PageRecords, Request, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.stop(); });

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const block = (id: string, type: string, parent: string) => ({ kind: "block", data: { id, type, parent, sk: "a0", text: id, createdAt: 0, updatedAt: 0, stamp: { millis: 5, counter: 0, node: "server" } } });
const SYNC = { url: "https://sync.example", token: "t", collab: false };

/** Der erste Teil bringt zwei Seiten ohne Text, der zweite wartet auf `finish`. */
function server(rows = 0) {
  let finish!: () => void;
  const rest = new Promise<void>((done) => { finish = done; });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case "/sync/v2/info": return json({ protocol: 2, seq: 2, oldestSeq: 0 });
      case "/sync/v2/push": return json({ newer: [], seq: 2, deleted: [] });
      case "/sync/v2/wait": return new Promise((_done, no) => init?.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
      case "/sync/v2/pull": {
        const after = Number(url.searchParams.get("after"));
        if (after === 0) return json({ records: [block("plan", "page", "w"), block("blank", "page", "w"), ...Array.from({ length: rows }, (_, i) => block(`more-${i}`, "page", "w"))], deletions: [], next: 1, more: true });
        if (after === 1) await rest;
        return json({ records: after === 1 ? [block("line", "text", "b:plan")] : [], deletions: [], next: 2, more: false });
      }
      default: return new Response("{}", { status: 404 });
    }
  };
  return { fetcher, finish };
}

function worker(fetcher: typeof fetch, db = openNodeDatabase()) {
  const events: Event[] = [];
  const host = new StoreHost({
    post: (e) => void events.push(structuredClone(e)),
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    fetch: fetcher, syncTiming: { intervalMs: 60_000, waitTimeoutSeconds: 1, pushDelayMs: 5 }, migrateDelayMs: 60_000,
  });
  hosts.push(host);
  let id = 0;
  const ask = async <T>(req: Request): Promise<T> => {
    const mine = ++id;
    await host.handle({ ...req, id: mine } as RequestMessage);
    const r = events.find((e) => e.type === "reply" && e.id === mine);
    if (r?.type !== "reply" || !r.ok) throw new Error(JSON.stringify(r));
    return r.result as T;
  };
  const open = async (pageID: string) => { const r = await ask<PageRecords>({ type: "openPage", pageID }); return [r.records.some((x: WireRecord) => x.kind === "block" && x.data.id === pageID), r.waiting === true]; };
  const changes = (pageID: string) => events.flatMap((e) => (e.type === "pageChanges" && e.pageID === pageID ? [e] : []));
  const during = () => expect.poll(() => host.status().arriving !== undefined && events.some((e) => e.type === "outline" && !!e.outline.nodes.plan)).toBe(true);
  return { host, events, ask, open, changes, during, db };
}

it("die Seite und „ihr Text fehlt noch“ kommen in derselben Nachricht, und nur offene Seiten werden gemeldet", async () => {
  const s = server(2000), w = worker(s.fetcher);
  await w.ask({ type: "init" });
  expect(await w.open("plan")).toEqual([false, false]); // noch nicht hier, aber schon offen
  await w.ask({ type: "setSync", sync: SYNC });
  await w.during();
  const first = w.changes("plan").find((e) => e.upserts.some((r) => r.kind === "block" && r.data.id === "plan"));
  expect(first?.waiting).toBe(true);
  expect(await w.open("plan")).toEqual([true, true]); // zweites Fenster
  expect(await w.open("blank")).toEqual([true, true]); // spät geöffnet
  // Hier Angelegtes ist nie wartend
  const mine = await w.ask<string>({ type: "command", command: { op: "createPage", title: "Mine" } });
  expect(await w.open(mine)).toEqual([true, false]);
  const copy = await w.ask<string[]>({ type: "command", command: { op: "duplicate", ids: [mine] } });
  expect(await w.open([copy].flat()[0]!)).toEqual([true, false]);
  s.finish();
  await expect.poll(() => w.host.status().state).toBe("synced");
  // Jede Meldung trägt den Stand, der zu ihren Records gehört.
  const told = w.changes("plan").map((e) => [e.waiting, e.upserts.flatMap((r) => (r.kind === "block" ? [r.data.id] : []))]);
  expect(told).toContainEqual([true, ["plan"]]);
  expect(told.find(([, ids]) => (ids as string[]).includes("line"))?.[0]).toBe(false);
  expect(w.changes("blank").at(-1)?.waiting).toBe(false);
  expect(w.changes(mine).some((e) => e.waiting)).toBe(false);
  // 2002 wartende Seiten, gemeldet werden nur die offenen: Nichts wächst mit dem Workspace.
  expect(new Set(w.events.flatMap((e) => (e.type === "pageChanges" ? [e.pageID] : [])))).toEqual(new Set(["plan", "blank", mine, [copy].flat()[0]!]));
  expect(w.events.filter((e) => e.type === "pageChanges").length).toBeLessThan(30);
});

it("wird der Sync ausgeschaltet, wartet niemand mehr", async () => {
  const s = server(), w = worker(s.fetcher);
  await w.ask({ type: "init", sync: SYNC });
  await w.during();
  expect(await w.open("plan")).toEqual([true, true]);
  await w.ask({ type: "setSync" });
  await expect.poll(() => w.changes("plan").at(-1)?.waiting).toBe(false);
});

it("nach einem Neustart des Workers bekommt das Fenster denselben Stand", async () => {
  const s = server(), a = worker(s.fetcher);
  await a.ask({ type: "init", sync: SYNC });
  await a.during();
  a.host.stop();
  const t = server(), b = worker(t.fetcher, a.db);
  await b.ask({ type: "init", sync: SYNC });
  expect([await b.open("plan"), await b.open("blank")]).toEqual([[true, true], [true, true]]);
  const mine = await b.ask<string>({ type: "command", command: { op: "createPage" } });
  expect(await b.open(mine)).toEqual([true, false]);
  t.finish();
  await expect.poll(() => b.changes("plan").at(-1)?.waiting).toBe(false);
  expect(await b.open("plan")).toEqual([true, false]);
});
