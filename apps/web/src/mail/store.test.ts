// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lastStep, takeStep } from "../shell/pageUndo.js";
import { syncConfig } from "../shell/storage.js";
import { MailError, type MailAccount, type MailApi, type MailChanges, type MailEvent, type MailMessage, type MailThreadSummary } from "@based/brain/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DraftsSessionOnly, type DraftKeeper, type KeptDraft } from "./draftKeeper.js";
import { chooseSender, draftHasText, draftSender, MailStore, NEW_DRAFT, PAGE_SIZE, pickServer, queryFor, senderChoice } from "./store.js";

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
  const aliases = new Map<string, string>();
  const current = (id: string): string => { const next = aliases.get(id); return next ? current(next) : id; };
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
    message: async (id) => {
      const m = messages.find((x) => x.id === current(id));
      if (!m) throw new MailError("Unknown message.", 404);
      return { ...m };
    },
    setFlags: async (ids, flags) => {
      await gate("setFlags");
      messages = messages.map((m) => (ids.includes(m.id) ? { ...m, ...(flags.unread !== undefined ? { unread: flags.unread } : {}), ...(flags.flagged !== undefined ? { flagged: flags.flagged } : {}) } : m));
    },
    // Wie der echte Server: eine verschobene Nachricht bekommt eine neue Kennung, die alte führt weiter zu ihr.
    move: async (given, to) => {
      const ids = given.map(current);
      await gate("move");
      if (!ids.every((id) => messages.some((m) => m.id === id))) throw new MailError("Unknown message.", 404);
      messages = messages.map((m) => {
        if (!ids.includes(m.id)) return m;
        const id = `moved${++moved}`;
        aliases.set(m.id, id);
        return { ...m, folder: PATH[to] ?? to, id };
      });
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
    /** Der Server hat neu gestartet: zu alten Kennungen kennt er die neuen nicht mehr. */
    forget: () => { aliases.clear(); },
    /** Eine Nachricht ist endgültig gelöscht. */
    drop: (subject: string) => { messages = messages.filter((m) => m.subject !== subject); },
    at: () => Object.fromEntries(messages.map((m) => [m.subject, m.folder])),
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
    expect(await store.send("t2", { accountId: "a", to: [{ address: "p2@x.example" }], subject: d.subject, text: d.text, replyTo: d.replyTo })).toBe(false);
    expect(store.getState()).toMatchObject({ sendError: "The recipient was rejected.", composing: "t2", sending: false });
    expect(store.getState().drafts.t2).toBeDefined();
    f.failing.clear();
    expect(await store.send("t2", { accountId: "a", to: [{ address: "p2@x.example" }], subject: d.subject, text: d.text, replyTo: d.replyTo })).toBe(true);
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
    expect(await store.saveDraft(NEW_DRAFT, { accountId: "a", to: [{ address: "dana@example.org" }], subject: draft.subject, text: "My edits" })).toBe(true);
    expect(f.calls).toContain("move");
  });
  it("continues a draft from another device with every recipient, attachment and the answered message", async () => {
    const f = fake();
    f.api.folders = async () => [{ accountId: "a", path: "Drafts", name: "Drafts", role: "drafts", unread: 0, total: 1 }];
    const store = await ready(f);
    const file = { id: "f1", filename: "offer.pdf", contentType: "application/pdf", size: 3, inline: false };
    f.add(9, { threadId: "t1", folder: "Drafts" });
    await store.open("t1");
    store.reviewCopy(message(9, { threadId: "t1", date: 2_000_000, from: { address: account.email }, folder: "Drafts", to: [{ address: "dana@example.org" }, { address: "kim@example.org" }], cc: [{ address: "lee@example.org" }], hasAttachments: true, attachments: [file] }));
    expect(store.getState().drafts[NEW_DRAFT]).toMatchObject({ to: "dana@example.org, kim@example.org", cc: "lee@example.org", showCc: true, included: ["f1"], original: { id: "m9" }, replyTo: "m1", savedAs: "m9" });
  });
  it("opens a draft written under another own address and keeps that address, unless the server cannot send it", async () => {
    for (const sendAs of [true, undefined] as const) {
      const f = fake();
      f.api.folders = async () => [{ accountId: "a", path: "Drafts", name: "Drafts", role: "drafts", unread: 0, total: 1 }];
      f.api.accounts = async () => [{ ...account, ...(sendAs ? { sendAs } : {}) }];
      const store = await ready(f);
      store.reviewCopy(message(1, { from: { name: "Alex", address: "alex@own.example" }, folder: "Drafts", to: [] }));
      const now = () => store.getState().drafts[NEW_DRAFT]!, accounts = store.getState().accounts;
      expect(store.getState().composing).toBe(NEW_DRAFT);
      expect(draftSender(now(), accounts)).toEqual(sendAs && { name: "Alex", address: "alex@own.example" });
      const input = { accountId: "a", to: [], subject: now().subject, text: now().text };
      // Ohne die Adresse, die unter „From“ steht, geht nichts hinaus.
      if (sendAs) expect(await store.saveDraft(NEW_DRAFT, input)).toBe(false);
      const choice = senderChoice(now(), accounts);
      expect(choice).toMatchObject({ shown: true, options: sendAs ? [{ label: "alex@own.example" }, { id: "a" }] : [{ id: "a" }] });
      store.updateDraft(NEW_DRAFT, chooseSender(now(), "a"));
      expect(draftSender(now(), accounts)).toBeUndefined();
      store.updateDraft(NEW_DRAFT, chooseSender(now(), choice.value));
      expect(draftSender(now(), accounts)?.address).toBe(sendAs && "alex@own.example");
    }
  });
  it("retires a partially sent draft, keeps the task open and names only rejected recipients", async () => {
    const f = fake(), store = await ready(f);
    const rejected = ["lee@example.org", "sam@example.org"];
    f.api.send = async () => ({ rejected });
    const finish = vi.fn(async () => true);
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "dana@example.org", cc: rejected.join(", "), subject: "Pricing", text: "Hello" });
    const input = { accountId: "a", to: [{ address: "dana@example.org" }], cc: rejected.map(address => ({ address })), subject: "Pricing", text: "Hello" };
    expect(await store.send(NEW_DRAFT, input, finish)).toBe(true);
    expect(finish).not.toHaveBeenCalled();
    expect(store.getState().drafts[NEW_DRAFT]).toBeUndefined();
    expect(store.getState().partialSend).toEqual({ rejected, taskOpen: true });
    store.dismissPartialSend();
    expect(store.getState().partialSend).toBeUndefined();
  });

  it("waits for confirmation, retains failed mail, and separates write-back errors from send errors", async () => {
    const f = fake(), store = await ready(f);
    const input = { accountId: "a", to: [{ address: "dana@example.org" }], subject: "Pricing", text: "Here is the quote." };
    let updates = 0;
    const finish = async () => { updates++; throw new Error("offline"); };
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "dana@example.org", subject: input.subject, text: input.text });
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
  store.updateDraft(NEW_DRAFT, { to: "alex@example.org", subject: "Meeting", files: [file] });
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
    store.updateDraft(NEW_DRAFT, { to: "me@example.org", subject: input.subject, text: input.text });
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

describe("a message leaves only as written", () => {
  const input = { accountId: "a", to: [{ address: "p2@x.example" }], subject: "Hi", text: "Hi" };
  const timing = { delay: 10, zone: "UTC" } as const;

  it("sends, schedules and saves only an existing draft, to its own recipients and from its own account", async () => {
    const f = fake();
    let queued = 0;
    f.api.delivery = { list: async () => [], copy: async () => input, cancel: async () => undefined, enqueue: async () => { queued++; throw new Error("not expected"); } };
    const store = await ready(f);
    expect(await store.send(NEW_DRAFT, input)).toBe(false);
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "p2@x.example", subject: "Hi", text: "Hi" });
    for (const other of [{ ...input, to: [{ address: "p3@x.example" }] }, { ...input, bcc: [{ address: "p3@x.example" }] }, { ...input, accountId: "b" }]) {
      expect(await store.send(NEW_DRAFT, other)).toBe(false);
      expect(await store.schedule(NEW_DRAFT, other, timing)).toBe(false);
      expect(await store.saveDraft(NEW_DRAFT, other)).toBe(false);
      expect(store.getState().sendError).toMatch(/message changed/);
    }
    expect(f.calls.filter((c) => c === "send" || c === "saveDraft")).toEqual([]);
    expect(queued).toBe(0);
    expect(store.getState().drafts[NEW_DRAFT]?.text).toBe("Hi");
    expect(await store.send(NEW_DRAFT, input)).toBe(true);
  });

  it("keeps a started message when another kind of reply or another message is chosen", async () => {
    const f = fake();
    f.add(12, { threadId: "t2" });
    const store = await ready(f);
    await store.open("t2");
    store.compose("reply", "m2");
    store.updateDraft("t2", { text: `For person 2${store.getState().drafts.t2!.text}` });
    const started = store.getState().drafts.t2;
    store.closeComposer();
    for (const [mode, id, to] of [["reply", "m12", "Person 12 <p12@x.example>"], ["forward", undefined, ""], ["replyAll", undefined, "Person 2 <p2@x.example>"]] as const) {
      store.compose(mode, id);
      // Der angefangene Text wartet daneben und steht nie über anderen Empfängern.
      expect(store.getState().drafts.t2).toMatchObject({ mode, to });
      expect(store.getState().drafts.t2?.text).not.toContain("For person 2");
      expect(Object.values(store.getState().drafts)).toContain(started);
      expect(store.unfinished("t2", "reply")).toBe(true);
    }
    store.compose("reply", "m2");
    expect(store.getState().drafts).toEqual({ t2: started });
    expect(store.getState()).toMatchObject({ composing: "t2", drafts: { t2: { to: "Person 2 <p2@x.example>", replyTo: "m2" } } });
    store.closeComposer(true);
    store.compose("reply", "m12");
    expect(store.getState().drafts.t2).toMatchObject({ to: "Person 12 <p12@x.example>", replyTo: "m12" });
    // Unverändert: ein anderes Ziel tauscht den vorbereiteten Text einfach aus.
    store.compose("reply", "m2");
    expect(store.getState().drafts.t2?.replyTo).toBe("m2");
    expect(Object.keys(store.getState().drafts)).toEqual(["t2"]);
  });

  it("does not answer a different message or from a different account when the chosen one is gone", async () => {
    const f = fake();
    const store = await ready(f);
    await store.open("t2");
    store.compose("reply", "gone");
    expect(store.getState().drafts.t2).toBeUndefined();
    expect(store.getState().toast?.text).toMatch(/moved or is gone/);
    store.compose("reply");
    store.updateDraft("t2", { text: "Started" });
    f.api.accounts = async () => [{ ...account, id: "b", email: "other@x.example" }];
    await store.refresh();
    const d = store.getState().drafts.t2!;
    expect(d.accountId).toBe("a");
    expect(await store.send("t2", { accountId: "b", to: [{ address: "p2@x.example" }], subject: d.subject, text: d.text, replyTo: d.replyTo })).toBe(false);
    expect(store.getState().sendError).toMatch(/Choose another one under From/);
    expect(f.calls).not.toContain("send");
  });

  it("changed recipients or subject of a reply are kept when it closes, an untouched reply is not", async () => {
    const store = await ready(fake());
    await store.open("t2");
    for (const patch of [{ cc: "lee@x.example" }, { subject: "Another subject" }]) {
      store.compose("reply");
      store.updateDraft("t2", patch);
      store.closeComposer();
      expect(store.getState().drafts.t2).toMatchObject(patch);
      store.compose("reply");
      store.closeComposer(true);
    }
    store.compose("reply");
    store.updateDraft("t2", { subject: store.getState().drafts.t2!.subject, showCc: true });
    store.closeComposer();
    expect(store.getState().drafts.t2).toBeUndefined();
  });
});

describe("kept drafts and accounts", () => {
  const kept = (patch: Partial<KeptDraft["draft"]> = {}): KeptDraft => ({ open: false, draft: { mode: "new", accountId: "a", to: "p2@x.example", cc: "", bcc: "", showCc: false, subject: "", text: "Kept", initial: "", ...patch } });

  it("a kept draft whose account is gone waits for a new sender instead of switching", async () => {
    const f = fake();
    const store = await ready(f, { drafts: { load: async () => ({ new: kept({ accountId: "work" }) }), put: async () => undefined } });
    store.compose("new");
    expect(store.getState().drafts.new?.accountId).toBe("work");
    const input = { accountId: "work", to: [{ address: "p2@x.example" }], subject: "", text: "Kept" };
    expect(await store.send(NEW_DRAFT, input)).toBe(false);
    expect(store.getState().sendError).toMatch(/Choose another one under From/);
    expect(f.calls).not.toContain("send");
    store.updateDraft(NEW_DRAFT, { accountId: "a" });
    expect(await store.send(NEW_DRAFT, { ...input, accountId: "a" })).toBe(true);
    store.dispose();
  });

  it("Compose before the kept draft is loaded ends up with the kept text, and neither text is lost", async () => {
    for (const address of [undefined, "p3@x.example"]) {
      let load = () => {};
      const waiting = new Promise<void>((r) => { load = r; });
      const rows = new Map<string, KeptDraft>([["new", kept()]]);
      const store = new MailStore({ api: fake().api, drafts: { load: async () => { await waiting; return Object.fromEntries(rows); }, put: async (_s, key, d) => { if (d) rows.set(key, d); else rows.delete(key); } } });
      const start = store.init();
      await tick();
      store.compose("new");
      if (address) store.updateDraft(NEW_DRAFT, { to: address });
      await store.flushDrafts();
      expect(rows.get("new")?.draft.text).toBe("Kept");
      load();
      await start;
      await store.flushDrafts();
      expect(store.getState()).toMatchObject({ composing: NEW_DRAFT, drafts: { new: address ? { text: "", to: address } : { text: "Kept", to: "p2@x.example" } } });
      expect([...rows.values()].filter((d) => d.draft.text === "Kept")).toHaveLength(1);
      expect(rows.size).toBe(address ? 2 : 1);
      store.dispose();
    }
  });

  it("asks again whose drafts these are when the server did not say at first", async () => {
    const server: { scope?: string } = {};
    const store = await ready(fake(), { scope: async () => server.scope, drafts: { load: async (s): Promise<Record<string, KeptDraft>> => (s === "me" ? { new: kept() } : {}), put: async () => undefined } });
    expect(store.getState().drafts).toEqual({});
    server.scope = "me";
    await store.refresh();
    await tick();
    expect(store.getState().drafts.new?.text).toBe("Kept");
    store.dispose();
  });

  it("a changed Cc survives a restart, and the kept form stays the same", async () => {
    const rows = new Map<string, KeptDraft>();
    const drafts: DraftKeeper = { load: async () => Object.fromEntries(rows), put: async (_s, key, d) => { if (d) rows.set(key, d); else rows.delete(key); } };
    const first = await ready(fake(), { drafts });
    await first.open("t2");
    first.compose("reply");
    first.updateDraft("t2", { cc: "lee@x.example" });
    await first.flushDrafts();
    first.dispose();
    expect(rows.get("t2")?.draft).not.toHaveProperty("edited");
    const second = await ready(fake(), { drafts });
    await second.open("t2");
    second.closeComposer();
    await second.flushDrafts();
    expect(rows.get("t2")?.draft.cc).toBe("lee@x.example");
    second.dispose();
  });
});

it("keeps the task precondition and operation ID on retry and surfaces a conflict", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    if (url.pathname !== "/mail/v1/task") return Response.json({ accounts: [] });
    calls.push(url);
    if (calls.length === 1) throw new Error("Offline");
    return Response.json({ error: "The linked tasks changed." }, { status: 409 });
  });
  const store = new MailStore();
  try {
    await syncConfig.save({ url: "https://one.example", token: "one" });
    const create = () => store.taskFromThread("a", "t", "Review", "seen");
    await expect(create()).rejects.toThrow("Offline");
    await expect(create()).rejects.toThrow("The linked tasks changed.");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.searchParams.get("taskSet")).toBe("seen");
    expect(calls[0]!.searchParams.get("op")).toBeTruthy();
    expect(calls[1]!.href).toBe(calls[0]!.href);
  } finally { store.dispose(); vi.unstubAllGlobals(); await syncConfig.save(undefined); }
});

describe("switching the server while a message is on its way", () => {
  afterEach(async () => { vi.unstubAllGlobals(); await syncConfig.save(undefined); });

  /** Zwei Server mit je einem Konto derselben Kennung; Senden, Sichern und Planen warten, bis der Test antwortet. */
  async function setup({ attention = 0 } = {}) {
    const calls: string[] = [], rows = new Map<string, KeptDraft>();
    let answer: (status: number) => void = () => {};
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const { host, pathname } = new URL(url);
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
      if (pathname === "/mail/v1/accounts") return json({ accounts: [{ ...account, name: host, unread: 1, delivery: { pending: 0, attention: host.startsWith("one") ? attention : 0 } }] });
      if (init.method === "POST") {
        calls.push(`${host}${pathname}`);
        if (!/\/(send|drafts|delivery|flags)$/.test(pathname)) return json({});
        return new Promise<Response>((resolve) => { answer = (status) => resolve(json(status < 300 ? { id: "x", accountId: "a", zone: "UTC", at: Date.now() + 10_000, recipients: 1, first: "p2@x.example", subject: "", files: 0, state: "queued" } : { error: "Rejected" }, status)); });
      }
      if (attention && pathname === "/mail/v1/threads") return json({ threads: [{ id: "t1", accountId: "a", subject: "Hi", participants: [], snippet: "", date: 1, count: 1, unread: true, flagged: false, hasAttachments: false, messageIds: ["m1"] }], more: false });
      if (attention && pathname === "/mail/v1/delivery") return json({ entries: [{ id: "x", accountId: "a", zone: "UTC", at: 1, recipients: 1, first: "p2@x.example", subject: "", files: 0, state: "failed" }] });
      return json({ folders: [], threads: [], more: false, entries: [], senders: [], searches: [], seq: 0, events: [] });
    });
    const at = (server: string, key: string) => rows.get(`${server} ${key}`);
    const drafts: DraftKeeper = {
      load: async (server) => Object.fromEntries([...rows].filter(([k]) => k.startsWith(server + " ")).map(([k, d]) => [k.slice(server.length + 1), structuredClone(d)])),
      put: async (server, key, d) => { if (d) rows.set(`${server} ${key}`, d); else rows.delete(`${server} ${key}`); },
    };
    const go = async (name: string) => { await syncConfig.save({ url: `https://${name}.example`, token: name }); await tick(20); };
    await syncConfig.save({ url: "https://one.example", token: "one" });
    const store = new MailStore({ drafts });
    await store.init();
    const write = (text: string) => { store.compose("new"); store.updateDraft(NEW_DRAFT, { to: "p2@x.example", text, savedAs: "saved" }); };
    return { store, calls, at, go, write, answer: async (status: number) => { answer(status); await tick(20); } };
  }
  const input = { accountId: "a", to: [{ address: "p2@x.example" }], subject: "", text: "First" };
  const ways = {
    send: (s: MailStore) => s.send(NEW_DRAFT, input),
    save: (s: MailStore) => s.saveDraft(NEW_DRAFT, input),
    schedule: (s: MailStore) => s.schedule(NEW_DRAFT, input, { delay: 10, zone: "UTC" }),
  };

  it.each(Object.keys(ways) as (keyof typeof ways)[])("%s finishes at its own server and leaves the draft of the new one alone", async (way) => {
    const t = await setup();
    t.write("First");
    const done = ways[way](t.store);
    await tick();
    await t.go("two");
    t.write("Second");
    await t.answer(200);
    expect(await done).toBe(true);
    expect(t.store.getState().drafts.new?.text).toBe("Second");
    expect(t.store.getState().composing).toBe(NEW_DRAFT);
    await t.store.flushDrafts();
    expect(t.at("https://one.example", "new")).toBeUndefined();
    expect(t.at("https://two.example", "new")?.draft.text).toBe("Second");
    expect(t.calls.some((c) => c === "one.example/mail/v1/messages/move")).toBe(true);
    expect(t.calls.filter((c) => c.startsWith("two."))).toEqual([]);
    t.store.dispose();
  });

  it("a change rejected by the previous server alters nothing at the new one", async () => {
    const t = await setup({ attention: 1 });
    await t.store.refresh();
    await tick();
    expect(t.store.getState().deliveryIssues).toHaveLength(1);
    const done = t.store.setUnread("t1", false);
    await tick();
    expect(t.store.getState().pending).toBe(1);
    await t.go("two");
    const before = t.store.getState();
    expect(before.accounts[0]?.name).toBe("two.example");
    expect(before.deliveryIssues).toBeUndefined();
    expect(before.pending).toBe(0);
    await t.answer(503);
    expect(await done).toBe(false);
    const { accounts, folders, threads, pending, toast } = t.store.getState();
    expect({ accounts, folders, threads, pending, toast }).toEqual({ accounts: before.accounts, folders: before.folders, threads: before.threads, pending: 0, toast: undefined });
    t.store.dispose();
  });

  it("back at the first server, a message that went out does not wait there a second time", async () => {
    const t = await setup();
    t.write("First");
    const done = ways.send(t.store);
    await tick();
    await t.go("two");
    await t.go("one");
    expect(t.store.getState().drafts.new?.text).toBe("First");
    await t.answer(200);
    expect(await done).toBe(true);
    expect(t.store.getState().drafts.new).toBeUndefined();
    t.store.dispose();
  });

  it("a rejected message stays a draft at its own server and does not block the new one", async () => {
    const t = await setup();
    t.write("First");
    const done = ways.send(t.store);
    await tick();
    await t.go("two");
    await t.answer(422);
    expect(await done).toBe(false);
    expect(t.store.getState()).toMatchObject({ sending: false, toast: { kind: "error" } });
    expect(t.store.getState().sendError).toBeUndefined();
    expect(t.at("https://one.example", "new")?.draft.text).toBe("First");
    t.store.dispose();
  });
});

describe("moving, undo and redo touch exactly the chosen messages", () => {
  it("an open conversation that is not listed moves only its messages of this mailbox", async () => {
    const f = fake();
    f.add(12, { threadId: "t2", folder: "Sent" });
    f.add(13, { threadId: "t2", folder: "Archive" });
    const store = await ready(f);
    await store.open("t2");
    store.select({ unreadOnly: true });
    await tick();
    expect(store.getState().threads.some((t) => t.id === "t2")).toBe(false);
    expect(await store.trash("t2")).toBe(true);
    expect(f.at()).toMatchObject({ "Subject 2": "Trash", "Subject 12": "Sent", "Subject 13": "Archive" });
  });

  it("an open conversation from another mailbox moves from the only one it is in, otherwise not at all", async () => {
    const f = fake();
    const folders = f.api.folders;
    f.api.folders = async () => [...await folders(), { accountId: "a", path: "Sent", name: "Sent", role: "sent", unread: 0, total: 1 }];
    f.add(12, { threadId: "t9", folder: "Clients" });
    f.add(13, { threadId: "t9", folder: "Sent" });
    f.add(14, { threadId: "t10", folder: "Clients" });
    f.add(15, { threadId: "t10", folder: "Archive" });
    const store = await ready(f);
    await store.open("t9");
    expect(await store.trash("t9")).toBe(true);
    expect(f.at()).toMatchObject({ "Subject 12": "Trash", "Subject 13": "Sent" });
    await store.undo();
    expect(f.at()).toMatchObject({ "Subject 12": "Clients", "Subject 13": "Sent" });
    await store.open("t10");
    expect(await store.trash("t10")).toBe(false);
    expect(f.at()).toMatchObject({ "Subject 14": "Clients", "Subject 15": "Archive" });
    expect(store.getState().toast?.text).toMatch(/own mailbox/);
  });

  it.each([true, false])("Undo leaves another message at the target alone (server knows the new IDs: %s)", async (known) => {
    const f = fake();
    const store = await ready(f);
    await store.trash("t2");
    f.drop("Subject 2");
    f.add(12, { threadId: "t2", folder: "Trash" });
    if (!known) f.forget();
    await store.undo();
    expect(f.at()["Subject 12"]).toBe("Trash");
    expect(store.getState().toast).toMatchObject({ kind: "error" });
    expect(store.getState().toast?.text).toMatch(/can’t tell which/);
  });

  it("Undo finds the message again by date, sender and subject after a server restart, but never one of two alike", async () => {
    const f = fake();
    const store = await ready(f);
    await store.trash("t2");
    f.add(12, { threadId: "t2", folder: "Trash" });
    f.forget();
    await store.undo();
    expect(f.at()).toMatchObject({ "Subject 2": "INBOX", "Subject 12": "Trash" });
    await store.trash("t3");
    f.add(3, { id: "twin", folder: "Trash" });
    f.forget();
    const moves = f.calls.filter((c) => c === "move").length;
    await store.undo();
    expect(f.calls.filter((c) => c === "move").length).toBe(moves);
  });

  it("Undo brings back what is still there and says so", async () => {
    const f = fake();
    f.add(12, { threadId: "t2" });
    const store = await ready(f);
    await store.trash("t2");
    f.drop("Subject 12");
    await store.undo();
    expect(f.at()["Subject 2"]).toBe("INBOX");
    expect(store.getState().toast?.text).toMatch(/1 of 2/);
  });

  it("Redo leaves a reply that arrived in between in the inbox", async () => {
    const f = fake();
    const store = await ready(f);
    await store.trash("t2");
    const step = takeStep()!;
    await (step.undo as () => Promise<void>)();
    f.add(12, { threadId: "t2" });
    await step.redo!();
    expect(f.at()).toMatchObject({ "Subject 2": "Trash", "Subject 12": "INBOX" });
    await (step.undo as () => Promise<void>)();
    expect(f.at()).toMatchObject({ "Subject 2": "INBOX", "Subject 12": "INBOX" });
  });

  it("the Undo of a notice belongs to its own move, whichever finishes first", async () => {
    const f = fake();
    const store = await ready(f);
    const move = f.api.move;
    const go: Record<string, () => void> = {};
    f.api.move = async (ids, to) => { if (/^m\d/.test(ids[0]!) && !go[ids[0]!]) await new Promise<void>((r) => { go[ids[0]!] = r; }); await move(ids, to); };
    const a = store.trash("t2"), b = store.archive("t3");
    await tick();
    go.m2!();
    await a;
    expect(store.getState().toast).toMatchObject({ text: "Moved to Trash", undo: true });
    const undone = store.undo();
    go.m3!();
    await Promise.all([undone, b]);
    expect(f.at()).toMatchObject({ "Subject 2": "INBOX", "Subject 3": "Archive" });
  });

  it("taken back with ⌘Z before the server answered, the notice offers no second Undo", async () => {
    const f = fake();
    const store = await ready(f);
    f.hold("move");
    const done = store.archive("t2");
    const back = (takeStep()!.undo as () => Promise<void>)();
    f.release("move");
    await Promise.all([done, back]);
    expect(store.getState().toast).toMatchObject({ text: "Moved back" });
    expect(store.getState().toast?.undo).toBeUndefined();
  });

  it("M226: Undo tries again while the server is still renaming the moved message", async () => {
    const f = fake();
    const waited: number[] = [];
    const store = await ready(f, { sleep: async (ms) => { waited.push(ms); if (waited.length === 2) f.failing.delete("move"); } });
    expect(await store.archive("t2")).toBe(true);
    waited.length = 0;
    f.failing.set("move", new MailError("Unknown message.", 404));
    await store.undo();
    expect(f.folderOf("t2")).toBe("INBOX");
    expect(store.getState().toast).toMatchObject({ text: "Moved back" });
    expect(waited).toEqual([400, 800]);
  });

  it("several at once: what cannot come back does not hold up the others", async () => {
    const f = fake();
    const store = await ready(f);
    expect(await store.moveMany(["t2", "t3"], "trash", (n) => `Moved ${n}`)).toBe(2);
    f.drop("Subject 2");
    await store.undo();
    expect(f.at()["Subject 3"]).toBe("INBOX");
    expect(store.getState().threads.some((t) => t.id === "t3")).toBe(true);
    expect(store.getState().toast?.kind).toBe("error");
  });
});

describe("a rejected change takes back only itself", () => {
  it("leaves the conversation opened meanwhile as it is", async () => {
    const f = fake();
    const store = await ready(f);
    await store.open("t3");
    f.hold("setFlags");
    const flag = store.toggleFlag("t2");
    await store.open("t2");
    expect(store.getState().open?.messages[0]).toMatchObject({ id: "m2", flagged: true });
    f.failing.set("setFlags", new MailError("Busy.", 503));
    f.release("setFlags");
    expect(await flag).toBe(false);
    expect(store.getState().open).toMatchObject({ id: "t2", flagged: false });
    expect(store.getState().open?.messages.map((m) => [m.id, m.flagged])).toEqual([["m2", false]]);
  });

  it("keeps another change to the same conversation and newer counts", async () => {
    const f = fake();
    const store = await ready(f);
    const wait: { resolve(): void; reject(e: Error): void }[] = [];
    f.api.setFlags = () => new Promise<void>((resolve, reject) => { wait.push({ resolve, reject }); });
    const read = store.setUnread("t1", false), flag = store.toggleFlag("t1");
    wait[1]!.reject(new Error("Busy."));
    expect(await flag).toBe(false);
    expect(store.getState().threads[0]).toMatchObject({ id: "t1", unread: false, flagged: false });
    const other = store.toggleFlag("t1");
    wait[0]!.resolve();
    expect(await read).toBe(true);
    expect(store.getState().threads[0]).toMatchObject({ unread: false, flagged: true });
    wait[2]!.resolve();
    await other;
    expect(store.getState().pending).toBe(0);
  });
});

describe("a draft that is on its way", () => {
  const input = { accountId: "a", to: [{ address: "p2@x.example" }], subject: "", text: "First" };
  const entry = { id: "x", accountId: "a", zone: "UTC", at: Date.now() + 10_000, recipients: 1, first: "p2@x.example", subject: "", files: 0, state: "queued" } as const;
  const ways = {
    send: (s: MailStore) => s.send(NEW_DRAFT, input),
    save: (s: MailStore) => s.saveDraft(NEW_DRAFT, input),
    schedule: (s: MailStore) => s.schedule(NEW_DRAFT, input, { delay: 10, zone: "UTC" }),
  };
  async function started(way: keyof typeof ways) {
    const f = fake();
    let settle = { resolve: () => {}, reject: (_: Error) => {} };
    const waiting = () => new Promise<void>((resolve, reject) => { settle = { resolve, reject }; });
    f.api.send = waiting;
    f.api.saveDraft = waiting;
    f.api.delivery = { list: async () => [], copy: async () => input, cancel: async () => undefined, enqueue: async () => { await waiting(); return entry; } };
    const store = await ready(f);
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { to: "p2@x.example", text: "First" });
    const draft = store.getState().drafts.new;
    const done = ways[way](store);
    await tick();
    store.closeComposer(true);
    return { store, done, draft, settle: () => settle };
  }

  it.each(Object.keys(ways) as (keyof typeof ways)[])("%s: closing does not discard it, and it is gone once accepted", async (way) => {
    const { store, done, draft, settle } = await started(way);
    expect(store.getState().drafts.new).toBe(draft);
    settle().resolve();
    expect(await done).toBe(true);
    expect(store.getState()).toMatchObject({ composing: undefined, sending: false, drafts: {} });
    expect(store.getState().drafts.new).toBeUndefined();
  });

  it("a rejection keeps it and says so although its form is closed", async () => {
    const { store, done, draft, settle } = await started("send");
    settle().reject(new Error("Rejected."));
    expect(await done).toBe(false);
    expect(store.getState().drafts.new).toBe(draft);
    expect(store.getState().sendError).toBeUndefined();
    expect(store.getState().toast).toMatchObject({ kind: "error" });
    expect(store.getState().toast?.text).toMatch(/not confirmed.*Rejected/);
    store.compose("new");
    expect(store.getState().drafts.new).toBe(draft);
  });
});

describe("a draft that could not be kept on this device", () => {
  afterEach(() => { vi.useRealTimers(); });
  /** Gerät, das Schreiben ablehnt, solange `error` gesetzt ist. */
  function device() {
    const rows = new Map<string, KeptDraft>();
    const d = {
      rows, error: undefined as Error | undefined,
      drafts: {
        load: async () => Object.fromEntries(rows),
        put: async (_server, key, kept, files) => {
          if (d.error) throw d.error;
          const { files: _, ...draft } = kept?.draft ?? ({} as KeptDraft["draft"]);
          const own = files ?? rows.get(key)?.draft.files;
          if (kept) rows.set(key, { open: kept.open, draft: { ...draft, ...(own?.length ? { files: own } : {}) } }); else rows.delete(key);
        },
      } satisfies DraftKeeper,
    };
    return d;
  }
  const write = (store: MailStore) => { store.compose("new"); store.updateDraft(NEW_DRAFT, { to: "p2@x.example", text: "Kept", files: [new File(["x"], "a.txt")] }); };

  it("is written with its attachments the next time and survives a restart", async () => {
    const d = device(), store = await ready(fake(), { drafts: d.drafts });
    d.error = new Error("Quota");
    write(store);
    await store.flushDrafts();
    expect(d.rows.size).toBe(0);
    d.error = undefined;
    await store.flushDrafts();
    store.dispose();
    const second = await ready(fake(), { drafts: d.drafts });
    expect(second.getState().drafts.new).toMatchObject({ text: "Kept", files: [{ name: "a.txt" }] });
    second.dispose();
  });

  it("is tried again by itself, and a lasting failure is said once", async () => {
    const d = device(), store = await ready(fake(), { drafts: d.drafts });
    await store.flushDrafts();
    vi.useFakeTimers();
    d.error = new Error("Quota");
    write(store);
    const said: string[] = [];
    store.subscribe(() => { const t = store.getState().toast; if (t && said.at(-1) !== `${t.id} ${t.text}`) said.push(`${t.id} ${t.text}`); });
    for (let i = 0; i < 20; i++) { store.updateDraft(NEW_DRAFT, { text: `Kept ${i}` }); await vi.advanceTimersByTimeAsync(300); }
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/can’t be kept on this device/);
    d.error = undefined;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(d.rows.get(NEW_DRAFT)?.draft).toMatchObject({ text: "Kept 19", files: [{ name: "a.txt" }] });
    store.dispose();
  });

  it("a sent message that could not be removed from the device is removed later", async () => {
    const d = device(), store = await ready(fake(), { drafts: d.drafts });
    write(store);
    await store.flushDrafts();
    vi.useFakeTimers();
    d.error = new Error("Busy");
    store.closeComposer(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(d.rows.size).toBe(1);
    d.error = undefined;
    await vi.advanceTimersByTimeAsync(2000);
    expect(d.rows.size).toBe(0);
    store.dispose();
  });

  it("stays quiet where the device keeps nothing at all (private browsing)", async () => {
    const d = device(), store = await ready(fake(), { drafts: d.drafts });
    await store.flushDrafts();
    vi.useFakeTimers();
    d.error = new DraftsSessionOnly("private");
    write(store);
    const put = vi.spyOn(d.drafts, "put");
    await vi.advanceTimersByTimeAsync(200_000);
    expect(put).toHaveBeenCalledOnce();
    expect(store.getState().toast).toBeUndefined();
    expect(store.getState().drafts.new?.text).toBe("Kept");
    store.dispose();
  });
});

it("aus Junk und Trash geöffnet, fragt die App nach den Mails dieses Ordners", async () => {
  const f = fake(2), asked: unknown[] = [], thread = f.api.thread;
  const store = new MailStore({ api: { ...f.api, thread: (id, opts) => { asked.push(opts); return thread(id, opts); } } });
  await store.init();
  await store.open("t1");
  for (const view of ["junk", "trash"]) { store.select({ view }); await store.open("t1"); }
  expect(asked).toEqual([{ drafts: false }, { drafts: false, folder: "junk" }, { drafts: false, folder: "trash" }]);
});
