// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail geht nach draußen: Absender, Empfänger und Bezug sind die des Entwurfs, und kein Entwurf geht verloren oder an
// einem anderen Server hinaus. Gegen eine Attrappe der HTTP-Schnittstelle, damit auch der Wechsel des Servers echt ist.
import { parseAddressList, type MailAccount, type MailMessage, type MailSendInput } from "@based/brain/mail";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { anyDirtyDraft, flushUnwritten } from "../shell/draftGuard.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { syncConfig } from "../shell/storage.js";
import type { DraftKeeper, KeptDraft } from "./draftKeeper.js";
import { draftHasText, MailStore, NEW_DRAFT, type MailDraft } from "./store.js";

const A = "https://a.test", B = "https://b.test";
const box = (id: string): MailAccount => ({ id, name: id, email: `${id}@me.example`, user: id, imap: { host: "i", port: 993, secure: true }, smtp: { host: "s", port: 465, secure: true }, state: "connected", unread: 0, delivery: { pending: 0, attention: 0 } });
const msg = (id: string, from: string, date: number, patch: Partial<MailMessage> = {}): MailMessage => ({
  id, accountId: "work", folder: "INBOX", threadId: "t1", from: { address: `${from}@x.example` }, to: [{ address: "work@me.example" }], cc: [], bcc: [], replyTo: [],
  subject: "Plan", snippet: "", date, unread: false, flagged: false, answered: false, hasAttachments: false, text: "Hello", remoteImages: false, attachments: [], ...patch,
});
interface FakeServer { accounts: MailAccount[]; messages: MailMessage[]; calls: { path: string; body: unknown }[]; me: { role: string; login: string }; hold?: { path: string; wait: Promise<void> } | undefined }

let servers: Record<string, FakeServer>;
let rows: Map<string, KeptDraft>;
let drafts: DraftKeeper;
let store: MailStore;
const local = new Map<string, string>();

beforeEach(() => {
  local.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v); }, removeItem: (k: string) => { local.delete(k); } });
  servers = Object.fromEntries([A, B].map((url) => [url, { accounts: [box("work"), box("home")], messages: [msg("alice", "alice", 1000), msg("bob", "bob", 2000)], calls: [], me: { role: "owner", login: "o@me.example" } }]));
  rows = new Map();
  const at = (scope: string, key: string) => JSON.stringify([scope, key]);
  drafts = {
    load: async (scope) => Object.fromEntries([...rows].map(([k, v]) => [JSON.parse(k) as [string, string], v] as const).filter(([k]) => k[0] === scope).map(([k, v]) => [k[1], v])),
    put: async (scope, key, kept) => { if (kept) rows.set(at(scope, key), { ...kept, draft: { ...kept.draft } }); else rows.delete(at(scope, key)); },
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), s = servers[u.origin]!, path = u.pathname, method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) as unknown : undefined;
    if (method !== "GET") s.calls.push({ path, body });
    if (s.hold?.path === path) await s.hold.wait;
    const messages = s.messages, last = messages.at(-1)!;
    const summary = { id: "t1", accountId: "work", subject: "Plan", participants: [], snippet: "", date: last.date, count: messages.length, unread: false, flagged: false, hasAttachments: false, messageIds: messages.map((m) => m.id) };
    const answer: unknown = path === "/members/v1/me" ? s.me : path === "/mail/v1/accounts" ? { accounts: s.accounts } : path === "/mail/v1/folders" ? { folders: [] }
      : path === "/mail/v1/threads" ? { threads: [summary], more: false } : path === "/mail/v1/threads/t1" ? { thread: { ...summary, messages } }
      : path === "/mail/v1/delivery" ? { id: (body as { id: string }).id, accountId: "work", zone: "UTC", at: Date.now() + 10_000, recipients: 1, first: "", subject: "", files: 0, state: "queued" }
      : path === "/mail/v1/senders" ? { senders: [] } : path === "/mail/v1/searches" ? { searches: [] } : {};
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => { store?.dispose(); syncConfig.set(undefined); vi.unstubAllGlobals(); });

const connect = async (url: string, token = "t") => { await syncConfig.save({ url, token }); };
async function start(url = A) {
  syncConfig._use(new SecretStore(memoryKV()));
  await connect(url);
  store = new MailStore({ drafts });
  await store.init();
  return store;
}
const settled = () => new Promise((r) => setTimeout(r, 20));
const draft = (key = "t1") => store.getState().drafts[key]!;
const inputOf = (d: MailDraft): MailSendInput => ({ accountId: d.accountId, to: parseAddressList(d.to), cc: parseAddressList(d.cc), bcc: parseAddressList(d.bcc), subject: d.subject, text: d.text, replyTo: d.replyTo });
const out = (url: string) => servers[url]!.calls.filter((c) => /\/(send|delivery|drafts)$/.test(c.path));
function hold(url: string, path: string) {
  let release = () => {};
  servers[url]!.hold = { path, wait: new Promise<void>((r) => { release = r; }) };
  return async () => { servers[url]!.hold = undefined; release(); await settled(); };
}
const written = (d: Partial<MailDraft> = {}): MailDraft => ({ mode: "new", accountId: "work", to: "kim@x.example", cc: "", bcc: "", showCc: false, subject: "Kept", text: "Kept text", initial: "", ...d });

it("sendet, plant und sichert nur, was der Entwurf sagt: anderer Empfänger, Bcc, Absender oder Bezug geht nicht hinaus (1, 2)", async () => {
  await start();
  const timing = { delay: 10, zone: "UTC" } as const;
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example", subject: "Hi", text: "Hello" });
  const good = inputOf(draft(NEW_DRAFT));
  expect(await store.send("missing", good)).toBe(false);
  for (const bad of [{ to: [{ address: "eve@x.example" }] }, { bcc: [{ address: "eve@x.example" }] }, { accountId: "home" }, { subject: "Other" }, { replyTo: "alice" }]) {
    expect(await store.send(NEW_DRAFT, { ...good, ...bad })).toBe(false);
    expect(await store.schedule(NEW_DRAFT, { ...good, ...bad }, timing)).toBe(false);
    expect(await store.saveDraft(NEW_DRAFT, { ...good, ...bad })).toBe(false);
  }
  // Ein Teil der Empfänger ist keine Adresse: nicht still an die übrigen.
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example, bob at x" });
  expect(await store.send(NEW_DRAFT, good)).toBe(false);
  expect(store.getState().sendError).toContain("bob at x");
  expect(out(A)).toEqual([]);
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example" });
  expect(await store.schedule(NEW_DRAFT, good, timing)).toBe(true);
  expect(out(A)).toHaveLength(1);
});

it("antwortet der gewählten Nachricht, nicht der vorigen, und nie still der letzten (3, 4)", async () => {
  await start();
  await store.open("t1");
  store.compose("reply", "alice");
  store.updateDraft("t1", { text: "For Alice" + draft().text });
  store.compose("reply", "bob");
  expect(draft()).toMatchObject({ to: "bob@x.example", replyTo: "bob" });
  store.updateDraft("t1", { text: "For Bob" + draft().text });
  store.compose("reply", "alice");
  expect(draft()).toMatchObject({ to: "alice@x.example", replyTo: "alice", text: expect.stringMatching(/^For Alice/) });
  // „Continue reply“ macht mit dem offenen Text weiter.
  store.closeComposer();
  store.compose("reply");
  expect(draft().text).toMatch(/^For Alice/);
  // Verschoben: neue Kennung, dieselbe Nachricht.
  servers[A]!.messages = [msg("alice2", "alice", 1000), msg("bob", "bob", 2000)];
  await store.open("t1");
  store.compose("reply", "alice2");
  expect(draft().text).toMatch(/^For Alice/);
  const before = store.getState().drafts;
  store.compose("reply", "gone");
  expect(store.getState().drafts).toBe(before);
  expect(store.getState().toast?.kind).toBe("error");
});

it("eine unberührte Antwort von vorhin zeigt nicht mehr auf die damals letzte Nachricht", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  expect(draft().replyTo).toBe("bob");
  store.close();
  servers[A]!.messages.push(msg("carl", "carl", 3000));
  await store.open("t1");
  expect(store.getState().composing).toBeUndefined();
  store.compose("reply");
  expect(draft()).toMatchObject({ replyTo: "carl", to: "carl@x.example" });
});

it("wechselt den Absender nie von selbst: ohne sein Konto bleibt der Entwurf stehen, bis jemand wählt (5, 6)", async () => {
  servers[A]!.accounts = [box("home")];
  rows.set(JSON.stringify([A, NEW_DRAFT]), { draft: written(), open: true });
  await start();
  expect(draft(NEW_DRAFT).accountId).toBe("work");
  expect(await store.send(NEW_DRAFT, inputOf(draft(NEW_DRAFT)))).toBe(false);
  expect(store.getState().sendError).toContain("no longer connected");
  store.updateDraft(NEW_DRAFT, { accountId: "home" });
  expect(await store.send(NEW_DRAFT, inputOf(draft(NEW_DRAFT)))).toBe(true);
  await store.open("t1");
  store.compose("reply");
  expect(draft().accountId).toBe("work");
  expect(await store.send("t1", inputOf(draft()))).toBe(false);
  expect(out(A).map((c) => (c.body as MailSendInput).accountId)).toEqual(["home"]);
});

it("zwei Konten am selben Server sehen die Entwürfe des anderen nicht; ein neues Token ändert nichts (7)", async () => {
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { text: "From the owner" });
  servers[A]!.me = { role: "admin", login: "Admin@me.example" };
  await connect(A, "admin-token");
  await store.init(); await settled();
  expect(store.getState().accounts).toHaveLength(2);
  expect(store.getState().drafts).toEqual({});
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { text: "From the admin" });
  servers[A]!.me = { role: "owner", login: "o@me.example" };
  await connect(A, "owner-token-2");
  await store.init(); await settled();
  expect(Object.values(store.getState().drafts).map((d) => d.text)).toEqual(["From the owner"]);
});

it("Entwürfe eines Admins von vor der Trennung ziehen einmal mit um", async () => {
  rows.set(JSON.stringify([A, NEW_DRAFT]), { draft: written(), open: false });
  servers[A]!.me = { role: "admin", login: "admin@me.example" };
  await start();
  expect(draft(NEW_DRAFT).text).toBe("Kept text");
  expect([...rows.keys()].map((k) => (JSON.parse(k) as string[])[0])).toEqual([A + "\nadmin@me.example"]);
});

it("der Besitzer behält seine Entwürfe auch, wenn der Vermerk dazu nicht zu speichern ist", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Quota"); }, removeItem: () => undefined });
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { text: "Still kept" });
  await store.flushDrafts();
  expect([...rows.values()].map((r) => r.draft.text)).toEqual(["Still kept"]);
});

it("Serverwechsel während des Sendens: weg ist auch der Text, der nicht auf das Gerät kam, und ein anderer bleibt", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  store.updateDraft("t1", { text: "Other text" + draft().text });
  store.closeComposer();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example", text: "Draft at A" });
  await store.flushDrafts();
  const put = drafts.put;
  drafts.put = async () => { throw new Error("Quota"); };
  store.updateDraft(NEW_DRAFT, { text: "Draft at A, finished" });
  const release = hold(A, "/mail/v1/send");
  const going = store.send(NEW_DRAFT, inputOf(draft(NEW_DRAFT)));
  await connect(B);
  await store.init(); await settled();
  drafts.put = put;
  await release();
  expect(await going).toBe(true);
  await settled();
  await connect(A);
  await store.init(); await settled();
  expect(Object.keys(store.getState().drafts)).toEqual(["t1"]);
  expect(draft().text).toMatch(/^Other text/);
});

it("Antwort und Weiterleitung derselben Unterhaltung bleiben beide, auch nach einem Neustart (8)", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  const files = [new File(["x"], "a.txt")];
  store.updateDraft("t1", { text: "Typed" + draft().text, files });
  store.compose("forward");
  expect(draft()).toMatchObject({ mode: "forward", to: "" });
  store.updateDraft("t1", { to: "kim@x.example" });
  store.closeComposer();
  await store.flushDrafts();
  store.dispose();
  store = new MailStore({ drafts });
  await store.init();
  await store.open("t1");
  expect([store.unfinished("t1", "reply"), store.unfinished("t1", "forward"), store.unfinished("t1", "replyAll")]).toEqual([true, true, false]);
  store.compose("reply");
  expect(draft()).toMatchObject({ mode: "reply", text: expect.stringMatching(/^Typed/) });
  expect(draft().files).toHaveLength(1);
  // Gesendet ist nur die Antwort; die Weiterleitung wartet weiter.
  expect(await store.send("t1", { ...inputOf(draft()) })).toBe(true);
  expect(Object.values(store.getState().drafts).map((d) => d.mode)).toEqual(["forward"]);
  store.compose("forward");
  expect(draft().to).toBe("kim@x.example");
});

it("ein Schreibfeld, das während des Ladens aufgeht, überschreibt den behaltenen Text nicht (9)", async () => {
  for (const typed of ["", "Typed early"]) {
    rows.clear();
    rows.set(JSON.stringify([A, NEW_DRAFT]), { draft: written(), open: false });
    let loaded = () => {};
    const waiting = new Promise<void>((r) => { loaded = r; }), load = drafts.load;
    syncConfig._use(new SecretStore(memoryKV()));
    await connect(A);
    store = new MailStore({ drafts: { ...drafts, load: async (scope) => { await waiting; return load(scope); } } });
    const ready = store.init();
    await settled();
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { text: typed });
    loaded();
    await ready;
    await store.flushDrafts();
    expect([...rows.values()].map((r) => r.draft.text).sort()).toEqual(["Kept text", ...(typed ? [typed] : [])]);
    expect(draft(NEW_DRAFT).text).toBe(typed || "Kept text");
    if (typed) {
      store.closeComposer(true);
      store.compose("new");
      expect(draft(NEW_DRAFT).text).toBe("Kept text");
    }
    store.dispose();
  }
});

it("nur Empfänger, Betreff, Absender oder ein Bild geändert: das ist kein leerer Entwurf (10)", async () => {
  await start();
  await store.open("t1");
  for (const patch of [{ cc: "kim@x.example" }, { subject: "Re: Other" }, { accountId: "home" }, { html: '<p><img src="data:image/png;base64,AA"></p>' }, { to: "bob@x.example, kim" }]) {
    store.compose("reply");
    store.updateDraft("t1", patch);
    store.closeComposer();
    expect(draftHasText(draft())).toBe(true);
    store.compose("reply");
    expect(draft()).toMatchObject(patch);
    store.closeComposer(true);
  }
  store.compose("reply");
  store.updateDraft("t1", { to: "Bob <bob@x.example>", html: "<p><br></p>" });
  expect(draftHasText(draft())).toBe(false);
});

it.each([["send", "/mail/v1/send"], ["saveDraft", "/mail/v1/drafts"]] as const)("Serverwechsel während %s: am neuen Server verschwindet nichts, am alten bleibt nichts liegen (11, 12)", async (what, path) => {
  await start();
  rows.set(JSON.stringify([B, NEW_DRAFT]), { draft: written({ text: "Draft at B", savedAs: "saved" }), open: true });
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example", text: "Draft at A", savedAs: "saved" });
  await store.flushDrafts();
  const release = hold(A, path);
  const going = store[what](NEW_DRAFT, inputOf(draft(NEW_DRAFT)));
  await connect(B);
  await store.init(); await settled();
  expect(draft(NEW_DRAFT).text).toBe("Draft at B");
  await release();
  expect(await going).toBe(true);
  await settled();
  expect(draft(NEW_DRAFT).text).toBe("Draft at B");
  expect(store.getState().composing).toBe(NEW_DRAFT);
  expect(servers[B]!.calls).toEqual([]);
  // Der alte Stand im Postfach geht dort weg, wo er liegt, und der gesendete Text steht beim Zurückwechseln nicht noch einmal da.
  expect(servers[A]!.calls.filter((c) => c.path === "/mail/v1/messages/move")).toEqual([{ path: "/mail/v1/messages/move", body: { ids: ["saved"], to: "trash" } }]);
  await connect(A);
  await store.init(); await settled();
  expect(store.getState().drafts).toEqual({});
});

it("scheitert das Senden am alten Server, bleibt der Entwurf dort, und am neuen steht kein fremder Fehler", async () => {
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example", text: "Draft at A" });
  const release = hold(A, "/mail/v1/send"), real = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { const r = await real(url, init); return url.includes("/mail/v1/send?") ? new Response("{}", { status: 502 }) : r; });
  const going = store.send(NEW_DRAFT, inputOf(draft(NEW_DRAFT)));
  await connect(B);
  await store.init(); await settled();
  await release();
  expect(await going).toBe(false);
  expect(store.getState()).toMatchObject({ sending: false, drafts: {} });
  expect(store.getState().sendError).toBeUndefined();
  await connect(A);
  await store.init(); await settled();
  expect(draft(NEW_DRAFT).text).toBe("Draft at A");
});

it("während des Sendens weicht der Entwurf keinem anderen und wird nicht verworfen (13)", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  store.updateDraft("t1", { text: "Going out" + draft().text });
  const release = hold(A, "/mail/v1/send");
  const going = store.send("t1", inputOf(draft()));
  store.compose("forward");
  store.closeComposer(true);
  expect(draft().mode).toBe("reply");
  await release();
  expect(await going).toBe(true);
  expect(store.getState().drafts).toEqual({});
});

it("dieselbe Verbindung neu aufgebaut, während geplant wird: das Formular bleibt nicht hängen", async () => {
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "anna@x.example", subject: "Hi", text: "Hello" });
  const release = hold(A, "/mail/v1/delivery");
  const going = store.schedule(NEW_DRAFT, inputOf(draft(NEW_DRAFT)), { delay: 10, zone: "UTC" });
  await store.init(true);
  await release();
  expect(await going).toBe(true);
  expect(store.getState()).toMatchObject({ sending: false, drafts: {} });
});

it("ein anderes Fenster hat an derselben Stelle weitergeschrieben: nach einem Serverwechsel bleibt sein Text (Zweitmeinung 18, 19)", async () => {
  // Der gespeicherte Stand gilt, nicht was dieses Fenster früher einmal schrieb; und jede Änderung am Entwurf zählt.
  const changed: Partial<MailDraft>[] = [{ text: "Newer text" }, { signature: false }, { delivery: { mode: "later", day: "2027-01-01", time: "09:00" } }, { included: ["f1"] }, { files: [new File(["y"], "a.txt", { lastModified: 2 })] }];
  for (const patch of changed) {
    rows.clear();
    await start();
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "anna@x.example", text: "Draft at A", files: [new File(["x"], "a.txt", { lastModified: 1 })] });
    await store.flushDrafts();
    const release = hold(A, "/mail/v1/outbox/send");
    const going = store.send(NEW_DRAFT, inputOf(draft(NEW_DRAFT)));
    await settled(); // Der Anhang ist gelesen, die Mail unterwegs.
    await connect(B);
    await store.init(); await settled();
    const id = JSON.stringify([A, NEW_DRAFT]), row = rows.get(id)!;
    rows.set(id, { ...row, draft: { ...row.draft, ...patch } });
    await release();
    expect(await going).toBe(true);
    await settled();
    expect(rows.get(id)?.draft, JSON.stringify(patch)).toMatchObject(patch);
    store.dispose();
  }
});

it("zwei Nachrichten mit derselben Uhrzeit: der Entwurf für die verschwundene gehört nicht zur anderen (Zweitmeinung 20)", async () => {
  servers[A]!.messages = [msg("alice", "alice", 1000), msg("bob", "bob", 1000)];
  await start();
  await store.open("t1");
  store.compose("reply", "alice");
  store.updateDraft("t1", { text: "For Alice" + draft().text });
  store.closeComposer();
  servers[A]!.messages = [msg("bob", "bob", 1000)];
  await store.open("t1");
  store.compose("reply", "bob");
  expect(draft()).toMatchObject({ to: "bob@x.example", replyTo: "bob" });
  expect(draft().text).not.toMatch(/^For Alice/);
  expect(Object.values(store.getState().drafts).some((d) => d.text.startsWith("For Alice"))).toBe(true);
});

it("weicht ein Entwurf einem anderen, kommen beide zusammen auf das Gerät oder keiner (Zweitmeinung 22)", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  store.updateDraft("t1", { text: "Typed" + draft().text });
  await store.flushDrafts();
  // Kein Platz für den zur Seite gelegten: dann bleibt der alte Platz, wie er war.
  const put = drafts.put, full = (key: string) => { if (key.includes("\n")) throw new Error("Quota"); };
  drafts.put = async (scope, key, kept, files) => { full(key); await put(scope, key, kept, files); };
  drafts.putAll = async (scope, changes) => { for (const c of changes) full(c.key); for (const c of changes) await put(scope, c.key, c.kept, c.files); };
  store.compose("forward");
  await store.flushDrafts();
  expect([...rows.values()].map((r) => r.draft.text)).toEqual([expect.stringMatching(/^Typed/)]);
  drafts.put = put;
  drafts.putAll = async (scope, changes) => { for (const c of changes) await put(scope, c.key, c.kept, c.files); };
  await store.flushDrafts();
  store.dispose();
  store = new MailStore({ drafts });
  await store.init();
  expect(store.unfinished("t1", "reply")).toBe(true);
});

it("behält den letzten Buchstaben, wenn die App in den Hintergrund geht, ohne auf die Tipp-Pause zu warten", async () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { text: "Hal" });
  await store.flushDrafts();
  store.updateDraft(NEW_DRAFT, { text: "Hallo" });
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(rows.get(JSON.stringify([A, NEW_DRAFT]))?.draft.text).toBe("Hallo");
});

it("nimmt das Gerät einen Entwurf nicht an, weiß es das Ende des Fensters; ein verworfener Text zählt nicht", async () => {
  const put = drafts.put.bind(drafts);
  let full = false;
  drafts = { ...drafts, put: async (...args) => { if (full) throw new DOMException("full", "QuotaExceededError"); return put(...args); } };
  await start();
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { text: "Half a mail" });
  await flushUnwritten();
  expect(anyDirtyDraft()).toBe(false);
  full = true;
  store.updateDraft(NEW_DRAFT, { text: "Half a mail, and more" });
  await flushUnwritten();
  expect(anyDirtyDraft()).toBe(true);
  full = false;
  await flushUnwritten();
  expect(anyDirtyDraft()).toBe(false);

  full = true;
  store.updateDraft(NEW_DRAFT, { text: "Never mind" });
  await flushUnwritten();
  expect(anyDirtyDraft()).toBe(true);
  store.closeComposer(true);
  await flushUnwritten();
  expect(anyDirtyDraft()).toBe(false);
});

it("gibt einer neuen Mail mit, was ein Mail-Link vorgibt", async () => {
  await start();
  await store.writeTo([], { subject: "Test", cc: "b@x.example", text: "Hi" });
  expect(store.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "", subject: "Test", cc: "b@x.example", showCc: true, text: "Hi" });
});
