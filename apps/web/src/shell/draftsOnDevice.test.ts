// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Angefangene Texte überleben das Ende der App, ohne wiederzukommen, den Workspace oder den Tab zu wechseln. Jeder
// „Start“ ist ein frisch geladenes Modul mit eigenem sessionStorage; Tabelle und Sperren teilen sich alle.
import { beforeEach, expect, it, vi } from "vitest";
import type { DraftRow, DraftTable } from "./draftsOnDevice.js";

let rows: Map<string, DraftRow>, held: Set<string>, slow: number, slowOnes: number;
const id = (r: Pick<DraftRow, "device" | "tab" | "scope">) => JSON.stringify([r.device, r.tab, r.scope]);
const table: DraftTable = {
  all: async () => [...rows.values()].map((r) => ({ ...r })),
  change: async (put, drop) => { for (const r of drop) rows.delete(id(r)); for (const r of put) rows.set(id(r), { ...r }); },
};
const locks = {
  request: async (name: string, a: unknown, b?: unknown) => {
    const body = (b ?? a) as (l: unknown) => Promise<unknown>, signal = b ? (a as { signal?: AbortSignal }).signal : undefined;
    if (slow && slowOnes-- > 0) await new Promise((r) => setTimeout(r, slow));
    if (signal?.aborted) throw new DOMException("", "AbortError");
    while (held.has(name)) { if (signal?.aborted) throw new DOMException("", "AbortError"); await new Promise((r) => setTimeout(r, 5)); }
    held.add(name);
    try { return await body({}); } finally { held.delete(name); }
  },
  query: async () => ({ held: [...held].map((name) => ({ name })) }),
} as unknown as Pick<LockManager, "request" | "query">;

const device = (node: string) => localStorage.setItem("based.device", JSON.stringify(node));
type Tab = Awaited<ReturnType<typeof open>>;
/** Öffnet einen Tab; `from`: Inhalt seines sessionStorage (neu geladen, wiederhergestellt oder dupliziert). */
async function open(from: Record<string, string> = {}, now?: number, guest = false) {
  vi.resetModules();
  sessionStorage.clear();
  for (const [k, v] of Object.entries(from)) sessionStorage.setItem(k, v);
  const own = await import("./draftsOnDevice.js"), { composerDraft, deviceDraft } = await import("./composerDraft.js");
  if (guest) (await import("./guest.js")).setGuestAccess(undefined);
  const { copied } = await own.takeDrafts({ locks, rows: table, ...(now ? { now } : {}) });
  const store = () => Object.fromEntries(Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k)!]));
  let saved = store();
  /** In diesem Tab arbeiten (alle Tabs des Tests teilen sich das eine sessionStorage von jsdom). */
  const at = async <T,>(work: (d: typeof composerDraft, phone: typeof deviceDraft) => T): Promise<T> => {
    sessionStorage.clear();
    for (const [k, v] of Object.entries(saved)) sessionStorage.setItem(k, v);
    const r = work(composerDraft, deviceDraft);
    await own.draftsKept();
    saved = store();
    return r;
  };
  const lock = "based-drafts-" + saved["based:draft-tab"];
  return { copied, at, read: (s: string) => at((d) => d(s).read()), write: (s: string, t: string) => at((d) => d(s).write(t)), session: () => saved, kill: () => { held.delete(lock); return saved; } };
}

beforeEach(() => { slow = 0; slowOnes = Infinity; rows = new Map(); held = new Set(); localStorage.clear(); device("one"); });

it("brings an unsent text back after the app was killed, once", async () => {
  const a = await open();
  await a.write("idea", "a long idea");
  a.kill();
  const b = await open();
  expect(await b.read("idea")).toBe("a long idea");
  await b.write("idea", ""); // sent or discarded
  b.kill();
  expect(await (await open()).read("idea")).toBe("");
});

it("leaves the draft of a tab that is still open alone, also in a duplicate of it", async () => {
  const a = await open();
  await a.write("home", "from the first tab");
  const b = await open();
  expect(await b.read("home")).toBe("");
  const copy = await open(a.session());
  expect(copy.copied).toBe(true);
  await copy.write("home", "");
  a.kill();
  expect(await (await open(a.session())).read("home")).toBe("from the first tab");
});

it("a reload does not bring back what was sent just before, even if the copy could not follow", async () => {
  const a = await open();
  await a.write("home", "sent");
  const left = [...rows.values()];
  await a.write("home", "");
  for (const r of left) rows.set(id(r), r);
  expect(await (await open(a.kill())).read("home")).toBe("");
});

it("takes the copy when the browser restores an older state of the tab", async () => {
  const now = vi.spyOn(Date, "now");
  now.mockReturnValue(1000);
  const a = await open();
  await a.write("home", "first");
  await a.write("done", "sent");
  const older = { ...a.session() };
  now.mockReturnValue(2000);
  await a.write("home", "first, and more");
  await a.write("done", "");
  a.kill();
  const b = await open(older);
  expect(await b.read("home")).toBe("first, and more");
  expect(await b.read("done")).toBe("");
  now.mockRestore();
});

it("another workspace on this device sees nothing of it, neither in the tab nor on the device", async () => {
  const a = await open();
  await a.write("home", "private");
  const left = a.kill();
  device("two");
  const moved = await open(left);
  expect(await moved.read("home")).toBe("");
  moved.kill();
  expect(await (await open()).read("home")).toBe("");
  device("one");
  expect(await (await open()).read("home")).toBe("private");
});

it("two closed tabs: the newest first, an earlier state of the same text never, another text later", async () => {
  const now = vi.spyOn(Date, "now");
  const tabs: Tab[] = [];
  for (const [at, text] of [[1000, "other"], [2000, "same te"], [3000, "same text"]] as const) {
    now.mockReturnValue(at);
    const t = await open();
    await t.write("home", text);
    tabs.push(t);
  }
  tabs.forEach((t) => t.kill());
  const b = await open();
  expect(await b.read("home")).toBe("same text");
  await b.write("home", "");
  b.kill();
  const c = await open();
  expect(await c.read("home")).toBe("other");
  await c.write("home", "");
  c.kill();
  expect(await (await open()).read("home")).toBe("");
  now.mockRestore();
});

it("forgets what nobody opened for a month", async () => {
  const a = await open();
  await a.write("home", "old");
  a.kill();
  expect(await (await open({}, Date.now() + 31 * 86_400_000)).read("home")).toBe("");
  expect(rows.size).toBe(0);
});

it("a guest keeps nothing on the device and takes nothing", async () => {
  const a = await open();
  await a.write("home", "owner");
  a.kill();
  const g = await open({}, undefined, true);
  await g.write("home", "guest");
  expect(await g.read("home")).toBe("");
  expect([...rows.values()].map((r) => r.text)).toEqual(["owner"]);
});

it("a slow start still brings the text back, and keeps what is typed in it", async () => {
  const a = await open();
  await a.write("idea", "Roof 0");
  a.kill();
  slow = 450;
  const b = await open();
  expect(await b.read("idea")).toBe("Roof 0");
  await b.write("idea", "Roof 1");
  b.kill();
  slow = 0;
  expect(await (await open()).read("idea")).toBe("Roof 1");
});

it("a reload that is slow is no copy of another tab", async () => {
  const a = await open();
  await a.write("home", "typed");
  const left = a.kill();
  slow = 450;
  slowOnes = 1;
  const b = await open(left);
  expect([b.copied, await b.read("home"), b.session()["based:draft-tab"]]).toEqual([false, "typed", left["based:draft-tab"]]);
});

it("even a start that does not wait any longer keeps what was typed since", async () => {
  slow = 5400;
  const a = await open();
  await a.write("idea", "typed early");
  expect(rows.size).toBe(0);
  await vi.waitFor(() => expect([...rows.values()].map((r) => r.text)).toEqual(["typed early"]), 3000);
  held.clear();
  slow = 0;
  expect(await (await open()).read("idea")).toBe("typed early");
}, 15_000);

it("no room left in the tab: the newest text is still there after a reload, also when something else was typed later", async () => {
  const real = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
    if (k.startsWith("based:unsent:") && v.length > 1000) throw new DOMException("", "QuotaExceededError");
    real.call(this, k, v);
  });
  let time = 1000;
  const now = vi.spyOn(Date, "now").mockImplementation(() => time++);
  const a = await open(), long = "first words, and " + "x".repeat(5000);
  await a.write("home", "first words");
  await a.write("home", long);
  expect(await a.read("home")).toBe(long);
  await a.write("idea", "short");
  const b = await open(a.kill());
  expect([await b.read("home"), await b.read("idea")]).toEqual([long, "short"]);
  await b.write("home", "");
  expect(await (await open(b.kill())).read("home")).toBe("");
  full.mockRestore();
  now.mockRestore();
});

it("a sent or discarded draft the tab could not clear is nothing to lose; a text without room is", async () => {
  const a = await open();
  await a.write("home", "first words");
  const { draftsAtRisk } = await import("./draftsOnDevice.js");
  const locked = () => { throw new DOMException("", "SecurityError"); };
  const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(locked);
  expect(await a.at((d) => { d("home").write(""); return [d("home").read(), draftsAtRisk()]; })).toEqual(["", false]);
  remove.mockRestore();
  const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(locked);
  const { composerDraft } = await import("./composerDraft.js");
  composerDraft("idea").write("no room for this");
  expect(draftsAtRisk()).toBe(true);
  set.mockRestore();
});

// Die Handy-Apps: Mit der App endet der Tab. Was in localStorage steht, kommt nach einem Absturz womöglich älter zurück.
const NOTE = "phone-inbox", old = { note: "based:unsent-note:one", chat: 'based:unsent:one:["chat","c"]' };
const before = (state: Record<string, string>) => { localStorage.clear(); device("one"); for (const [k, v] of Object.entries(state)) localStorage.setItem(k, v); };

it("phone: a begun note is back after the app was killed, a sent message is not", async () => {
  const a = await open();
  await a.at((_, phone) => phone(NOTE).write("Buy lemons"));
  await a.at((_, phone) => phone("phone-ask").write("Sent"));
  await a.at((_, phone) => phone("phone-ask").acknowledge("Sent"));
  before({});
  a.kill();
  const b = await open();
  expect(await b.at((_, phone) => [phone(NOTE).read(), phone("phone-ask").read()])).toEqual(["Buy lemons", ""]);
  await b.at((_, phone) => phone(NOTE).acknowledge("Something else"));
  await b.at((_, phone) => phone(NOTE).acknowledge("Buy lemons"));
  b.kill();
  expect(await (await open()).at((_, phone) => phone(NOTE).read())).toBe("");
});

it("phone: what an older version left on the device comes back once, not again after it was sent", async () => {
  before({ [old.note]: "Buy lemons", [old.chat]: "Tomorrow at 2", "based:unsent:two:phone-ask": "private" });
  const a = await open();
  expect(await a.at((_, phone) => [phone(NOTE).read(), phone('["chat","c"]').read(), phone("phone-ask").read()])).toEqual(["Buy lemons", "Tomorrow at 2", ""]);
  expect(Object.keys(localStorage).sort()).toEqual(["based.device", "based:unsent:two:phone-ask"]);
  await a.at((_, phone) => phone(NOTE).acknowledge("Buy lemons"));
  await a.at((_, phone) => phone('["chat","c"]').write("Tomorrow at 3"));
  a.kill();
  before({ [old.note]: "Buy lemons", [old.chat]: "Tomorrow at 2" });
  const b = await open();
  expect(await b.at((_, phone) => [phone(NOTE).read(), phone('["chat","c"]').read()])).toEqual(["", "Tomorrow at 3"]);
  b.kill();
  before({ [old.note]: "Buy lemons" });
  expect(await (await open()).at((_, phone) => phone(NOTE).read())).toBe("");
});

it("phone: an older draft next to a newer one waits until that is sent", async () => {
  const a = await open();
  await a.write(NOTE, "newer");
  a.kill();
  before({ [old.note]: "older" });
  const now = Date.now() + 1000, b = await open({}, now);
  const first = await b.read(NOTE);
  await b.write(NOTE, "");
  b.kill();
  const second = await (await open({}, now)).read(NOTE);
  expect([first, second].sort()).toEqual(["newer", "older"]);
});

it("phone: a deleted chat leaves nothing on the device, the open app keeps it for Undo; without room it says so", async () => {
  const a = await open(), key = '["chat","c"]';
  await a.at((_, phone) => phone(key).write("Unsent"));
  expect(await a.at((_, phone) => phone(key).kept())).toBe(true);
  await a.at((_, phone) => phone(key).leaveDevice());
  expect(await a.read(key)).toBe("Unsent");
  expect([...rows.values()].map((r) => r.text)).toEqual([""]);
  const change = vi.spyOn(table, "change").mockRejectedValue(new DOMException("", "QuotaExceededError"));
  await a.at((_, phone) => phone(key).write("Unsent, and more"));
  expect(await a.at((_, phone) => phone(key).kept())).toBe(false);
  change.mockRestore();
  await a.at((_, phone) => phone(key).write("Unsent, and more!"));
  expect(await a.at((_, phone) => phone(key).kept())).toBe(true);
  a.kill();
  expect(await (await open()).read(key)).toBe("Unsent, and more!");
});

it("phone: a guest leaves nothing", async () => {
  const g = await open({}, undefined, true);
  await g.at((_, phone) => phone(NOTE).write("guest"));
  expect([rows.size, Object.keys(localStorage)]).toEqual([0, ["based.device"]]);
});
