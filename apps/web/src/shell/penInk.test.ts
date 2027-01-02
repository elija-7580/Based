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
const ink = (target: string, n = 2): PenBatch => ({ id: "ink-" + target, target, origin: { x: 4, y: 20 }, strokes: [{ width: 2.4, sim: false, points: Array.from({ length: n }, (_, i) => ({ x: i * 1.5, y: 10, p: 0.5 })) }] });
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
    const reopened = vi.fn(() => session?.close());
    const session = own.penInk(page)?.open({ found: (b) => { found.push(...b); session!.save(found); }, cleared, reopened });
    return { session: session!, found, cleared, reopened };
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
  expect(same.found).toEqual([{ ...ink("b1"), id: expect.any(String) as string, read: { model: "M", text: "Ruf [?] an" } }]);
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

it("passt alte und neue Tinte nicht zusammen hinein, kommt Eingesetztes trotzdem nicht wieder", async () => {
  const a = await tab(), half = Math.floor(a.MAX_ENTRY / 20);
  a.open("p1").session.save([ink("old", half)]);
  a.kill();
  const b = await tab(), page = b.open("p1");
  await settle();
  const fresh = ink("new", half);
  expect(page.session.save([...page.found, fresh])).toBe(true);
  expect(stored()).toHaveLength(2);
  page.session.save([fresh]); // die alte ist jetzt Text
  b.kill();
  const c = (await tab()).open("p1");
  await settle();
  expect(c.found.map((x) => x.target)).toEqual(["new"]);
});

it("hält die Reihenfolge, auch wenn der erste Stapel später noch einmal gesichert wird", async () => {
  const a = await tab(), { session } = a.open("p1");
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000_000_000);
  session.save([ink("b1")]);
  now.mockReturnValue(1_000_000_000_500);
  session.save([ink("b1"), ink("b2")]);
  now.mockReturnValue(1_000_000_000_900);
  session.save([{ ...ink("b1"), read: { model: "M", text: "a [?]" } }, ink("b2")]);
  a.kill();
  const b = (await tab()).open("p1");
  await settle();
  expect(b.found.map((x) => x.target)).toEqual(["b1", "b2"]);
  now.mockRestore();
});

it("kommt jemand zurück, während die verlassene Seite noch liest, gehört die Tinte gleich der neuen", async () => {
  const a = await tab(), first = a.open("p1");
  first.session.save([ink("b1")]);
  expect(first.session.away(true)).toBe(false);
  const back = a.open("p1");
  expect(first.reopened).toHaveBeenCalledOnce();
  await settle();
  expect(back.found.map((x) => x.target)).toEqual(["b1"]);
  expect(first.session.save([])).toBe(false); // wer fort ist, nimmt nichts mehr weg
  expect(stored()).toHaveLength(1);
});

it("steht die Seite im Fenster zweimal offen, bekommt die andere die Tinte beim Schließen, aber keine, die selbst schon fort ist", async () => {
  const a = await tab(), first = a.open("p1"), second = a.open("p1");
  await settle();
  first.session.save([ink("b1")]);
  expect(first.session.away(true)).toBe(true);
  first.session.close();
  expect(second.found.map((x) => x.target)).toEqual(["b1"]);
  second.session.away(true);
  a.penInk("p1")!.keep([ink("b2")]);
  expect(second.found).toHaveLength(1);
  expect(stored()).toHaveLength(2);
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

it("verschwindet beim Trennen auch, wenn der Server beim Anschließen noch nicht gelesen war", async () => {
  const a = await tab(), { syncConfig } = await import("./storage.js");
  await syncConfig.save({ url: "https://based.example", token: "t" });
  const store = (await import("./storage.js")).secretVault();
  syncConfig._use(store); // wie nach einem Neustart: gespeichert, aber noch nicht gelesen
  expect(syncConfig.get()).toBeUndefined();
  const stop = a.connectPenInk({ command: vi.fn(), getState: () => ({ ready: false, titles: new Map() }), subscribe: () => () => undefined } as never);
  a.open("p1").session.save([ink("b1")]);
  await syncConfig.load();
  await syncConfig.save(undefined);
  expect(stored()).toEqual([]);
  stop();
});

it("bleibt, wenn beim Trennen gar kein Server gespeichert war", async () => {
  const a = await tab(), { syncConfig } = await import("./storage.js");
  const stop = a.connectPenInk({ command: vi.fn(), getState: () => ({ ready: false, titles: new Map() }), subscribe: () => () => undefined } as never);
  a.open("p1").session.save([ink("b1")]);
  await syncConfig.save(undefined);
  expect(stored()).toHaveLength(1);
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

it("sieht auch nach, wenn der Workspace beim Anschließen schon offen ist: Die Seite kann auf einem anderen Gerät gelöscht worden sein", async () => {
  const a = await tab();
  a.open("gone").session.save([ink("b1")]);
  a.kill();
  const b = await tab();
  const stop = b.connectPenInk({ command: async (c: { id: string }) => c.id === "gone", getState: () => ({ ready: true, titles: new Map() }), subscribe: () => () => undefined } as never);
  await vi.waitFor(() => expect(stored()).toEqual([]), { timeout: 3000 });
  stop();
});

it("im Gast-Tab bleibt die Tinte des Besitzers liegen", async () => {
  localStorage.setItem("based.pen.ink:old-device:p1:x.1", "{");
  const a = await tab({ guest: true });
  a.connectPenInk({ command: vi.fn(), getState: () => ({ ready: false }), subscribe: () => () => undefined } as never);
  expect(stored()).toHaveLength(1);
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
