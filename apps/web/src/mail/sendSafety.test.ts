// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Senden, Zustellung und Konten: was hinausgeht, geht einmal hinaus und mit allem, was angekreuzt ist; Entwürfe und
// Hinweise bleiben, bis sie erledigt sind; und was an einem Server begann, ändert nichts an einem anderen. Gegen eine
// Attrappe der HTTP-Schnittstelle, damit der Wechsel des Servers echt ist.
import { parseAddressList, type DeliveryEntry, type MailAccount, type MailAttachment, type MailMessage, type MailSendInput } from "@based/brain/mail";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { undoNext } from "../shell/pageUndo.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { syncConfig } from "../shell/storage.js";
import type { DraftKeeper, KeptDraft } from "./draftKeeper.js";
import { MailStore, NEW_DRAFT, type MailDraft } from "./store.js";

const local = vi.hoisted(() => ({ status: "unavailable", url: "https://local.test", listeners: new Set<() => void>() }));
vi.mock("../desktop/localServer.js", async (load) => ({ ...await load<typeof import("../desktop/localServer.js")>(), localServer: () => ({
  getState: () => ({ status: local.status }), subscribe: (fn: () => void) => { local.listeners.add(fn); return () => local.listeners.delete(fn); },
  syncConfig: async () => (local.status === "running" ? { url: local.url, token: "l" } : undefined),
}) }));

const A = "https://a.test", B = "https://b.test";
const box = (id: string, attention = 0): MailAccount => ({ id, name: id, email: `${id}@me.example`, user: id, imap: { host: "i", port: 993, secure: true }, smtp: { host: "s", port: 465, secure: true }, state: "connected", unread: 0, delivery: { pending: 0, attention } });
const msg = (id: string, from: string, date: number, patch: Partial<MailMessage> = {}): MailMessage => ({
  id, accountId: "work", folder: "INBOX", threadId: "t1", from: { address: `${from}@x.example` }, to: [{ address: "work@me.example" }], cc: [], bcc: [], replyTo: [],
  subject: "Plan", snippet: "", date, unread: false, flagged: false, answered: false, hasAttachments: false, text: "Hello", remoteImages: false, attachments: [], ...patch,
});
const pdf = (id: string): MailAttachment => ({ id, filename: `${id}.pdf`, contentType: "application/pdf", size: 1, inline: false });
const entry = (patch: Partial<DeliveryEntry> = {}): DeliveryEntry => ({ id: "d1", accountId: "work", zone: "UTC", at: Date.now() + 10_000, recipients: 1, first: "anna@x.example", subject: "Hi", files: 0, state: "queued", ...patch });

type Answer = (body: unknown) => unknown;
interface FakeServer { accounts: MailAccount[]; messages: MailMessage[]; calls: { at: string; body: unknown }[]; ops: (string | null)[]; answers: Record<string, Answer> }
class Refused { constructor(readonly status: number, readonly error: string) {} }
let servers: Record<string, FakeServer>;
let rows: Map<string, KeptDraft>;
let drafts: DraftKeeper;
let store: MailStore;

beforeEach(() => {
  const kv = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => { kv.set(k, v); }, removeItem: (k: string) => { kv.delete(k); } });
  local.status = "unavailable";
  local.listeners.clear();
  servers = Object.fromEntries([A, B, local.url].map((url) => [url, { accounts: [box("work"), box("home")], messages: [msg("alice", "alice", 1000), msg("bob", "bob", 2000)], calls: [], ops: [], answers: {} }]));
  rows = new Map();
  const at = (scope: string, key: string) => JSON.stringify([scope, key]);
  drafts = {
    load: async (scope) => Object.fromEntries([...rows].map(([k, v]) => [JSON.parse(k) as [string, string], structuredClone(v)] as const).filter(([k]) => k[0] === scope).map(([k, v]) => [k[1], v])),
    put: async (scope, key, kept) => { if (kept) rows.set(at(scope, key), structuredClone(kept)); else rows.delete(at(scope, key)); },
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), s = servers[u.origin]!, path = u.pathname.replace("/mail/v1/", ""), at = `${init.method ?? "GET"} ${path}`;
    const body = typeof init.body === "string" ? JSON.parse(init.body) as unknown : undefined;
    if (init.method && init.method !== "GET") { s.calls.push({ at, body }); if (at === "POST send") s.ops.push(u.searchParams.get("op")); }
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
    if (path.includes("/attachments/")) return new Response("x");
    const last = s.messages.at(-1)!;
    const summary = { id: "t1", accountId: last.accountId, subject: "Plan", participants: [], snippet: "", date: last.date, count: s.messages.length, unread: false, flagged: false, hasAttachments: false, messageIds: s.messages.map((m) => m.id) };
    const own = s.answers[at];
    if (own) { const v = await own(body); return v instanceof Refused ? json({ error: v.error }, v.status) : json(v); }
    return json(path === "accounts" ? { accounts: s.accounts } : path === "folders" ? { folders: [{ accountId: "work", path: "Drafts", name: "Drafts", role: "drafts", unread: 0, total: 1 }] }
      : path === "threads" ? { threads: s.accounts.some((a) => a.id === last.accountId) ? [summary] : [], more: false } : path === "threads/t1" ? { thread: { ...summary, messages: s.messages } }
      : at === "POST delivery" ? entry({ id: (body as { id: string }).id }) : path === "delivery" ? { entries: [] } : path === "senders" ? { senders: [] } : path === "searches" ? { searches: [] } : {});
  });
});
afterEach(() => { store?.dispose(); syncConfig.set(undefined); vi.unstubAllGlobals(); });

const settled = () => new Promise((r) => setTimeout(r, 20));
const connect = async (url: string) => { await syncConfig.save({ url, token: "t" }); };
const move = async (url: string) => { await connect(url); await store.init(); await settled(); };
async function start(url: string | null = A, sleep?: () => Promise<void>) {
  syncConfig._use(new SecretStore(memoryKV()));
  if (url) await connect(url);
  store = new MailStore({ drafts, ...(sleep ? { sleep } : {}) });
  await store.init();
  await settled();
}
/** Hält die Antwort auf diesen Aufruf zurück, bis der Test sie freigibt. */
function hold(url: string, at: string, answer: Answer = () => ({})) {
  let release = () => {};
  const wait = new Promise<void>((r) => { release = r; });
  servers[url]!.answers[at] = async (body) => { await wait; return answer(body); };
  return async () => { release(); await settled(); };
}
const draft = (key = NEW_DRAFT) => store.getState().drafts[key]!;
const inputOf = (d: MailDraft): MailSendInput => ({ accountId: d.accountId, to: parseAddressList(d.to), cc: parseAddressList(d.cc), bcc: parseAddressList(d.bcc), subject: d.subject, text: d.text, replyTo: d.replyTo });
const sent = (url: string, at: string) => servers[url]!.calls.filter((c) => c.at === at).map((c) => c.body);
const write = (patch: Partial<MailDraft> = {}) => { store.compose("new"); store.updateDraft(NEW_DRAFT, { to: "anna@x.example", subject: "Hi", text: "Hello", ...patch }); };
const timing = { delay: 10, zone: "UTC" } as const;
const plan = (key = NEW_DRAFT) => store.schedule(key, inputOf(draft(key)), timing);

it("a saved draft continues the message it answers, and never one of another open conversation (25, 26)", async () => {
  await start();
  const saved = msg("saved", "work", 3000, { from: { address: "work@me.example" }, folder: "Drafts", to: [{ address: "alice@x.example" }] });
  servers[A]!.messages.push(saved);
  await store.open("t1");
  store.reviewCopy(saved);
  expect(draft()).toMatchObject({ savedAs: "saved", replyTo: "alice" });
  store.closeComposer(true);
  store.reviewCopy({ ...saved, id: "elsewhere", threadId: "t2" });
  expect(draft().savedAs).toBe("elsewhere");
  expect(draft().replyTo).toBeUndefined();
});

it("a chosen original attachment that is not there stops the message (28)", async () => {
  await start();
  servers[A]!.messages[1] = msg("bob", "bob", 2000, { hasAttachments: true, attachments: [pdf("one"), pdf("two")] });
  await store.open("t1");
  store.compose("forward");
  store.updateDraft("t1", { to: "kim@x.example", included: ["one", "gone"] });
  expect(await store.send("t1", inputOf(draft("t1")))).toBe(false);
  expect(store.getState().sendError).toMatch(/attachment is missing/);
  store.updateDraft("t1", { included: ["one", "two"] });
  expect(await store.send("t1", inputOf(draft("t1")))).toBe(true);
  expect(servers[A]!.calls.filter((c) => /send$/.test(c.at)).map((c) => (c.body as MailSendInput).attachments?.map((f) => f.filename))).toEqual([["one.pdf", "two.pdf"]]);
});

it("an uncertain delivery keeps the draft and says so (31)", async () => {
  await start();
  servers[A]!.answers["POST delivery"] = () => entry({ state: "uncertain", reason: "Check Sent first." });
  write();
  const before = draft();
  expect(await plan()).toBe(false);
  expect(draft()).toBe(before);
  expect(store.getState()).toMatchObject({ sending: false, composing: NEW_DRAFT, sendError: "Check Sent first." });
  // Unverändert noch einmal: derselbe Auftrag, kein zweiter.
  await plan();
  const ids = sent(A, "POST delivery").map((b) => (b as { id: string }).id);
  expect(ids[1]).toBe(ids[0]);
});

it("a delivery without an answer keeps its operation when the draft comes back from the device (33)", async () => {
  await start();
  servers[A]!.answers["POST delivery"] = () => new Refused(502, "No answer.");
  write();
  expect(await plan()).toBe(false);
  await move(B);
  await move(A);
  delete servers[A]!.answers["POST delivery"];
  expect(await plan()).toBe(true);
  write({ text: "Another" });
  expect(await plan()).toBe(true);
  const ids = sent(A, "POST delivery").map((b) => (b as { id: string }).id);
  expect(ids).toHaveLength(3);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

/** Neu geladen: nur was auf dem Gerät steht, ist noch da. */
async function reload() { store.dispose(); store = new MailStore({ drafts }); await store.init(); await settled(); }
const orders = () => sent(A, "POST delivery").map((b) => (b as { id: string }).id);
const keptOrder = () => [...rows.values()].map((r) => r.order?.id);

it("an order is on the device before it goes out, and the same draft does not go out twice after a reload", async () => {
  await start();
  let before: (string | undefined)[] = [];
  servers[A]!.answers["POST delivery"] = () => { before = keptOrder(); return new Refused(502, "No answer."); };
  // Anhänge liegen getrennt und kommen beim Laden als letzte Angabe dazu; verglichen wird der Inhalt, nicht die Reihenfolge.
  const file = new File(["x"], "a.txt", { lastModified: 1 }), load = drafts.load;
  drafts.put = async (scope, key, kept) => { const id = JSON.stringify([scope, key]); if (!kept) { rows.delete(id); return; } const { files: _, ...rest } = kept.draft; rows.set(id, { ...structuredClone({ ...kept, draft: rest }) }); };
  drafts.load = async (scope) => Object.fromEntries(Object.entries(await load(scope)).map(([k, v]) => [k, { ...v, draft: { ...v.draft, files: [file] } }]));
  write({ files: [file] });
  store.updateDraft(NEW_DRAFT, { signature: false });
  expect(await plan()).toBe(false);
  expect(before).toEqual(orders());
  await reload();
  delete servers[A]!.answers["POST delivery"];
  expect(await plan()).toBe(true);
  expect(orders()).toHaveLength(2);
  expect(orders()[1]).toBe(orders()[0]);
  await settled();
  expect(rows.size).toBe(0);
});

it("after a reload a changed draft is a new order, and a finished one leaves nothing behind", async () => {
  await start();
  servers[A]!.answers["POST delivery"] = () => new Refused(502, "No answer.");
  write();
  await plan();
  await reload();
  store.updateDraft(NEW_DRAFT, { text: "Edited" });
  servers[A]!.answers["POST delivery"] = (b) => entry({ id: (b as { id: string }).id, state: "failed", reason: "Refused." });
  expect(await plan()).toBe(false);
  await settled();
  expect(orders()[1]).not.toBe(orders()[0]);
  // Sicher nicht gesendet: der Entwurf bleibt, der Auftrag nicht; der nächste Versuch ist ein neuer.
  expect(keptOrder()).toEqual([undefined]);
  await reload();
  await plan();
  expect(orders()[2]).not.toBe(orders()[1]);
});

it("an order that ended while another server was shown is not taken up again", async () => {
  await start();
  const release = hold(A, "POST delivery", (b) => entry({ id: (b as { id: string }).id, state: "cancelled" }));
  write();
  const going = plan();
  await settled();
  await move(B);
  await release();
  expect(await going).toBe(false);
  await move(A);
  delete servers[A]!.answers["POST delivery"];
  expect(await plan()).toBe(true);
  expect(orders()[1]).not.toBe(orders()[0]);
});

it("a device that keeps nothing or hangs does not hold up sending", async () => {
  await start();
  write();
  drafts.put = async () => { throw new Error("Quota"); };
  expect(await plan()).toBe(true);
  write();
  drafts.put = () => new Promise(() => undefined);
  expect(await plan()).toBe(true);
});

it("Retry pressed twice sends again once (34)", async () => {
  await start();
  const release = hold(A, "POST delivery/d1/retry", () => entry());
  const both = [store.retryDelivery("d1"), store.retryDelivery("d1")];
  await release();
  await Promise.all(both);
  expect(sent(A, "POST delivery/d1/retry")).toHaveLength(1);
  expect(store.getState().toast?.text).toBe("Sending again");
});

it("Redirect needs a recipient, goes out once at a time and names the address (35, 36)", async () => {
  await start();
  const kim = [{ name: "Kim Lee", address: "kim@x.example" }];
  const redirects = () => sent(A, "POST messages/bob/redirect");
  expect(await store.redirect("bob", [])).toBe(false);
  expect(redirects()).toEqual([]);
  const release = hold(A, "POST messages/bob/redirect");
  const first = store.redirect("bob", kim);
  expect(await store.redirect("bob", kim)).toBe(false);
  await release();
  expect(await first).toBe(true);
  expect(redirects()).toHaveLength(1);
  expect(store.getState().toast?.text).toContain("kim@x.example");
  expect(await store.redirect("bob", kim)).toBe(true);
});

it("while one message goes out, another can be written, but not sent at the same time (37, 38)", async () => {
  await start();
  await store.open("t1");
  write();
  const release = hold(A, "POST send");
  const going = store.send(NEW_DRAFT, inputOf(draft()));
  store.updateDraft(NEW_DRAFT, { text: "Too late" });
  store.closeComposer(true);
  expect(draft().text).toBe("Hello");
  store.compose("reply");
  store.updateDraft("t1", { text: "Typed" });
  expect(draft("t1").text).toBe("Typed");
  expect(await store.send("t1", inputOf(draft("t1")))).toBe(false);
  expect(store.getState().sendError).toMatch(/still being sent/);
  await release();
  expect(await going).toBe(true);
  expect(Object.keys(store.getState().drafts)).toEqual(["t1"]);
  expect(store.getState()).toMatchObject({ composing: "t1", sending: false });
  expect(await store.send("t1", inputOf(draft("t1")))).toBe(true);
});

it("the notice that another message is still being sent goes once that one is done", async () => {
  for (const refused of [false, true]) {
    await start();
    await store.open("t1");
    write();
    const release = hold(A, "POST send", () => (refused ? new Refused(500, "Offline.") : {})), going = store.send(NEW_DRAFT, inputOf(draft()));
    store.compose("reply");
    store.updateDraft("t1", { text: "Typed" });
    await store.send("t1", inputOf(draft("t1")));
    expect(store.getState().sendError).toMatch(/still being sent/);
    await release();
    expect(await going).toBe(!refused);
    expect(store.getState()).toMatchObject({ composing: "t1", sending: false, sendError: undefined });
    store.dispose();
  }
});

it("Undo of a discarded draft keeps it although another message was started (40)", async () => {
  await start();
  write({ text: "First" });
  store.closeComposer(true);
  write({ text: "Second" });
  await undoNext(async (step) => { await (step.undo as () => Promise<unknown>)(); return true; });
  expect(draft().text).toBe("Second");
  expect(await store.send(NEW_DRAFT, inputOf(draft()))).toBe(true);
  store.compose("new");
  expect(draft().text).toBe("First");
});

it("connecting again while the kept drafts load still brings them back (41)", async () => {
  rows.set(JSON.stringify([A, NEW_DRAFT]), { draft: { uid: "u", mode: "new", accountId: "work", to: "", cc: "", bcc: "", showCc: false, subject: "", text: "Kept", initial: "" }, open: false });
  let loaded = () => {};
  const waiting = new Promise<void>((r) => { loaded = r; }), load = drafts.load;
  drafts.load = async (scope) => { await waiting; return load(scope); };
  syncConfig._use(new SecretStore(memoryKV()));
  await connect(A);
  store = new MailStore({ drafts });
  void store.init();
  await settled();
  const again = store.init(true);
  loaded();
  await again;
  expect(draft().text).toBe("Kept");
});

it("drafts that could not be read are never overwritten, and are read later (42)", async () => {
  const key = JSON.stringify([A, NEW_DRAFT]), load = drafts.load;
  rows.set(key, { draft: { uid: "u", mode: "new", accountId: "work", to: "", cc: "", bcc: "", showCc: false, subject: "", text: "Kept", initial: "" }, open: false });
  drafts.load = async () => { throw new Error("Not readable"); };
  await start();
  write({ text: "Typed" });
  await store.flushDrafts();
  expect(rows.get(key)?.draft.text).toBe("Kept");
  drafts.load = load;
  await store.refresh();
  await settled();
  expect(Object.values(store.getState().drafts).map((d) => d.text).sort()).toEqual(["Kept", "Typed"]);
});

it("a message that was not sent is shown right after the start (43)", async () => {
  servers[A]!.accounts = [box("work", 1)];
  servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ state: "failed" })] });
  await start();
  expect(store.getState().deliveryIssues).toHaveLength(1);
});

it("a late answer does not bring back a delivery notice that is settled (44)", async () => {
  servers[A]!.accounts = [box("work", 1)];
  const release = hold(A, "GET delivery", () => ({ entries: [entry({ state: "failed" })] }));
  await start();
  void store.refresh();
  await settled();
  servers[A]!.accounts = [box("work")];
  await store.refresh();
  await release();
  expect(store.getState().deliveryIssues).toBeUndefined();
});

it("a late answer about the accounts does not replace a newer one (44)", async () => {
  await start();
  servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ state: "failed" })] });
  const late = hold(A, "GET accounts", () => ({ accounts: [box("work", 1)] })), older = store.refresh();
  servers[A]!.answers["GET accounts"] = () => ({ accounts: [box("work")] });
  await store.refresh();
  await late();
  await older;
  await settled();
  expect(store.getState().accounts[0]?.delivery?.attention).toBe(0);
  expect(store.getState().deliveryIssues).toBeUndefined();
});

it("Edit says when the earlier message could not be dismissed (45)", async () => {
  await start();
  servers[A]!.answers["GET delivery/d1/copy"] = () => ({ accountId: "work", to: [{ address: "anna@x.example" }], subject: "Hi", text: "Again" });
  servers[A]!.answers["POST delivery/d1/dismiss"] = () => new Refused(409, "This message is not waiting for you.");
  await store.editDelivery("d1");
  expect(draft().text).toBe("Again");
  expect(store.getState().toast).toMatchObject({ kind: "error", text: expect.stringMatching(/not be dismissed.*Check Scheduled/) });
});

it("removing an account closes its conversation under All inboxes and keeps the started text (65)", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  store.updateDraft("t1", { text: "Typed" });
  servers[A]!.accounts = [box("home")];
  await store.removeAccount("work");
  expect(store.getState()).toMatchObject({ openId: undefined, open: undefined, composing: undefined, threads: [] });
  expect(draft("t1").text).toBe("Typed");
  expect(await store.send("t1", inputOf(draft("t1")))).toBe(false);
  expect(sent(A, "POST send")).toEqual([]);
});

it.each(["add", "update", "remove"] as const)("%s an account: the answer of the previous server changes nothing at the new one (66)", async (what) => {
  await start();
  const release = hold(A, { add: "POST accounts", update: "PATCH accounts/work", remove: "DELETE accounts/work" }[what], () => ({ account: { ...box("work"), name: "From A" } }));
  const going = what === "add" ? store.addAccount({} as never) : what === "update" ? store.updateAccount("work", {}) : store.removeAccount("work");
  await move(B);
  const seen = new Set<string>();
  store.subscribe(() => { seen.add(store.getState().accounts.map((a) => a.name).join()); });
  await release();
  await going;
  store.notify("Checked");
  // Auch nicht für einen Augenblick, bis das nächste Auffrischen es richtet.
  expect([...seen]).toEqual(["work,home"]);
});

it("a setting for several accounts stops when the server changes (67)", async () => {
  await start();
  const release = hold(A, "PATCH accounts/work", () => ({ account: box("work") }));
  const going = store.suggestFollowUps(["work", "home"], false);
  await move(B);
  await release();
  await going;
  expect(servers[A]!.calls.map((c) => c.at)).toEqual(["PATCH accounts/work"]);
  expect(servers[B]!.calls).toEqual([]);
  expect(store.getState().toast).toBeUndefined();
});

it("disconnecting from the server leaves none of its mail, drafts or access behind (68)", async () => {
  await start();
  await store.open("t1");
  write();
  await syncConfig.save(undefined);
  await settled();
  expect(store.getState()).toMatchObject({ availability: "no-server", accounts: [], folders: [], threads: [], open: undefined, drafts: {}, composing: undefined });
  expect([store.serverURL(), store.tools(), await store.mailApi()]).toEqual([undefined, undefined, undefined]);
});

it("address suggestions of the previous server are not offered at the new one (69)", async () => {
  await start();
  const release = hold(A, "GET correspondents", () => ({ people: [{ address: "kim@x.example" }] }));
  const asked = store.correspondents("kim");
  await move(B);
  await release();
  expect(await asked).toEqual([]);
});

it("an assignment names the chosen conversation (71)", async () => {
  await start();
  const input = { to: { kind: "agent", id: "x" }, text: "Do it", accountID: "home", threadID: "t9" } as unknown as Parameters<MailStore["assignThread"]>[2];
  await store.assignThread("work", "t1", input);
  expect(sent(A, "POST delegate")).toEqual([{ accountID: "work", threadID: "t1", to: { kind: "agent", id: "x" }, text: "Do it" }]);
});

it("a change of the formatting replaces the restored version (96)", async () => {
  await start();
  servers[A]!.answers["GET delivery/d1/copy"] = () => ({ accountId: "work", to: [{ address: "anna@x.example" }], subject: "Hi", text: "Again", html: "<b>Again</b>" });
  await store.restoreDelivery("d1");
  expect(draft().restoredHTML).toBe("<b>Again</b>");
  store.updateDraft(NEW_DRAFT, { html: "<i>Again</i>" });
  store.updateDraft(NEW_DRAFT, { html: undefined });
  expect(draft().restoredHTML).toBeUndefined();
});

it("a cancelled message holds its own attachments, not those of the draft in Trash (98)", async () => {
  await start();
  const saved = msg("saved", "work", 3000, { from: { address: "work@me.example" }, folder: "Drafts", to: [{ address: "alice@x.example" }], hasAttachments: true, attachments: [pdf("one")] });
  store.reviewCopy(saved);
  let payload: MailSendInput | undefined;
  servers[A]!.answers["POST delivery"] = (b) => { payload = (b as { input: MailSendInput }).input; return entry({ id: (b as { id: string }).id }); };
  expect(await plan()).toBe(true);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  servers[A]!.answers[`GET delivery/${id}/copy`] = () => payload;
  await store.undo();
  expect(store.getState().composing).toBe(NEW_DRAFT);
  expect(draft().files?.map((f) => f.name)).toEqual(["one.pdf"]);
  expect([draft().original, draft().included, draft().savedAs]).toEqual([undefined, undefined, undefined]);
});

it("a cancelled message keeps its attachments although the server does not hand out a copy", async () => {
  await start();
  store.reviewCopy(msg("saved", "work", 3000, { from: { address: "work@me.example" }, folder: "Drafts", to: [{ address: "alice@x.example" }], hasAttachments: true, attachments: [pdf("one")] }));
  expect(await plan()).toBe(true);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  servers[A]!.answers[`GET delivery/${id}/copy`] = () => new Refused(502, "No answer.");
  await store.undo();
  expect(await draft().files![0]!.text()).toBe("x");
  expect([draft().original, draft().included, draft().savedAs]).toEqual([undefined, undefined, undefined]);
});

it("a cancelled message stays a draft although another one is being written, also after a restart", async () => {
  await start();
  write({ text: "First" });
  expect(await plan()).toBe(true);
  write({ text: "Second" });
  await store.undo();
  expect(draft().text).toBe("Second");
  expect(store.getState().toast?.text).toBe("Sending cancelled. The draft opens again after the current message.");
  store.dispose();
  await start();
  expect(Object.values(store.getState().drafts).map((d) => d.text).sort()).toEqual(["First", "Second"]);
  store.compose("new");
  expect(await store.send(NEW_DRAFT, inputOf(draft()))).toBe(true);
  store.compose("new");
  expect(draft().text).toBe("First");
});

it("a cancelled reply waits in its conversation when something else is open", async () => {
  await start();
  await store.open("t1");
  store.compose("reply");
  store.updateDraft("t1", { text: "Yes" });
  expect(await plan("t1")).toBe(true);
  store.close();
  write();
  await store.undo();
  expect(store.getState().composing).toBe(NEW_DRAFT);
  expect(store.getState().toast?.text).toBe("Sending cancelled. The draft waits in its conversation.");
  store.closeComposer();
  await store.open("t1");
  expect(store.getState().composing).toBe("t1");
  expect(draft("t1")).toMatchObject({ mode: "reply", text: "Yes", replyTo: "bob" });
});

it("a late answer about an earlier version leaves the operation of the newer one alone", async () => {
  await start();
  const release = hold(A, "POST delivery", (b) => entry({ id: (b as { id: string }).id }));
  write();
  const first = plan();
  await move(B);
  await move(A);
  servers[A]!.answers["POST delivery"] = () => new Refused(502, "No answer.");
  store.updateDraft(NEW_DRAFT, { text: "Edited" });
  expect(await plan()).toBe(false);
  await release();
  await first;
  await plan();
  const ids = sent(A, "POST delivery").map((b) => (b as { id: string }).id);
  expect(ids).toHaveLength(3);
  expect(ids[2]).toBe(ids[1]);
});

it("Edit and Retry of the same message never run at the same time", async () => {
  await start();
  servers[A]!.answers["GET delivery/d1/copy"] = () => ({ accountId: "work", to: [{ address: "anna@x.example" }], subject: "Hi", text: "Again" });
  const dismissed = hold(A, "POST delivery/d1/dismiss"), editing = store.editDelivery("d1");
  await settled();
  await store.retryDelivery("d1");
  await dismissed();
  await editing;
  expect(sent(A, "POST delivery/d1/retry")).toEqual([]);
  expect(draft().text).toBe("Again");
  store.closeComposer(true);
  const retried = hold(A, "POST delivery/d1/retry"), retrying = store.retryDelivery("d1");
  await store.editDelivery("d1");
  expect(draft()).toBeUndefined();
  await retried();
  await retrying;
});

it("an answer from before an account was changed or removed does not bring back the old state", async () => {
  await start();
  const seen = new Set<string>();
  servers[A]!.answers["PATCH accounts/work"] = () => ({ account: { ...box("work"), name: "Office" } });
  const change = hold(A, "GET accounts", () => ({ accounts: [box("work"), box("home")] })), first = store.refresh();
  await store.updateAccount("work", { name: "Office" });
  store.subscribe(() => { seen.add(store.getState().accounts.map((a) => a.name).join()); });
  await change();
  await first;
  store.notify("Checked");
  expect([...seen]).toEqual(["Office,home"]);
  const removal = hold(A, "GET accounts", () => ({ accounts: [box("work"), box("home")] })), second = store.refresh();
  servers[A]!.accounts = [box("home")];
  delete servers[A]!.answers["GET accounts"];
  await store.removeAccount("work");
  seen.clear();
  await removal();
  await second;
  store.notify("Checked");
  expect([...seen]).toEqual(["home"]);
});

it("a conversation still loading from a link does not open once its account is removed", async () => {
  await start();
  const late = hold(A, "GET threads/t9", () => ({ thread: { id: "t9", accountId: "work", subject: "Late", participants: [], snippet: "", date: 1, count: 1, unread: false, flagged: false, hasAttachments: false, messageIds: ["m9"], messages: [msg("m9", "kim", 1, { threadId: "t9" })] } }));
  const opening = store.open("t9");
  await settled();
  servers[A]!.accounts = [box("home")];
  servers[A]!.answers["GET threads/t9"] = () => new Refused(404, "This conversation does not exist.");
  await store.removeAccount("work");
  await late();
  await opening;
  expect(store.getState().open).toBeUndefined();
});

it("a new server never inherits a loading list (101)", async () => {
  await start();
  const release = hold(A, "GET threads", () => ({ threads: [], more: false }));
  store.select({ view: "archive" });
  expect(store.getState().listLoading).toBe(true);
  servers[B]!.accounts = [];
  await move(B);
  expect(store.getState().listLoading).toBe(false);
  await release();
});

it("a new server starts without the pages and the reader error of the previous one", async () => {
  await start();
  servers[A]!.answers["GET threads"] = () => ({ threads: [], more: true });
  servers[A]!.answers["GET threads/t1"] = () => new Refused(500, "Offline.");
  store.select({ view: "archive" });
  await store.open("t1");
  await settled();
  expect(store.getState()).toMatchObject({ more: true, openError: "Offline." });
  servers[B]!.accounts = [];
  await move(B);
  expect(store.getState()).toMatchObject({ more: false, openError: undefined });
});

it("Retry of a connection works again after the same server connected anew (101)", async () => {
  await start();
  const synced = hold(A, "POST accounts/work/sync"), going = store.retryAccount("work");
  await store.init(true);
  await synced();
  await going;
  expect(store.getState().retrying).toBeUndefined();
});

it("when the local server stops, Mail offers to start it, and what was typed is back afterwards (102)", async () => {
  const turn = async (status: string) => { local.status = status; for (const fn of [...local.listeners]) fn(); await settled(); };
  local.status = "running";
  await start(null);
  expect(store.getState().availability).toBe("ready");
  write();
  await turn("off");
  expect(store.getState()).toMatchObject({ availability: "no-server", localOff: true });
  await turn("running");
  expect(store.getState().availability).toBe("ready");
  expect(draft().text).toBe("Hello");
  // Mit einem eigenen Server ist der lokale nicht gefragt.
  await move(A);
  await turn("off");
  expect(store.getState().availability).toBe("ready");
});

const lost = () => { throw new TypeError("Failed to fetch"); };
const send = (key = NEW_DRAFT) => store.send(key, inputOf(draft(key)));

it("sending again after a lost answer is the same operation, also after a restart; a changed or a new message is not", async () => {
  await start();
  servers[A]!.answers["POST send"] = lost;
  write();
  expect(await send()).toBe(false);
  expect(store.getState().sendError).toMatch(/may already have been sent. Check Sent/i);
  expect(await send()).toBe(false);
  store.dispose();
  await start();
  store.compose("new");
  expect(await send()).toBe(false);
  store.updateDraft(NEW_DRAFT, { text: "Hello again" });
  expect(await send()).toBe(false);
  servers[A]!.answers["POST send"] = () => ({});
  expect(await send()).toBe(true);
  write({ text: "Hello again" });
  expect(await send()).toBe(true);
  const [first, second, third, changed, done, next] = servers[A]!.ops;
  expect(first).toMatch(/^[\w-]{36}$/);
  expect([second, third, done]).toEqual([first, first, changed]);
  expect(new Set([first, changed, next]).size).toBe(3);
});

it("an answered refusal ends the operation", async () => {
  await start();
  servers[A]!.answers["POST send"] = () => new Refused(409, "Based could not confirm this. Check Sent.");
  write();
  expect(await send()).toBe(false);
  expect(await send()).toBe(false);
  expect(new Set(servers[A]!.ops).size).toBe(2);
});

it("the same text never goes out on both ways: a planned message is taken back before it is sent now", async () => {
  await start();
  servers[A]!.answers["POST delivery"] = lost;
  write();
  expect(await plan()).toBe(false);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  servers[A]!.answers[`DELETE delivery/${id}`] = () => new Refused(409, "Too late.");
  servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ id, state: "sent" })] });
  expect(await send()).toBe(false);
  expect(store.getState().sendError).toContain("already on its way");
  expect(servers[A]!.ops).toEqual([]);
});

it("scheduling after a lost send says that it is not confirmed first", async () => {
  await start();
  servers[A]!.answers["POST send"] = lost;
  write();
  await send();
  expect(await plan()).toBe(false);
  expect(store.getState().sendError).toMatch(/could not confirm.*Check Sent/);
  expect(sent(A, "POST delivery")).toEqual([]);
  expect(await plan()).toBe(true);
});

it("offers Undo for the chosen seconds although the clock of the device is ahead or behind", async () => {
  await start();
  for (const skew of [-60_000, 0, 60_000]) {
    servers[A]!.answers["POST delivery"] = (b) => entry({ id: (b as { id: string }).id, at: Date.now() + 10_000 + skew });
    write();
    expect(await plan()).toBe(true);
    const left = store.getState().toast!.undoUntil! - Date.now();
    expect(left, String(skew)).toBeGreaterThan(9000);
    expect(left, String(skew)).toBeLessThanOrEqual(10_000);
  }
});

async function undoLost(after: (id: string) => void) {
  const waits: (() => void)[] = [];
  await start(A, () => new Promise<void>((r) => { waits.push(r); }));
  write();
  expect(await plan()).toBe(true);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  servers[A]!.answers[`DELETE delivery/${id}`] = lost;
  await store.undo();
  // Der Text liegt sofort wieder da, und der Hinweis behauptet nichts.
  expect(draft().text).toBe("Hello");
  expect(store.getState().toast).toMatchObject({ text: "Checking Undo. Your text is kept.", stays: true });
  await settled();
  expect([...rows.values()].map((r) => r.draft.text)).toEqual(["Hello"]);
  const next = async () => { for (const w of waits.splice(0)) w(); await settled(); };
  await next();
  expect(store.getState().toast?.stays).toBe(true);
  after(id);
  return { id, next };
}

it("Undo without an answer keeps the text and says what happened once the server answers: taken back", async () => {
  const { id, next } = await undoLost((x) => { servers[A]!.answers[`DELETE delivery/${x}`] = () => ({}); });
  await next();
  expect(store.getState().toast?.text).toBe("Sending cancelled");
  expect(store.getState().composing).toBe(NEW_DRAFT);
  expect(await plan()).toBe(true);
  expect((sent(A, "POST delivery")[1] as { id: string }).id).not.toBe(id);
});

it("Undo without an answer: the message had gone out", async () => {
  const { next } = await undoLost((x) => {
    servers[A]!.answers[`DELETE delivery/${x}`] = () => new Refused(409, "Too late.");
    servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ id: x, state: "sent" })] });
  });
  await next();
  expect(store.getState().toast?.text).toBe("Too late to undo. The message was sent.");
  expect(store.getState().drafts).toEqual({});
});

it("Undo without an answer: sent again meanwhile it is the same operation, and nothing takes it back later", async () => {
  const { id, next } = await undoLost(() => {});
  store.compose("new");
  expect(await plan()).toBe(true);
  expect(sent(A, "POST delivery").map((b) => (b as { id: string }).id)).toEqual([id, id]);
  const before = sent(A, `DELETE delivery/${id}`).length;
  await next();
  expect(sent(A, `DELETE delivery/${id}`)).toHaveLength(before);
});

/** Wie `undoLost`, dann endet die App, bevor der Server über das „Undo“ Bescheid gab. */
async function undoLostAndClosed(patch: Partial<MailDraft> = {}) {
  const { id } = await undoLost(() => {});
  if (Object.keys(patch).length) { store.compose("new"); store.updateDraft(NEW_DRAFT, patch); await store.flushDrafts(); }
  return id;
}
const wentOut = (id: string) => {
  servers[A]!.answers[`DELETE delivery/${id}`] = () => new Refused(409, "Too late.");
  servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ id, state: "sent" })] });
};

it("Undo without an answer, app closed: it says after the start that the message had gone out, and the text is no draft any more", async () => {
  wentOut(await undoLostAndClosed());
  await reload();
  expect(store.getState().toast?.text).toBe("Too late to undo. The message was sent.");
  expect(store.getState().drafts).toEqual({});
  await settled();
  expect(rows.size).toBe(0);
});

it("Undo without an answer, app closed: text changed since stays, and it says that the first one went out", async () => {
  const id = await undoLostAndClosed({ text: "Hello again" });
  wentOut(id);
  await reload();
  expect(store.getState().toast?.text).toBe("Too late to undo. The message was sent.");
  expect(draft().text).toBe("Hello again");
  await reload();
  expect(store.getState().toast).toBeUndefined();
});

it("Undo without an answer, app closed: still waiting at the server it is taken back after the start", async () => {
  const id = await undoLostAndClosed();
  servers[A]!.answers[`DELETE delivery/${id}`] = () => ({});
  await reload();
  expect(store.getState().toast?.text).toMatch(/^Sending cancelled/);
  expect(draft().text).toBe("Hello");
  expect(await plan()).toBe(true);
  expect(orders().at(-1)).not.toBe(id);
});

it("Undo without an answer, app closed: the server does not know it, that is said once", async () => {
  const id = await undoLostAndClosed();
  servers[A]!.answers[`DELETE delivery/${id}`] = () => new Refused(404, "Not found.");
  await reload();
  expect(store.getState().toast?.text).toBe("Undo not confirmed. Check Sent.");
  await reload();
  expect(store.getState().toast).toBeUndefined();
  expect(draft().text).toBe("Hello");
});

it("a planned message without an answer, app closed: gone out it does not lie there as a draft, still planned nothing takes it back", async () => {
  await start();
  servers[A]!.answers["POST delivery"] = lost;
  write();
  expect(await plan()).toBe(false);
  const id = orders()[0]!;
  servers[A]!.answers["GET delivery"] = () => ({ entries: [entry({ id })] });
  await reload();
  expect(draft().text).toBe("Hello");
  expect(sent(A, `DELETE delivery/${id}`)).toEqual([]);
  wentOut(id);
  await reload();
  expect(store.getState().toast?.text).toBe("“Hi” was sent.");
  expect(store.getState().drafts).toEqual({});
});

it("Mail opened while the line was down: once it is back the kept text is there, and what is written then is kept too", async () => {
  await start();
  write();
  await store.flushDrafts();
  store.dispose();
  const s = servers[A]!;
  s.answers["GET accounts"] = s.answers["GET /members/v1/me"] = lost;
  await reload();
  expect(store.getState().drafts).toEqual({});
  delete s.answers["GET accounts"];
  delete s.answers["GET /members/v1/me"];
  await store.refresh();
  await settled();
  expect(draft().text).toBe("Hello");
  store.updateDraft(NEW_DRAFT, { text: "Hello again" });
  await store.flushDrafts();
  expect([...rows.values()].map((r) => r.draft.text)).toEqual(["Hello again"]);
});

it("the server does not say at first whose drafts these are: the next answer of the server brings them, without any change", async () => {
  await start();
  write();
  await store.flushDrafts();
  store.dispose();
  const s = servers[A]!;
  s.answers["GET /members/v1/me"] = lost;
  const waits: (() => void)[] = [];
  store = new MailStore({ drafts, hidden: () => false, sleep: () => new Promise<void>((r) => { waits.push(r); }) });
  const off = store.connect();
  await store.init();
  await settled();
  expect(store.getState().accounts).toHaveLength(2);
  expect(store.getState().drafts).toEqual({});
  delete s.answers["GET /members/v1/me"];
  for (let i = 0; i < 3 && !store.getState().drafts[NEW_DRAFT]; i++) { for (const w of waits.splice(0)) w(); await settled(); }
  expect(draft().text).toBe("Hello");
  off();
});

it("Undo pressed and the app closed before the server answered: the text is on the device, and the start says what became of it", async () => {
  await start();
  write();
  expect(await plan()).toBe(true);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  const release = hold(A, `DELETE delivery/${id}`);
  void store.undo();
  await settled();
  expect([...rows.values()].map((r) => [r.draft.text, r.order])).toEqual([["Hello", expect.objectContaining({ id, undo: true })]]);
  // Der Server hat noch zurückgenommen, die Antwort kam nicht mehr an.
  servers[A]!.answers[`DELETE delivery/${id}`] = () => ({});
  await reload();
  expect(store.getState().toast?.text).toMatch(/^Sending cancelled/);
  expect(draft().text).toBe("Hello");
  await release(); // „Undo“ läuft der Reihe nach: Das hängende hielte sonst die nächsten auf
});

it("Undo too late: the text put back for the question goes away again", async () => {
  await start();
  write();
  expect(await plan()).toBe(true);
  const id = (sent(A, "POST delivery")[0] as { id: string }).id;
  servers[A]!.answers[`DELETE delivery/${id}`] = () => new Refused(409, "Too late.");
  await store.undo().catch(() => undefined);
  await settled();
  expect(store.getState().toast?.text).toBe("Too late.");
  expect(store.getState().drafts).toEqual({});
  expect(rows.size).toBe(0);
});
