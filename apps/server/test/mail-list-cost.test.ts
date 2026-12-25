// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Listen und Suche: was sie kosten (Zahl der Abfragen, gelesene Zeilen, Aufträge an den Mailserver) und dass die
// Abkürzungen dasselbe finden wie ein Durchgang durch alle Nachrichten.
import type { SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { parseSearch } from "../src/mail/search.js";
import { MailService } from "../src/mail/service.js";
import { MailStore, searchText, type MessageRow, type ThreadFilter } from "../src/mail/store.js";
import { connected, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { vi.useRealTimers(); for (const s of open) await s.close(); open = []; });

function counting(db: SqlDatabase = openNodeDatabase(":memory:")) {
  const seen: string[] = [];
  return { seen, db: { ...db, all: (sql, params) => { seen.push(sql); return db.all(sql, params); }, run: (sql, params) => { seen.push(sql); db.run(sql, params); } } satisfies SqlDatabase };
}

const WORDS = ["wien", "projekt", "rechnung", "haus", "Über", "plan", "ab", "zeit", "lieferung", "100%", "a_b"];
/** Zwei Konten mit Posteingang, Archiv und Gesendet; jede dritte Unterhaltung hat mehrere Nachrichten. */
function filled(threads: number, db: SqlDatabase) {
  const store = new MailStore(db);
  const messages: { m: MessageRow; search: string }[] = [];
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * n); };
  const text = (n: number) => Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]!).join(" ");
  for (const account of ["a", "b"]) {
    store.saveAccount({ id: account, name: account, email: `${account}@example.org`, user: account, imap: { host: "h", port: 1, secure: true }, smtp: { host: "h", port: 1, secure: true }, paused: false, state: "connected", firstSyncDone: true }, new Uint8Array([1]));
    for (const [path, role] of [["INBOX", "inbox"], ["Archive", "archive"], ["Sent", "sent"], ["Trash", "trash"]] as const) store.saveFolder({ accountId: account, path, name: path, role, uidValidity: "1", unread: 0, total: 0, wanted: true });
  }
  let uid = 0;
  for (let t = 0; t < threads; t++) {
    const accountId = t % 2 ? "a" : "b";
    for (let i = 0; i < (t % 3 ? 1 : 3); i++) {
      uid++;
      const m: MessageRow = {
        id: `m${uid}`, accountId, folder: ["INBOX", "INBOX", "Archive", "Sent", "Trash"][rnd(5)]!, uid, threadId: `t${String(t).padStart(5, "0")}`, references: [],
        from: { name: WORDS[rnd(WORDS.length)]!, address: `p${rnd(9)}@example.org` }, to: [{ address: `q${rnd(9)}@example.org` }], cc: [],
        subject: text(1 + rnd(2)), snippet: text(1), date: 1_000_000 + rnd(400) * 1000, unread: rnd(4) === 0, flagged: rnd(6) === 0, answered: false, hasAttachments: rnd(5) === 0,
      };
      store.upsertMessage(m);
      const body = text(1 + rnd(3));
      store.saveBody(m, { text: body, remoteImages: false, bcc: [], replyTo: [], attachments: m.hasAttachments ? [{ id: "1", filename: "x", contentType: "y", size: 1, inline: false }] : [] });
      messages.push({ m, search: searchText(m, body) });
    }
  }
  return { store, messages };
}

/** Dieselbe Frage, ohne SQL beantwortet. */
function byHand(messages: { m: MessageRow; search: string }[], f: ThreadFilter): string[] {
  const inside = messages.filter(({ m }) => f.folders.some((x) => x.accountId === m.accountId && x.path === m.folder));
  const groups = new Map<string, typeof messages>();
  for (const x of inside) groups.set(x.m.threadId, [...(groups.get(x.m.threadId) ?? []), x]);
  const fits = (x: (typeof messages)[number], term: string) => {
    if (term === "has:attachment") return x.m.hasAttachments;
    if (term === "is:unread") return x.m.unread;
    const [, field, value] = /^(from|to|subject):(.+)$/.exec(term) ?? [];
    if (field === "from") return JSON.stringify(x.m.from).toLowerCase().includes(value!);
    if (field === "to") return JSON.stringify(x.m.to).toLowerCase().includes(value!);
    // Wie `lower` in SQLite: nur ASCII.
    if (field === "subject") return x.m.subject.replace(/[A-Z]/g, (c) => c.toLowerCase()).includes(value!);
    return x.search.includes(term);
  };
  const terms = f.terms ?? [], never = terms.filter((g) => g.length === 1 && g[0]!.not), wanted = terms.filter((g) => !never.includes(g));
  const newest = (g: typeof messages) => Math.max(...g.map((x) => x.m.date));
  return [...groups].filter(([, g]) => (!f.unread || g.some((x) => x.m.unread)) && (!f.flagged || g.some((x) => x.m.flagged))
    && (!f.senders || g.some((x) => f.senders!.includes(x.m.from.address)))
    && (!wanted.length || g.some((x) => wanted.every((or) => or.some((t) => fits(x, t.text) !== t.not))))
    && never.every(([t]) => !g.some((x) => fits(x, t!.text))))
    .sort(([a, x], [b, y]) => newest(y) - newest(x) || (a < b ? -1 : 1)).map(([id]) => id);
}

describe("Mail: Kosten der Listen", () => {
  it("fasst für die Reihenfolge nur den Index an, nie die Zeilen mit den Texten", () => {
    const { db, seen } = counting();
    const { store } = filled(40, db);
    seen.length = 0;
    const folders = [{ accountId: "a", path: "INBOX" }, { accountId: "b", path: "INBOX" }];
    store.threads({ folders, limit: 10, unread: true, reminders: { hide: true, lift: ["a", "b"] } });
    expect(seen).toHaveLength(2);
    const plan = db.all("EXPLAIN QUERY PLAN " + seen[0]!, [...folders.flatMap((f) => [f.accountId, f.path]), "a", "b", 11]).map((r) => String(r.detail));
    const reads = plan.filter((d) => d.includes("mail_messages"));
    expect(reads.length).toBeGreaterThan(0);
    for (const d of reads) expect(d).toContain("USING COVERING INDEX mail_messages_list");
  });

  it("braucht für 100 Unterhaltungen nicht mehr Abfragen als für 5", async () => {
    const { db, seen } = counting();
    filled(300, db);
    const service = new MailService({ db, log: silentLogger, transport: new FakeMailTransport() });
    open.push(service);
    const cost = async (limit: number) => { seen.length = 0; expect((await service.threads({ limit })).threads).toHaveLength(limit); return seen.length; };
    const few = await cost(5);
    expect(await cost(100)).toBe(few);
    expect(few).toBeLessThan(20);
  });

  it("findet dasselbe wie ein Durchgang durch alle Nachrichten, Seite für Seite", async () => {
    // Mehr als `SEARCH_FIRST` Unterhaltungen, damit auch der zweite Teil der Reihe drankommt.
    const { store, messages } = filled(1000, openNodeDatabase(":memory:"));
    const inbox = ["a", "b"].map((accountId) => ({ accountId, path: "INBOX" })), all = [...inbox, ...["a", "b"].flatMap((accountId) => ["Archive", "Sent"].map((path) => ({ accountId, path })))];
    for (const folders of [inbox, all, inbox.slice(1)]) for (const q of ["", "wien", "ie", "b", "über", "100%", "a_b", "wien projekt haus", "from:p3", "to:q1@ subject:plan", "subject:rechnung -wien", "-wien", "from:p1 OR from:p2 is:unread", "has:attachment", "zeppelin"]) for (const more of q === "wien" || !q ? [{}, { unread: true }, { flagged: true }, { senders: ["p4@example.org"] }] : [{}]) {
      const filter = { folders, terms: parseSearch(q), limit: 37, ...more }, want = byHand(messages, filter), label = `${folders.length} ${q} ${JSON.stringify(more)}`;
      const first = await store.findThreads(filter);
      expect(first.map((g) => g[0]!.threadId), label).toEqual(want.slice(0, 38));
      expect(await store.countThreads(filter), label).toBe(Math.min(38, want.length));
      if (want.length <= 38) continue;
      const last = first[36]!, before = Math.max(...last.map((m) => m.date));
      expect((await store.findThreads({ ...filter, before, beforeId: last[0]!.threadId })).map((g) => g[0]!.threadId), label).toEqual(want.slice(37, 75));
    }
  }, 30_000);

  it("hört auf zu lesen, sobald die Seite voll ist, und fängt nach einem Abbruch gar nicht an", async () => {
    const { db, seen } = counting();
    const { store } = filled(3000, db);
    const folders = [{ accountId: "a", path: "INBOX" }, { accountId: "b", path: "INBOX" }];
    seen.length = 0;
    expect(await store.findThreads({ folders, terms: parseSearch("wien"), limit: 10 })).toHaveLength(11);
    // Reihenfolge, ein Häppchen, die Nachrichten der Seite.
    expect(seen).toHaveLength(3);
    seen.length = 0;
    await expect(store.findThreads({ folders, terms: parseSearch("wien"), limit: 10 }, AbortSignal.abort())).rejects.toThrow();
    expect(seen).toHaveLength(0);
  });

  it("wertet die Köpfe für Adressvorschläge nur neu aus, wenn Mail kam oder ging", async () => {
    const { db, seen } = counting();
    const { store, messages } = filled(1200, db);
    let now = 1_000_000;
    const service = new MailService({ db, log: silentLogger, transport: new FakeMailTransport(), now: () => now });
    open.push(service);
    const heads = async (q: string) => { seen.length = 0; const people = (await service.correspondents(q)).map((p) => p.address); return { people, reads: seen.filter((s) => s.includes("m.recipients")).length }; };
    const first = await heads("p");
    expect(first.reads).toBeGreaterThan(1);
    expect(first.people).toHaveLength(8);
    now += 60_000;
    expect(await heads("p")).toEqual({ people: first.people, reads: 0 });
    now += 60_000;
    store.upsertMessage({ ...messages[0]!.m, id: "neu", uid: 99_999, folder: "INBOX", from: { address: "zora@example.org" } });
    expect((await heads("zora")).people).toEqual(["zora@example.org"]);
    now += 60_000;
    store.deleteMessages(["neu"]);
    expect((await heads("zora")).people).toEqual([]);
  });

  it("ergänzt den Index in einer Datei von einem älteren Server", () => {
    const db = openNodeDatabase(":memory:");
    filled(5, db);
    db.exec("DROP INDEX mail_messages_list");
    new MailStore(db);
    expect(db.all("SELECT 1 FROM sqlite_master WHERE name = 'mail_messages_list'")).toHaveLength(1);
  });
});

describe("Mail: Suche neben dem Mailserver", () => {
  /** Postfach mit zwei Mails im Fenster und einer älteren darunter; `hold()` hält die nächste Suche auf dem Mailserver an. */
  async function searching() {
    const x = await connected({ inboxLimit: 2 }, async (box) => {
      for (const [i, subject] of ["Harbour old", "Harbour new", "Lunch"].entries()) await box.deliver({ from: "p@example.org", subject, text: "x", date: Date.UTC(2026, 0, 1 + i), flags: ["\\Seen"] });
    });
    open.push(x.service);
    const asked: string[] = [];
    let gate: Promise<void> | undefined, release = () => {};
    for (const s of x.transport.sessions) {
      const search = s.search.bind(s);
      s.search = async (path, criteria) => { asked.push(criteria.map((c) => c.text).join(" ")); await gate; return search(path, criteria); };
    }
    return { ...x, asked, hold: () => { gate = new Promise<void>((r) => { release = r; }); }, release: () => { gate = undefined; release(); } };
  }
  const subjects = (r: { threads: { subject: string }[] }) => r.threads.map((t) => t.subject);

  it("zeigt mit `atOnce` sofort, was schon da ist; die nächste Frage bringt den Rest derselben Suche", async () => {
    const { service, asked, hold, release } = await searching();
    hold();
    const first = await service.threads({ q: "harbour" }, { atOnce: true });
    expect([subjects(first), first.searching]).toEqual([["Harbour new"], true]);
    const rest = service.threads({ q: "harbour" });
    release();
    const all = await rest;
    expect([subjects(all), all.searching]).toEqual([["Harbour new", "Harbour old"], undefined]);
    expect(asked).toEqual(["harbour"]);
  });

  it("überspringt Suchen, die beim Weitertippen überholt wurden", async () => {
    const { service, asked, hold, release } = await searching();
    hold();
    // Wie die App: erst die Treffer von hier, dann der Rest.
    const typed: { c: AbortController; job: Promise<unknown> }[] = [];
    for (const q of ["h", "ha", "har"]) {
      await service.threads({ q }, { atOnce: true });
      const c = new AbortController();
      typed.push({ c, job: service.threads({ q }, { signal: c.signal }).catch(() => undefined) });
    }
    await until(() => asked.length === 1, "first search on the server");
    for (const t of typed) t.c.abort();
    const last = service.threads({ q: "harbour" });
    release();
    expect(subjects(await last)).toEqual(["Harbour new", "Harbour old"]);
    await Promise.all(typed.map((t) => t.job));
    expect(asked).toEqual(["h", "harbour"]);
    // Eine übersprungene Suche gilt nicht als erledigt.
    await service.threads({ q: "har" });
    expect(asked).toEqual(["h", "harbour", "har"]);
  });

  it("meldet das Ende einer Suche, die länger brauchte als die Antwort, auch ohne neue Treffer", async () => {
    const { service, hold, release } = await searching();
    hold();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = service.threads({ q: "lunch" });
    await vi.advanceTimersByTimeAsync(8_100);
    expect((await slow).searching).toBe(true);
    vi.useRealTimers();
    const seq = service.sequence;
    release();
    await until(() => service.sequence > seq, "change after the search");
    expect((await service.threads({ q: "lunch" })).searching).toBeUndefined();
  });
});
