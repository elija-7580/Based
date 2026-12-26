// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail bei Abstürzen, abgebrochenen Verbindungen und voller Platte: keine Mail verschwindet, wird übersprungen oder geht doppelt hinaus.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MailTransportError } from "../src/mail/transport.js";
import { connected, gate, makeService, ME, until, Watched } from "./mail-helpers.js";

const quiet = { pollMs: 60_000 };
const day = (n: number) => Date.UTC(2026, 10, 1) + n * 3_600_000;
let closers: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of closers.reverse()) await c();
  closers = [];
});
const many = (n: number) => async (b: ReturnType<Watched["mailbox"]>) => { for (let i = 1; i <= n; i++) await b.deliver({ from: `p${i}@example.org`, subject: `Mail ${i}`, text: `Body ${i}`, date: day(i), flags: ["\\Seen"] }); };

/** Dienst mit einer Datei; `crash` öffnet den Stand von jetzt noch einmal, ohne dass der erste Dienst etwas abschließen konnte. */
async function open(seed?: Parameters<typeof connected>[1], opts: Parameters<typeof connected>[0] = {}) {
  const dir = mkdtempSync(join(tmpdir(), "based-mail-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const transport = new Watched(), keyFile = join(dir, "mail.key"), db = openNodeDatabase(join(dir, "mail.sqlite"));
  const x = await connected({ ...quiet, ...opts, db, keyFile, transport }, seed);
  closers.push(() => x.service.close());
  let copies = 0;
  return { ...x, transport, db, crash: async () => {
    const file = join(dir, `copy${++copies}.sqlite`);
    db.exec(`VACUUM INTO '${file}'`);
    transport.hold = undefined;
    const next = makeService({ ...quiet, ...opts, db: openNodeDatabase(file), keyFile, transport }).service;
    closers.push(() => next.close());
    await until(async () => (await next.accounts())[0]?.state === "connected" && transport.names().filter((n) => n === "listFolders").length > copies, "second start");
    return next;
  } };
}
type Service = Awaited<ReturnType<typeof open>>["service"];
const subjects = async (s: Service, folder = "inbox") => (await s.threads({ folder })).threads.map((t) => t.subject).sort();

/** Schreiben scheitert wie bei voller Platte, solange `full()` gilt. */
function breakWrites(db: ReturnType<typeof openNodeDatabase>, full: (sql: string) => boolean) {
  const run = db.run.bind(db), all = db.all.bind(db);
  const check = (sql: string) => { if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql) && full(sql)) throw new Error("database or disk is full"); };
  db.run = (sql, ...rest) => { check(sql); return run(sql, ...rest); };
  db.all = (sql, ...rest) => { check(sql); return all(sql, ...rest); };
}

describe("Mail nach einem Absturz", () => {
  it("Neustart zwischen dem Ausblenden und dem Verschieben auf dem Server: die Mails stehen wieder da", async () => {
    const { service, transport, crash } = await open(many(3));
    const list = (await service.threads({ folder: "inbox" })).threads;
    transport.hold = (name) => (name === "move" ? new Promise(() => undefined) : undefined);
    void service.move([list[0]!, list[1]!].map((t) => t.messageIds[0]!), "trash").catch(() => undefined);
    await until(() => transport.names().includes("move"), "move");
    expect(await subjects(service)).toEqual(["Mail 1"]);
    const next = await crash();
    expect(await subjects(next)).toEqual(["Mail 1", "Mail 2", "Mail 3"]);
    expect(await subjects(next, "trash")).toEqual([]);
  });

  it("… auch wenn der Posteingang danach leer war, und eine nachgeladene alte Mail", async () => {
    const one = await open(many(1));
    one.transport.hold = (name) => (name === "move" ? new Promise(() => undefined) : undefined);
    void one.service.move([(await one.service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!], "trash").catch(() => undefined);
    await until(() => one.transport.names().includes("move"), "move");
    expect(await subjects(await one.crash())).toEqual(["Mail 1"]);

    const old = await open(many(12), { inboxLimit: 3 });
    await until(async () => (await old.service.threads({ folder: "inbox", limit: 50 })).threads.length === 12 || (await old.service.threads({ folder: "inbox", limit: 50, before: day(3) }), false), "older mail");
    const m = (await old.service.threads({ folder: "inbox", limit: 50 })).threads.find((t) => t.subject === "Mail 5")!;
    old.transport.hold = (name) => (name === "move" ? new Promise(() => undefined) : undefined);
    void old.service.move([m.messageIds[0]!], "trash").catch(() => undefined);
    await until(() => old.transport.names().includes("move"), "move");
    const next = await old.crash();
    expect((await next.threads({ folder: "inbox", limit: 50 })).threads.map((t) => t.subject)).toContain("Mail 5");
  });

  it("hat der Server schon verschoben, bleibt die Mail am Ziel und erscheint nur dort", async () => {
    const { service, transport, box, crash } = await open(many(2));
    const m = (await service.threads({ folder: "inbox" })).threads[0]!;
    const during = gate();
    transport.hold = (name) => { if (name !== "move") return undefined; during.open(); return new Promise(() => undefined); };
    void service.move([m.messageIds[0]!], "trash").catch(() => undefined);
    await during.closed;
    const inbox = box.folder("INBOX"), i = inbox.messages.findIndex((x) => x.envelope.subject === m.subject);
    const [gone] = inbox.messages.splice(i, 1);
    await box.appendRaw("Trash", gone!.raw, ["\\Seen"]);
    const next = await crash();
    expect(await subjects(next)).toEqual(["Mail 1"]);
    expect(await subjects(next, "trash")).toEqual(["Mail 2"]);
  });

  it("neue Mail, die beim Absturz schon gespeichert war, wird danach noch eingeordnet und gemeldet", async () => {
    const { service, transport, box, crash } = await open(many(1), { prefetch: 0 });
    await service.saveSearch({ name: "Bills", q: "from:shop", apply: { to: "trash" } });
    transport.hold = (name) => (name === "move" ? new Promise(() => undefined) : undefined);
    await box.deliver({ from: "shop@example.org", subject: "Bill", text: "Due", date: day(5) });
    await until(() => transport.names().includes("move"), "filing");
    const next = await crash();
    await until(async () => (await subjects(next, "trash")).includes("Bill"), "filed after the restart");
    expect(await subjects(next)).toEqual(["Mail 1"]);
  });
});

describe("Neue Mail", () => {
  it("eine hierher verschobene Mail mit höherer UID verdeckt keine, die kurz davor ankam", async () => {
    const { service, box, account } = await open(async (b) => { await many(2)(b); await b.deliver({ from: "old@example.org", subject: "Back", text: "x", date: day(0) }, "Trash"); });
    const heard: string[] = [];
    service.onEvent((e) => { if (e.type === "mail.received") heard.push(e.subject); });
    const back = (await service.threads({ folder: "trash" })).threads[0]!.messageIds[0]!;
    vi.spyOn(box as unknown as { changed(): void }, "changed").mockImplementation(() => undefined);
    await box.deliver({ from: "new@example.org", subject: "Just in", text: "x", date: day(9) }); // UID 3, noch nicht abgeglichen
    await service.move([back], "inbox"); // UID 4
    await service.syncAccount(account.id);
    expect(await subjects(service)).toEqual(["Back", "Just in", "Mail 1", "Mail 2"]);
    expect(heard).toEqual(["Just in"]);
  });

  it("eine Lücke von früher schließt sich beim nächsten Abgleich, in jedem Ordner, ohne zu läuten", async () => {
    const { service, box, account, db } = await open(async (b) => { await many(4)(b); for (let i = 1; i <= 3; i++) await b.deliver({ from: "a@example.org", subject: `Bin ${i}`, text: "x", date: day(i) }, "Trash"); });
    const heard: string[] = [];
    service.onEvent((e) => heard.push(e.type));
    db.run("DELETE FROM mail_messages WHERE uid = 2");
    await service.syncAccount(account.id);
    expect(await subjects(service)).toEqual(["Mail 1", "Mail 2", "Mail 3", "Mail 4"]);
    expect(await subjects(service, "trash")).toEqual(["Bin 1", "Bin 2", "Bin 3"]);
    expect(heard).toEqual([]);
    expect(box.folder("INBOX").messages).toHaveLength(4);
  });

  it("was absichtlich unter dem Fenster der neuesten Mails fehlt, wird nicht bei jedem Abgleich geholt", async () => {
    const { service, transport, account } = await open(many(3), { inboxLimit: 3 });
    const oldest = (await service.threads({ folder: "inbox" })).threads.find((t) => t.subject === "Mail 1")!;
    await service.mark([oldest.id], { remind: { at: Date.now() + 9e6, kind: "later" } }); // bleibt, auch wenn sie aus dem Fenster fällt
    const box = transport.mailbox(ME);
    for (let i = 4; i <= 9; i++) await box.deliver({ from: "a@example.org", subject: `Mail ${i}`, text: "x", date: day(i) });
    await service.syncAccount(account.id);
    await service.syncAccount(account.id);
    const from = transport.calls.length;
    await service.syncAccount(account.id);
    expect(transport.names(from)).not.toContain("fetchEnvelopes");
    expect(service.store.folderUids(account.id, "INBOX").size).toBe(4);
  });

  it("ohne zweite Verbindung: eine Mail öffnen, während sie im Voraus geholt wird, hält das Konto nicht an", async () => {
    const { service, transport, box, account } = await open(many(1));
    transport.fail = (step) => (step === "connect" ? new MailTransportError("other", "imap") : undefined);
    const ahead = gate();
    transport.hold = (name) => (name === "fetchSources" ? ahead.closed : undefined);
    await box.deliver({ from: "new@example.org", subject: "Fresh", text: "Hello", date: day(5) });
    await until(() => transport.names().includes("fetchSources"), "prefetch");
    const fresh = (await service.threads({ folder: "inbox" })).threads.find((t) => t.subject === "Fresh")!;
    const opened = service.message(fresh.messageIds[0]!);
    await new Promise((r) => setTimeout(r, 300)); // länger als die Frist, nach der eine zweite Verbindung gefragt wäre
    ahead.open();
    expect((await Promise.race([opened, new Promise<never>((_r, reject) => setTimeout(() => reject(new Error("stuck")), 1500))])).text).toContain("Hello");
    await service.syncAccount(account.id);
  });
});

describe("Senden", () => {
  it("nach der Annahme durch den Mailserver meldet eine volle Platte keinen Fehler (sonst ginge die Mail doppelt hinaus)", async () => {
    const { service, box, account, db } = await open(many(1));
    const original = (await service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!;
    breakWrites(db, () => box.sent.length > 0);
    await expect(service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], subject: "Re", text: "Yes", replyTo: original })).resolves.toBeUndefined();
    expect(box.sent).toHaveLength(1);
  });

  it("lässt sich die Antwort auf eine Einladung nicht vermerken, gilt sie trotzdem als geschickt", async () => {
    const { service, box, db } = await open(async (b) => {
      await b.appendRaw("INBOX", Buffer.from(["From: jonas@example.org", `To: ${ME}`, "Subject: Kick-off", "Message-ID: <k@example.org>", `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", "Content-Type: text/calendar; charset=utf-8; method=REQUEST", "",
        "BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:k@example.org", "SEQUENCE:0", "SUMMARY:Kick-off", "DTSTART:20270112T090000Z", "DTEND:20270112T100000Z", "ORGANIZER:mailto:jonas@example.org", `ATTENDEE:mailto:${ME}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n")));
    });
    const id = (await service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!;
    await service.message(id);
    breakWrites(db, () => box.sent.length > 0);
    await expect(service.answerInvite(id, "accepted")).resolves.toMatchObject({ answer: "accepted" });
    expect(box.sent).toHaveLength(1);
  });

  it("ist der Posteingang beim Senden nicht verbunden, kommt die Kopie in „Gesendet“ nach – auch nach einem Neustart, genau einmal", async () => {
    const { service, box, account, transport, crash } = await open(many(1));
    let held = false;
    transport.fail = (step) => (step === "append" ? new MailTransportError("network", "imap") : undefined);
    await service.send({ accountId: account.id, to: [{ address: "ann@example.org" }], bcc: [{ address: "me2@example.org" }], subject: "Copy", text: "x" });
    await until(() => transport.names().includes("append"), "first try");
    transport.fail = undefined;
    transport.hold = (name) => (name === "append" ? new Promise(() => { held = true; }) : undefined);
    void service.syncAccount(account.id).catch(() => undefined);
    await until(() => held, "second try");
    const next = await crash();
    await until(async () => (await subjects(next, "sent")).includes("Copy"), "copy in Sent");
    await next.syncAccount(account.id);
    expect(box.folder("Sent").messages.map((m) => m.envelope.subject)).toEqual(["Copy"]);
    expect(next.store.sentCopies(account.id)).toEqual([]);
    expect(box.sent).toHaveLength(1);
  });

  it("geplante Mail: scheitert der Vermerk nach der Annahme, wird er nachgeholt und nichts noch einmal gesendet", async () => {
    let now = Date.UTC(2026, 11, 30, 10);
    const { service, box, account, db } = await open(many(1), { now: () => now });
    let broken = true;
    breakWrites(db, () => broken && box.sent.length > 0);
    await service.delivery.enqueue({ id: "11111111-1111-4111-8111-111111111111", timing: { delay: 10, zone: "Europe/Vienna" }, input: { accountId: account.id, to: [{ address: "ann@example.org" }], cc: [], bcc: [], subject: "Later", text: "x" } });
    now += 11_000;
    await service.delivery.flush().catch(() => undefined);
    expect(box.sent).toHaveLength(1);
    broken = false;
    await service.delivery.flush();
    expect((await service.delivery.list()).map((e) => e.state)).toEqual(["sent"]);
    expect(box.sent).toHaveLength(1);
  });

  it("geplante Mail: lässt sich nichts schreiben, fragt die Warteschlange nicht pausenlos nach", async () => {
    let now = Date.UTC(2026, 11, 30, 10);
    const { service, box, account, db } = await open(many(1), { now: () => now });
    await service.delivery.enqueue({ id: "11111111-1111-4111-8111-111111111112", timing: { delay: 10, zone: "Europe/Vienna" }, input: { accountId: account.id, to: [{ address: "ann@example.org" }], cc: [], bcc: [], subject: "Later", text: "x" } });
    let claims = 0;
    breakWrites(db, (sql) => { if (/state='sending', updated/.test(sql)) claims++; return true; });
    now += 11_000;
    await service.delivery.flush().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 150));
    expect(claims).toBeLessThanOrEqual(2);
    expect(box.sent).toHaveLength(0);
  });
});

describe("Verbindung", () => {
  it("bricht sie im ersten Abgleich ab und dauert dessen Ende länger als die Wartezeit, wird trotzdem neu verbunden", async () => {
    const transport = new Watched(), late = gate();
    transport.mailbox(ME);
    const { service } = makeService({ ...quiet, transport });
    closers.push(() => service.close());
    transport.hold = (name, _a, n) => (name === "status" && n === 2 ? late.closed : undefined);
    const { accountInput } = await import("./mail-helpers.js");
    await service.addAccount(accountInput()); // Sitzung 1: Prüfung, Sitzung 2: der erste Abgleich
    await until(() => transport.names().includes("status"), "first sync");
    transport.dropAll();
    await new Promise((r) => setTimeout(r, 60));
    late.open();
    await until(async () => (await service.accounts())[0]?.state === "connected", "reconnected");
  });

  it("lässt sich beim Abbruch nichts speichern, bekommt der Aufrufer trotzdem Antwort und das Konto verbindet neu", async () => {
    const { service, transport, db } = await open(many(1));
    const id = (await service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!;
    let broken = false;
    breakWrites(db, (sql) => broken && /mail_accounts/.test(sql));
    transport.fail = (step) => { if (step !== "source") return undefined; broken = true; return new MailTransportError("timeout", "imap"); };
    await expect(Promise.race([service.message(id), new Promise((_r, reject) => setTimeout(() => reject(new Error("stuck")), 1500))])).rejects.toMatchObject({ status: 502 });
    transport.fail = undefined;
    broken = false;
    await until(async () => (await service.message(id).catch(() => undefined))?.text.includes("Body 1"), "works again");
  });

  it("ein ganzer Abgleich, der noch wartet, gilt für alle, die danach fragen", async () => {
    const { service, transport, account } = await open(many(1));
    const g = gate(), from = transport.calls.length;
    transport.hold = (name) => (name === "listFolders" ? g.closed : undefined);
    const all = Array.from({ length: 20 }, () => service.syncAccount(account.id));
    g.open();
    await Promise.all(all);
    expect(transport.names(from).filter((n) => n === "listFolders").length).toBeLessThanOrEqual(2);
  });
});

describe("Reihenfolge", () => {
  it("ein lange wartender Abgleich kommt auch dann dran, wenn ständig gelesen wird", async () => {
    let now = Date.now();
    const { service, transport, account } = await open(many(6), { now: () => now, prefetch: 0 });
    const ids = (await service.threads({ folder: "inbox" })).threads.map((t) => t.messageIds[0]!), g = gate();
    transport.fail = (step) => (step === "connect" ? new MailTransportError("other", "imap") : undefined);
    transport.hold = (name) => (name === "fetchSource" ? g.closed : undefined);
    const reads = [service.message(ids[0]!)];
    await until(() => transport.names().includes("fetchSource"), "reading");
    const synced = service.syncAccount(account.id);
    await new Promise((r) => setTimeout(r, 5));
    now += 20_000;
    const from = transport.calls.length;
    reads.push(...ids.slice(1).map((id) => service.message(id)));
    g.open();
    await Promise.all([...reads, synced]);
    expect(transport.names(from)[0]).toBe("listFolders");
  });
});

describe("Flags", () => {
  it("dieselbe Änderung noch einmal, während die erste läuft: scheitert sie, erfahren es beide", async () => {
    const { service, transport } = await open(many(1));
    const id = (await service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!, g = gate();
    transport.hold = (name) => (name === "setFlags" ? g.closed : undefined);
    transport.fail = (step) => (step === "setFlags" ? new MailTransportError("other", "imap") : undefined);
    const both = Promise.allSettled([service.setFlags([id], { flagged: true }), service.setFlags([id], { flagged: true })]);
    g.open();
    expect((await both).map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(service.store.getMessage(id)!.flagged).toBe(false);
  });

  it("scheitert eine Änderung, bleibt eine spätere andere an derselben Mail stehen", async () => {
    const { service, transport, box } = await open(many(1));
    const id = (await service.threads({ folder: "inbox" })).threads[0]!.messageIds[0]!, g = gate();
    let n = 0;
    transport.hold = (name) => (name === "setFlags" ? g.closed : undefined);
    transport.fail = (step) => (step === "setFlags" && ++n === 1 ? new MailTransportError("other", "imap") : undefined);
    const both = Promise.allSettled([service.setFlags([id], { unread: true }), service.setFlags([id], { flagged: true })]);
    g.open();
    expect((await both).map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(service.store.getMessage(id)).toMatchObject({ flagged: true, unread: false });
    expect([...box.folder("INBOX").messages[0]!.flags]).toContain("\\Flagged");
  });
});

it("wait: über der Grenze offener Anfragen kommt eine klare Absage, Abbrechen macht wieder Platz", async () => {
  const { service } = await open(many(1), { waitLimit: 2 });
  const seq = service.sequence, stop = new AbortController();
  const a = service.wait(seq, { timeoutSeconds: 30, signal: stop.signal }), b = service.wait(seq, { timeoutSeconds: 30 });
  await expect(service.wait(seq, { timeoutSeconds: 30 })).rejects.toMatchObject({ status: 429 });
  stop.abort();
  await a;
  const c = service.wait(seq, { timeoutSeconds: 1 });
  await expect(c).resolves.toMatchObject({ seq });
  void b;
});
