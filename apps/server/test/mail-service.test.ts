// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// MailService mit einem Postfach im Arbeitsspeicher: erster Abgleich, neue Mail → Ereignis und Long-Poll, Flags,
// Verschieben, Senden, Entwurf, Fehler der Anmeldung, Pause, Entfernen, Passwort nur verschlüsselt auf der Platte.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MailError, type MailEvent } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { createLogger, silentLogger } from "../src/log.js";
import { createMailService } from "../src/mail/index.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { parseMail } from "../src/mail/message.js";
import { MailService } from "../src/mail/service.js";
import { MailTransportError } from "../src/mail/transport.js";
import { accountInput, connected, makeService, ME, until } from "./mail-helpers.js";

let open: MailService[] = [];
let dirs: string[] = [];
afterEach(async () => {
  for (const s of open) await s.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  open = []; dirs = [];
});
const track = <T extends { service: MailService }>(x: T): T => { open.push(x.service); return x; };
const rejects = async (p: Promise<unknown>): Promise<MailError> => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(MailError); return e as MailError; }
  throw new Error("expected a MailError");
};
const day = (n: number) => Date.UTC(2026, 11, n, 9, 0, 0);

describe("MailService: Konto und erster Abgleich", () => {
  it("prüft die Anmeldung, gleicht Ordner und Köpfe ab, meldet nichts vom ersten Abgleich", async () => {
    const events: MailEvent[] = [];
    const { service, transport } = track(makeService());
    service.onEvent((e) => events.push(e));
    const box = transport.mailbox(ME);
    await box.deliver({ from: { name: "Ann", address: "ann@example.org" }, subject: "Lunch?", text: "Are you free on Friday?\n\n> old quote", date: day(1), flags: ["\\Seen"] });
    await box.deliver({ from: "bob@example.org", subject: "Invoice 42", text: "Please find the invoice attached.", date: day(2) });
    await box.deliver({ from: ME, to: ["ann@example.org"], subject: "Re: Lunch?", text: "Yes!", date: day(3), flags: ["\\Seen"] }, "Sent");

    const account = await service.addAccount(accountInput());
    expect(account).toMatchObject({ email: ME, user: ME, name: ME, senderName: "Me Myself", state: "connecting", unread: 0 });
    expect(JSON.stringify(account)).not.toContain("secret");
    await until(async () => (await service.accounts())[0]?.state === "connected");

    const [a] = await service.accounts();
    expect(a).toMatchObject({ state: "connected", unread: 1 });
    expect(a!.syncedAt).toBeGreaterThan(0);
    expect(a!.stateText).toBeUndefined();
    const folders = await service.folders(a!.id);
    expect(folders.map((f) => [f.path, f.role, f.name, f.total, f.unread])).toEqual([
      ["INBOX", "inbox", "Inbox", 2, 1], ["Sent", "sent", "Sent", 1, 0], ["Drafts", "drafts", "Drafts", 0, 0], ["Trash", "trash", "Trash", 0, 0], ["Junk", "junk", "Junk", 0, 0],
    ]);
    const { threads, more } = await service.threads();
    expect(more).toBe(false);
    expect(threads.map((t) => [t.subject, t.unread, t.count, t.snippet, t.participants[0]?.address])).toEqual([
      ["Invoice 42", true, 1, "Please find the invoice attached.", "bob@example.org"],
      ["Lunch?", false, 1, "Are you free on Friday?", "ann@example.org"],
    ]);
    expect((await service.threads({ folder: "sent" })).threads.map((t) => t.subject)).toEqual(["Re: Lunch?"]);
    expect(events).toEqual([]);
    expect((await service.wait(0, { timeoutSeconds: 1 })).events).toEqual([]);
  });

  it("falsches Passwort, unbekannter Server, doppeltes Konto: klare Fehler, nichts gespeichert", async () => {
    const { service, transport } = track(makeService());
    transport.mailbox(ME);
    const wrong = await rejects(service.addAccount(accountInput(ME, "nope")));
    expect([wrong.status, wrong.field]).toEqual([422, "password"]);
    expect(wrong.message).toMatch(/password was rejected/);
    const gmail = await rejects(service.testAccount(accountInput("x@gmail.com", "nope", { imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com", port: 465, secure: true } })));
    expect(gmail.message).toMatch(/app password/i);
    transport.fail = (step) => (step === "connect" ? new MailTransportError("host", "imap") : undefined);
    expect((await rejects(service.testAccount(accountInput()))).field).toBe("imap");
    transport.fail = (step) => (step === "smtp" ? new MailTransportError("tls", "smtp") : undefined);
    expect((await rejects(service.addAccount(accountInput()))).field).toBe("smtp");
    transport.fail = undefined;
    expect(await service.accounts()).toEqual([]);
    await service.testAccount(accountInput());
    expect(await service.accounts()).toEqual([]);
    await service.addAccount(accountInput());
    expect((await rejects(service.addAccount(accountInput(" ME@example.org ")))).status).toBe(409);
    expect((await rejects(service.syncAccount("nope"))).status).toBe(404);
  });
});

describe("MailService: neue Mail", () => {
  it("meldet mail.received an Zuhörer und an wait(); eigene Mails und der erste Abgleich zählen nicht", async () => {
    const { service, box, account } = track(await connected({}, async (b) => { await b.deliver({ from: "old@example.org", subject: "Old", text: "before", date: day(1) }); }));
    const events: MailEvent[] = [];
    const off = service.onEvent((e) => events.push(e));
    const seq = service.sequence;
    const waiting = service.wait(seq, { timeoutSeconds: 5 });
    await box.deliver({ from: { name: "Ann", address: "ann@example.org" }, to: [ME, "team@example.org"], subject: "Contract", text: "Hi,\n\nplease sign the contract.\n\n-- \nAnn", date: day(5) });
    const changes = await waiting;
    expect(changes.seq).toBeGreaterThan(seq);
    await until(() => events.length === 1);
    const all = await service.wait(seq, { timeoutSeconds: 1 });
    expect(all.events).toHaveLength(1);
    const inbox = (await service.threads()).threads;
    expect(events[0]).toEqual({
      type: "mail.received", accountId: account.id, account: ME, messageId: inbox[0]!.messageIds[0], threadId: inbox[0]!.id, folder: "INBOX",
      from: { name: "Ann", address: "ann@example.org" }, to: [ME, "team@example.org"], subject: "Contract", snippet: "Hi, please sign the contract.", receivedAt: day(5), unread: true, hasAttachments: false,
    });
    expect(all.events[0]).toEqual(events[0]);
    // Eine Mail von der eigenen Adresse (Kopie an sich selbst) ist kein Ereignis; nach dem Abmelden kommt nichts mehr an.
    await box.deliver({ from: ME, subject: "Note to self", text: "x", date: day(6) });
    await until(async () => (await service.threads()).threads.length === 3);
    off();
    await box.deliver({ from: "carl@example.org", subject: "Third", text: "y", date: day(7) });
    await until(async () => (await service.wait(seq, { timeoutSeconds: 1 })).events.length === 2);
    expect(events).toHaveLength(1);
    expect((await service.wait(all.seq, { timeoutSeconds: 1 })).events.map((e) => e.subject)).toEqual(["Third"]);
  });

  it("wait: läuft ab, bricht mit dem Signal ab, antwortet sofort bei fremdem Zähler und beim Schließen", async () => {
    const { service } = track(await connected());
    const seq = service.sequence;
    const started = Date.now();
    expect(await service.wait(seq, { timeoutSeconds: 1 })).toEqual({ seq, events: [] });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    const ctl = new AbortController();
    const aborted = service.wait(seq, { timeoutSeconds: 30, signal: ctl.signal });
    ctl.abort();
    expect(await aborted).toEqual({ seq, events: [] });
    expect(await service.wait(seq + 1000, { timeoutSeconds: 30 })).toEqual({ seq, events: [] });
    const pending = service.wait(seq, { timeoutSeconds: 30 });
    await service.close();
    expect((await pending).seq).toBe(seq);
  });

  it("ohne IDLE findet das regelmäßige Nachfragen neue Mail; Änderungen anderer Geräte werden nachgezogen", async () => {
    const { service, box } = track(await connected({}, async (b) => {
      await b.deliver({ from: "a@example.org", subject: "One", text: "1", date: day(1) });
      await b.deliver({ from: "b@example.org", subject: "Two", text: "2", date: day(2) });
    }));
    // Direkt im Postfach ändern, ohne die wartende Sitzung zu wecken.
    const f = box.folder("INBOX");
    f.messages[0]!.flags.add("\\Seen");
    f.messages[1]!.flags.add("\\Flagged");
    await until(async () => { const t = (await service.threads()).threads; return t[1]?.unread === false && t[0]?.flagged === true; }, "flags from the server");
    expect((await service.accounts())[0]!.unread).toBe(1);
    f.messages = f.messages.filter((m) => m.uid !== 1);
    await until(async () => (await service.threads()).threads.length === 1, "deletion from the server");
    // Der Anbieter hat den Ordner neu aufgebaut: alles neu holen, aber nichts als „neu“ melden.
    const events: MailEvent[] = [];
    service.onEvent((e) => events.push(e));
    const before = (await service.threads()).threads[0]!.messageIds[0];
    box.resetValidity("INBOX");
    await until(async () => (await service.threads()).threads[0]?.messageIds[0] !== before, "new ids after UIDVALIDITY change");
    expect(events).toEqual([]);
  });
});

describe("MailService: lesen", () => {
  it("uses the thread ID to break pagination ties without changing date-only queries", async () => {
    const { service } = track(await connected({}, async (box) => {
      for (let i = 0; i < 5; i++) await box.deliver({ from: "ann@example.org", subject: "Tie " + i, text: "hello", date: day(2) });
    }));
    const all = (await service.threads()).threads;
    expect(all).toHaveLength(5);
    const last = all[1]!;
    expect((await service.threads({ before: last.date })).threads).toHaveLength(0);
    expect((await service.threads({ before: last.date, beforeId: last.id })).threads).toEqual(all.slice(2));
  });

  it("Unterhaltungen: Antworten hängen zusammen (auch nur mit In-Reply-To und über Ordner), Suche, Filter, Blättern", async () => {
    const { service, box } = track(await connected({ inboxLimit: 50 }, async (b) => {
      await b.deliver({ from: "ann@example.org", subject: "Trip to Vienna", text: "Shall we book the train?", messageId: "<t1@x>", date: day(1), flags: ["\\Seen"] });
      await b.deliver({ from: ME, to: ["ann@example.org"], subject: "Re: Trip to Vienna", text: "Yes, Tuesday.", messageId: "<t2@x>", inReplyTo: "<t1@x>", references: ["<t1@x>"], date: day(2), flags: ["\\Seen"] }, "Sent");
      // Nur In-Reply-To auf die gesendete Antwort, keine References
      await b.deliver({ from: "ann@example.org", subject: "AW: Trip to Vienna", text: "Booked. Zugnummer RJ 63.", messageId: "<t3@x>", inReplyTo: "<t2@x>", date: day(3) });
      await b.deliver({ from: "news@example.org", subject: "Weekly digest", text: "Top stories this week", date: day(4), flags: ["\\Seen", "\\Flagged"] });
      for (let i = 0; i < 5; i++) await b.deliver({ from: `p${i}@example.org`, subject: `Ping ${i}`, text: "ping", date: day(10 + i), flags: ["\\Seen"] });
    }));
    const all = (await service.threads({ limit: 100 })).threads;
    expect(all).toHaveLength(7);
    const trip = all.find((t) => t.subject === "Trip to Vienna")!;
    expect([trip.count, trip.unread, trip.snippet, trip.date]).toEqual([2, true, "Booked. Zugnummer RJ 63.", day(3)]);
    expect(trip.participants.map((p) => p.address)).toEqual(["ann@example.org"]);

    const full = await service.thread(trip.id);
    expect(full.messages.map((m) => [m.folder, m.subject, m.text.trim()])).toEqual([
      ["INBOX", "Trip to Vienna", "Shall we book the train?"], ["Sent", "Re: Trip to Vienna", "Yes, Tuesday."], ["INBOX", "AW: Trip to Vienna", "Booked. Zugnummer RJ 63."],
    ]);
    expect(full.count).toBe(3);
    expect(full.participants.map((p) => p.address)).toEqual(["ann@example.org", ME]);

    expect((await service.threads({ q: "vienna" })).threads.map((t) => t.subject)).toEqual(["Trip to Vienna"]);
    expect((await service.threads({ q: "NEWS@example" })).threads.map((t) => t.subject)).toEqual(["Weekly digest"]);
    // Der Text ist nach dem Öffnen durchsuchbar (vorher nur Absender, Betreff, Vorschau).
    expect((await service.threads({ q: "zugnummer rj" })).threads.map((t) => t.subject)).toEqual(["Trip to Vienna"]);
    expect((await service.threads({ q: "nothing-like-this" })).threads).toEqual([]);
    expect((await service.threads({ unread: true })).threads.map((t) => t.subject)).toEqual(["Trip to Vienna"]);
    expect((await service.threads({ flagged: true })).threads.map((t) => t.subject)).toEqual(["Weekly digest"]);

    const first = await service.threads({ limit: 3 });
    expect([first.threads.map((t) => t.subject), first.more]).toEqual([["Ping 4", "Ping 3", "Ping 2"], true]);
    const second = await service.threads({ limit: 3, before: first.threads[2]!.date });
    expect([second.threads.map((t) => t.subject), second.more]).toEqual([["Ping 1", "Ping 0", "Weekly digest"], true]);
    const third = await service.threads({ limit: 3, before: second.threads[2]!.date });
    expect([third.threads.map((t) => t.subject), third.more]).toEqual([["Trip to Vienna"], false]);
    expect((await service.threads({ limit: 1000 })).threads).toHaveLength(7);

    expect((await rejects(service.threads({ folder: "Projects" }))).status).toBe(400);
    expect((await rejects(service.threads({ folder: "Projects", accountId: all[0]!.accountId }))).status).toBe(404);
    expect((await rejects(service.thread("tnope"))).status).toBe(404);
    void box;
  });

  it("Gmail: die Unterhaltung des Servers gilt, dieselbe Mail in zwei Ordnern erscheint einmal", async () => {
    const transport = new FakeMailTransport();
    const box = transport.mailbox(ME, "secret", ["INBOX", { path: "[Gmail]/All Mail", specialUse: "\\All" }, { path: "[Gmail]/Sent Mail", specialUse: "\\Sent" }]);
    await box.deliver({ from: "ann@example.org", subject: "Hello", text: "first", messageId: "<g1@x>", date: day(1), serverThreadId: "777" });
    await box.deliver({ from: "ann@example.org", subject: "Hello", text: "first", messageId: "<g1@x>", date: day(1), serverThreadId: "777" }, "[Gmail]/All Mail");
    await box.deliver({ from: "zed@example.org", subject: "Unrelated subject", text: "second", messageId: "<g2@x>", date: day(2), serverThreadId: "777" });
    const { service } = track(makeService({ transport }));
    await service.addAccount(accountInput());
    await until(async () => (await service.accounts())[0]?.state === "connected");
    expect((await service.folders()).map((f) => [f.path, f.role])).toEqual([["INBOX", "inbox"], ["[Gmail]/Sent Mail", "sent"], ["[Gmail]/All Mail", "archive"]]);
    const { threads } = await service.threads();
    expect(threads.map((t) => t.count)).toEqual([2]);
    expect((await service.thread(threads[0]!.id)).messages.map((m) => [m.folder, m.text.trim()])).toEqual([["INBOX", "first"], ["INBOX", "second"]]);
  });

  it("Inhalt wird beim Öffnen geholt, bereinigt und gespeichert; Anhänge mit Bytes; Lesen markiert nicht als gelesen", async () => {
    const png = Buffer.from([137, 80, 78, 71]).toString("base64");
    const raw = Buffer.from([
      "From: Ann <ann@example.org>", `To: ${ME}`, "Reply-To: office@example.org", "Subject: Report", "Message-ID: <r1@example.org>", "Date: Fri, 11 Dec 2026 10:00:00 +0000", "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="mix"', "", "--mix", 'Content-Type: multipart/related; boundary="rel"', "",
      "--rel", "Content-Type: text/html; charset=utf-8", "", '<p onclick="x()">The <b>numbers</b> are in.<script>alert(1)</script></p><img src="cid:logo@x"><img src="https://t.example/p.gif">',
      "--rel", "Content-Type: image/png", "Content-ID: <logo@x>", "Content-Disposition: inline; filename=logo.png", "Content-Transfer-Encoding: base64", "", png, "--rel--",
      "--mix", 'Content-Type: application/pdf; name="Q4.pdf"', 'Content-Disposition: attachment; filename="Q4.pdf"', "Content-Transfer-Encoding: base64", "", Buffer.from("%PDF-1.4 test").toString("base64"), "--mix--", "",
    ].join("\r\n"));
    let sources = 0;
    // `prefetch: 0`: hier zählt nur, was beim Öffnen geschieht.
    const { service, transport, box } = track(await connected({ prefetch: 0 }, async (b) => { await b.appendRaw("INBOX", raw); }));
    transport.fail = (step) => { if (step === "source") sources++; return undefined; };
    const summary = (await service.threads()).threads[0]!;
    expect([summary.hasAttachments, summary.snippet]).toEqual([true, "The numbers are in."]);
    const m = await service.message(summary.messageIds[0]!);
    expect(m.html).toContain("<p>The <b>numbers</b> are in.</p>");
    expect(m.html).toContain(`src="data:image/png;base64,${png}"`);
    expect(m.html).not.toMatch(/script|onclick/);
    expect([m.remoteImages, m.text.includes("The numbers are in."), m.unread]).toEqual([true, true, true]);
    expect(m.replyTo).toEqual([{ address: "office@example.org" }]);
    expect(m.attachments).toEqual([{ id: "1", filename: "logo.png", contentType: "image/png", size: 4, inline: true }, { id: "2", filename: "Q4.pdf", contentType: "application/pdf", size: 13, inline: false }]);
    await service.message(m.id);
    await service.thread(m.threadId);
    expect(sources).toBe(1);
    const file = await service.attachment(m.id, "2");
    expect([file.filename, file.contentType, Buffer.from(file.bytes).toString()]).toEqual(["Q4.pdf", "application/pdf", "%PDF-1.4 test"]);
    expect(sources).toBe(1);
    expect((await rejects(service.attachment(m.id, "9"))).status).toBe(404);
    expect(box.folder("INBOX").messages[0]!.flags.has("\\Seen")).toBe(false);
    expect((await rejects(service.message("mnope"))).status).toBe(404);
    // Auf dem Server gelöscht, bevor der Inhalt geholt wurde: 404, und die Zeile verschwindet.
    await box.deliver({ from: "x@example.org", subject: "Gone", text: "soon", date: day(20) });
    const gone = await until(async () => (await service.threads()).threads.find((t) => t.subject === "Gone"));
    transport.fail = (step) => (step === "flags" || step === "status" ? new MailTransportError("other", "imap") : undefined);
    box.folder("INBOX").messages.pop();
    expect((await rejects(service.message(gone.messageIds[0]!))).status).toBe(404);
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Report"]);
  });
});

describe("MailService: Aktionen", () => {
  const seed = async (b: ReturnType<FakeMailTransport["mailbox"]>) => {
    await b.deliver({ from: "ann@example.org", subject: "One", text: "1", messageId: "<one@x>", references: ["<zero@x>"], inReplyTo: "<zero@x>", date: day(1) });
    await b.deliver({ from: "bob@example.org", subject: "Two", text: "2", messageId: "<two@x>", date: day(2) });
  };

  it("Flags: sofort im Zwischenspeicher, dann auf dem Server; scheitert der, wird zurückgestellt", async () => {
    const { service, transport, box } = track(await connected({}, seed));
    const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
    await service.setFlags(ids, { unread: false });
    expect((await service.threads()).threads.map((t) => t.unread)).toEqual([false, false]);
    expect((await service.accounts())[0]!.unread).toBe(0);
    expect(box.folder("INBOX").messages.map((m) => m.flags.has("\\Seen"))).toEqual([true, true]);
    await service.setFlags([ids[0]!], { flagged: true, unread: true });
    expect([...box.folder("INBOX").messages[1]!.flags].sort()).toEqual(["\\Flagged"]);
    expect((await service.accounts())[0]!.unread).toBe(1);

    transport.fail = (step) => (step === "setFlags" ? new MailTransportError("other", "imap") : undefined);
    const seq = service.sequence;
    const e = await rejects(service.setFlags(ids, { unread: true, flagged: false }));
    expect(e.status).toBe(502);
    expect(e.message).toMatch(/could not be saved/);
    expect((await service.threads()).threads.map((t) => [t.unread, t.flagged])).toEqual([[true, true], [false, false]]);
    expect((await service.accounts())[0]!.unread).toBe(1);
    expect(service.sequence).toBeGreaterThan(seq);
    transport.fail = undefined;
    expect((await rejects(service.setFlags(["mnope"], { unread: true }))).status).toBe(404);
    expect((await rejects(service.setFlags(ids, {}))).status).toBe(400);
  });

  it("Verschieben: Rolle → Ordner des Kontos, Archiv wird angelegt, alte Kennung findet die Nachricht weiter; Fehler stellt zurück", async () => {
    const { service, transport, box } = track(await connected({}, seed));
    const events: MailEvent[] = [];
    service.onEvent((e) => events.push(e));
    const [two, one] = (await service.threads()).threads.map((t) => t.messageIds[0]!);
    await service.message(one!);
    await service.move([one!], "archive");
    expect(box.folders.has("Archive")).toBe(true);
    expect(box.folder("Archive").messages.map((m) => m.envelope.subject)).toEqual(["One"]);
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Two"]);
    const archived = (await service.threads({ folder: "archive" })).threads;
    expect(archived.map((t) => t.subject)).toEqual(["One"]);
    expect(archived[0]!.messageIds[0]).not.toBe(one);
    expect((await service.folders()).find((f) => f.role === "archive")).toMatchObject({ path: "Archive", name: "Archive", total: 1, unread: 1 });
    // Die alte Kennung führt zur verschobenen Nachricht (z. B. eine offene Antwort).
    expect((await service.message(one!)).folder).toBe("Archive");

    transport.fail = (step) => (step === "move" ? new MailTransportError("network", "imap") : undefined);
    const e = await rejects(service.move([two!], "trash"));
    expect(e.status).toBe(502);
    transport.fail = undefined;
    await until(async () => (await service.accounts())[0]?.state === "connected", "reconnect after the failed move");
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Two"]);
    expect(box.folder("Trash").messages).toHaveLength(0);

    await service.move([two!], "Trash");
    expect((await service.threads()).threads).toEqual([]);
    await service.move((await service.threads({ folder: "trash" })).threads.flatMap((t) => t.messageIds), "inbox");
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Two"]);
    expect((await rejects(service.move([two!], "No/Such/Folder"))).status).toBe(404);
    expect((await rejects(service.move(["mnope"], "trash"))).status).toBe(404);
    await new Promise((r) => setTimeout(r, 60));
    // Zurück in den Posteingang verschoben ist keine neue Mail.
    expect(events).toEqual([]);
  });

  it("Senden: Absendername, eigene Message-ID, Antwortbezug, Original beantwortet, Kopie in Gesendet (bei Gmail nicht)", async () => {
    const { service, transport, box, account } = track(await connected({ now: () => day(11) }, seed));
    const one = (await service.threads()).threads.find((t) => t.subject === "One")!.messageIds[0]!;
    await service.send({ accountId: account.id, to: [{ name: "Ann", address: "ann@example.org" }], cc: [{ address: "cc@example.org" }], bcc: [{ address: "boss@example.org" }], subject: "Re: One", text: "Danke, passt.", replyTo: one });
    expect(box.sent).toHaveLength(1);
    const out = box.sent[0]!;
    expect([out.from, out.to]).toEqual([ME, ["ann@example.org", "cc@example.org", "boss@example.org"]]);
    const raw = out.raw.toString("utf8");
    expect(raw).toMatch(/^From: Me Myself <me@example\.org>$/m);
    expect(raw).toMatch(/^Message-ID: <[0-9a-f-]{36}@example\.org>$/m);
    expect(raw).toMatch(/^In-Reply-To: <one@x>$/m);
    expect(raw).toMatch(/^References: <zero@x> <one@x>$/m);
    expect(raw).toMatch(/^Date: Fri, 11 Dec 2026 09:00:00 \+0000$/m);
    expect(raw).not.toContain("boss@example.org");
    await until(() => box.folder("Sent").messages.length === 1, "copy in Sent");
    const copy = box.folder("Sent").messages[0]!;
    expect(copy.flags.has("\\Seen")).toBe(true);
    expect(copy.raw.toString("utf8")).toMatch(/^Bcc: boss@example\.org$/m);
    await until(() => box.folder("INBOX").messages[0]!.flags.has("\\Answered"), "\\Answered on the original");
    // Die gesendete Antwort gehört zur Unterhaltung des Originals.
    const thread = await until(async () => { const t = await service.thread((await service.message(one)).threadId); return t.messages.length === 2 ? t : undefined; });
    expect(thread.messages.map((m) => [m.folder, m.answered, m.text.trim()])).toEqual([["INBOX", true, "1"], ["Sent", false, "Danke, passt."]]);

    expect((await rejects(service.send({ accountId: account.id, to: [], subject: "x", text: "y" }))).status).toBe(400);
    expect((await rejects(service.send({ accountId: account.id, to: [{ address: "a@example.org" }], subject: "x", text: "y", replyTo: "mnope" }))).status).toBe(404);
    expect((await rejects(service.send({ accountId: "nope", to: [{ address: "a@example.org" }], subject: "x", text: "y" }))).status).toBe(404);
    transport.fail = (step) => (step === "send" ? new MailTransportError("rejected", "smtp") : undefined);
    const refused = await rejects(service.send({ accountId: account.id, to: [{ address: "a@example.org" }], subject: "x", text: "y" }));
    expect([refused.status, refused.message]).toEqual([502, "The mail server did not accept the message. Check the recipients and try again."]);
    expect(box.sent).toHaveLength(1);

    // Gmail legt die Kopie selbst ab.
    const gmail = new FakeMailTransport();
    const gbox = gmail.mailbox("me@gmail.com", "app-pw", ["INBOX", { path: "[Gmail]/Sent Mail", specialUse: "\\Sent" }]);
    const g = track(makeService({ transport: gmail }));
    const ga = await g.service.addAccount(accountInput("me@gmail.com", "app-pw", { imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com", port: 465, secure: true } }));
    await until(async () => (await g.service.accounts())[0]?.state === "connected");
    await g.service.send({ accountId: ga.id, to: [{ address: "ann@example.org" }], subject: "Hi", text: "there" });
    await new Promise((r) => setTimeout(r, 50));
    expect([gbox.sent.length, gbox.folder("[Gmail]/Sent Mail").messages.length]).toEqual([1, 0]);
  });

  it("Entwurf: liegt mit \\Draft im Ordner Drafts und erscheint dort", async () => {
    const { service, box, account } = track(await connected({}, seed));
    await service.saveDraft({ accountId: account.id, to: [], subject: "Idea", text: "to be continued", bcc: [{ address: "b@example.org" }] });
    const d = box.folder("Drafts").messages;
    expect(d).toHaveLength(1);
    expect([...d[0]!.flags].sort()).toEqual(["\\Draft", "\\Seen"]);
    expect(d[0]!.raw.toString("utf8")).toMatch(/^Bcc: b@example\.org$/m);
    expect(box.sent).toEqual([]);
    expect((await service.threads({ folder: "drafts" })).threads.map((t) => [t.subject, t.snippet])).toEqual([["Idea", "to be continued"]]);
  });

  it("andere eigene Adresse: steht in Kopf und Umschlag, im Entwurf wie beim Senden; ohne Angabe gilt das Konto", async () => {
    const { service, box, account } = track(await connected({}, seed));
    expect((await service.accounts())[0]!.sendAs).toBe(true);
    const from = { name: "Alex", address: "alex@own.example" }, to = [{ address: "ann@example.org" }];
    await service.saveDraft({ accountId: account.id, from, to: [], subject: "Idea", text: "later" });
    expect(box.folder("Drafts").messages[0]!.raw.toString("utf8")).toMatch(/^From: "?Alex"? <alex@own\.example>$/m);
    await service.send({ accountId: account.id, from, to, subject: "Idea", text: "now" });
    await service.send({ accountId: account.id, to, subject: "Plain", text: "now" });
    expect(box.sent.map((m) => m.from)).toEqual(["alex@own.example", account.email]);
    expect(box.sent[0]!.raw.toString("utf8")).toMatch(/^From: "?Alex"? <alex@own\.example>$/m);
  });
});

describe("MailService: Verbindung", () => {
  it("abgelehnte Anmeldung → reconnect mit Grund und ohne weitere Versuche; neues Passwort verbindet wieder", async () => {
    const { service, transport, box, account } = track(await connected());
    box.password = "changed-on-the-server";
    const connects = transport.connects;
    transport.dropAll();
    const a = await until(async () => { const x = (await service.accounts())[0]!; return x.state === "reconnect" ? x : undefined; }, "reconnect state");
    expect(a.stateText).toMatch(/password was rejected/i);
    await new Promise((r) => setTimeout(r, 80));
    expect(transport.connects).toBe(connects + 1);
    expect((await rejects(service.setFlags(["x"], { unread: true }))).status).toBe(404);
    expect((await rejects(service.syncAccount(account.id))).message).toMatch(/password was rejected/i);
    expect((await rejects(service.updateAccount(account.id, { password: "still wrong" }))).field).toBe("password");
    const fixed = await service.updateAccount(account.id, { password: "changed-on-the-server", name: "Work" });
    expect([fixed.name, fixed.state]).toEqual(["Work", "connecting"]);
    await until(async () => (await service.accounts())[0]?.state === "connected", "connected with the new password");
    expect((await service.accounts())[0]!.stateText).toBeUndefined();
  });

  it("Netz weg: versucht es mit wachsendem Abstand weiter, meldet reconnect, kommt von selbst zurück", async () => {
    const { service, transport, box } = track(await connected());
    transport.fail = (step) => (step === "connect" ? new MailTransportError("timeout", "imap") : undefined);
    transport.dropAll();
    await until(async () => (await service.accounts())[0]?.state === "connecting", "connecting after the drop");
    const a = await until(async () => { const x = (await service.accounts())[0]!; return x.state === "reconnect" ? x : undefined; }, "reconnect after repeated failures");
    expect(a.stateText).toMatch(/did not answer in time.*Based keeps trying/);
    const e = await rejects(service.message("mnope"));
    expect(e.status).toBe(404);
    transport.fail = undefined;
    await until(async () => (await service.accounts())[0]?.state === "connected", "back online");
    // Was in der Zwischenzeit ankam, wird als neue Mail gemeldet.
    const seq = service.sequence;
    await box.deliver({ from: "late@example.org", subject: "Late", text: "x", date: day(9) });
    await until(async () => (await service.wait(seq, { timeoutSeconds: 1 })).events.some((ev) => ev.subject === "Late"));
  });

  it("ein Ordner, den der Server nicht hergibt, hält die anderen nicht auf", async () => {
    const { service, transport } = track(makeService());
    const box = transport.mailbox(ME);
    await box.deliver({ from: "a@example.org", subject: "In", text: "a", date: day(1) });
    await box.deliver({ from: ME, subject: "Out", text: "b", date: day(2) }, "Trash");
    transport.fail = (step, _user, path) => (step === "status" && path === "Sent" ? new MailTransportError("other", "imap") : undefined);
    await service.addAccount(accountInput());
    await until(async () => (await service.accounts())[0]?.state === "connected");
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["In"]);
    expect((await service.threads({ folder: "trash" })).threads.map((t) => t.subject)).toEqual(["Out"]);
  });

  it("Pause: keine Verbindung, kein Abgleich, Aktionen abgelehnt; Fortsetzen verbindet", async () => {
    const { service, transport, box, account } = track(await connected({}, async (b) => { await b.deliver({ from: "a@example.org", subject: "A", text: "a", date: day(1) }); }));
    expect(transport.sessions.size).toBe(1);
    const paused = await service.updateAccount(account.id, { paused: true });
    expect([paused.state, paused.stateText]).toEqual(["paused", undefined]);
    expect(transport.sessions.size).toBe(0);
    const connects = transport.connects;
    await box.deliver({ from: "b@example.org", subject: "B", text: "b", date: day(2) });
    await new Promise((r) => setTimeout(r, 80));
    expect(transport.connects).toBe(connects);
    // Der Zwischenspeicher bleibt lesbar, Aktionen brauchen die Verbindung.
    const ids = (await service.threads()).threads.flatMap((t) => t.messageIds);
    expect(ids).toHaveLength(1);
    expect((await rejects(service.setFlags(ids, { unread: false }))).status).toBe(409);
    expect((await rejects(service.syncAccount(account.id))).status).toBe(409);
    expect((await rejects(service.send({ accountId: account.id, to: [{ address: "a@example.org" }], subject: "x", text: "y" }))).status).toBe(409);
    expect((await service.threads()).threads[0]!.unread).toBe(true);
    const resumed = await service.updateAccount(account.id, { paused: false });
    expect(resumed.state).toBe("connecting");
    await until(async () => (await service.threads()).threads.length === 2, "sync after resume");
    expect(transport.sessions.size).toBe(1);
  });

  it("Konto entfernen: Verbindung zu, zwischengespeicherte Mails und Ordner weg", async () => {
    const { service, transport, account } = track(await connected({}, async (b) => { await b.deliver({ from: "a@example.org", subject: "A", text: "a", date: day(1) }); }));
    const id = (await service.threads()).threads[0]!.messageIds[0]!;
    await service.message(id);
    expect(service.store.countMessages()).toBe(1);
    await service.removeAccount(account.id);
    expect(transport.sessions.size).toBe(0);
    expect(await service.accounts()).toEqual([]);
    expect(await service.folders()).toEqual([]);
    expect((await service.threads()).threads).toEqual([]);
    expect(service.store.countMessages()).toBe(0);
    expect(service.store.db.all("SELECT COUNT(*) AS n FROM mail_accounts")[0]!.n).toBe(0);
    expect((await rejects(service.message(id))).status).toBe(404);
    expect((await rejects(service.removeAccount(account.id))).status).toBe(404);
  });
});

describe("MailService: Signatur", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const branded = `<table cellpadding="0" style="font-family:sans-serif"><tr><td><img src="data:image/png;base64,${PNG}" alt="Based" width="32" onerror="steal()"></td>`
    + `<td style="color:#333" onclick="steal()"><b>Me Myself</b><br><a href="https://based.example" onmouseover="x()">based.example</a><img src="http://tracker.example/p.gif"><img src="https://cdn.example/logo.png" alt="cdn"></td></tr></table><script>alert(1)</script>`;

  it("wird beim Speichern bereinigt, bekommt eine Textfassung, übersteht einen Neustart und lässt sich entfernen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-mail-"));
    dirs.push(dir);
    const file = join(dir, "ws.mail.sqlite"), keyFile = join(dir, "ws.mail.key");
    const transport = new FakeMailTransport();
    transport.mailbox(ME);
    const make = () => { const s = new MailService({ db: openNodeDatabase(file), keyFile, transport, log: silentLogger, pollMs: 20, retryMs: 10 }); s.start(); return s; };
    let service = make();
    const added = await service.addAccount(accountInput(ME, "secret", { signature: { text: " Me\r\nBased \n" } }));
    expect(added.signature).toEqual({ text: "Me\nBased" });
    const saved = await service.updateAccount(added.id, { signature: { text: "", html: branded } });
    const html = saved.signature!.html!;
    for (const kept of ["<table", 'style="font-family:sans-serif"', `src="data:image/png;base64,${PNG}"`, 'href="https://based.example"', 'src="https://cdn.example/logo.png"', "<b>Me Myself</b>"]) expect(html).toContain(kept);
    for (const gone of ["<script", "alert(", "onerror", "onclick", "onmouseover", "steal", "tracker.example"]) expect(html).not.toContain(gone);
    expect(saved.signature!.text).toContain("Me Myself");
    expect(saved.signature!.text).toContain("based.example");
    // Zu groß: klare Meldung, die alte Signatur bleibt.
    const big = await rejects(service.updateAccount(added.id, { signature: { text: "x", html: `<p>${"a".repeat(200_000)}</p>` } }));
    expect([big.status, big.message]).toEqual([413, "The signature is too large (200 KB). It can be at most 200 KB – use a smaller logo image."]);
    expect((await service.accounts())[0]!.signature).toEqual(saved.signature);
    // Andere Änderungen lassen sie stehen.
    expect((await service.updateAccount(added.id, { senderName: "Me" })).signature).toEqual(saved.signature);
    await service.close();

    service = make();
    open.push(service);
    expect((await service.accounts())[0]!.signature).toEqual(saved.signature);
    expect((await service.updateAccount(added.id, { signature: null })).signature).toBeUndefined();
    await service.updateAccount(added.id, { signature: { text: "x" } });
    expect((await service.updateAccount(added.id, { signature: { text: " ", html: "  " } })).signature).toBeUndefined();
    expect("signature" in (await service.accounts())[0]!).toBe(false);
  });

  it("Senden und Entwurf mit html: multipart/alternative aus Text und bereinigtem HTML; ohne html reiner Text", async () => {
    const { service, box, account } = track(await connected({ now: () => day(11) }));
    const html = `<div><p>Danke &amp; bis bald</p><div class="signature">${branded}</div><blockquote>alt</blockquote></div>`;
    await service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Hi", text: "Danke & bis bald\n\n-- \nMe Myself", html });
    const raw = box.sent[0]!.raw.toString("utf8");
    expect(raw).toMatch(/^Content-Type: multipart\/(?:alternative|related|mixed);/m);
    expect(raw).toMatch(/^Content-Type: multipart\/alternative;/m);
    expect(raw).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
    expect(raw).toMatch(/^Content-Type: text\/html; charset=utf-8$/m);
    expect(raw).toMatch(/^From: Me Myself <me@example\.org>$/m);
    expect(raw).toMatch(/^Subject: Hi$/m);
    expect(raw).toMatch(/^MIME-Version: 1\.0$/m);
    for (const gone of ["<script", "alert(1)", "onerror", "onclick", "steal", "tracker.example"]) expect(raw).not.toContain(gone);
    // Das Logo geht als eingebettetes Bild mit (cid:), nicht als data:-Adresse.
    expect(raw).toMatch(/^Content-Type: image\/png/m);
    expect(raw).toMatch(/^Content-ID: </m);
    const parsed = await parseMail(box.sent[0]!.raw);
    expect(parsed.text.trim()).toBe("Danke & bis bald\n\n-- \nMe Myself");
    for (const kept of ["<p>Danke &amp; bis bald</p>", "<table", `src="data:image/png;base64,${PNG}"`, 'href="https://based.example"', "<blockquote>alt</blockquote>"]) expect(parsed.html).toContain(kept);
    expect(parsed.attachments.every((a) => a.inline)).toBe(true);

    await service.saveDraft({ accountId: account.id, to: [], subject: "Idea", text: "later", html: "<p>later</p><script>x</script>" });
    const draft = box.folder("Drafts").messages[0]!.raw.toString("utf8");
    expect(draft).toMatch(/^Content-Type: multipart\/alternative;/m);
    expect(draft).not.toContain("<script");

    // Ohne html – und mit html, von dem nach dem Bereinigen nichts bleibt – geht reiner Text hinaus.
    await service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Plain", text: "nur Text" });
    await service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Plain", text: "nur Text", html: "<script>x</script>" });
    for (const m of box.sent.slice(1)) {
      const plain = m.raw.toString("utf8");
      expect(plain).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
      expect(plain).not.toContain("multipart");
    }
  });
});

describe("MailService: auf der Platte", () => {
  it("das Passwort steht nicht im Klartext in der Datei; nach einem Neustart verbindet das Konto; ohne Schlüssel muss es neu eingegeben werden", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-mail-"));
    dirs.push(dir);
    const file = join(dir, "ws.mail.sqlite"), keyFile = join(dir, "ws.mail.key");
    const password = "correct-horse-battery-staple";
    const transport = new FakeMailTransport();
    const box = transport.mailbox(ME, password);
    await box.deliver({ from: "a@example.org", subject: "Persisted", text: "kept in the cache", date: day(1) });
    const make = (key: string | undefined) => { const s = new MailService({ db: openNodeDatabase(file), keyFile: key, transport, log: silentLogger, pollMs: 20, retryMs: 10 }); s.start(); return s; };

    let service = make(keyFile);
    await service.addAccount(accountInput(ME, password));
    await until(async () => (await service.accounts())[0]?.state === "connected");
    const seq = service.sequence;
    await service.close();
    for (const name of readdirSync(dir)) {
      if (name === "ws.mail.key") continue;
      expect(readFileSync(join(dir, name)).includes(Buffer.from(password)), name).toBe(false);
    }
    expect(readFileSync(file).includes(Buffer.from("Persisted"))).toBe(true);

    // Neustart: Konto und Mails sind da, der Zähler läuft weiter, eine inzwischen angekommene Mail wird gemeldet.
    await box.deliver({ from: "b@example.org", subject: "While offline", text: "x", date: day(2) });
    service = make(keyFile);
    open.push(service);
    expect(service.sequence).toBeGreaterThanOrEqual(seq);
    expect((await service.threads()).threads.map((t) => t.subject)).toEqual(["Persisted"]);
    await until(async () => (await service.threads()).threads.length === 2, "sync after restart");
    expect((await service.wait(seq, { timeoutSeconds: 1 })).events.map((e) => e.subject)).toEqual(["While offline"]);
    await service.close();
    open = [];

    // Die SQLite-Datei ohne ihren Schlüssel (eine Kopie): das Passwort ist nicht zu lesen.
    rmSync(keyFile);
    service = make(join(dir, "other.key"));
    open.push(service);
    const a = await until(async () => { const x = (await service.accounts())[0]!; return x.state === "reconnect" ? x : undefined; });
    expect(a.stateText).toBe("The saved password can no longer be read. Enter it again.");
    expect(transport.sessions.size).toBe(0);
    await service.updateAccount(a.id, { password });
    await until(async () => (await service.accounts())[0]?.state === "connected");
  });
});

describe("MailService: Abgleich und Aktion zugleich", () => {
  it("ein Abgleich, der vor dem Verschieben oder Markieren an der Reihe ist, holt nichts zurück und meldet nichts", async () => {
    const { service, box } = track(await connected({}, async (b) => {
      await b.deliver({ from: "ann@example.org", subject: "One", text: "1", date: day(1) });
      await b.deliver({ from: "bob@example.org", subject: "Two", text: "2", date: day(2) });
    }));
    const events: MailEvent[] = [];
    service.onEvent((e) => events.push(e));
    const [two, one] = (await service.threads()).threads.map((t) => t.messageIds[0]!);
    // Die wartende Sitzung stößt einen Abgleich an; die Aktion kommt direkt danach in die Reihe.
    box.setFlags("INBOX", 1, { add: ["$Label1"] });
    await service.move([two!], "trash");
    box.setFlags("INBOX", 1, { add: ["$Label2"] });
    await service.setFlags([one!], { unread: false, flagged: true });
    const t = (await service.threads()).threads;
    expect(t.map((x) => [x.subject, x.unread, x.flagged])).toEqual([["One", false, true]]);
    expect((await service.accounts())[0]!.unread).toBe(0);
    await service.syncAccount((await service.accounts())[0]!.id);
    expect((await service.threads()).threads.map((x) => [x.subject, x.unread, x.flagged])).toEqual([["One", false, true]]);
    expect((await service.threads({ folder: "trash" })).threads.map((x) => x.subject)).toEqual(["Two"]);
    expect(events).toEqual([]);
  });
});

describe("Mail im Server: kaputte Dateien", () => {
  it("ein unlesbarer Zwischenspeicher oder Schlüssel hält den Server nicht vom Start ab", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-mail-broken-"));
    dirs.push(dir);
    writeFileSync(join(dir, "ws.mail.sqlite"), "this is not a database, just some text that is long enough to look like a file".repeat(20));
    const lines: string[] = [];
    const log = createLogger({ write: (l) => lines.push(l) });
    const broken = createMailService({ db: join(dir, "ws.sqlite"), log, mail: { transport: new FakeMailTransport() } });
    open.push(broken);
    expect(await broken.accounts()).toEqual([]);
    expect(lines.join("\n")).toMatch(/mail: the cache could not be opened/);

    writeFileSync(join(dir, "ok.mail.key"), "too short");
    const transport = new FakeMailTransport();
    transport.mailbox(ME);
    const service = createMailService({ db: join(dir, "ok.sqlite"), log, mail: { transport, pollMs: 20 } });
    open.push(service);
    service.start();
    expect(lines.join("\n")).toMatch(/mail: the key file cannot be used/);
    await service.addAccount(accountInput());
    await until(async () => (await service.accounts())[0]?.state === "connected");
    expect(readFileSync(join(dir, "ok.mail.key"), "utf8")).toBe("too short");
    // Ins Protokoll kommt weder Adresse noch Passwort.
    expect(lines.join("\n")).not.toMatch(/example\.org|secret/);
  });
});

describe("MailService: Antwort als Entwurf (Prüfung 26.12.2026)", () => {
  it("der Entwurf einer Antwort steht im Gespräch nur, wo danach gefragt wird", async () => {
    const { service, account } = track(await connected({}, async (b) => { await b.deliver({ from: "ann@example.org", subject: "One", text: "1", messageId: "<one@x>", date: Date.UTC(2026, 11, 20) }); }));
    const first = (await until(async () => { const t = (await service.threads({ folder: "inbox" })).threads; return t.length ? t : undefined; }, "inbox"))[0]!;
    const original = (await service.thread(first.id)).messages.at(-1)!;
    await service.saveDraft({ accountId: account.id, to: [original.from], subject: "Re: " + first.subject, text: "half written", replyTo: original.id });
    expect((await service.thread(first.id)).messages.map((m) => m.text)).not.toContain("half written");
    const all = (await service.thread(first.id, { drafts: true })).messages;
    expect(all.some((m) => m.text.includes("half written"))).toBe(true);
  });
});
