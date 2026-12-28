// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liste, Suche, Markieren, Verschieben, Blockieren, Erinnern, Bilder: eine Aktion gilt genau dem Gewählten, ein
// abgelehnter Schritt lässt nichts zurück, und wer inzwischen woanders ist, bleibt dort.
import { MAIL_UNSURE, MailError, type MailAccount, type MailApi, type MailFolder, type MailMessage, type MailReminder, type MailSavedSearch, type MailSender, type MailThreadSummary } from "@based/brain/mail";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastStep, redoNext, undoNext } from "../shell/pageUndo.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { syncConfig } from "../shell/storage.js";
import { MailStore, PAGE_SIZE } from "./store.js";

const box = (id: string): MailAccount => ({ id, name: id, email: `${id}@me.example`, user: id, imap: { host: "i", port: 993, secure: true }, smtp: { host: "s", port: 465, secure: true }, state: "connected", unread: 0, reminders: 0 });
const PATHS: Record<string, string> = { inbox: "INBOX", archive: "Archive", trash: "Trash", junk: "Junk", sent: "Sent" };
const msg = (id: string, threadId: string, patch: Partial<MailMessage> = {}): MailMessage => ({
  id, accountId: "a", folder: "INBOX", threadId, from: { address: `${id}@x.example` }, to: [{ address: "a@me.example" }], cc: [], bcc: [], replyTo: [],
  subject: threadId, snippet: "", date: 1_000_000 - Number(/\d+/.exec(threadId)?.[0] ?? 0) * 1000, unread: false, flagged: false, answered: false, hasAttachments: false, text: "Hello", remoteImages: false, attachments: [], ...patch,
});

/** Ein Postfach im Speicher; `api` lässt sich je Test überschreiben. */
function mailbox(messages: MailMessage[], accounts = [box("a")]) {
  const alias = new Map<string, string>();
  const now = (id: string): string => (alias.has(id) ? now(alias.get(id)!) : id);
  const db = { messages, saved: [] as MailSavedSearch[], senders: [] as MailSender[], reminders: new Map<string, MailReminder>(), flags: [] as { ids: string[]; flags: object }[], own: [] as { accountId: string; path: string }[] };
  let n = 0;
  const summary = (id: string, folder: string): MailThreadSummary => {
    const all = db.messages.filter((m) => m.threadId === id), here = all.filter((m) => m.folder === folder), rows = here.length ? here : all, last = rows.at(-1)!;
    const flag = rows.filter((m) => m.flagged).at(-1), reminder = db.reminders.get(id);
    return { id, accountId: last.accountId, subject: last.subject, participants: rows.map((m) => m.from), snippet: "", date: last.date, count: rows.length, unread: rows.some((m) => m.unread), flagged: !!flag, flagColor: flag?.flagColor, hasAttachments: false, messageIds: here.map((m) => m.id), ...(reminder ? { reminder } : {}) };
  };
  const folders = (): MailFolder[] => accounts.flatMap((a) => [...Object.entries(PATHS).map(([role, path]) => ({ accountId: a.id, path, name: path, role: role as MailFolder["role"], unread: db.messages.filter((m) => m.accountId === a.id && m.folder === path && m.unread).length, total: 0 })),
    ...db.own.filter((f) => f.accountId === a.id).map((f) => ({ ...f, name: f.path, role: "other" as const, unread: 0, total: 0 }))]);
  const api: MailApi = {
    accounts: async () => accounts.map((a) => ({ ...a })), addAccount: async () => accounts[0]!, testAccount: async () => undefined, updateAccount: async () => accounts[0]!, removeAccount: async () => undefined, syncAccount: async () => undefined,
    folders: async () => folders(),
    threads: async (q = {}) => {
      const view = q.folder ?? "inbox", saved = db.saved.find((s) => view.endsWith(s.id)), path = saved ? "INBOX" : PATHS[view] ?? view;
      let ids = [...new Set(db.messages.filter((m) => m.folder === path && (!q.accountId || m.accountId === q.accountId)).map((m) => m.threadId))];
      if (view === "inbox") for (const [id, r] of db.reminders) if (r.due && !ids.includes(id)) ids.push(id);
      const words = [saved?.q, q.q].filter((w) => w);
      ids = ids.filter((id) => words.every((w) => id.includes(w!)));
      const all = ids.map((id) => summary(id, path)).filter((t) => (!q.unread || t.unread) && (!q.flagged || t.flagged)).sort((x, y) => y.date - x.date).filter((t) => q.before === undefined || t.date < q.before);
      return { threads: all.slice(0, q.limit), more: all.length > (q.limit ?? 50) };
    },
    thread: async (id) => { const ms = db.messages.filter((m) => m.threadId === id); return { ...summary(id, ms[0]!.folder), messages: ms.map((m) => ({ ...m })) }; },
    message: async (id) => { const m = db.messages.find((x) => x.id === now(id)); if (!m) throw new MailError("Unknown message.", 404); return { ...m }; },
    setFlags: async (ids, flags) => {
      db.flags.push({ ids: [...ids], flags });
      const own = ids.map(now), flagged = flags.flagColor ? true : flags.flagged;
      db.messages = db.messages.map((m) => (own.includes(m.id) ? { ...m, ...(flags.unread !== undefined ? { unread: flags.unread } : {}), ...(flagged !== undefined ? { flagged, flagColor: flagged ? flags.flagColor ?? "red" : undefined } : {}) } : m));
    },
    move: async (ids, to) => {
      const own = ids.map(now);
      db.messages = db.messages.map((m) => { if (!own.includes(m.id)) return m; const id = `v${++n}`; alias.set(m.id, id); return { ...m, id, folder: PATHS[to] ?? to }; });
    },
    mark: async (ids, change) => { for (const id of ids) if (change.remind) db.reminders.set(id, { ...change.remind, due: false } as MailReminder); else if (change.remind === null) db.reminders.delete(id); },
    senders: async () => [...db.senders],
    setSender: async (address, patch) => { const old = db.senders.find((s) => s.address === address) ?? { address, vip: false, blocked: false, images: false }; const next = { ...old, ...patch, ...(patch.blocked ? { vip: false, images: false } : {}) } as MailSender; db.senders = [...db.senders.filter((s) => s !== old), next]; return next; },
    searches: async () => [...db.saved],
    saveSearch: async (input) => { const made = { ...input, id: input.id ?? "s1" } as MailSavedSearch; db.saved = [...db.saved.filter((s) => s.id !== made.id), made]; return made; },
    deleteSearch: async (id) => { db.saved = db.saved.filter((s) => s.id !== id); },
    createFolder: async (accountId, path) => { db.own.push({ accountId, path }); return folders().find((f) => f.path === path)!; },
    renameFolder: async (accountId, path, name) => { db.own = db.own.map((f) => (f.accountId === accountId && f.path === path ? { accountId, path: name } : f)); return folders().find((f) => f.path === name)!; },
    deleteFolder: async (accountId, path) => { db.own = db.own.filter((f) => f.accountId !== accountId || f.path !== path); },
    send: async () => undefined, saveDraft: async () => undefined, wait: () => new Promise(() => undefined),
  };
  const at = (id: string) => db.messages.filter((m) => m.threadId === id).map((m) => m.folder);
  return { api, db, at };
}

/** Der nächste Aufruf von `method` wartet, bis der Test ihn beantwortet. */
function hold<K extends keyof MailApi>(api: MailApi, method: K) {
  const real = api[method] as (...a: unknown[]) => Promise<unknown>;
  let open!: () => void, fail!: (e: Error) => void;
  const gate = new Promise<void>((resolve, reject) => { open = resolve; fail = reject; });
  (api as unknown as Record<string, unknown>)[method] = async (...a: unknown[]) => { (api as unknown as Record<string, unknown>)[method] = real; await gate; return real(...a); };
  return { open, fail };
}
const settled = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
const five = () => [1, 2, 3, 4, 5].map((i) => msg(`m${i}`, `t${i}`));
const run = async (step: { undo: unknown }) => { await (step.undo as () => Promise<unknown>)(); return true; };

let store: MailStore;
async function ready(f: { api: MailApi }) { store = new MailStore({ api: f.api }); await store.init(); return store; }
const ids = () => store.getState().threads.map((t) => t.id);
const toast = () => store.getState().toast?.text;
afterEach(() => { store?.dispose(); });

describe("blocking a sender", () => {
  it("moves the conversation it was asked for, although another mailbox is shown by the time the server answers", async () => {
    const f = mailbox(five());
    await ready(f);
    const answer = hold(f.api, "setSender");
    const done = store.block("t2", "m2@x.example", "Kim");
    store.select({ view: "archive" });
    answer.open(); await done;
    expect(f.at("t2")).toEqual(["Junk"]);
    expect(store.getState().selection.view).toBe("archive");
  });

  it("leaves mail outside the inbox where it is, although the inbox is shown by the time the server answers", async () => {
    const f = mailbox([...five(), msg("k", "t9", { folder: "Archive" })]);
    await ready(f);
    store.select({ view: "archive" }); await settled();
    const answer = hold(f.api, "setSender");
    const done = store.block("t9", "k@x.example", "Kim");
    f.db.messages.push(msg("k2", "t9"));
    store.select({ view: "inbox" }); await settled();
    answer.open(); await done;
    expect(f.at("t9")).toEqual(["Archive", "INBOX"]);
  });

  it("leaves a conversation where someone filed it before the server answered", async () => {
    const f = mailbox(five());
    await ready(f);
    const answer = hold(f.api, "setSender"), done = store.block("t2", "m2@x.example", "Kim");
    await store.archive("t2");
    answer.open(); await done;
    expect(f.at("t2")).toEqual(["Archive"]);
    expect(toast()).toBe("Kim is blocked. New mail goes to Junk.");
  });

  it("another mailbox that shows the same conversation keeps its row and what is open", async () => {
    const f = mailbox([...five(), msg("kept", "t2", { folder: "Archive" })]);
    await ready(f);
    const answer = hold(f.api, "setSender"), done = store.block("t2", "m2@x.example", "Kim");
    store.select({ view: "archive" }); await settled();
    await store.open("t2");
    answer.open(); await done;
    expect(f.at("t2")).toEqual(["Junk", "Archive"]);
    expect(ids()).toEqual(["t2"]);
    expect(store.getState()).toMatchObject({ openId: "t2", cursor: "t2" });
  });

  it("says when the conversation could not be moved, and Undo still unblocks", async () => {
    const f = mailbox(five());
    await ready(f);
    f.api.move = async () => { throw new Error("No Junk folder."); };
    await store.block("t2", "m2@x.example", "Kim");
    expect(store.getState().toast).toMatchObject({ kind: "error", undo: true, text: "Kim is blocked, but this conversation could not be moved to Junk." });
    await store.undo();
    expect(store.sender("m2@x.example")?.blocked).toBe(false);
  });

  it("Undo gives back VIP and images, and stays available when the server refuses it", async () => {
    const f = mailbox(five());
    f.db.senders = [{ address: "m2@x.example", vip: true, blocked: false, images: true }];
    await ready(f);
    await store.block("t2", "m2@x.example", "Kim");
    const real = f.api.setSender!;
    f.api.setSender = async () => { throw new Error("Offline."); };
    await store.undo();
    f.api.setSender = real;
    expect(lastStep()?.label).toBe("Kim is blocked");
    await undoNext(run);
    expect(store.sender("m2@x.example")).toMatchObject({ vip: true, blocked: false, images: true });
    expect(f.at("t2")).toEqual(["INBOX"]);
  });
});

describe("moving", () => {
  it("several at once: names what stayed behind, and Undo brings back the rest", async () => {
    const f = mailbox(five()), move = f.api.move;
    await ready(f);
    f.api.move = async (mail, to) => { if (mail.includes("m2")) throw new Error("Read-only."); await move(mail, to); };
    expect(await store.moveMany(["t1", "t2", "t3"], "archive", (n) => `Archived ${n} conversations`)).toBe(2);
    expect(store.getState().toast).toMatchObject({ text: "Archived 2 conversations · 1 could not be moved", undo: true });
    await store.undo();
    expect(ids()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
  });

  it("Undo and Redo use the new ids the server named, also after it restarted and two messages look the same", async () => {
    // Zwei gleiche Mails: Datum, Absender und Betreff sagen nicht, welche es war.
    const twins = () => [msg("one", "t1", { from: { address: "k@x.example" } }), msg("two", "t1", { from: { address: "k@x.example" }, folder: "Archive" })];
    for (const names of [true, false]) {
      const f = mailbox(twins()), move = f.api.move, find = f.api.message, known = new Set<string>();
      f.api.move = async (ids, to) => {
        const before = new Set(f.db.messages.map((m) => m.id));
        await move(ids, to);
        const made = f.db.messages.map((m) => m.id).filter((id) => !before.has(id));
        for (const id of ids) known.add(id);
        return names ? { moved: { [ids[0]!]: made[0]! } } : undefined;
      };
      // Neu gestartet: zu einer alten Kennung weiß der Server nichts mehr.
      f.api.message = async (id) => { if (known.has(id)) throw new MailError("Unknown message.", 404); return find(id); };
      await ready(f);
      await store.archive("t1");
      await store.undo().catch(() => undefined);
      expect(f.at("t1")).toEqual(names ? ["INBOX", "Archive"] : ["Archive", "Archive"]);
      if (names) {
        await redoNext();
        expect(f.at("t1")).toEqual(["Archive", "Archive"]);
        await undoNext(run);
        expect(f.at("t1")).toEqual(["INBOX", "Archive"]);
      } else expect(toast()).toMatch(/can’t tell which messages were moved/);
      store.dispose();
    }
  });

  it("Undo leaves alone what someone moved on since, although the server named its new id", async () => {
    const f = mailbox(five()), move = f.api.move;
    f.api.move = async (ids, to) => { await move(ids, to); return { moved: { [ids[0]!]: f.db.messages[1]!.id } }; };
    await ready(f);
    await store.archive("t2");
    await move([f.db.messages[1]!.id], "junk");
    await store.undo().catch(() => undefined);
    expect(f.at("t2")).toEqual(["Junk"]);
  });

  it("a rejected move opens the conversation again with its reply", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.open("t2");
    store.compose("reply");
    store.updateDraft("t2", { text: "Thanks" });
    const answer = hold(f.api, "move"), done = store.archive("t2");
    expect(store.getState()).toMatchObject({ openId: undefined, open: undefined, composing: undefined, cursor: "t3" });
    store.compose("reply");
    expect(store.getState().composing).toBeUndefined();
    answer.fail(new Error("Read-only.")); await done;
    expect(store.getState()).toMatchObject({ openId: "t2", composing: "t2", cursor: "t2" });
    expect(store.getState().open?.messages[0]!.id).toBe("m2");
  });

  it("a rejected move leaves whoever opened something else meanwhile where they are", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.open("t2");
    const answer = hold(f.api, "move"), done = store.archive("t2");
    await store.open("t4");
    store.close();
    answer.fail(new Error("Read-only.")); await done;
    expect(store.getState()).toMatchObject({ openId: undefined, cursor: "t4" });
  });

  it("archiving while the conversation is being marked as read counts it once", async () => {
    const f = mailbox([msg("m1", "t1", { unread: true }), msg("m2", "t2", { unread: true }), msg("m3", "t3", { unread: true })]);
    await ready(f);
    const read = hold(f.api, "setFlags"), move = hold(f.api, "move");
    await store.open("t1");
    const inbox = () => store.getState().folders.find((x) => x.role === "inbox")!.unread;
    expect(inbox()).toBe(2);
    const done = store.archive("t1");
    expect(inbox()).toBe(2);
    read.open(); move.open(); await done;
  });

  it("a rejected move opens nothing over a search begun meanwhile", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.open("t2");
    const answer = hold(f.api, "move"), done = store.archive("t2");
    store.search("t4");
    answer.fail(new Error("Read-only.")); await done;
    expect(store.getState()).toMatchObject({ openId: undefined, open: undefined });
    await vi.waitFor(() => expect(ids()).toEqual(["t4"]));
  });

  it("a slow move leaves the notice of a later step alone", async () => {
    const f = mailbox(five());
    await ready(f);
    for (const [move, flagged] of [[() => store.archive("t1"), true], [() => store.moveMany(["t2", "t3"], "archive", (n) => `Archived ${n}`), false]] as const) {
      const answer = hold(f.api, "move"), done = move();
      await store.setFlaggedMany(["t4", "t5"], flagged);
      const said = toast();
      expect(said).toMatch(/2 (conversations|flags)$/);
      answer.open(); await done;
      expect(toast()).toBe(said);
    }
    expect([f.at("t1"), f.at("t2"), f.at("t3")]).toEqual([["Archive"], ["Archive"], ["Archive"]]);
  });

  it("a conversation only here as a reminder: Undo keeps its time, Redo clears it again", async () => {
    const f = mailbox([...five(), msg("k", "t9", { folder: "Sent" })]), at = Date.now() + 86_400_000;
    f.db.reminders.set("t9", { kind: "later", at, due: true } as MailReminder);
    await ready(f);
    expect(ids()).toContain("t9");
    await store.archive("t9");
    expect(f.db.reminders.has("t9")).toBe(false);
    await undoNext(run);
    expect(f.db.reminders.get("t9")?.at).toBe(at);
    expect(toast()).toBe("Reminder set again");
    await redoNext();
    expect(f.db.reminders.has("t9")).toBe(false);
    expect(f.at("t9")).toEqual(["Sent"]);
  });

  it("Not junk works for a conversation opened from Junk beside another mailbox", async () => {
    const f = mailbox([...five(), msg("k", "t9", { folder: "Junk" })]);
    await ready(f);
    await store.open("t9");
    expect(store.inJunk("t9")).toBe(true);
    expect(store.inJunk("t1")).toBe(false);
    expect(await store.junk("t9")).toBe(true);
    expect(f.at("t9")).toEqual(["INBOX"]);
  });
});

describe("marking", () => {
  it("several as read: one Undo makes unread again only what was unread, Redo reads it again", async () => {
    const f = mailbox([msg("m1", "t1", { unread: true }), msg("m2", "t2"), msg("m3", "t3"), msg("m3b", "t3", { unread: true })]);
    await ready(f);
    await store.setUnreadMany(["t1", "t2", "t3"], false);
    const unread = () => f.db.messages.filter((m) => m.unread).map((m) => m.id);
    expect(unread()).toEqual([]);
    expect(store.getState().toast).toMatchObject({ text: "Marked 2 as read", undo: true });
    await undoNext(run);
    expect(unread()).toEqual(["m1", "m3b"]);
    expect(store.getState().threads.map((t) => t.unread)).toEqual([true, false, true]);
    await redoNext();
    expect(unread()).toEqual([]);
  });

  it("several flags: Undo gives back each color", async () => {
    const f = mailbox([msg("m1", "t1", { flagged: true, flagColor: "green" }), msg("m2", "t2"), msg("m3", "t3", { flagged: true, flagColor: "blue" })]);
    await ready(f);
    const colors = () => f.db.messages.map((m) => (m.flagged ? m.flagColor : undefined));
    await store.setFlagColor(["t1", "t2", "t3"], "purple");
    expect(colors()).toEqual(["purple", "purple", "purple"]);
    await store.undo();
    expect(colors()).toEqual(["green", undefined, "blue"]);
    await store.setFlaggedMany(["t1", "t3"], false);
    expect(toast()).toBe("Removed 2 flags");
    await store.undo();
    expect(colors()).toEqual(["green", undefined, "blue"]);
  });

  const looks = (f: ReturnType<typeof mailbox>) => f.db.messages.map((m) => `${m.id}:${m.unread ? "unread" : "read"}:${m.flagged ? m.flagColor : "none"}`);
  const mixed = () => mailbox([msg("old", "t1", { unread: true, flagged: true, flagColor: "green" }), msg("new", "t1"), msg("m2", "t2", { unread: true, flagged: true, flagColor: "blue" })]);

  it("several, not open: Undo gives each message of a conversation back its own state", async () => {
    const f = mixed(), before = looks(f);
    await ready(f);
    for (const change of [() => store.setUnreadMany(["t1", "t2"], false), () => store.setFlagColor(["t1", "t2"], "purple"), () => store.setFlaggedMany(["t1", "t2"], false)]) {
      await change();
      expect(looks(f)).not.toEqual(before);
      const after = looks(f);
      await undoNext(run);
      expect(looks(f)).toEqual(before);
      await redoNext();
      expect(looks(f)).toEqual(after);
      await undoNext(run);
      expect(looks(f)).toEqual(before);
    }
  });

  it("several, although their earlier state is unknown: they are marked, and Undo names what it could not restore", async () => {
    const f = mixed();
    await ready(f);
    f.api.thread = async () => { throw new Error("Offline."); };
    await store.setUnreadMany(["t1", "t2"], false);
    expect(f.db.messages.some((m) => m.unread)).toBe(false);
    await store.undo();
    expect(f.db.messages.filter((m) => m.unread).map((m) => m.id)).toEqual(["m2"]);
    expect(toast()).toBe("Undone · 1 could not be restored");
  });

  it("Undo and Redo for several leave alone what was marked otherwise since", async () => {
    const f = mailbox(five());
    await ready(f);
    const colors = () => f.db.messages.slice(0, 3).map((m) => (m.flagged ? m.flagColor : undefined));
    await store.setFlagColor(["t1", "t2", "t3"], "purple");
    await store.setFlagColor(["t2"], "green");
    // Auch von einem anderen Gerät, sobald die Liste es zeigt.
    await f.api.setFlags(["m3"], { flagColor: "blue" });
    await store.refresh();
    await undoNext(run);
    expect(colors()).toEqual([undefined, "green", "blue"]);
    expect(toast()).toBe("Undone · 2 could not be restored");
    await redoNext();
    expect(colors()).toEqual(["purple", "green", "blue"]);
  });

  it("a rejected change keeps the row in Flagged or Unread, although another change went through meanwhile", async () => {
    const f = mailbox(five().map((m) => ({ ...m, unread: true, flagged: true, flagColor: "red" as const })));
    await ready(f);
    store.select({ view: "flagged" }); await settled();
    const flag = hold(f.api, "setFlags"), unflag = store.toggleFlag("t2");
    await store.setUnread("t2", false);
    flag.fail(new Error("Read-only.")); await unflag;
    expect(ids()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    store.select({ view: "inbox", unreadOnly: true }); await settled();
    const read = hold(f.api, "setFlags"), reading = store.setUnread("t3", false);
    await store.toggleFlag("t3");
    read.fail(new Error("Read-only.")); await reading;
    expect(ids()).toContain("t3");
  });

  it("a conversation from several other mailboxes, opened by a link: a flag never reaches the sent message", async () => {
    const f = mailbox([msg("m1", "t1", { folder: "Archive" }), msg("m1b", "t1", { folder: "Junk" }), msg("mine", "t1", { folder: "Sent" }), msg("m2", "t2")]);
    await ready(f);
    await store.open("t1");
    await store.toggleFlag("t1");
    await store.setUnread("t1", true);
    expect(f.db.flags.map((c) => c.ids)).toEqual([["m1", "m1b"], ["m1", "m1b"]]);
  });

  it("a color reaches a conversation opened by a link that the list does not show, and goes again", async () => {
    const f = mailbox([msg("k", "t9", { folder: "Archive" }), msg("m1", "t1")]);
    await ready(f);
    await store.open("t9");
    await store.setFlagColor(["t9"], "green");
    expect(f.db.messages[0]).toMatchObject({ flagged: true, flagColor: "green" });
    expect(store.getState().open).toMatchObject({ flagged: true, flagColor: "green" });
    await store.setFlagColor(["t9"], null);
    expect(f.db.messages[0]!.flagged).toBe(false);
  });

  it("the open conversation shows a change only at the messages it was made for", async () => {
    const f = mailbox([msg("m1", "t1"), msg("mine", "t1", { folder: "Sent" })]);
    await ready(f);
    await store.open("t1");
    const shown = () => store.getState().open!.messages.map((m) => [m.id, m.flagged, m.unread]);
    const answer = hold(f.api, "setFlags"), flagging = store.toggleFlag("t1");
    expect(shown()).toEqual([["m1", true, false], ["mine", false, false]]);
    answer.open(); await flagging;
    await store.setUnread("t1", true);
    expect(shown()).toEqual([["m1", true, true], ["mine", false, false]]);
    expect(shown()).toEqual(f.db.messages.map((m) => [m.id, m.flagged, m.unread]));
    expect(store.getState().open).toMatchObject({ flagged: true, unread: true });
  });

  it("Undo pressed before the server refused all of them does not claim anything was undone", async () => {
    const f = mailbox(five());
    await ready(f);
    let refuse!: () => void;
    const wait = new Promise<void>((r) => { refuse = r; });
    f.api.setFlags = async () => { await wait; throw new Error("Offline."); };
    const marking = store.setFlaggedMany(["t1", "t2"], true), undoing = undoNext(run);
    refuse(); await marking; await undoing;
    expect(toast()).toBe("Could not flag the conversation. Offline.");
  });

  it("Undo for very many messages asks the server in portions it accepts", async () => {
    const f = mailbox([1, 2].flatMap((t) => Array.from({ length: 300 }, (_, i) => msg(`m${t}-${i}`, `t${t}`)))), set = f.api.setFlags;
    await ready(f);
    f.api.setFlags = async (mail, flags) => { if (mail.length > 500) throw new Error("Invalid request."); await set(mail, flags); };
    await store.setFlaggedMany(["t1", "t2"], true);
    expect(f.db.messages.every((m) => m.flagged)).toBe(true);
    await store.undo();
    expect(toast()).toBe("Undone");
    expect(f.db.messages.some((m) => m.flagged)).toBe(false);
  });

  it("several at once: names what could not be changed", async () => {
    const f = mailbox(five()), set = f.api.setFlags;
    await ready(f);
    f.api.setFlags = async (mail, flags) => { if (mail.includes("m1")) throw new Error("Offline."); await set(mail, flags); };
    await store.setFlaggedMany(["t1", "t2"], true);
    expect(store.getState().toast).toMatchObject({ text: "Flagged 1 conversation · 1 could not be changed", undo: true });
  });

  it("a later step keeps its own notice", async () => {
    const f = mailbox([msg("m1", "t1", { unread: true }), msg("m2", "t2", { unread: true })]);
    await ready(f);
    const read = hold(f.api, "setFlags"), marking = store.setUnreadMany(["t1", "t2"], false);
    await store.moveMany(["t1", "t2"], "archive", (n) => `Archived ${n}`);
    read.open(); await marking;
    expect(toast()).toBe("Archived 2");
  });

  it("flags and unread reach the same messages whether the conversation is open or not, never the sent one", async () => {
    const f = mailbox([msg("m1", "t1"), msg("mine", "t1", { folder: "Sent" }), msg("m2", "t2")]);
    await ready(f);
    await store.toggleFlag("t1");
    await store.toggleFlag("t1");
    await store.open("t1");
    await store.toggleFlag("t1");
    await store.setUnread("t1", true);
    expect(f.db.flags.filter((c) => "unread" in c.flags || (c.flags as { flagged?: boolean }).flagged).map((c) => c.ids)).toEqual([["m1"], ["m1"], ["m1"]]);
  });

  it("what no longer matches Flagged or Unread leaves the list, the open conversation stays", async () => {
    const f = mailbox([1, 2, 3].map((i) => msg(`m${i}`, `t${i}`, { unread: true, flagged: true })));
    await ready(f);
    store.select({ view: "flagged" }); await settled();
    store.setCursor("t2");
    await store.toggleFlag("t2");
    expect(ids()).toEqual(["t1", "t3"]);
    expect(store.getState().cursor).toBe("t3");
    store.select({ view: "inbox", unreadOnly: true }); await settled();
    await store.open("t1"); await settled();
    expect(ids()).toEqual(["t1", "t2", "t3"]);
    await store.setUnread("t3", false);
    expect(ids()).toEqual(["t1", "t2"]);
  });
});

describe("search and list", () => {
  it("a changed search takes the previous rows, picks and answers away at once", async () => {
    const f = mailbox(five());
    await ready(f);
    store.search("t"); store.search("t2");
    await vi.waitFor(() => expect(ids()).toEqual(["t2"]));
    const late = hold(f.api, "threads");
    store.select({ unreadOnly: false });
    store.search("t3");
    store.togglePick("t2");
    late.open(); await settled();
    expect(store.getState()).toMatchObject({ threads: [], listLoading: true, more: false });
    await vi.waitFor(() => expect(ids()).toEqual(["t3"]));
    store.search("t3 ");
    expect(ids()).toEqual(["t3"]);
  });

  it("clearing the search keeps the conversation on screen, and a reply goes to it", async () => {
    await ready(mailbox(five()));
    store.search("t4");
    await vi.waitFor(() => expect(ids()).toEqual(["t4"]));
    await store.open("t4");
    store.search("");
    expect(store.getState().open?.id).toBe("t4");
    store.compose("reply");
    expect(store.getState().drafts.t4?.to).toBe("m4@x.example");
  });

  it("a background refresh that fails while the list is awaited ends the loading and says why", async () => {
    const f = mailbox(five()), threads = f.api.threads;
    await ready(f);
    f.api.threads = async () => { throw new Error("Offline."); };
    store.select({ view: "archive" });
    // Ein Schritt am Rand (hier: eine Erinnerung) frischt währenddessen im Hintergrund auf.
    await (store as unknown as { loadList(quiet: boolean): Promise<void> }).loadList(true);
    expect(store.getState()).toMatchObject({ listLoading: false, error: "Offline." });
    f.api.threads = threads;
    await store.refresh();
    expect(store.getState().error).toBeUndefined();
  });

  it("says when older mail could not be searched", async () => {
    const f = mailbox(five()), threads = f.api.threads;
    f.api.threads = async (q, o) => { if (q?.q && !o?.atOnce) throw new Error("Timed out."); return { ...await threads(q, o), ...(q?.q ? { searching: true } : {}) }; };
    await ready(f);
    store.search("t2");
    await vi.waitFor(() => expect(toast()).toBe("Older mail could not be searched. Timed out."));
    expect(ids()).toEqual(["t2"]);
    store.search("nothing");
    await vi.waitFor(() => expect(store.getState().error).toBe("Older mail could not be searched. Timed out."));
  });

  it("the next shift-click starts at the row clicked last, also inside the selection", async () => {
    await ready(mailbox(five()));
    store.togglePick("t1"); store.pickRange("t5"); store.pickRange("t2");
    expect(store.getState().picked?.at(-1)).toBe("t2");
    store.togglePick("t3"); store.togglePick("t4"); store.togglePick("t5");
    store.pickRange("t3");
    expect([...store.getState().picked!].sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("Next and Previous do nothing when the shown attachment is gone", async () => {
    const file = (id: string) => ({ id, filename: id, contentType: "text/plain", size: 1, inline: false });
    await ready(mailbox([msg("m1", "t1", { attachments: [file("a"), file("b")] })]));
    await store.open("t1");
    store.showPreview("m1", "gone");
    store.stepPreview(1);
    expect(store.getState().preview?.attachmentId).toBe("gone");
    store.showPreview("m1", "a"); store.stepPreview(1);
    expect(store.getState().preview?.attachmentId).toBe("b");
  });
});

describe("mailboxes and saved searches", () => {
  it("renaming or deleting a mailbox leaves the same path of another account alone", async () => {
    const f = mailbox(five(), [box("a"), box("b")]);
    f.db.own = [{ accountId: "a", path: "Projects" }, { accountId: "b", path: "Projects" }];
    await ready(f);
    store.select({ accountId: "b", view: "Projects" });
    await store.renameMailbox("a", "Projects", "Old");
    expect(store.getState().selection).toMatchObject({ accountId: "b", view: "Projects" });
    await store.deleteMailbox("a", "Old");
    await store.renameMailbox("b", "Projects", "Work");
    expect(store.getState().selection).toMatchObject({ accountId: "b", view: "Work" });
    await store.deleteMailbox("a", "Work");
    expect(store.getState().selection.view).toBe("Work");
    await store.deleteMailbox("b", "Work");
    expect(store.getState().selection.view).toBe("inbox");
  });

  it("a new mailbox opens, unless something else was chosen meanwhile", async () => {
    const f = mailbox(five());
    await ready(f);
    const answer = hold(f.api, "createFolder"), done = store.createMailbox("a", "One");
    store.select({ view: "archive" });
    answer.open(); await done;
    expect(store.getState().selection.view).toBe("archive");
    await store.createMailbox("a", "Two");
    expect(store.getState().selection.view).toBe("Two");
  });

  it("an edited search shows only what it finds now, also below the first page", async () => {
    const f = mailbox(Array.from({ length: PAGE_SIZE * 2 + 10 }, (_, i) => msg(`m${i}`, `${i < PAGE_SIZE + 5 ? "x" : "y"}${i}`)));
    f.db.saved = [{ id: "s1", name: "All", q: "" } as MailSavedSearch];
    await ready(f);
    await store.saveSearch({ id: "s1", name: "All", q: "" }); await settled();
    await store.loadMore();
    expect(store.getState().threads).toHaveLength(PAGE_SIZE * 2);
    await store.saveSearch({ id: "s1", name: "All", q: "x" }); await settled();
    expect(ids().every((id) => id.startsWith("x"))).toBe(true);
  });

  it("saving a search leaves a newer form and another mailbox alone", async () => {
    const f = mailbox(five());
    await ready(f);
    store.showSavedForm({ name: "", q: "t1" });
    const answer = hold(f.api, "saveSearch"), done = store.saveSearch({ name: "One", q: "t1" });
    store.select({ view: "archive" });
    const newer = { name: "", q: "t2" };
    store.showSavedForm(newer);
    answer.open(); await done;
    expect(store.getState().savedForm).toBe(newer);
    expect(store.getState().selection.view).toBe("archive");
  });

  it("Undo of a deleted search goes back to it only from the list it left behind", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.saveSearch({ name: "One", q: "t1" });
    const view = store.getState().selection.view;
    await store.deleteSearch("s1");
    await store.undo();
    expect(store.getState().selection.view).toBe(view);
    await store.deleteSearch("s1");
    store.select({ view: "archive" });
    await store.undo();
    expect(store.getState().saved?.map((s) => s.id)).toEqual(["s1"]);
    expect(store.getState().selection.view).toBe("archive");
  });

  it("Undo of a deleted search stays in the inbox of another account", async () => {
    const f = mailbox(five(), [box("a"), box("b")]);
    await ready(f);
    await store.saveSearch({ name: "One", q: "t1" });
    await store.deleteSearch("s1");
    store.select({ accountId: "b", view: "inbox" });
    await store.undo();
    expect(store.getState().saved?.map((s) => s.id)).toEqual(["s1"]);
    expect(store.getState().selection).toMatchObject({ accountId: "b", view: "inbox" });
  });

  it("keeps what to check readable when an answer or a redirect is not confirmed: the toast shows two lines", async () => {
    const f = mailbox(five()), lost = (text: string) => async () => { throw new MailError(`The Based server could not be reached. ${text}`, 0); };
    f.api.answerInvite = lost(MAIL_UNSURE.invite);
    f.api.redirect = lost(MAIL_UNSURE.redirect);
    await ready(f);
    expect(await store.answerInvite("m1", "accepted")).toBe(false);
    expect(toast()).toBe("Not confirmed. Check Sent.");
    expect(await store.redirect("m1", [{ address: "kim@x.example" }])).toBe(false);
    expect(toast()).toBe("Not confirmed. Ask the recipient.");
  });

  it("says when the server cannot do it, instead of nothing", async () => {
    const f = mailbox(five());
    delete f.api.deleteSearch;
    await ready(f);
    await store.deleteSearch("s1");
    expect(toast()).toBe("Update your Based server to delete saved searches.");
    expect(await store.answerInvite("m1", "accepted")).toBe(false);
    expect(toast()).toBe("Update your Based server to answer invitations from here.");
    expect(await store.unsubscribe("m1")).toBe(false);
    expect(toast()).toBe("Update your Based server to unsubscribe from here.");
    await expect(store.linkInvite("m1", "e1")).rejects.toThrow("Update your Based server");
  });
});

describe("reminders", () => {
  it("a rejected reminder opens the conversation again, but not over another mailbox", async () => {
    const f = mailbox(five());
    await ready(f);
    for (const elsewhere of [false, true]) {
      await store.open("t2");
      const answer = hold(f.api, "mark"), done = store.remind(["t2"], { kind: "later", at: Date.now() + 86_400_000 });
      expect(store.getState().openId).toBeUndefined();
      if (elsewhere) store.select({ view: "archive" });
      answer.fail(new Error("Offline.")); await done;
      expect(store.getState().openId).toBe(elsewhere ? undefined : "t2");
    }
  });

  it("Undo for several goes on after a failure, and a second try is only for the rest", async () => {
    const f = mailbox(five()), mark = f.api.mark!, at = Date.now() + 86_400_000;
    await ready(f);
    await store.remind(["t1", "t2", "t3"], { kind: "later", at });
    const asked: string[] = [];
    let broken = true;
    f.api.mark = mark;
    const failing = f.db.reminders, remove = failing.delete.bind(failing);
    failing.delete = (id) => { asked.push(id); if (broken && id === "t1") throw new Error("Offline."); return remove(id); };
    expect((await undoNext(run))?.result).toBe("failed");
    expect([...f.db.reminders.keys()]).toEqual(["t1"]);
    expect(toast()).toBe("1 of 3 reminders could not be changed. Offline.");
    broken = false;
    expect((await undoNext(run))?.result).toBe("done");
    expect(asked).toEqual(["t1", "t2", "t3", "t1"]);
  });
});

describe("remote images", () => {
  const html = '<img src="https://n.example/1.png" width="200">';
  it("are not asked for any more once another conversation is open or images need a click", async () => {
    const f = mailbox([msg("m1", "t1"), msg("m1b", "t1"), msg("m2", "t2")]), asked: string[] = [];
    let release!: () => void;
    f.api.images = async (urls) => { asked.push(...urls); if (asked.length === 1) await new Promise<void>((r) => { release = r; }); return urls.map((url) => ({ url, type: "image/png", data: "AAAA" })); };
    await ready(f);
    await store.open("t1");
    const first = store.fetchImages("m1", html), second = store.fetchImages("m1b", html.replace("1.png", "2.png"));
    await settled();
    await store.open("t2");
    release(); await first; await second;
    expect(asked).toEqual(["https://n.example/1.png"]);
    expect(store.getState().fetched.size).toBe(0);
    await store.open("t1");
    const later = store.fetchImages("m1b", html);
    store.setImageMode("ask");
    await later;
    expect(asked).toHaveLength(1);
    store.allowImages("m1b");
    await store.fetchImages("m1b", html);
    expect(asked).toHaveLength(2);
    store.setImageMode("auto");
  });
});

describe("another server", () => {
  const A = "https://a.test", B = "https://b.test";
  let calls: { origin: string; path: string }[], gate: { path: string; wait: Promise<void> } | undefined;
  beforeEach(() => {
    const local = new Map<string, string>();
    calls = []; gate = undefined;
    vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v); }, removeItem: (k: string) => { local.delete(k); } });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const { origin, pathname: path } = new URL(url), m = msg("m1", "t1");
      if ((init.method ?? "GET") !== "GET") calls.push({ origin, path });
      if (gate && path.includes(gate.path) && origin === A) await gate.wait;
      const t = { id: "t1", accountId: "a", subject: "t1", participants: [m.from], snippet: "", date: 1, count: 1, unread: false, flagged: false, hasAttachments: false, messageIds: ["m1"] };
      const answer = path.endsWith("/accounts") ? { accounts: [box("a")] } : path.endsWith("/folders") ? { folders: [] } : path.endsWith("/threads") ? { threads: [t], more: false } : path.endsWith("/threads/t1") ? { thread: { ...t, messages: [m] } }
        : path.endsWith("/senders") ? { senders: [] } : path.endsWith("/searches") ? { searches: [] } : path.includes("/messages/") ? { message: m } : {};
      return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    syncConfig._use(new SecretStore(memoryKV()));
  });
  afterEach(() => { store.dispose(); syncConfig.set(undefined); vi.unstubAllGlobals(); });
  const connect = async (url: string) => { await syncConfig.save({ url, token: "t" }); };
  const start = async () => { await connect(A); store = new MailStore({}); await store.init(); };
  const change = async () => { await connect(B); await store.init(); };

  it("Redo of a blocked sender never blocks anyone there", async () => {
    await start();
    await store.block("t9", "kim@x.example", "Kim");
    await undoNext(run);
    await change();
    await redoNext().catch(() => undefined);
    expect(calls.filter((c) => c.origin === B)).toEqual([]);
  });

  it("a late answer to Mute or a sender rule says and changes nothing there", async () => {
    for (const [path, act] of [["/mark", () => store.setMuted("t1", true)], ["/senders", () => store.setSender("kim@x.example", { vip: true }, "Kim is a VIP now")]] as const) {
      await start();
      expect(ids()).toEqual(["t1"]);
      let release!: () => void;
      gate = { path, wait: new Promise<void>((r) => { release = r; }) };
      const done = act();
      await change();
      release(); await done; await settled();
      gate = undefined;
      expect(toast()).toBeUndefined();
      expect(store.getState().threads.some((t) => t.muted)).toBe(false);
      store.dispose();
    }
  });
});

describe("choosing a folder or a filter", () => {
  it("a conversation that is still loading arrives, although the filter changed meanwhile", async () => {
    const f = mailbox(five());
    await ready(f);
    const answer = hold(f.api, "thread"), opening = store.open("t1");
    store.select({ unreadOnly: true });
    answer.open(); await opening; await settled();
    expect(store.getState()).toMatchObject({ openId: "t1", openLoading: false, open: { id: "t1" } });
  });

  it("closes the form that covers the list, the filter does not", async () => {
    await ready(mailbox(five()));
    store.showMailboxDialog({ mode: "new", accountId: "a" });
    store.select({ unreadOnly: true });
    expect(store.getState().mailboxDialog).toBeTruthy();
    store.select({ view: "inbox" });
    expect(store.getState().mailboxDialog).toBeUndefined();
    store.showAccountDialog({ mode: "add" });
    store.select({ view: "archive" });
    expect(store.getState().accountDialog).toBeUndefined();
  });
});

describe("Astra, package 07: what comes late or from elsewhere", () => {
  it("Undo leaves a flag another device recoloured in the meantime (015)", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.setFlagColor(["t1", "t2"], "blue");
    f.db.messages = f.db.messages.map((m) => (m.id === "m2" ? { ...m, flagColor: "green" } : m));
    f.db.flags.length = 0;
    await store.undo();
    expect(f.db.flags.flatMap((x) => x.ids)).toEqual(["m1"]);
    expect(f.db.messages.find((m) => m.id === "m2")?.flagColor).toBe("green");
  });

  it("archiving in Inbox does not hide the sent half of the conversation in Sent (017)", async () => {
    const f = mailbox([...five(), msg("s2", "t2", { folder: "Sent" })]);
    await ready(f);
    const answer = hold(f.api, "move"), done = store.archive("t2");
    expect(ids()).not.toContain("t2");
    store.select({ view: "sent" }); await settled();
    expect(ids()).toEqual(["t2"]);
    answer.open(); await done;
    expect(ids()).toEqual(["t2"]);
  });

  it("an account removed on another device takes its selection, conversation and form with it (019)", async () => {
    const accounts = [box("a"), box("b")], f = mailbox([...five(), msg("m9", "t9", { accountId: "b" })], accounts);
    await ready(f);
    store.select({ accountId: "a", view: "inbox" }); await settled();
    await store.open("t1");
    store.showAccountDialog({ mode: "edit", id: "a" });
    accounts.shift();
    const asked: (string | undefined)[] = [], real = f.api.threads;
    f.api.threads = async (q, o) => { asked.push(q?.accountId); return real(q, o); };
    await store.refresh(); await settled();
    expect(store.getState()).toMatchObject({ selection: { accountId: undefined, view: "inbox" }, openId: undefined, accountDialog: undefined });
    expect(ids()).toContain("t9");
    expect(asked.at(-1)).toBeUndefined();
    expect(toast()).toBe("a was removed on another device.");
  });

  it("a failed message that is open as a copy no longer offers Retry, although the refresh fails (020)", async () => {
    const accounts = [{ ...box("a"), delivery: { pending: 0, attention: 1 } }], f = mailbox(five(), accounts);
    const entry = { id: "d1", accountId: "a", state: "failed", subject: "S" };
    const queue = { list: async () => [entry], copy: async () => ({ accountId: "a", to: [{ address: "k@x.example" }], subject: "S", text: "T" }), dismiss: async () => undefined } as Record<string, unknown>;
    (f.api as { delivery?: unknown }).delivery = queue;
    await ready(f); await settled();
    expect(store.getState().deliveryIssues).toHaveLength(1);
    f.api.accounts = async () => { throw new Error("Offline."); };
    await store.copyDelivery("d1", true);
    expect(store.getState().deliveryIssues).toBeUndefined();
    // Ein Server, der nicht erledigen kann: das steht da, statt still zu bleiben.
    store.closeComposer(true); store.dismissToast();
    delete queue.dismiss;
    await store.copyDelivery("d1", true);
    expect(toast()).toContain("could not be dismissed");
  });

  it("read, then unread: the later choice stands, whichever answer comes first (021)", async () => {
    const f = mailbox(five().map((m) => ({ ...m, unread: true })));
    await ready(f);
    const slow = hold(f.api, "setFlags"), read = store.setUnread("t1", false), unread = store.setUnread("t1", true);
    await settled();
    slow.open(); await Promise.all([read, unread]);
    expect(f.db.messages.find((m) => m.id === "m1")?.unread).toBe(true);
    expect(store.getState().threads.find((t) => t.id === "t1")?.unread).toBe(true);
  });

  it("one picked conversation can be undone as well (027)", async () => {
    const f = mailbox(five());
    await ready(f);
    await store.archive("t1");
    await store.setFlaggedMany(["t2"], true, true);
    await store.undo();
    expect(f.db.messages.find((m) => m.id === "m2")?.flagged).toBe(false);
    expect(f.at("t1")).toEqual(["Archive"]);
  });

  it("Undo for several names messages that did not come back (028)", async () => {
    const f = mailbox([msg("m1", "t1"), msg("n1", "t1"), msg("m2", "t2")]);
    await ready(f);
    await store.moveMany(["t1", "t2"], "archive", (n) => `Archived ${n}`);
    const lost = f.db.messages.find((m) => m.from.address === "n1@x.example")!;
    lost.folder = "Trash";
    await store.undo();
    expect(toast()).toBe("Moved 2 back. 1 message is no longer there.");
  });

  it("whoever asks for images again waits for the running request (029)", async () => {
    const f = mailbox(five()), url = "https://n.example/a.png";
    let calls = 0;
    f.api.images = async () => { calls++; return [{ url, type: "image/png", data: "AAAA" }] as never; };
    await ready(f);
    await store.open("t1");
    const answer = hold(f.api, "images"), html = `<img src="${url}" width="300" height="200">`;
    const first = store.fetchImages("m1", html);
    let printed = false;
    const second = store.fetchImages("m1", html).then(() => { printed = true; });
    await settled();
    expect(printed).toBe(false);
    answer.open(); await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(Object.keys(store.getState().fetched.get("m1") ?? {})).toEqual([url]);
  });
});
