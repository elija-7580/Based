// BSD-416: Beim Verlassen noch unbestätigte Editor-Änderungen ins Journal (localStorage), beim nächsten Start
// nachholen – nur wo neuer als der gespeicherte Stand. WebKit (Mac, Tauri) verlor sonst die letzten getippten
// Zeichen, wenn sofort neu geladen wurde (der Store-Worker ging mit seiner Warteschlange unter).
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { plainText, type WireRecord, WorkspaceStore } from "@based/core";
import { JOURNAL_PREFIX, StoreClient, type JournalStorage } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

type Fn<T> = (e: { data: T }) => void;
let hosts: StoreHost[] = [];
afterEach(() => { hosts.forEach((h) => h.stop()); hosts = []; });

class MapStorage implements JournalStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

/** Ein Client, dessen Store-Worker nie antwortet (hängt bzw. ist schon weg). */
function silentClient() {
  const sent: RequestMessage[] = [];
  const end: Endpoint<Event, RequestMessage> = { postMessage: (m) => void sent.push(m), addEventListener: () => undefined, removeEventListener: () => undefined };
  return { client: new StoreClient(end), sent };
}

function setup(persistent = true) {
  const notices: string[] = [];
  const toHost = new Set<Fn<RequestMessage>>();
  const toClient = new Set<Fn<Event>>();
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  toClient.add((e) => { if (e.data.type === "notice") notices.push((e.data as { message: string }).message); });
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  return { host, client: new StoreClient(end), notices: () => notices };
}

const block = (id: string, text: string, millis: number, node = "a"): WireRecord =>
  ({ kind: "block", data: { id, type: "paragraph", parent: "b:p", sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node } } }) as WireRecord;

describe("BSD-416 Journal unbestätigter Änderungen", () => {
  it("sichert nur unbeantwortete applyLocal-Records (letzte Version je Record), keine Befehle", () => {
    const { client } = silentClient();
    void client.request({ type: "applyLocal", pageID: "p", upserts: [block("x", "ty", 10)], deletions: [] });
    void client.request({ type: "applyLocal", pageID: "p", upserts: [block("x", "typed", 11), block("y", "line", 11)], deletions: [] });
    void client.command({ op: "createPage", title: "Not journaled" });
    const s = new MapStorage();
    expect(client.journalUnsaved(s, JOURNAL_PREFIX + "t")).toBe(2);
    const saved = JSON.parse(s.getItem(JOURNAL_PREFIX + "t")!) as { upserts: WireRecord[] };
    expect(saved.upserts.map((r) => [r.data.id, (r.data as { text: string }).text])).toEqual([["x", "typed"], ["y", "line"]]);
    expect(JSON.stringify(saved)).not.toContain("Not journaled");
    // nichts offen → nichts geschrieben
    expect(silentClient().client.journalUnsaved(s, JOURNAL_PREFIX + "u")).toBe(0);
    expect(s.getItem(JOURNAL_PREFIX + "u")).toBeNull();
  });

  it("was nach dem Tippen gelöscht wurde, kommt nicht zurück; wieder Eingefügtes schon", () => {
    const { client } = silentClient();
    void client.request({ type: "applyLocal", pageID: "p", upserts: [block("x", "typed", 10), block("y", "typed", 10)], deletions: [] });
    void client.request({ type: "applyLocal", pageID: "p", upserts: [], deletions: ["block:x", "block:y"] });
    void client.request({ type: "applyLocal", pageID: "p", upserts: [block("y", "undone", 12)], deletions: [] });
    const s = new MapStorage();
    expect(client.journalUnsaved(s, JOURNAL_PREFIX + "t")).toBe(2);
    expect((JSON.parse(s.getItem(JOURNAL_PREFIX + "t")!) as { edits: { deletions: string[] }[] }).edits.flatMap((e) => e.deletions)).toEqual(["block:x"]);
    expect(s.getItem(JOURNAL_PREFIX + "t")).toContain("undone");
    expect(s.getItem(JOURNAL_PREFIX + "t")).not.toContain("typed");
  });

  it("nächster Start holt nach – nur was neuer ist –, dann ist das Journal leer", async () => {
    const { client } = setup();
    await client.init({ device: "dev" });
    const page = await client.command<string>({ op: "createPage", title: "Journal page" });
    const fresh = { ...block("j1", "typed before reload", Date.now() + 1000), data: { ...block("j1", "", 0).data, parent: "b:" + page, text: "typed before reload", stamp: { millis: Date.now() + 1000, counter: 0, node: "a" } } } as WireRecord;
    // auf dem Gerät schon neuer gespeichert: bleibt
    const kept = { kind: "block", data: { ...fresh.data, id: "j2", text: "newer on disk", sk: "a1", stamp: { millis: Date.now() + 5000, counter: 0, node: "a" } } } as WireRecord;
    await client.request({ type: "applyLocal", pageID: page, upserts: [kept], deletions: [] });
    const stale = { kind: "block", data: { ...kept.data, text: "older journal copy", stamp: { millis: Date.now() + 2000, counter: 0, node: "a" } } } as WireRecord;
    const s = new MapStorage();
    s.setItem(JOURNAL_PREFIX + "a", JSON.stringify({ v: 1, at: 0, upserts: [fresh, stale] }));
    s.setItem(JOURNAL_PREFIX + "b", "kaputt");
    s.setItem("other.key", "bleibt");
    expect(await client.replayJournal(s)).toBe(2);
    expect([...s.m.keys()]).toEqual(["other.key"]);
    const opened = await client.openPage(page);
    expect(opened.store.blocks.get("j1")?.text).toBe("typed before reload");
    expect(opened.store.blocks.get("j2")?.text).toBe("newer on disk");
    // zweites Nachholen derselben Daten ändert nichts
    s.setItem(JOURNAL_PREFIX + "c", JSON.stringify({ v: 1, at: 0, upserts: [fresh] }));
    await client.replayJournal(s);
    expect(s.m.size).toBe(1);
  });

  it("holt auch eine Löschung nach; was seitdem geändert wurde, bleibt, und sie zählt ab ihrer Zeit", async () => {
    const { client, host } = setup();
    await client.init({ device: "dev" });
    const page = await client.command<string>({ op: "createPage", title: "Journal page" });
    const at = Date.now() + 1000;
    const on = (id: string, millis: number) => ({ kind: "block", data: { ...block(id, "row", millis).data, parent: "b:" + page } }) as WireRecord;
    await client.request({ type: "applyLocal", pageID: page, upserts: [on("left", at - 500), on("named", at + 500), on("other", at - 500)], deletions: [] });
    const s = new MapStorage();
    s.setItem(JOURNAL_PREFIX + "a", JSON.stringify({ v: 1, at, upserts: [], edits: [{ expected: [on("left", at - 500), { kind: "block", data: { ...on("named", at - 500).data, text: "before" } } as WireRecord], upserts: [], deletions: ["block:left", "block:named", "block:never"], seen: [] }] }));
    await client.replayJournal(s);
    expect(s.m.size).toBe(0);
    const { store } = await client.openPage(page);
    expect(["left", "named", "other"].map((id) => store.blocks.has(id))).toEqual([false, true, true]);
    expect((host as unknown as { store: WorkspaceStore }).store.persistence?.tombstone("block:left")?.millis).toBe(at);
  });
});

describe("Journal: gilt nur, wo inzwischen nichts anderes geschah", () => {
  type Text = { text: string; parent?: string; sk?: string };
  const put = (id: string, page: string, millis: number, d: Text, node = "win"): WireRecord => ({ kind: "block", data: { ...(block(id, d.text, millis, node) as { data: object }).data, parent: "b:" + page, ...d } }) as WireRecord;

  /** Start mit gespeicherten Blöcken; `left` sind die Anfragen, die beim Schließen offen blieben. */
  async function start(blocks: Record<string, string>, persistent = true) {
    const { client, host } = setup(persistent), heard: string[] = [], notices = () => heard;
    client.showNotice = (message) => void heard.push(message);
    await client.init({ device: "dev" });
    const page = await client.command<string>({ op: "createPage", title: "Journal page" });
    const recovered = () => [...(host as unknown as { store: WorkspaceStore }).store.blocks.values()].map((b) => plainText(b.text)).filter((text) => text.startsWith("Recovered: "));
    const t = Date.now() + 1000, base = Object.entries(blocks).map(([id, text], i) => put(id, page, t, { text, sk: "a" + (i + 1) }));
    if (base.length) await client.request({ type: "applyLocal", pageID: page, upserts: base, deletions: [] });
    const s = new MapStorage();
    const left = (...requests: { expected?: WireRecord[]; upserts?: WireRecord[]; deletions?: string[] }[]) => {
      const gone = silentClient().client;
      for (const r of requests) void gone.request({ type: "applyLocal", pageID: page, upserts: [], ...r, deletions: (r.deletions ?? []) as never });
      gone.journalUnsaved(s, JOURNAL_PREFIX + "x");
    };
    const elsewhere = (upserts: WireRecord[], deletions: string[] = []) => client.request({ type: "applyLocal", pageID: page, upserts, deletions: deletions as never });
    const text = async (id: string) => { const b = (await client.openPage(page)).store.blocks.get(id); return b && plainText(b.text); };
    return { client, notices, recovered, page, t, base, s, left, elsewhere, text };
  }

  it("ein danach gelöschter Block kommt nicht zurück", async () => {
    const w = await start({ x: "Buy milk" });
    w.left({ expected: w.base, upserts: [put("x", w.page, w.t + 10, { text: "Buy milk and eggs", sk: "a1" })] });
    await w.elsewhere([], ["block:x"]);
    await w.client.replayJournal(w.s);
    expect(await w.text("x")).toBeUndefined();
    expect(w.s.m.size).toBe(0);
  });

  it("Zusammenführen zweier Absätze kommt mit seiner Löschung an, nichts steht doppelt", async () => {
    const w = await start({ x: "One", y: "Two" });
    w.left({ expected: w.base, upserts: [put("x", w.page, w.t + 10, { text: "OneTwo", sk: "a1" })], deletions: ["block:y"] });
    await w.client.replayJournal(w.s);
    expect([await w.text("x"), await w.text("y")]).toEqual(["OneTwo", undefined]);
  });

  it("wurde an anderer Stelle weitergeschrieben, bleiben beide Texte", async () => {
    const w = await start({ x: "Buy milk today" });
    w.left({ expected: w.base, upserts: [put("x", w.page, w.t + 10, { text: "Buy milk today, please", sk: "a1" })] });
    await w.elsewhere([put("x", w.page, w.t + 20, { text: "Now: Buy milk today", sk: "a1" }, "other")]);
    await w.client.replayJournal(w.s);
    expect(await w.text("x")).toBe("Now: Buy milk today, please");
    expect(w.notices()).toEqual([]);
  });

  it("dieselbe Stelle anders geschrieben: der Stand bleibt, das Getippte liegt einmal auf einer eigenen Seite", async () => {
    const w = await start({ x: "Meet at ten" });
    w.left({ expected: w.base, upserts: [put("x", w.page, w.t + 10, { text: "Meet at noon", sk: "a1" })] });
    const saved = w.s.getItem(JOURNAL_PREFIX + "x")!;
    await w.elsewhere([put("x", w.page, w.t + 5, { text: "Meet at four", sk: "a1" }, "other")]);
    await w.client.replayJournal(w.s);
    expect(await w.text("x")).toBe("Meet at four");
    expect(w.notices()).toEqual([expect.stringContaining("Recovered: Meet at noon")]);
    w.s.setItem(JOURNAL_PREFIX + "x", saved); // derselbe Rest noch einmal: Der Hinweis darf wiederkommen, die Seite nicht
    await w.client.replayJournal(w.s);
    expect([w.recovered(), new Set(w.notices()).size, w.s.m.size]).toEqual([["Recovered: Meet at noon"], 1, 0]);
  });

  it("kam die Änderung noch an und ging es danach weiter, ändert das Journal nichts", async () => {
    const w = await start({ x: "Draft" });
    const mine = put("x", w.page, w.t + 10, { text: "Draft one", sk: "a1" });
    w.left({ expected: w.base, upserts: [mine] });
    await w.elsewhere([mine]);
    await w.elsewhere([put("x", w.page, w.t + 20, { text: "Draft one, sent", sk: "a1" }, "other")]);
    await w.client.replayJournal(w.s);
    expect(await w.text("x")).toBe("Draft one, sent");
    expect(w.notices()).toEqual([]);
  });

  it("ohne dauerhaften Speicher bleibt das Journal für den nächsten Start liegen", async () => {
    const w = await start({}, false);
    w.left({ upserts: [put("n", w.page, w.t + 10, { text: "Do not lose this" })] });
    await w.client.replayJournal(w.s).catch(() => undefined);
    expect(w.s.getItem(JOURNAL_PREFIX + "x")).toContain("Do not lose this");
  });
});

it("rejects stale titles and an entire stale page or row edit before touching other records", async () => {
  const { client } = setup();
  await client.init({ device: "a" });
  const page = await client.command<string>({ op: "createPage", title: "First" });
  await client.command({ op: "rename", id: page, title: "Other", expectedTitle: "First" });
  expect(await client.command({ op: "rename", id: page, title: "Stale", expectedTitle: "First" })).toBe(false);
  const saved = block("x", "other", 10);
  const stale = block("x", "older", 9);
  await client.request({ type: "applyLocal", pageID: page, upserts: [saved], deletions: [] });
  await expect(client.request({ type: "applyLocal", pageID: page, expected: [stale], upserts: [block("x", "mine!", 11)], deletions: [`block:${page}`] })).rejects.toThrow("another window");
  expect(await client.command({ op: "rename", id: page, title: "Fresh", expectedTitle: "Other" })).toBe(true);
});

it("keeps the newer name of a database when a stale one arrives, also without a name (#682)", async () => {
  const { client } = setup();
  await client.init({ device: "a" });
  const plan = await client.command<string>({ op: "createDatabase", title: "Plan" });
  const rename = (title: string, expectedTitle: string) => client.command<boolean>({ op: "rename", id: plan, title, expectedTitle });
  expect(await rename("From the Mac", "Plan")).toBe(true);
  expect(await rename("Plan 2027", "Plan")).toBe(false);
  expect(await rename("", "From the Mac")).toBe(true);
  expect(await rename("Plan 2027", "")).toBe(true);
});

it("creates a tracker row and both directions of a relation in one undoable step", async () => {
  const { client } = setup();
  await client.init({ device: "a" });
  const from = await client.command<string>({ op: "createPage", title: "Agenda" });
  const row = await client.command<string>({ op: "linkedTask", from, title: "Follow up" });
  expect(await client.connected(from)).toContainEqual(expect.objectContaining({ id: row, linked: true }));
  expect(await client.connected(row)).toContainEqual(expect.objectContaining({ id: from, linked: true }));
  expect(await client.command({ op: "undo" })).toBe("New linked task");
  expect(await client.connected(from)).toEqual([]);
  await expect(client.command({ op: "linkedTask", from: "missing", title: "Orphan" })).rejects.toThrow();
});

it("keeps both user posts on a single Connected entry across the worker boundary", async () => {
  const { client } = setup();
  await client.init({ device: "a" });
  const page = await client.command<string>({ op: "createPage", title: "Project" });
  const chat = await client.chatCreate("Discussion");
  const text = "See [Project](based://page/" + page + ")";
  await client.chatSave(chat.id, 0, [{ type: "userMessage", text, at: 1 }, { type: "userMessage", text, at: 2 }]);
  const hits = await client.connected(page);
  expect(hits).toHaveLength(1);
  const edge = { from: { type: "chat", id: chat.id }, to: { type: "page", id: page } };
  expect(hits[0]).toMatchObject({ type: "chat", id: chat.id, posts: [{ ...edge, ordinal: 1 }, { ...edge, ordinal: 2 }] });
  expect(hits[0]!.posts![0]!.postID).not.toBe(hits[0]!.posts![1]!.postID);
  expect((await client.connected(chat.id))[0]!.posts).toEqual(hits[0]!.posts);
  await client.chatSave(chat.id, 0, [{ type: "userMessage", text: "Clean" }]);
  expect(await client.connected(page)).toEqual([]);
});
