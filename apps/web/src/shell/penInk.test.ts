// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// BSD-268: Tinte, die noch kein Text ist, überlebt Seitenwechsel, Neuladen und Absturz. Jedes „Fenster“ ist ein frisch
// geladenes Modul; localStorage und Sperren teilen sich alle.
import type { PenBatch } from "@based/editor";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let held: Set<string>;
const device = (node: string) => localStorage.setItem("based.device", JSON.stringify(node));
const stored = () => Object.keys(localStorage).filter((k) => k.startsWith("based.pen.ink:"));
const ink = (target: string, n = 2): PenBatch => ({ target, origin: { x: 4, y: 20 }, strokes: [{ width: 2.4, sim: false, points: Array.from({ length: n }, (_, i) => ({ x: i * 1.5, y: 10, p: 0.5 })) }] });
const settle = () => new Promise((r) => setTimeout(r, 30));

async function tab(o: { guest?: boolean } = {}) {
  vi.resetModules();
  const mine = new Set<string>();
  vi.stubGlobal("navigator", { locks: { request: async (name: string, a: unknown, b?: unknown) => {
    const body = (b ?? a) as () => Promise<unknown>, signal = b ? (a as { signal?: AbortSignal }).signal : undefined;
    while (held.has(name)) { if (signal?.aborted) throw new DOMException("", "AbortError"); await new Promise((r) => setTimeout(r, 2)); }
    held.add(name); mine.add(name);
    try { return await body(); } finally { held.delete(name); mine.delete(name); }
  } } });
  const own = await import("./penInk.js");
  if (o.guest) (await import("./guest.js")).setGuestAccess(undefined);
  const open = (page: string) => {
    const found: PenBatch[] = [], cleared = vi.fn(() => { found.length = 0; });
    const session = own.penInk(page)?.open({ found: (b) => { found.push(...b); session!.save(found); }, cleared });
    return { session: session!, found, cleared };
  };
  return { ...own, open, kill: () => { for (const l of mine) held.delete(l); } };
}

beforeEach(() => { held = new Set(); localStorage.clear(); device("one"); });
afterEach(() => vi.unstubAllGlobals());

it("bringt Tinte nach einem Absturz auf ihre Seite zurück, und nur dorthin", async () => {
  const a = await tab();
  expect(a.open("p1").session.save([{ ...ink("b1"), read: { model: "M", text: "Ruf [?] an" } }])).toBe(true);
  a.kill();
  const b = await tab(), other = b.open("p2"), same = b.open("p1");
  await settle();
  expect(other.found).toEqual([]);
  expect(same.found).toEqual([{ ...ink("b1"), read: { model: "M", text: "Ruf [?] an" } }]);
  same.session.save([]);
  expect(stored()).toEqual([]);
});

it("nimmt einem anderen offenen Fenster nichts weg", async () => {
  const a = await tab();
  a.open("p1").session.save([ink("b1")]);
  const b = (await tab()).open("p1");
  await settle();
  expect(b.found).toEqual([]);
  expect(stored()).toHaveLength(1);
  a.kill();
  await vi.waitFor(() => expect(b.found).toHaveLength(1));
});

it("ist begrenzt: ein zu großer Eintrag wird abgelehnt, und der vorige Stand bleibt", async () => {
  const a = await tab(), { session } = a.open("p1");
  expect(session.save([ink("b1")])).toBe(true);
  const [key] = stored(), before = localStorage.getItem(key!);
  expect(session.save([ink("b1", a.MAX_ENTRY / 4)])).toBe(false);
  expect(localStorage.getItem(key!)).toBe(before);
  // Zusammen: fremde Einträge zählen mit.
  localStorage.setItem("based.pen.ink:one:p9:other.1", "x".repeat(a.MAX_ALL));
  expect(session.save([ink("b2")])).toBe(false);
});

it("verschwindet beim Trennen vom Server, auch von der offenen Seite", async () => {
  const a = await tab(), { syncConfig } = await import("./storage.js");
  syncConfig.set({ url: "https://based.example", token: "t" });
  const stop = a.connectPenInk({ command: vi.fn(), getState: () => ({ ready: false, titles: new Map() }), subscribe: () => () => undefined } as never);
  const page = a.open("p1");
  page.session.save([ink("b1")]);
  await syncConfig.save(undefined).catch(() => undefined);
  await vi.waitFor(() => expect(page.cleared).toHaveBeenCalledOnce());
  expect(stored()).toEqual([]);
  stop();
});

it("verschwindet mit ihrer Seite; eine Seite im Papierkorb behält sie", async () => {
  const a = await tab();
  const gone = a.open("gone"), trashed = a.open("trashed");
  gone.session.save([ink("b1")]);
  trashed.session.save([ink("b2")]);
  let tell = () => undefined as void, titles = new Map([["gone", "Gone"]]);
  const stop = a.connectPenInk({ command: async (c: { id: string }) => c.id === "gone", getState: () => ({ ready: true, titles }), subscribe: (f: () => void) => { tell = f; return () => undefined; } } as never);
  titles = new Map();
  tell();
  await vi.waitFor(() => expect(gone.cleared).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(trashed.cleared).not.toHaveBeenCalled();
  expect(stored()).toHaveLength(1);
  stop();
});

it("räumt beim Start Tinte eines anderen Workspaces, Altes und Unlesbares weg", async () => {
  const entry = (at: number) => JSON.stringify({ at, b: [{ s: [{ w: 2, m: 0, p: [0, 0, 50] }] }] });
  localStorage.setItem("based.pen.ink:old-device:p1:x.1", entry(Date.now()));
  localStorage.setItem("based.pen.ink:one:p1:x.2", entry(Date.now() - 31 * 86_400_000));
  localStorage.setItem("based.pen.ink:one:p1:x.3", "{");
  localStorage.setItem("based.pen.ink:one:p1:x.4", entry(Date.now()));
  const a = await tab();
  a.connectPenInk({ command: vi.fn(), getState: () => ({ ready: false }), subscribe: () => () => undefined } as never);
  expect(stored()).toEqual(["based.pen.ink:one:p1:x.4"]);
});

it("Gäste und Geräte ohne Kennung legen nichts ab", async () => {
  expect((await tab({ guest: true })).penInk("p1")).toBeUndefined();
  localStorage.clear();
  expect((await tab()).penInk("p1")).toBeUndefined();
});
