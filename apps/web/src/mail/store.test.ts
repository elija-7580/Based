// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lastStep, takeStep } from "../shell/pageUndo.js";
import { MailError, type MailAccount, type MailApi, type MailChanges, type MailEvent, type MailMessage, type MailThreadSummary } from "@based/brain/mail";
import { describe, expect, it } from "vitest";
import type { DraftKeeper, KeptDraft } from "./draftKeeper.js";
import { draftHasText, MailStore, NEW_DRAFT, PAGE_SIZE, pickServer, queryFor } from "./store.js";

const account: MailAccount = { id: "a", name: "Work", email: "ann@work.example", user: "ann@work.example", imap: { host: "imap", port: 993, secure: true }, smtp: { host: "smtp", port: 465, secure: true }, state: "connected", unread: 0 };

function message(i: number, patch: Partial<MailMessage> = {}): MailMessage {
  return {
    id: `m${i}`, accountId: "a", folder: "INBOX", threadId: `t${i}`, from: { name: `Person ${i}`, address: `p${i}@x.example` }, to: [{ address: account.email }], cc: [], bcc: [], replyTo: [],
    subject: `Subject ${i}`, snippet: `Text ${i}`, date: 1_000_000 - i * 1000, unread: false, flagged: false, answered: false, hasAttachments: false, text: `Text ${i}`, remoteImages: false, attachments: [], ...patch,
  };
}

interface Deferred { resolve(): void; reject(e: Error): void }

/** Attrappe mit Nachrichten im Speicher; `hold(method)` lässt den nächsten Aufruf warten, bis der Test ihn freigibt. */
function fake(count = 5) {
  let messages = Array.from({ length: count }, (_, i) => message(i + 1, i === 0 ? { unread: true } : {}));
  let moved = 0;
  const calls: string[] = [];
  const held = new Map<string, Deferred[]>();
  const failing = new Map<string, Error>();
  const waits: { after: number; resolve(c: MailChanges): void; reject(e: Error): void; signal?: AbortSignal | undefined }[] = [];
  const gate = async (method: string) => {
    calls.push(method);
    const queue = held.get(method);
    if (queue) await new Promise<void>((resolve, reject) => queue.push({ resolve, reject }));
    const f = failing.get(method);
    if (f) throw f;
  };
  const summaries = (folder: string): MailThreadSummary[] => {
    const by = new Map<string, MailMessage[]>();
    for (const m of messages) if (m.folder === folder) by.set(m.threadId, [...(by.get(m.threadId) ?? []), m]);
    return [...by.values()].map((ms) => {
      const last = ms[ms.length - 1]!;
      return { id: last.threadId, accountId: "a", subject: ms[0]!.subject, participants: ms.map((m) => m.from), snippet: last.snippet, date: last.date, count: ms.length, unread: ms.some((m) => m.unread), flagged: ms.some((m) => m.flagged), hasAttachments: false, messageIds: ms.map((m) => m.id) };
    }).sort((a, b) => b.date - a.date || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  };
  const PATH: Record<string, string> = { inbox: "INBOX", archive: "Archive", trash: "Trash" };
  const api: MailApi = {
    accounts: async () => { await gate("accounts"); return [{ ...account, unread: summaries("INBOX").filter((t) => t.unread).length }]; },
    addAccount: async () => account,
    testAccount: async () => undefined,
    updateAccount: async () => account,
    removeAccount: async () => undefined,
    syncAccount: async () => undefined,
    folders: async () => { await gate("folders"); return (["INBOX", "Archive", "Trash"] as const).map((path) => ({ accountId: "a", path, name: path, role: path === "INBOX" ? "inbox" as const : path === "Archive" ? "archive" as const : "trash" as const, unread: summaries(path).filter((t) => t.unread).length, total: summaries(path).length })); },
    threads: async (q = {}) => {
      await gate("threads");
      let list = summaries(PATH[q.folder ?? "inbox"] ?? q.folder ?? "INBOX");
      if (q.unread) list = list.filter((t) => t.unread);
      if (q.before !== undefined) list = list.filter((t) => t.date < q.before! || (t.date === q.before && !!q.beforeId && t.id > q.beforeId));
      const limit = q.limit ?? 50;
      return { threads: list.slice(0, limit), more: list.length > limit };
    },
    thread: async (id) => {
      await gate("thread");
      const ms = messages.filter((m) => m.threadId === id);
      const s = summaries(ms[0]!.folder).find((t) => t.id === id)!;
      return { ...s, messages: ms.map((m) => ({ ...m })) };
    },
    message: async (id) => messages.find((m) => m.id === id)!,
    setFlags: async (ids, flags) => {
      await gate("setFlags");
      messages = messages.map((m) => (ids.includes(m.id) ? { ...m, ...(flags.unread !== undefined ? { unread: flags.unread } : {}), ...(flags.flagged !== undefined ? { flagged: flags.flagged } : {}) } : m));
    },
    // Wie der echte Server: eine verschobene Nachricht bekommt eine neue Kennung.
    move: async (ids, to) => {
      await gate("move");
      if (!ids.every((id) => messages.some((m) => m.id === id))) throw new MailError("Unknown message.", 404);
      messages = messages.map((m) => (ids.includes(m.id) ? { ...m, folder: PATH[to] ?? to, id: `moved${++moved}` } : m));
    },
    send: async () => { await gate("send"); },
    saveDraft: async () => { await gate("saveDraft"); },
    wait: (after, o = {}) => new Promise<MailChanges>((resolve, reject) => {
      calls.push("wait");
      const f = failing.get("wait");
      if (f) { reject(f); return; }
      const w = { after, resolve, reject, signal: o.signal };
      waits.push(w);
      o.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    }),
  };
  return {
    api, calls, waits, failing,
    hold: (method: string) => { held.set(method, []); },
    release: (method: string) => { const q = held.get(method) ?? []; held.delete(method); for (const d of q) d.resolve(); },
    folderOf: (threadId: string) => messages.find((m) => m.threadId === threadId)?.folder,
    unread: (threadId: string) => messages.some((m) => m.threadId === threadId && m.unread),
    add: (i: number, patch: Partial<MailMessage> = {}) => { messages = [message(i, patch), ...messages]; },
  };
}

const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

async function ready(f: ReturnType<typeof fake>, opts: ConstructorParameters<typeof MailStore>[0] = {}) {
  const store = new MailStore({ api: f.api, hidden: () => false, onVisibility: () => () => undefined, sleep: async () => undefined, ...opts });
  await store.init();
  return store;
}

describe("pickServer", () => {
  const sync = { url: "https://based.tailnet.ts.net:8447", token: "s" };
  const local = { url: "http://127.0.0.1:8787", token: "l" };
  it("nimmt den eingestellten Sync-Server, auch wenn der lokale Server der Mac-App läuft", () => {
    expect(pickServer(sync, local)).toEqual(sync);
  });
  it("fällt ohne Sync-Server auf den lokalen zurück, ohne beide auf keinen", () => {
    expect(pickServer(undefined, local)).toEqual(local);
    expect(pickServer({ url: "", token: "" }, local)).toEqual(local);
    expect(pickServer(undefined, undefined)).toBeUndefined();
  });
});

describe("MailStore", () => {
  it("zeigt bei einer Suche erst die Treffer des Based-Servers, dann die vom Mailserver, und bricht überholte Fragen ab", async () => {
    const f = fake();
    const asked: { q?: string | undefined; atOnce?: boolean | undefined; signal?: AbortSignal | undefined; answer(ids: number[], searching?: boolean): void; fail(e: Error): void }[] = [];
    const list = f.api.threads;
    f.api.threads = (q = {}, o = {}) => q.q ? new Promise((resolve, reject) => {
      asked.push({ q: q.q, atOnce: o.atOnce, signal: o.signal, fail: reject, answer: (ids, searching) => void list({}).then((all) => resolve({ threads: all.threads.filter((t) => ids.includes(Number(t.id.slice(1)))), more: false, ...(searching ? { searching } : {}) })) });
    }) : list(q);
    const store = await ready(f);
    const shown = () => { const s = store.getState(); return [s.threads.map((t) => t.id), s.listLoading, !!s.searching]; };
    store.select({ q: "sub" });
    store.select({ q: "subject" });
    expect(asked.map((a) => [a.q, a.atOnce, a.signal?.aborted])).toEqual([["sub", true, true], ["subject", true, false]]);
    asked[0]!.answer([5]);
    asked[1]!.answer([1, 2], true);
    await tick();
    expect(shown()).toEqual([["t1", "t2"], false, true]);
    expect(asked.map((a) => a.atOnce)).toEqual([true, true, undefined]);
    asked[2]!.answer([1, 2, 4]);
    await tick();
    expect(shown()).toEqual([["t1", "t2", "t4"], false, false]);
    // Der Rest kommt nicht: die ersten Treffer bleiben stehen. Ohne `searching` gibt es keine zweite Frage.
    store.select({ q: "text" });
    asked[3]!.answer([3], true);
    await tick();
    asked[4]!.fail(new Error("offline"));
    await tick();
    expect([shown(), store.getState().error]).toEqual([[["t3"], false, false], undefined]);
    store.select({ q: "last" });
    asked[5]!.answer([3]);
    await tick();
    expect([asked.length, shown()]).toEqual([6, [["t3"], false, false]]);
  });

  it("frischt in einem Rutsch auf, statt erst auf die Konten zu warten", async () => {
    const f = fake();
    const store = await ready(f);
    f.calls.length = 0;
    f.hold("accounts");
    const done = store.refresh();
    await tick();
    expect(f.calls).toEqual(expect.arrayContaining(["accounts", "folders", "threads"]));
    f.release("accounts");
    await done;
  });

  it("lädt Konten, Ordner und die Liste des Posteingangs", async () => {
    const f = fake();
    const store = await ready(f);
    const s = store.getState();
    expect(s.availability).toBe("ready");
    expect(s.accounts.map((a) => [a.name, a.unread])).toEqual([["Work", 1]]);
    expect(s.threads.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(s.folders.find((x) => x.role === "inbox")?.unread).toBe(1);
    expect(s.listLoading).toBe(false);
  });

  it("ohne Server: „no-server“; ein Server ohne Mail-Routen: „server-too-old“; nicht erreichbar: Fehler mit Meldung", async () => {
    const none = new MailStore();
    await none.init();
    expect(none.getState().availability).toBe("no-server");
    expect(await none.mailApi()).toBeUndefined();

    const old = fake();
    old.failing.set("accounts", new MailError("Your Based server is too old for mail. Update it and try again.", 404));
    expect((await ready(old)).getState().availability).toBe("server-too-old");

    const down = fake();
    down.failing.set("accounts", new MailError("The Based server could not be reached.", 0));
    const store = await ready(down);
    expect(store.getState()).toMatchObject({ availability: "ready", error: "The Based server could not be reached.", accounts: [] });
    // „Try again“ fängt neu an.
    down.failing.clear();
    await store.init(true);
    expect(store.getState().error).toBeUndefined();
    expect(store.getState().threads).toHaveLength(5);
  });

  it("markiert sofort als gelesen, zählt mit, und nimmt es zurück, wenn der Server ablehnt", async () => {
    const f = fake();
    const store = await ready(f);
    f.hold("setFlags");
    const done = store.setUnread("t1", false);
    // sofort, noch bevor der Server geantwortet hat
    expect(store.getState().threads[0]!.unread).toBe(false);
    expect(store.getState().accounts[0]!.unread).toBe(0);
    expect(store.getState().folders.find((x) => x.role === "inbox")?.unread).toBe(0);
    expect(store.getState().pending).toBe(1);
    f.release("setFlags");
    expect(await done).toBe(true);
    expect(store.getState().pending).toBe(0);
    expect(f.unread("t1")).toBe(false);

    f.failing.set("setFlags", new MailError("The mail server is busy.", 503));
    expect(await store.setUnread("t1", true)).toBe(false);
    expect(store.getState().threads[0]!.unread).toBe(false);
    expect(store.getState().accounts[0]!.unread).toBe(0);
    expect(store.getState().toast).toMatchObject({ kind: "error", text: "Could not mark as unread. The mail server is busy." });
  });

  it("eine laufende Änderung übersteht das Auffrischen der Liste", async () => {
    const f = fake();
    const store = await ready(f);
    f.hold("setFlags");
    const done = store.toggleFlag("t2");
    await store.refresh(); // der Server kennt die Markierung noch nicht
    expect(store.getState().threads.find((t) => t.id === "t2")!.flagged).toBe(true);
    f.release("setFlags");
    await done;
    await store.refresh();
    expect(store.getState().threads.find((t) => t.id === "t2")!.flagged).toBe(true);
  });

  it("öffnet eine Unterhaltung und markiert sie als gelesen", async () => {
    const f = fake();
    const store = await ready(f);
    await store.open("t1");
    await tick();
    const s = store.getState();
    expect(s.openId).toBe("t1");
    expect(s.cursor).toBe("t1");
    expect(s.open?.messages.map((m) => [m.id, m.unread])).toEqual([["m1", false]]);
    expect(s.threads[0]!.unread).toBe(false);
    expect(f.unread("t1")).toBe(false);
  });

  it("archiviert sofort, rückt den Zeiger weiter und legt mit „Undo“ zurück – mit den neuen Kennungen", async () => {
    const f = fake();
    const store = await ready(f);
    await store.open("t2");
    f.hold("move");
    const done = store.archive("t2");
    expect(store.getState().threads.map((t) => t.id)).toEqual(["t1", "t3", "t4", "t5"]);
    expect(store.getState()).toMatchObject({ openId: undefined, cursor: "t3" });
    f.release("move");
    expect(await done).toBe(true);
    expect(f.folderOf("t2")).toBe("Archive");
    expect(store.getState().toast).toMatchObject({ text: "Archived", undo: true });

    await store.undo();
    expect(f.folderOf("t2")).toBe("INBOX");
    expect(store.getState().threads.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(store.getState().toast).toMatchObject({ text: "Moved back" });
  });

  it("⌘Z gleich nach E wartet auf den Server und legt dann zurück; ⇧⌘Z verschiebt noch einmal", async () => {
    const f = fake();
    const store = await ready(f);
    f.hold("move");
    const done = store.archive("t2");
    const step = takeStep()!;
    expect(step.label).toBe("Archived");
    const back = (step.undo as () => Promise<void>)();
    f.release("move");
    await Promise.all([done, back]);
    expect(f.folderOf("t2")).toBe("INBOX");
    await step.redo!();
    expect(f.folderOf("t2")).toBe("Archive");
  });

  it("während das nächste Verschieben läuft, bietet der Hinweis zum vorigen kein Undo mehr an", async () => {
    const f = fake();
    const store = await ready(f);
    await store.archive("t2");
    expect(store.getState().toast?.undo).toBe(true);
    f.hold("move");
    const next = store.archive("t1");
    expect(store.getState().toast).toBeUndefined();
    f.release("move");
    await next;
    expect(store.getState().toast?.undo).toBe(true);
  });

  it("scheitert das Verschieben, nimmt ⌘Z nicht stattdessen etwas anderes davon zurück", async () => {
    const f = fake();
    const store = await ready(f);
    f.failing.set("move", new MailError("The folder is read-only.", 403));
    await store.trash("t1");
    expect(lastStep()?.label).not.toBe("Moved to Trash");
  });

  it("lehnt der Server das Verschieben ab, steht die Unterhaltung wieder in der Liste", async () => {
    const f = fake();
    const store = await ready(f);
    f.failing.set("move", new MailError("The folder is read-only.", 403));
    expect(await store.trash("t1")).toBe(false);
    expect(store.getState().threads.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(store.getState().accounts[0]!.unread).toBe(1);
    expect(store.getState().toast).toMatchObject({ kind: "error", text: "Could not move the conversation. The folder is read-only." });
    expect(f.folderOf("t1")).toBe("INBOX");
  });

  it("keeps paging after a refresh overtakes loadMore", async () => {
    const f = fake(PAGE_SIZE + 1);
    const store = await ready(f);
    f.hold("threads");
    const old = store.loadMore();
    const refresh = store.refresh();
    await tick();
    f.release("threads");
    await Promise.all([old, refresh]);
    expect(store.getState().loadingMore).toBe(false);
    await store.loadMore();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE + 1);
  });

  it("keeps equal-date conversations across pages and background refresh", async () => {
    const f = fake(0);
    for (let i = 1; i <= PAGE_SIZE + 3; i++) f.add(i, { date: 42 });
    const store = await ready(f);
    await store.loadMore();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE + 3);
    await store.refresh();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE + 3);
  });

  it("blättert weiter, ohne Doppelte, und hört am Ende auf", async () => {
    const f = fake(PAGE_SIZE * 2 + 10);
    const store = await ready(f);
    expect(store.getState().threads).toHaveLength(PAGE_SIZE);
    expect(store.getState().more).toBe(true);
    await store.loadMore();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE * 2);
    await store.loadMore();
    const ids = store.getState().threads.map((t) => t.id);
    expect(ids).toHaveLength(PAGE_SIZE * 2 + 10);
    expect(new Set(ids).size).toBe(ids.length);
    expect(store.getState().more).toBe(false);
    const before = f.calls.filter((c) => c === "threads").length;
    await store.loadMore();
    expect(f.calls.filter((c) => c === "threads").length).toBe(before);
    // Auffrischen im Hintergrund behält, was weiter unten schon geladen ist.
    await store.refresh();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE * 2 + 10);
  });

  it("Auswahl: Filter und Suche fragen neu, ein anderer Ordner schließt die offene Unterhaltung", async () => {
    const f = fake();
    const store = await ready(f);
    expect(queryFor({ view: "flagged", unreadOnly: true, q: " ann " })).toEqual({ folder: "inbox", flagged: true, unread: true, q: "ann" });
    expect(queryFor({ accountId: "a", view: "Newsletters", unreadOnly: false, q: "" })).toEqual({ accountId: "a", folder: "Newsletters" });
    await store.open("t3");
    store.select({ unreadOnly: true });
    await tick();
    expect(store.getState().threads.map((t) => t.id)).toEqual(["t1"]);
    expect(store.getState().openId).toBe("t3");
    store.select({ view: "archive" });
    await tick();
    expect(store.getState()).toMatchObject({ openId: undefined, threads: [] });
    expect(store.getState().selection).toMatchObject({ view: "archive", unreadOnly: true, q: "" });
  });

  it("Long-Poll: der erste Stand ist der Ausgangspunkt, danach kommen Ereignisse an und die Liste frischt sich auf", async () => {
    const f = fake();
    const store = await ready(f);
    const got: MailEvent[] = [];
    const off = store.onEvent((e) => { if (e.type === "mail.received") got.push(e); });
    const disconnect = store.connect();
    await tick();
    expect(f.waits).toHaveLength(1);
    expect(f.waits[0]!.after).toBe(0);
    const old: MailEvent = { type: "mail.received", accountId: "a", account: account.email, messageId: "m0", threadId: "t0", folder: "INBOX", from: { address: "x@y.example" }, to: [account.email], subject: "Old", snippet: "", receivedAt: 1, unread: true, hasAttachments: false };
    f.waits[0]!.resolve({ seq: 7, events: [old] });
    await tick();
    expect(got).toEqual([]); // was vor dem Start geschah, ist nicht neu
    expect(f.waits[1]!.after).toBe(7);

    f.add(99, { unread: true, date: 2_000_000 });
    f.waits[1]!.resolve({ seq: 8, events: [{ ...old, messageId: "m99", threadId: "t99", subject: "Subject 99" }] });
    await tick(12);
    expect(got.map((e) => e.threadId)).toEqual(["t99"]);
    expect(store.getState().threads[0]!.id).toBe("t99");
    expect(store.getState().accounts[0]!.unread).toBe(2);
    expect(f.waits[2]!.after).toBe(8);

    // Trennen bricht die laufende Anfrage ab; danach fragt niemand mehr.
    off();
    disconnect();
    expect(f.waits[2]!.signal?.aborted).toBe(true);
    await tick();
    expect(f.waits).toHaveLength(3);
  });

  it("Long-Poll: wartet nach Fehlern länger, meldet „offline“ und erholt sich", async () => {
    const f = fake();
    const slept: number[] = [];
    let wake: (() => void) | undefined;
    const store = await ready(f, { sleep: (ms) => new Promise<void>((resolve) => { slept.push(ms); wake = resolve; }) });
    f.failing.set("wait", new MailError("The Based server could not be reached.", 0));
    const disconnect = store.connect();
    await tick();
    expect(slept).toEqual([1000]);
    expect(store.getState().offline).toBe(false);
    wake!();
    await tick();
    expect(slept).toEqual([1000, 2000]);
    expect(store.getState().offline).toBe(true);
    wake!();
    await tick();
    expect(slept).toEqual([1000, 2000, 5000]);
    // Server wieder da
    f.failing.clear();
    wake!();
    await tick();
    f.waits[0]!.resolve({ seq: 3, events: [] });
    await tick(12);
    expect(store.getState().offline).toBe(false);
    disconnect();
  });

  it("Mail wieder geöffnet: was inzwischen geschah (geplante Mail gesendet), steht sofort da", async () => {
    const f = fake();
    let pending = 1;
    const accounts = f.api.accounts;
    f.api.accounts = async () => (await accounts()).map((a) => ({ ...a, delivery: { pending, attention: 0 } }));
    const store = await ready(f);
    store.connect()();
    expect(store.getState().accounts[0]!.delivery?.pending).toBe(1);
    pending = 0; // gesendet, während ein anderer Bereich offen war
    f.add(99, { unread: true, date: 2_000_000 });
    const leave = store.connect();
    await tick();
    // Der erste Stand des Long-Polls ist nur der Ausgangspunkt und holt nichts nach.
    f.waits.at(-1)!.resolve({ seq: 7, events: [] });
    await tick(12);
    expect(store.getState().accounts[0]!.delivery?.pending).toBe(0);
    expect(store.getState().threads[0]!.id).toBe("t99");
    leave();
  });

  it("Long-Poll: ein verdeckter Tab fragt nicht, bis er wieder sichtbar ist", async () => {
    const f = fake();
    let hidden = true;
    const watchers = new Set<() => void>();
    const store = await ready(f, { hidden: () => hidden, onVisibility: (fn) => { watchers.add(fn); return () => watchers.delete(fn); } });
    const disconnect = store.connect();
    await tick();
    expect(f.waits).toHaveLength(0);
    hidden = false;
    for (const w of [...watchers]) w();
    await tick();
    expect(f.waits).toHaveLength(1);
    // wieder verdeckt: die laufende Anfrage endet
    hidden = true;
    for (const w of [...watchers]) w();
    expect(f.waits[0]!.signal?.aborted).toBe(true);
    await tick();
    expect(f.waits).toHaveLength(1);
    disconnect();
  });

  it("eine andere Suche schließt die offene Unterhaltung, Angefangenes bleibt (Astra, 26.12.2026)", async () => {
    const store = await ready(fake());
    await store.open("t2");
    store.compose("reply");
    store.updateDraft("t2", { text: `Thanks!${store.getState().drafts.t2!.text}` });
    store.search("offsite");
    expect(store.getState().openId).toBeUndefined();
    expect(store.getState().composing).toBeUndefined();
    expect(draftHasText(store.getState().drafts.t2)).toBe(true);
  });

  it("Entwürfe überstehen das Schließen des Schreibfelds; gesendet oder verworfen sind sie weg", async () => {
    const f = fake();
    const store = await ready(f);
    await store.open("t2");
    store.compose("reply");
    let d = store.getState().drafts.t2!;
    expect(d).toMatchObject({ mode: "reply", accountId: "a", to: "Person 2 <p2@x.example>", subject: "Re: Subject 2", replyTo: "m2" });
    expect(d.text).toContain("> Text 2");
    expect(draftHasText(d)).toBe(false);
    // unverändert geschlossen: nichts aufzuheben
    store.closeComposer();
    expect(store.getState().drafts.t2).toBeUndefined();

    store.compose("reply");
    store.updateDraft("t2", { text: `Thanks!${store.getState().drafts.t2!.text}` });
    store.closeComposer();
    expect(store.getState().composing).toBeUndefined();
    expect(draftHasText(store.getState().drafts.t2)).toBe(true);
    // wieder geöffnet (auch nach einem Blick in eine andere Unterhaltung): der Text steht noch da
    await store.open("t3");
    await store.open("t2");
    expect(store.getState().composing).toBe("t2");
    d = store.getState().drafts.t2!;
    expect(d.text.startsWith("Thanks!")).toBe(true);

    f.failing.set("send", new MailError("The recipient was rejected.", 422));
    expect(await store.send("t2", { accountId: "a", to: [{ address: "p2@x.example" }], subject: d.subject, text: d.text })).toBe(false);
    expect(store.getState()).toMatchObject({ sendError: "The recipient was rejected.", composing: "t2", sending: false });
    expect(store.getState().drafts.t2).toBeDefined();
    f.failing.clear();
    expect(await store.send("t2", { accountId: "a", to: [{ address: "p2@x.example" }], subject: d.subject, text: d.text })).toBe(true);
    expect(store.getState().drafts.t2).toBeUndefined();
    expect(store.getState().toast).toMatchObject({ text: "Sent" });

    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "x@y.example" });
    expect(draftHasText(store.getState().drafts[NEW_DRAFT])).toBe(true);
    store.closeComposer(true);
    expect(store.getState().drafts[NEW_DRAFT]).toBeUndefined();
  });

  it("der Zeiger wandert durch die Liste und bleibt an den Enden stehen", async () => {
    const f = fake(3);
    const store = await ready(f);
    expect(store.moveCursor(1)).toBe("t1");
    expect(store.moveCursor(1)).toBe("t2");
    expect(store.moveCursor(1)).toBe("t3");
    expect(store.moveCursor(1)).toBe("t3");
    expect(store.moveCursor(-1)).toBe("t2");
    expect(store.getState().cursor).toBe("t2");
  });
});

describe("writeTo from another area", () => {
  it("closes a conversation that is still open, so its closing does not take the new message with it", async () => {
    const store = await ready(fake());
    await store.open("t2");
    expect(await store.writeTo(["anna@berger.example"])).toBe(true);
    const s = store.getState();
    expect([s.openId, s.composing, s.drafts[NEW_DRAFT]?.to]).toEqual([undefined, NEW_DRAFT, "anna@berger.example"]);
  });
});

describe("Call follow-up from a draft", () => {
  it("keeps the original and never overwrites existing work or drops attachments", async () => {
    const f = fake();
    f.api.folders = async () => [{ accountId: "a", path: "Drafts", name: "Drafts", role: "drafts", unread: 0, total: 1 }];
    const store = await ready(f);
    const draft = message(1, { from: { address: account.email }, folder: "Drafts", to: [{ address: "dana@example.org" }] });
    expect(store.canReview({ ...draft, hasAttachments: true })).toBe(false);
    expect(store.canReview({ ...draft, folder: "INBOX" })).toBe(false);
    expect(store.canReview({ ...draft, to: [{ address: "dana@example.org,team@example.org" }] })).toBe(false);
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { bcc: "team@example.org" });
    store.reviewCopy(draft);
    expect(store.getState().drafts[NEW_DRAFT]?.to).toBe("");
    store.closeComposer(true);
    store.reviewCopy(draft);
    expect(store.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "dana@example.org", text: draft.text, signature: false });
    store.updateDraft(NEW_DRAFT, { text: "My edits" });
    store.reviewCopy(draft);
    expect(store.getState().drafts[NEW_DRAFT]?.text).toBe("My edits");
    expect(f.calls).not.toContain("send");
    // Der alte Stand im Postfach bleibt, bis der neue gesichert ist.
    expect(f.calls).not.toContain("move");
    expect(await store.saveDraft(NEW_DRAFT, { accountId: "a", to: [{ address: "dana@example.org" }], subject: "s", text: "My edits" })).toBe(true);
    expect(f.calls).toContain("move");
  });
  it("continues a draft from another device with every recipient, attachment and the answered message", async () => {
    const f = fake();
    f.api.folders = async () => [{ accountId: "a", path: "Drafts", name: "Drafts", role: "drafts", unread: 0, total: 1 }];
    const store = await ready(f);
    await store.open("t1");
    const file = { id: "f1", filename: "offer.pdf", contentType: "application/pdf", size: 3, inline: false };
    store.reviewCopy(message(9, { date: 2_000_000, from: { address: account.email }, folder: "Drafts", to: [{ address: "dana@example.org" }, { address: "kim@example.org" }], cc: [{ address: "lee@example.org" }], hasAttachments: true, attachments: [file] }));
    expect(store.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "dana@example.org, kim@example.org", cc: "lee@example.org", showCc: true, included: ["f1"], original: { id: "m9" }, replyTo: "m1", savedAs: "m9" });
  });
  it("waits for confirmation, retains failed mail, and separates write-back errors from send errors", async () => {
    const f = fake(), store = await ready(f);
    const input = { accountId: "a", to: [{ address: "dana@example.org" }], subject: "Pricing", text: "Here is the quote." };
    let updates = 0;
    const finish = async () => { updates++; throw new Error("offline"); };
    store.compose("new");
    f.failing.set("send", new MailError("Rejected", 422));
    expect(await store.send(NEW_DRAFT, input, finish)).toBe(false);
    expect(updates).toBe(0);
    expect(store.getState().drafts[NEW_DRAFT]).toBeDefined();
    f.failing.clear();
    expect(await store.send(NEW_DRAFT, input, finish)).toBe(true);
    expect(updates).toBe(1);
    expect(store.getState().drafts[NEW_DRAFT]).toBeUndefined();
    expect(store.getState().toast?.text).toContain("Do not send again");
    expect(f.calls.filter((c) => c === "send")).toHaveLength(2);
  });
});

it("Home counts live suggestions only across connected accounts and opens the first waiting one", async () => {
  const { pendingMail } = await import("../home/mailBrief.js");
  const s = {
    availability: "ready" as const, offline: false, accounts: [
      account, { ...account, id: "paused", state: "paused" as const, replyReviewCount: 7 },
      { ...account, id: "two", replyReviewCount: 2 }, { ...account, id: "three", replyReviewCount: 1 },
    ],
  };
  expect(pendingMail(s)).toEqual({ count: 3, first: "two" });
  expect(pendingMail({ ...s, accounts: [account] })).toEqual({ count: 0, first: undefined });
  expect(pendingMail({ ...s, offline: true }).count).toBe(0);
  expect(pendingMail({ ...s, availability: "no-server" }).count).toBe(0);
  expect(pendingMail({ ...s, error: "Could not refresh" }).count).toBe(0);
});

it("moving an open thread to a custom folder leaves its sent messages in place", async () => {
  const f = fake();
  f.add(12, { threadId: "t2", folder: "Sent" });
  const store = await ready(f);
  await store.open("t2");
  expect(store.getState().open?.messages).toHaveLength(2);
  expect(await store.move("t2", "Clients/Planning", "Moved")).toBe(true);
  const thread = await f.api.thread("t2");
  expect(thread.messages.map(m => m.folder).sort()).toEqual(["Clients/Planning", "Sent"]);
});

it("retains an unreadable file draft without calling send", async () => {
  const f = fake();
  const store = await ready(f);
  store.compose("new");
  const file = new File(["minutes"], "notes.txt");
  Object.defineProperty(file, "arrayBuffer", { value: async () => { throw new Error("File removed"); } });
  store.updateDraft(NEW_DRAFT, { files: [file] });
  expect(draftHasText(store.getState().drafts[NEW_DRAFT])).toBe(true);
  expect(await store.send(NEW_DRAFT, { accountId: "a", subject: "Meeting", to: [{ address: "alex@example.org" }], text: "Notes" })).toBe(false);
  expect(f.calls).not.toContain("send");
  expect(store.getState().drafts[NEW_DRAFT]?.files).toHaveLength(1);
  expect(store.getState().sendError).toContain("notes.txt");
});

describe("scheduled delivery", () => {
  const input = { accountId: "a", to: [{ address: "me@example.org" }], subject: "Plan", text: "Private memo" };
  const timing = { delay: 10, zone: "Europe/Vienna" } as const;
  const entry = { id: "id", accountId: "a", zone: timing.zone, at: Date.now() + 10_000, recipients: 1, first: "me@example.org", subject: input.subject, files: 0, state: "queued" } as const;
  it("a lost response preserves the draft, a retry uses the same operation, Undo restores the exact draft", async () => {
    const f = fake(), ids: string[] = [], cancelled: string[] = [];
    f.api.delivery = {
      list: async () => [], copy: async () => input, cancel: async id => { cancelled.push(id); },
      enqueue: async request => {
        ids.push(request.id);
        expect(request.input.attachments?.[0]?.base64).toBe("SGVsbG8=");
        if (ids.length === 1) throw new MailError("No connection", 0);
        return { ...entry, id: request.id };
      },
    };
    const store = await ready(f);
    store.compose("new");
    const files = [new File(["Hello"], "hello.txt")];
    store.updateDraft(NEW_DRAFT, { to: "me@example.org", text: input.text, subject: input.subject, files });
    expect(await store.schedule(NEW_DRAFT, input, timing)).toBe(false);
    expect(store.getState().sendError).toContain("Check Scheduled");
    expect(store.getState().drafts.new?.text).toBe(input.text);
    expect(await store.schedule(NEW_DRAFT, input, timing)).toBe(true);
    expect(ids[1]).toBe(ids[0]);
    expect(store.getState().drafts.new).toBeUndefined();
    expect(store.getState().toast?.undo).toBe(true);
    await store.undo();
    expect(cancelled).toEqual([ids[0]]);
    expect(store.getState().composing).toBe("new");
    expect(store.getState().drafts.new?.files).toBe(files);
    expect(await store.schedule(NEW_DRAFT, input, timing)).toBe(true);
    expect(ids[2]).not.toBe(ids[1]);
  });
  it("does not overwrite a second draft on undo or restore", async () => {
    const f = fake();
    f.api.delivery = {
      list: async () => [], copy: async () => ({ ...input, html: "<p>Hello</p>" }),
      cancel: async () => undefined, enqueue: async () => entry,
    };
    const store = await ready(f);
    store.compose("new");
    await store.schedule(NEW_DRAFT, input, timing);
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { text: "New changes" });
    await store.undo();
    await expect(store.restoreDelivery(entry.id)).rejects.toThrow(/Finish/);
    expect(store.getState().drafts.new?.text).toBe("New changes");
    store.closeComposer(true);
    await store.restoreDelivery(entry.id);
    expect(store.getState().drafts.new?.restoredHTML).toBe("<p>Hello</p>");
    store.updateDraft(NEW_DRAFT, { text: "Edited" });
    expect(store.getState().drafts.new?.restoredHTML).toBeUndefined();
  });
});

describe("Angefangene Mails bleiben auf dem Gerät", () => {
  const keeper = () => {
    const rows = new Map<string, KeptDraft>();
    const puts: { key: string; files: number | undefined }[] = [];
    const drafts: DraftKeeper = {
      load: async () => Object.fromEntries(rows),
      put: async (_server, key, kept, files) => {
        puts.push({ key, files: files?.length });
        if (kept) rows.set(key, { open: kept.open, draft: { ...kept.draft, ...(files ? { files } : rows.get(key)?.draft.files ? { files: rows.get(key)!.draft.files! } : {}) } }); else rows.delete(key);
      },
    };
    return { drafts, rows, puts };
  };

  it("nach einem Neustart steht der Text samt Anhang wieder im offenen Schreibfeld", async () => {
    const k = keeper();
    const first = new MailStore({ api: fake().api, drafts: k.drafts });
    await first.init();
    await first.compose("new");
    first.updateDraft(NEW_DRAFT, { to: "p1@x.example", text: "Half a", files: [new File(["x"], "a.txt")] });
    await first.flushDrafts();
    first.updateDraft(NEW_DRAFT, { text: "Half a message" });
    await first.flushDrafts();
    expect(k.puts).toEqual([{ key: NEW_DRAFT, files: 1 }, { key: NEW_DRAFT, files: undefined }]);
    first.dispose();
    const second = new MailStore({ api: fake().api, drafts: k.drafts });
    await second.init();
    expect(second.getState().composing).toBe(NEW_DRAFT);
    expect(second.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "p1@x.example", text: "Half a message", files: [{ name: "a.txt" }] });
    second.dispose();
  });

  // Fund aus der WebKit-CI (24.12.2026): kam IndexedDB langsam, leerte der Start die Liste ein zweites Mal. Zeiger und
  // Fokus waren weg, und „#“ löschte nichts mehr.
  it("leert die Liste nicht, wenn Mail schon offen ist, während die Entwürfe noch laden", async () => {
    const k = keeper(), f = fake();
    let loaded = () => {};
    const waiting = new Promise<void>((r) => { loaded = r; });
    const store = new MailStore({ api: f.api, hidden: () => false, onVisibility: () => () => undefined, sleep: async () => undefined, drafts: { ...k.drafts, load: async () => { await waiting; return {}; } } });
    const start = store.init();
    await tick();
    const leave = store.connect();
    await tick();
    expect(store.getState().threads).toHaveLength(5);
    store.setCursor("t2");
    const lengths: number[] = [];
    store.subscribe(() => { lengths.push(store.getState().threads.length); });
    loaded();
    await start;
    expect(Math.min(...lengths)).toBe(5);
    expect(store.getState().cursor).toBe("t2");
    leave();
    store.dispose();
  });

  // Abnahme D2: wer in dieser Sitzung sein erstes Konto anlegt, dessen Entwürfe wurden bis zum nächsten Start nicht behalten.
  it("behält Entwürfe auch, wenn das erste Konto erst nach dem Start dazukommt", async () => {
    const k = keeper();
    const f = fake();
    const list = f.api.accounts;
    f.api.accounts = async () => [];
    const store = new MailStore({ api: f.api, drafts: k.drafts });
    await store.init();
    f.api.accounts = list;
    await store.addAccount({ email: account.email, password: "x" } as Parameters<MailStore["addAccount"]>[0]);
    await new Promise((r) => setTimeout(r));
    await store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "p1@x.example", text: "Kept from the first minute" });
    await store.flushDrafts();
    expect(k.rows.get(NEW_DRAFT)?.draft.text).toBe("Kept from the first minute");
    store.dispose();
  });

  it("gesendet oder verworfen ist sofort weg", async () => {
    const k = keeper();
    const store = new MailStore({ api: fake().api, drafts: k.drafts });
    await store.init();
    await store.compose("new");
    store.updateDraft(NEW_DRAFT, { text: "Never mind" });
    await store.flushDrafts();
    expect(k.rows.size).toBe(1);
    store.closeComposer(true);
    await new Promise((r) => setTimeout(r));
    expect(k.rows.size).toBe(0);
    store.dispose();
  });
});

describe("Bilder über den Server", () => {
  const img = (n: number) => `<img src="https://n.example/${n}.png" width="200">`;
  const answer = (urls: readonly string[]) => urls.map((url) => ({ url, type: "image/png", data: "AAAA" }));

  it("holt je Nachricht einmal, auch bei vielen Nachrichten in einer Unterhaltung (nichts wird verdrängt und neu geholt)", async () => {
    const f = fake();
    let asked = 0;
    const store = await ready({ ...f, api: { ...f.api, images: async (urls) => { asked++; return answer(urls); } } });
    for (let round = 0; round < 3; round++) for (let i = 0; i < 20; i++) await store.fetchImages(`m${i}`, img(i));
    expect(asked).toBe(20);
    expect(store.getState().fetched.size).toBe(20);
    expect(store.getState().fetched.get("m3")).toEqual({ "https://n.example/3.png": "data:image/png;base64,AAAA" });
    store.dispose();
  });

  it("die Grenze gilt für die ganze Unterhaltung, und Nachrichten holen nacheinander", async () => {
    const f = fake();
    let running = 0, most = 0, asked = 0;
    const big = "A".repeat(12 * 1024 * 1024);
    const store = await ready({ ...f, api: { ...f.api, images: async (urls) => {
      asked++; most = Math.max(most, ++running);
      await tick(2);
      running--;
      return urls.map((url) => ({ url, type: "image/png", data: big }));
    } } });
    await Promise.all(Array.from({ length: 6 }, (_, i) => store.fetchImages(`m${i}`, img(i))));
    expect(most).toBe(1);
    // Zwei Bilder passen, weitere nicht mehr (kleinere hätten noch Platz); jede Nachricht gilt danach als versucht
    expect(asked).toBe(6);
    for (let i = 0; i < 6; i++) await store.fetchImages(`m${i}`, img(i));
    expect(asked).toBe(6);
    expect([...store.getState().fetched.values()].map((got) => Object.keys(got).length)).toEqual([1, 1, 0, 0, 0, 0]);
    store.dispose();
  });

  it("ein Netzfehler lässt den Schutz stehen; nur ein Server ohne die Route (404) schaltet den Weg ab", async () => {
    const f = fake();
    let fail: Error | undefined = new Error("network");
    const store = await ready({ ...f, api: { ...f.api, images: async (urls) => { if (fail) throw fail; return answer(urls); } } });
    await store.fetchImages("m1", img(1));
    expect(store.canFetchImages()).toBe(true);
    // Die Nachricht gilt als versucht: Alt-Text statt eines stillen direkten Ladens
    expect(store.getState().fetched.get("m1")).toEqual({});
    fail = new MailError("Your Based server is too old for mail.", 404);
    await store.fetchImages("m2", img(2));
    expect(store.canFetchImages()).toBe(false);
    expect(store.getState().fetched.has("m2")).toBe(false);
    store.dispose();
  });
});
