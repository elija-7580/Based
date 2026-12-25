// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: wie oft und in welcher Reihenfolge der Dienst mit dem Mailserver spricht. Gezählt werden Schritte statt Zeit;
// angehaltene Schritte (`hold`) zeigen, was währenddessen weiterläuft. Der zweite Teil zählt echte IMAP-Befehle.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { openNodeDatabase } from "@based/sync/node";
import { ImapFlow } from "imapflow";
import { afterEach, describe, expect, it, vi } from "vitest";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { createImapSmtpTransport, mergeCriteria } from "../src/mail/imap-transport.js";
import { MailService } from "../src/mail/service.js";
import { MailTransportError, type MailCredentials, type MailSession } from "../src/mail/transport.js";
import { accountInput, connected, makeService, ME, until } from "./mail-helpers.js";

/** Schreibt jeden Schritt jeder Sitzung mit und kann ihn anhalten. */
class Watched extends FakeMailTransport {
  readonly calls: { session: number; name: string; args: unknown[] }[] = [];
  hold: ((name: string, args: unknown[], session: number) => Promise<unknown> | undefined) | undefined;
  answer: ((name: string, args: unknown[], session: number) => { value: unknown } | undefined) | undefined;
  private opened = 0;
  override async connect(creds: MailCredentials): Promise<MailSession> {
    const session = await super.connect(creds), n = ++this.opened;
    return new Proxy(session, {
      get: (target, key) => {
        const f = Reflect.get(target, key) as unknown;
        if (typeof f !== "function") return f;
        if (key === "onClose" || key === "close" || key === "watch") return f.bind(target) as unknown;
        return async (...args: unknown[]) => {
          this.calls.push({ session: n, name: String(key), args });
          await this.hold?.(String(key), args, n);
          const planned = this.answer?.(String(key), args, n);
          return planned ? planned.value : (f as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  }
  names(from = 0) { return this.calls.slice(from).map((c) => c.name); }
}
const gate = () => { let open!: () => void; const closed = new Promise<void>((r) => { open = r; }); return { closed, open }; };
const day = (n: number) => Date.UTC(2026, 10, 1) + n * 3_600_000;
const quiet = { pollMs: 60_000 };

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of closers.reverse()) await c();
  closers = [];
});
async function open(seed?: Parameters<typeof connected>[1], opts: Parameters<typeof connected>[0] = {}) {
  const transport = new Watched();
  const x = await connected({ ...quiet, ...opts, transport }, seed);
  closers.push(() => x.service.close());
  return { ...x, transport };
}
const many = (n: number) => async (b: ReturnType<FakeMailTransport["mailbox"]>) => { for (let i = 1; i <= n; i++) await b.deliver({ from: `p${i}@example.org`, subject: `Mail ${i}`, text: `Body ${i}`, date: day(i), flags: ["\\Seen"] }); };

describe("Mail: Öffnen geht vor", () => {
  it("eine Suche auf dem Mailserver hält das Öffnen nicht auf; dafür kommt höchstens eine Verbindung dazu", async () => {
    const { service, transport } = await open(many(4));
    const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
    const connects = transport.connects, search = gate();
    transport.hold = (name) => (name === "search" ? search.closed : undefined);
    const found = service.threads({ q: "body" });
    await until(() => transport.names().includes("search"));
    expect((await Promise.all(ids.slice(0, 2).map((id) => service.message(id)))).map((m) => m.text.trim())).toEqual(["Body 4", "Body 3"]);
    expect((await service.message(ids[2]!)).text.trim()).toBe("Body 2");
    expect(transport.connects).toBe(connects + 1);
    search.open();
    await found;
    // Ohne Andrang reicht die erste Verbindung.
    await service.message(ids[3]!);
    expect(transport.calls.at(-1)).toMatchObject({ session: transport.calls[0]!.session, name: "fetchSource" });
  });

  it("lässt der Anbieter keine weitere Verbindung zu, geht es auf der ersten weiter – ohne ständig neue Versuche", async () => {
    const { service, transport } = await open(many(3));
    const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
    const connects = transport.connects, search = gate();
    transport.fail = (step) => (step === "connect" ? new MailTransportError("auth", "imap") : undefined);
    transport.hold = (name) => (name === "search" ? search.closed : undefined);
    const found = service.threads({ q: "body" });
    await until(() => transport.names().includes("search"));
    const first = service.message(ids[0]!);
    await until(() => transport.connects === connects + 1);
    const second = service.message(ids[1]!);
    await new Promise((r) => setTimeout(r, 300));
    expect(transport.connects).toBe(connects + 1);
    search.open();
    expect((await first).text.trim()).toBe("Body 3");
    expect((await second).text.trim()).toBe("Body 2");
    await found;
    expect((await service.accounts())[0]!.state).toBe("connected");
  });

  it("kennt die zweite Verbindung eine Mail nicht, entscheidet die erste, bevor sie als gelöscht gilt", async () => {
    const { service, transport } = await open(many(1));
    const id = (await service.threads()).threads[0]!.messageIds[0]!, search = gate();
    transport.hold = (name) => (name === "search" ? search.closed : undefined);
    transport.answer = (name, _args, session) => (name === "fetchSource" && session > 2 ? { value: undefined } : undefined);
    const found = service.threads({ q: "body" });
    await until(() => transport.names().includes("search"));
    const body = service.message(id);
    await until(() => transport.calls.some((c) => c.name === "fetchSource" && c.session > 2));
    search.open();
    expect((await body).text.trim()).toBe("Body 1");
    await found;
  });

  it("zwischen den Ordnern eines ganzen Abgleichs kommt das Öffnen dran", async () => {
    const { service, transport, account } = await open(many(1));
    const id = (await service.threads()).threads[0]!.messageIds[0]!, inbox = gate();
    transport.fail = (step) => (step === "connect" ? new MailTransportError("network", "imap") : undefined);
    transport.hold = (name, args) => (name === "status" && args[0] === "INBOX" ? inbox.closed : undefined);
    const from = transport.calls.length, sync = service.syncAccount(account.id);
    await until(() => transport.names(from).includes("status"));
    const body = service.message(id);
    inbox.open();
    await body;
    expect(transport.names(from).indexOf("fetchSource")).toBeLessThan(transport.calls.slice(from).findIndex((c) => c.name === "status" && c.args[0] !== "INBOX"));
    await sync;
  });
});

describe("Mail: weniger Wege", () => {
  it("eine Unterhaltung mit zehn Mails in zwei Ordnern kommt in zwei Abrufen, jede genau einmal", async () => {
    const { service, transport } = await open(async (b) => {
      for (let i = 0; i < 10; i++) await b.deliver({ from: i % 2 ? ME : "ann@example.org", subject: "Ten", text: `Part ${i}`, messageId: `<t${i}@x>`, ...(i ? { inReplyTo: "<t0@x>", references: ["<t0@x>"] } : {}), date: day(i) }, i % 2 ? "Sent" : "INBOX");
    });
    const from = transport.calls.length;
    const thread = await service.thread((await service.threads()).threads[0]!.id);
    expect(thread.messages.map((m) => m.text.trim())).toEqual(Array.from({ length: 10 }, (_, i) => `Part ${i}`));
    expect(transport.names(from)).toEqual(["fetchSources", "fetchSources"]);
  });

  it("fehlt eine Mail der Unterhaltung auf dem Server, kommen die anderen trotzdem", async () => {
    const { service, box } = await open(async (b) => {
      for (let i = 0; i < 3; i++) await b.deliver({ from: "ann@example.org", subject: "Three", text: `Part ${i}`, messageId: `<t${i}@x>`, ...(i ? { references: ["<t0@x>"] } : {}), date: day(i) });
    });
    const id = (await service.threads()).threads[0]!.id;
    box.folder("INBOX").messages.splice(1, 1);
    expect((await service.thread(id)).messages.map((m) => m.text.trim())).toEqual(["Part 0", "Part 2"]);
  });

  it("neue Mail wird gemeldet, bevor die Flags aller anderen gelesen sind; Verschwundenes geht vor", async () => {
    const { service, transport, box } = await open(many(3), { prefetch: 0 });
    let from = transport.calls.length;
    const order: string[] = [];
    service.onEvent((e) => { order.push(e.subject, ...transport.names(from)); });
    await box.deliver({ from: "new@example.org", subject: "New", text: "Hi", date: day(50) });
    await until(() => order.length);
    expect(order).toEqual(["New", "status", "fetchEnvelopes"]);
    await until(() => transport.names(from).includes("fetchFlags"));
    await service.syncAccount((await service.accounts())[0]!.id);

    // Eine alte ging, eine neue kam: erst aufräumen.
    order.length = 0; from = transport.calls.length;
    box.folder("INBOX").messages.shift();
    await box.deliver({ from: "new@example.org", subject: "Newer", text: "Hi", date: day(51) });
    await until(() => order.length);
    expect(order).toEqual(["Newer", "status", "fetchEnvelopes", "fetchFlags"]);
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Newer", "New", "Mail 3", "Mail 2"]);
  });

  it("der Inhalt neuer Mail ist beim Öffnen schon da, ohne sie als gelesen zu markieren; Großes und Altes nicht", async () => {
    const { service, transport, box } = await open(many(2));
    await box.deliver({ from: "new@example.org", subject: "Small", text: "Ready", date: day(50) });
    await box.deliver({ from: "new@example.org", subject: "Large", text: "x".repeat(400_000), date: day(51) });
    const rows = () => new Map(service.store.db.all("SELECT subject, body_at FROM mail_messages").map((r) => [r.subject, r.body_at !== null]));
    await until(() => rows().get("Small"));
    await service.syncAccount((await service.accounts())[0]!.id);
    expect(Object.fromEntries(rows())).toEqual({ "Mail 1": false, "Mail 2": false, Small: true, Large: false });
    const from = transport.calls.length;
    const small = (await service.threads()).threads.find((t) => t.subject === "Small")!;
    expect((await service.thread(small.id)).messages[0]!.text.trim()).toBe("Ready");
    expect(transport.names(from)).toEqual([]);
    expect(small.unread).toBe(true);
    expect(box.folder("INBOX").messages.at(-2)!.flags.has("\\Seen")).toBe(false);
  });

  it("Flags in mehreren Ordnern: hier sofort überall, auf dem Server ein Befehl je Ordner", async () => {
    const { service, transport, box } = await open(async (b) => { for (const f of ["INBOX", "Sent", "Junk"]) await b.deliver({ from: "a@example.org", subject: f, text: f, date: day(1) }, f); });
    const ids = service.store.db.all("SELECT id FROM mail_messages").map((r) => String(r.id)), first = gate();
    transport.hold = (name) => (name === "setFlags" || name === "move" ? first.closed : undefined);
    const from = transport.calls.length, flagged = () => service.store.getMessages(ids).filter((m) => m.flagged).length;
    const done = service.setFlags(ids, { flagged: true });
    expect(flagged()).toBe(3);
    const moved = service.move(ids, "trash");
    await until(() => service.store.getMessages(ids).length === 0);
    first.open();
    await Promise.all([done, moved]);
    expect(transport.names(from).filter((n) => n === "setFlags" || n === "move")).toEqual(["setFlags", "setFlags", "setFlags", "move", "move", "move"]);
    expect(box.folder("Trash").messages.map((m) => m.flags.has("\\Flagged"))).toEqual([true, true, true]);
  });

  it("hat der Ordner neue UIDs, trifft eine Aktion keine fremde Mail", async () => {
    const { service, box } = await open(many(2));
    const id = (await service.threads()).threads[0]!.messageIds[0]!;
    // Ohne Anstoß neu gezählt: der Dienst weiß noch nichts davon.
    box.resetValidity("INBOX");
    await expect(service.move([id], "trash")).rejects.toMatchObject({ status: 502 });
    await expect(service.setFlags([id], { unread: true })).rejects.toMatchObject({ status: 502 });
    expect(box.folder("Trash").messages).toHaveLength(0);
    expect(box.folder("INBOX").messages.map((m) => m.flags.has("\\Seen"))).toEqual([true, true]);
  });
});

describe("Mail: erster Abgleich", () => {
  it("die erste Seite steht da, während der Rest noch kommt; Unterhaltungen über die Grenze bleiben eine", async () => {
    const transport = new Watched(), box = transport.mailbox(ME), rest = gate();
    await box.deliver({ from: "a@example.org", subject: "Chain", text: "a", messageId: "<a@x>", date: day(1) });
    await box.deliver({ from: "b@example.org", subject: "Re: Chain", text: "b", messageId: "<b@x>", inReplyTo: "<a@x>", date: day(2) });
    for (let i = 3; i < 70; i++) await box.deliver({ from: "p@example.org", subject: `Mail ${i}`, text: "x", messageId: `<m${i}@x>`, date: day(i) });
    // Nennt nur die Vorgängerin und eine Wurzel, die es hier nicht gibt.
    await box.deliver({ from: "c@example.org", subject: "Re: Chain", text: "c", messageId: "<c@x>", inReplyTo: "<b@x>", references: ["<unknown@x>", "<b@x>"], date: day(80) });
    transport.hold = (name, args) => (name === "fetchEnvelopes" && "beforeUid" in (args[1] as object) ? rest.closed : undefined);
    const { service } = makeService({ ...quiet, transport });
    closers.push(() => service.close());
    await service.addAccount(accountInput());
    await until(async () => (await service.threads({ limit: 100 })).threads.length);
    expect((await service.threads({ limit: 100 })).threads).toHaveLength(50);
    expect((await service.accounts())[0]!.state).toBe("connecting");
    rest.open();
    await until(async () => (await service.accounts())[0]!.state === "connected");
    const threads = (await service.threads({ limit: 100 })).threads;
    expect(threads).toHaveLength(68);
    expect(threads.find((t) => t.subject === "Chain")!.count).toBe(3);
  });

  it("reißt die Verbindung nach der ersten Seite ab, holt der nächste Versuch alles", async () => {
    const transport = new Watched(), box = transport.mailbox(ME);
    await many(80)(box);
    let cut = false;
    transport.hold = (name, args) => { if (!cut && name === "fetchEnvelopes" && "beforeUid" in (args[1] as object)) { cut = true; transport.dropAll(); } return undefined; };
    const { service } = makeService({ ...quiet, transport });
    closers.push(() => service.close());
    await service.addAccount(accountInput());
    await until(async () => (await service.accounts())[0]!.state === "connected");
    expect(cut).toBe(true);
    expect(service.store.countFolder((await service.accounts())[0]!.id, "INBOX")).toBe(80);
  });
});

describe("Mail: Bedingungen zusammenlegen", () => {
  it("verschiedene Felder in einer Abfrage, gleiche getrennt", () => {
    expect(mergeCriteria([{ text: "a" }, { from: "ann" }, { unread: true }, { text: "b" }, { since: 1 }, { before: 9 }])).toEqual([{ text: "a", from: "ann", unread: true, since: 1, before: 9 }, { text: "b" }]);
    expect(mergeCriteria([])).toEqual([]);
  });
});

describe("Mail: echte IMAP-Befehle", () => {
  const require = createRequire(import.meta.url);
  const hoodiecrow = require("hoodiecrow-imap") as (options: Record<string, unknown>) => { listen(port: number, host: string, cb: () => void): void; close(cb?: () => void): void; address(): { port: number }; appendMessage(box: string, flags: string[], date: string | undefined, raw: string): void };
  const certDir = join(dirname(require.resolve("hoodiecrow-imap/package.json")), "cert");
  const credentials = { key: readFileSync(join(certDir, "server.key")), cert: readFileSync(join(certDir, "server.crt")) };
  const nested = ['Content-Type: multipart/mixed; boundary="m"', "", "--m", 'Content-Type: multipart/alternative; boundary="a"', "", "--a", "Content-Type: text/plain", "", "Nested text", "--a", "Content-Type: text/html", "", "<p>Nested</p>", "--a--", "--m--", ""];
  const raw = (i: number, body = ["Content-Type: text/plain", "", `Body ${i}`]) => [`From: p${i}@example.org`, "To: testuser@example.org", `Subject: Mail ${i}`, `Message-ID: <r${i}@example.org>`, "Date: Tue, 01 Dec 2026 09:00:00 +0000", "MIME-Version: 1.0", ...body].join("\r\n");

  async function real(condstore: boolean) {
    const server = hoodiecrow({
      secureConnection: true, credentials, users: { testuser: { password: "testpass" } },
      plugins: ["IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "ENABLE", ...(condstore ? ["CONDSTORE"] : [])],
      storage: { INBOX: { messages: [raw(1), raw(2), raw(3, nested)].map((r) => ({ raw: r })) }, "": { folders: { Sent: { "special-use": "\\Sent" }, Trash: { "special-use": "\\Trash", messages: [{ raw: raw(9) }] } } } },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise<void>((r) => { server.close(() => r()); setTimeout(r, 500).unref(); }));
    const smtp = new FakeMailTransport(), imap = createImapSmtpTransport({ tls: { rejectUnauthorized: false }, connectTimeoutMs: 4000 });
    const transport = { connect: (c: MailCredentials) => imap.connect(c), verifySmtp: async () => undefined, sendMail: smtp.sendMail.bind(smtp) };
    const exec = vi.spyOn(ImapFlow.prototype as unknown as { exec(command: string): Promise<unknown> }, "exec");
    const service = new MailService({ db: openNodeDatabase(":memory:"), transport, log: silentLogger, ...quiet, retryMs: 50, prefetch: 0 });
    service.start();
    closers.push(() => service.close());
    const at = { host: "127.0.0.1", port: server.address().port, secure: true };
    const account = await service.addAccount({ email: "testuser@example.org", user: "testuser", password: "testpass", imap: at, smtp: at });
    await until(async () => (await service.accounts())[0]?.state === "connected");
    // Bis das Warten (IDLE) steht; davor sieht der Dienst von sich aus noch einmal nach.
    await until(() => exec.mock.calls.some((c) => c[0] === "IDLE"));
    const sync = async () => { exec.mockClear(); await service.syncAccount(account.id); return exec.mock.calls.map((c) => c[0]).filter((c) => /FETCH|SELECT|STATUS|SEARCH/.test(c)); };
    const other = () => transport.connect({ user: "testuser", password: "testpass", imap: at, smtp: at });
    return { service, server, exec, sync, other };
  }

  it("mit CONDSTORE liest ein Abgleich ohne Neues nur den Stand; fremde Änderungen kommen trotzdem an", async () => {
    const { service, sync, other } = await real(true);
    await sync();
    expect(await sync()).toEqual(["STATUS", "STATUS", "STATUS"]);
    const phone = await other();
    await phone.setFlags("INBOX", [2], { add: ["\\Seen"] });
    await phone.setFlags("Trash", [1], { add: ["\\Flagged"] });
    await sync();
    const rows = () => service.store.db.all("SELECT subject, unread, flagged FROM mail_messages ORDER BY subject").map((r) => [r.subject, r.unread, r.flagged]);
    expect(rows()).toEqual([["Mail 1", 1, 0], ["Mail 2", 0, 0], ["Mail 3", 1, 0], ["Mail 9", 1, 1]]);
    await phone.move("INBOX", [1], "Trash");
    await phone.close();
    await sync();
    expect(service.store.db.all("SELECT folder FROM mail_messages WHERE subject = 'Mail 1'").map((r) => r.folder)).toEqual(["Trash"]);
  });

  it("ohne CONDSTORE wird wie bisher jeder Ordner gelesen", async () => {
    const { sync } = await real(false);
    await sync();
    expect((await sync()).filter((c) => c === "UID FETCH")).toHaveLength(2);
  });

  it("die Vorschau kommt mit den Köpfen; nur verschachtelter Text braucht einen zweiten Abruf", async () => {
    const { service, server, exec, sync } = await real(true);
    expect(service.store.db.all("SELECT snippet FROM mail_messages WHERE folder = 'INBOX' ORDER BY uid").map((r) => r.snippet)).toEqual(["Body 1", "Body 2", "Nested text"]);
    const arrived = async (i: number, body?: string[]) => {
      await sync(); // der vorige Abgleich ist durch
      exec.mockClear();
      const event = new Promise<string>((resolve) => { const off = service.onEvent((e) => { off(); resolve(e.snippet); }); });
      server.appendMessage("INBOX", [], undefined, raw(i, body));
      return [await event, exec.mock.calls.map((c) => c[0]).filter((c) => /FETCH/.test(c)).length];
    };
    expect(await arrived(20)).toEqual(["Body 20", 1]);
    expect(await arrived(21, nested)).toEqual(["Nested text", 2]);
  });
});
