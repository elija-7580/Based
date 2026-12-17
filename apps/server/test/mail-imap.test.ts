// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der echte Transport (imapflow, nodemailer) gegen Server im selben Prozess: hoodiecrow-imap (IMAP, MIT) und
// smtp-server (SMTP, MIT-0), beide auf 127.0.0.1 mit dem selbstsignierten Testzertifikat von hoodiecrow. Geprüft wird
// der ganze Weg durch den Dienst – und dass ohne gültiges Zertifikat oder ohne STARTTLS keine Verbindung zustande kommt.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { MailEvent } from "@based/brain/mail";
import { mailToolHost } from "@based/brain/mail";
import { AgentStore, causeOf, ScriptedEngine } from "@based/brain";
import { startApp } from "./helpers.js";
import { openNodeDatabase } from "@based/sync/node";
import { SMTPServer } from "smtp-server";
import { afterEach, describe, expect, it } from "vitest";
import { silentLogger } from "../src/log.js";
import { createImapSmtpTransport } from "../src/mail/imap-transport.js";
import { MailService } from "../src/mail/service.js";
import { MailTransportError, type MailCredentials } from "../src/mail/transport.js";
import { until } from "./mail-helpers.js";

const require = createRequire(import.meta.url);
interface Hoodiecrow { listen(port: number, host: string, cb: () => void): void; close(cb?: () => void): void; address(): { port: number }; appendMessage(mailbox: string, flags: string[], internaldate: string | undefined, raw: string): void }
const hoodiecrow = require("hoodiecrow-imap") as (options: Record<string, unknown>) => Hoodiecrow;
const certDir = join(dirname(require.resolve("hoodiecrow-imap/package.json")), "cert");
const credentials = { key: readFileSync(join(certDir, "server.key")), cert: readFileSync(join(certDir, "server.crt")) };

const USER = "testuser", PASS = "testpass", EMAIL = "testuser@example.org";
const mail = (from: string, subject: string, body: string, more: string[] = []) =>
  [`From: ${from}`, `To: ${EMAIL}`, `Subject: ${subject}`, "MIME-Version: 1.0", ...more, "", body].join("\r\n");

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.reverse()) await c();
  closers = [];
});

async function imapServer(opts: { secure: boolean; starttls?: boolean; gmail?: boolean }) {
  const server = hoodiecrow({
    secureConnection: opts.secure,
    credentials,
    plugins: [...(opts.gmail ? ["SASL-IR", "XOAUTH2", "X-GM-EXT-1"] : []), "IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "LITERALPLUS", "ID", "ENABLE", ...(opts.starttls === false ? [] : ["STARTTLS"]), ...(opts.secure ? [] : ["LOGINDISABLED"])],
    users: { [USER]: { password: PASS, ...(opts.gmail ? { xoauth2: { accessToken: "testtoken" } } : {}) } },
    storage: {
      INBOX: {
        messages: [
          { raw: mail("Ann <ann@example.org>", "=?UTF-8?Q?Gr=C3=BC=C3=9Fe?=", "Sch=C3=B6ne Gr=C3=BC=C3=9Fe aus K=C3=B6ln.\r\n\r\n> altes Zitat", ["Message-ID: <a1@example.org>", "Date: Tue, 01 Dec 2026 09:00:00 +0000", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable"]), flags: ["\\Seen"], internaldate: "01-Dec-2026 09:00:00 +0000" },
          { raw: mail("bob@example.org", "Report", ["--b", "Content-Type: text/html; charset=utf-8", "", "<p>The <b>report</b> is attached.</p><script>alert(1)</script>", "--b", 'Content-Type: application/pdf; name="r.pdf"', 'Content-Disposition: attachment; filename="r.pdf"', "Content-Transfer-Encoding: base64", "", Buffer.from("%PDF-1.4").toString("base64"), "--b--", ""].join("\r\n"), ["Message-ID: <b1@example.org>", "In-Reply-To: <a1@example.org>", "References: <a0@example.org>\r\n <a1@example.org>", "Date: Wed, 02 Dec 2026 09:00:00 +0000", 'Content-Type: multipart/mixed; boundary="b"']), internaldate: "02-Dec-2026 09:00:00 +0000" },
        ],
      },
      "": { folders: { "Sent Items": { "special-use": "\\Sent" }, Drafts: { "special-use": "\\Drafts" }, Papierkorb: { "special-use": "\\Trash" }, Archiv: {}, Projects: {} } },
    },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => new Promise<void>((r) => { server.close(() => r()); setTimeout(r, 500).unref(); }));
  return { server, port: server.address().port };
}

async function smtpServer(opts: { secure: boolean; gmail?: boolean }) {
  const received: { from: string; to: string[]; raw: string }[] = [];
  const server = new SMTPServer({
    secure: opts.secure, ...credentials, authMethods: opts.gmail ? ["XOAUTH2"] : ["PLAIN", "LOGIN"], disabledCommands: [], logger: false,
    onAuth: (auth, _session, cb) => (auth.username === USER && (opts.gmail ? auth.accessToken === "testtoken" : auth.password === PASS) ? cb(null, { user: USER }) : cb(Object.assign(new Error("Invalid login"), { responseCode: 535 }))),
    onData: (stream, session, cb) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        received.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "", to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks).toString("utf8") });
        cb();
      });
    },
  });
  server.on("error", () => undefined);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  return { received, port: (server.server.address() as { port: number }).port };
}

const creds = (imap: number, smtp: number, secure: boolean, password = PASS): MailCredentials => ({ user: USER, password, imap: { host: "127.0.0.1", port: imap, secure }, smtp: { host: "127.0.0.1", port: smtp, secure } });
// Nur im Test: dem selbstsignierten Zertifikat trauen.
const trusting = () => createImapSmtpTransport({ tls: { rejectUnauthorized: false }, connectTimeoutMs: 4000 });

async function serviceFor(secure: boolean) {
  const imap = await imapServer({ secure }), smtp = await smtpServer({ secure });
  // Nachfragen nur selten: neue Mail muss über IDLE ankommen.
  const service = new MailService({ db: openNodeDatabase(":memory:"), transport: trusting(), log: silentLogger, pollMs: 60_000, retryMs: 50 });
  service.start();
  closers.push(() => service.close());
  const c = creds(imap.port, smtp.port, secure);
  const account = await service.addAccount({ email: EMAIL, user: USER, password: PASS, senderName: "Test User", imap: c.imap, smtp: c.smtp });
  await until(async () => (await service.accounts())[0]?.state === "connected", "first sync over IMAP");
  return { service, account, imap, smtp };
}

describe("IMAP/SMTP wirklich (TLS von Anfang an)", () => {
  it("Abgleich, Vorschau, Inhalt, Flags, Verschieben, IDLE, Senden mit Kopie, Entwurf", async () => {
    const { service, account, imap, smtp } = await serviceFor(true);
    expect((await service.folders()).map((f) => [f.path, f.role, f.name])).toEqual([
      ["INBOX", "inbox", "Inbox"], ["Sent Items", "sent", "Sent"], ["Drafts", "drafts", "Drafts"], ["Archiv", "archive", "Archive"], ["Papierkorb", "trash", "Trash"], ["Projects", "other", "Projects"],
    ]);
    const { threads } = await service.threads();
    // Die Antwort nennt die erste Mail in In-Reply-To und References: eine Unterhaltung.
    expect(threads).toHaveLength(1);
    const t = threads[0]!;
    expect([t.subject, t.count, t.unread, t.hasAttachments, t.snippet]).toEqual(["Grüße", 2, true, true, "The report is attached."]);
    expect(t.participants).toEqual([{ name: "Ann", address: "ann@example.org" }, { address: "bob@example.org" }]);
    expect((await service.accounts())[0]!.unread).toBe(1);

    const full = await service.thread(t.id);
    expect(full.messages.map((m) => m.snippet)).toEqual(["Schöne Grüße aus Köln.", "The report is attached."]);
    const [first, report] = full.messages as [typeof full.messages[0], typeof full.messages[0]];
    expect(first.text.trim()).toBe("Schöne Grüße aus Köln.\n\n> altes Zitat");
    expect(report.html).toBe("<p>The <b>report</b> is attached.</p>");
    expect(report.attachments).toEqual([{ id: "1", filename: "r.pdf", contentType: "application/pdf", size: 8, inline: false }]);
    expect(Buffer.from((await service.attachment(report.id, "1")).bytes).toString()).toBe("%PDF-1.4");
    // Lesen allein setzt \Seen nicht.
    await service.syncAccount(account.id);
    expect((await service.threads()).threads[0]!.unread).toBe(true);

    await service.setFlags([report.id], { unread: false, flagged: true });
    await service.syncAccount(account.id);
    const after = (await service.thread(t.id)).messages[1]!;
    expect([after.unread, after.flagged]).toEqual([false, true]);

    // Neue Mail kommt über IDLE (das Nachfragen ist im Test abgestellt).
    const events: MailEvent[] = [];
    service.onEvent((e) => events.push(e));
    imap.server.appendMessage("INBOX", [], undefined, mail("Carl <carl@example.org>", "Lunch", "Tomorrow at noon?", ["Message-ID: <c1@example.org>", "Date: Thu, 03 Dec 2026 09:00:00 +0000"]));
    await until(() => events.length === 1, "mail.received via IDLE");
    expect(events[0]).toMatchObject({ type: "mail.received", account: EMAIL, folder: "INBOX", from: { name: "Carl", address: "carl@example.org" }, subject: "Lunch", snippet: "Tomorrow at noon?", unread: true });

    // Verschieben nach Rolle; der Server nennt die neue UID (UIDPLUS), die alte Kennung findet die Mail weiter.
    const lunch = events[0]!.messageId;
    await service.move([lunch], "trash");
    expect((await service.threads({ folder: "trash" })).threads.map((x) => x.subject)).toEqual(["Lunch"]);
    expect((await service.message(lunch)).folder).toBe("Papierkorb");
    await service.syncAccount(account.id);
    expect((await service.threads()).threads.map((x) => x.subject)).toEqual(["Grüße"]);
    expect((await service.threads({ folder: "trash" })).threads.map((x) => x.subject)).toEqual(["Lunch"]);
    expect(events).toHaveLength(1);

    // Antwort senden: SMTP bekommt Umschlag und Kopfzeilen, die Kopie liegt in „Sent Items“, das Original ist beantwortet.
    await service.send({ accountId: account.id, to: [{ name: "Bob", address: "bob@example.org" }], bcc: [{ address: "hidden@example.org" }], subject: "Re: Report", text: "Danke für den Bericht – Grüße!", replyTo: report.id });
    expect(smtp.received).toHaveLength(1);
    const out = smtp.received[0]!;
    expect([out.from, out.to]).toEqual([EMAIL, ["bob@example.org", "hidden@example.org"]]);
    expect(out.raw).toMatch(/^From: Test User <testuser@example\.org>\r$/m);
    expect(out.raw).toMatch(/^In-Reply-To: <b1@example\.org>\r$/m);
    expect(out.raw).toMatch(/^References: <a0@example\.org> <a1@example\.org> <b1@example\.org>\r$/m);
    expect(out.raw).not.toContain("hidden@example.org");
    const sent = await until(async () => { const x = (await service.threads({ folder: "sent" })).threads; return x.length === 1 ? x : undefined; }, "copy in Sent Items");
    expect([sent[0]!.subject, sent[0]!.snippet, sent[0]!.unread]).toEqual(["Re: Report", "Danke für den Bericht – Grüße!", false]);
    expect(sent[0]!.id).toBe(t.id);
    await service.syncAccount(account.id);
    expect((await service.thread(t.id)).messages.map((m) => [m.folder, m.answered])).toEqual([["INBOX", false], ["INBOX", true], ["Sent Items", false]]);

    await service.saveDraft({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Entwurf", text: "später mehr" });
    expect((await service.threads({ folder: "drafts" })).threads.map((x) => [x.subject, x.snippet])).toEqual([["Entwurf", "später mehr"]]);

    // Ein Ordner ohne Rolle wird erst abgeglichen, wenn jemand hineinschaut.
    await service.move([report.id], "Projects");
    expect((await service.threads({ accountId: account.id, folder: "Projects" })).threads).toEqual([]);
    const projects = await until(async () => { const x = (await service.threads({ accountId: account.id, folder: "Projects" })).threads; return x.length ? x : undefined; }, "first sync of a folder without a role");
    expect(projects.map((x) => x.subject)).toEqual(["Report"]);
  }, 30_000);
});

it("XOAUTH2 on IMAP and SMTP, Gmail labels preserve flags and reject expired UID ranges", async () => {
  const imap = await imapServer({ secure: true, gmail: true }), smtp = await smtpServer({ secure: true, gmail: true });
  const transport = trusting(), user = creds(imap.port, smtp.port, true, "");
  let calls = 0;
  user.accessToken = async () => { calls++; return "testtoken"; };
  const session = await transport.connect(user);
  closers.push(() => session.close());
  await transport.verifySmtp(user);
  expect(calls).toBe(2);
  const { uidValidity } = await session.status("INBOX");
  const label = "Aufträge & Projekte";
  await expect(session.gmailLabels!("INBOX", [1], "0", { label, add: true })).rejects.toThrow();
  await session.gmailLabels!("INBOX", [1], uidValidity, { label, add: true });
  const values = await session.gmailLabels!("INBOX", [1, 2], uidValidity);
  expect(values[0]).toContain(label);
  expect(values[1]).not.toContain(label);
  await session.gmailLabels!("INBOX", [1], uidValidity, { label, add: false });
  expect((await session.gmailLabels!("INBOX", [1], uidValidity))[0]).not.toContain(label);
  expect((await session.fetchFlags("INBOX", 1))[0]?.flags).toContain("\\Seen");
});

describe("IMAP/SMTP wirklich (STARTTLS)", () => {
  it("meldet an, gleicht ab und sendet über STARTTLS", async () => {
    const { service, account, smtp } = await serviceFor(false);
    expect((await service.threads()).threads.map((t) => t.count)).toEqual([2]);
    await service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Hi", text: "there" });
    expect(smtp.received.map((m) => m.to)).toEqual([["ann@example.org"]]);
  });
});

describe("IMAP/SMTP wirklich: Fehler", () => {
  const kind = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { expect(e).toBeInstanceOf(MailTransportError); return `${(e as MailTransportError).side}:${(e as MailTransportError).kind}`; }
    return "ok";
  };

  it("falsches Passwort, ungeprüftes Zertifikat, kein STARTTLS, kein Server", async () => {
    const imap = await imapServer({ secure: true }), smtp = await smtpServer({ secure: true });
    const t = trusting();
    expect(await kind(t.connect(creds(imap.port, smtp.port, true, "wrong")))).toBe("imap:auth");
    expect(await kind(t.verifySmtp(creds(imap.port, smtp.port, true, "wrong")))).toBe("smtp:auth");
    expect(await kind(t.verifySmtp(creds(imap.port, smtp.port, true)))).toBe("ok");
    // Ohne Ausnahme im Test: das selbstsignierte Zertifikat wird abgelehnt.
    const strict = createImapSmtpTransport({ connectTimeoutMs: 4000 });
    expect(await kind(strict.connect(creds(imap.port, smtp.port, true)))).toBe("imap:tls");
    expect(await kind(strict.verifySmtp(creds(imap.port, smtp.port, true)))).toBe("smtp:tls");
    // „STARTTLS“ gewählt, der Server bietet es nicht an (oder spricht gleich TLS): keine Anmeldung im Klartext.
    const plain = await imapServer({ secure: false, starttls: false });
    expect(await kind(t.connect(creds(plain.port, smtp.port, false)))).toBe("imap:tls");
    // Nichts lauscht auf dem Port.
    const dead = await imapServer({ secure: true });
    await closers.pop()!();
    expect(await kind(t.connect(creds(dead.port, smtp.port, true)))).toBe("imap:refused");
    expect(await kind(t.verifySmtp(creds(imap.port, dead.port, true)))).toBe("smtp:refused");
    expect(await kind(t.connect({ ...creds(imap.port, smtp.port, true), imap: { host: "no-such-host.invalid", port: 993, secure: true } }))).toBe("imap:host");
  });

  it("der Dienst macht daraus Meldungen für Menschen", async () => {
    const imap = await imapServer({ secure: true }), smtp = await smtpServer({ secure: true });
    const service = new MailService({ db: openNodeDatabase(":memory:"), transport: trusting(), log: silentLogger });
    closers.push(() => service.close());
    const c = creds(imap.port, smtp.port, true);
    const e = await service.testAccount({ email: EMAIL, user: USER, password: "wrong", imap: c.imap, smtp: c.smtp }).catch((x: unknown) => x as { status: number; field: string; message: string });
    expect(e).toMatchObject({ status: 422, field: "password", message: "Incoming mail (IMAP): the password was rejected. Check the user name and password." });
    await service.testAccount({ email: EMAIL, user: USER, password: PASS, imap: c.imap, smtp: c.smtp });
  });
});

it("delivers one draft per RFC Message-ID through IDLE and pauses a send for approval", async () => {
  const imap = await imapServer({ secure: true }), smtp = await smtpServer({ secure: true });
  const now = Date.now();
  const transport = trusting();
  let sessions = 0;
  const app = await startApp({
    mail: { transport, pollMs: 60_000, now: () => now }, nowMillis: () => now, scheduleEvery: 3_600_000,
    agentEngine: (_, ctx) => ({ policy }) => {
      sessions++;
      return new ScriptedEngine({ policy, tools: mailToolHost(ctx.mail!), script: [
        { tool: "mail_draft", input: { to: "carl@example.org", subject: "Draft", text: "See you." } },
        { tool: "mail_send", input: { to: "carl@example.org", subject: "Meeting", text: "See you." } },
        { text: "Sent" },
      ] });
    },
  });
  closers.push(() => app.close());
  const agents = new AgentStore(app.sync.store, () => now);
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  const rule = agents.createSchedule("New mail", "", "Draft a response", { trigger: { kind: "event", event: "mail.received", fromContains: "carl@" }, budgetEUR: 0.12 });
  const c = creds(imap.port, smtp.port, true);
  await app.mail.addAccount({ email: EMAIL, user: USER, password: PASS, senderName: "Test User", imap: c.imap, smtp: c.smtp });
  await until(async () => (await app.mail.accounts())[0]?.state === "connected");
  const add = (from: string) => imap.server.appendMessage("INBOX", [], undefined, mail(from, "Lunch", "Tomorrow at noon?", ["Message-ID: <same@example.org>"]));
  add("sue@example.org");
  await until(async () => (await app.mail.threads()).threads.some((t) => t.subject === "Lunch"));
  expect(sessions).toBe(0);
  add("carl@example.org");
  const waiting = await until(() => agents.runs().find((r) => r.data.status === "needsYou"), "mail_send approval");
  add("carl@example.org");
  await until(async () => (await app.mail.folders()).find((f) => f.role === "inbox")?.total === 5, "duplicate delivery");
  expect(agents.runs().filter((r) => r.data.scheduleID === rule.id)).toHaveLength(1);
  expect(waiting.data).toMatchObject({ budgetEUR: 0.12, approval: { name: "mail_send", server: expect.any(String) } });
  expect(causeOf(waiting.data)?.subjectID).toBeTruthy();
  expect((await app.mail.threads({ folder: "drafts" })).threads.map((t) => t.subject)).toEqual(["Draft"]);
  expect(smtp.received).toHaveLength(0);
  expect(sessions).toBe(1);
}, 15_000);
