// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: erinnern, stumm schalten, VIP, blockieren und Newsletter abbestellen (marks.ts, unsubscribe.ts).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MailError, type MailThreadSummary } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import type { MailService } from "../src/mail/service.js";
import { listInfo, postOneClick } from "../src/mail/unsubscribe.js";
import { connected, makeService, ME, until } from "./mail-helpers.js";

let open: MailService[] = [], dirs: string[] = [];
afterEach(async () => { for (const s of open) await s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); open = []; dirs = []; });
const track = <T extends { service: MailService }>(x: T): T => { open.push(x.service); return x; };
const rejects = async (p: Promise<unknown>): Promise<MailError> => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(MailError); return e as MailError; }
  throw new Error("expected a MailError");
};
const HOUR = 3600_000;
const ago = (h: number) => Date.now() - h * HOUR;
const subjects = (r: { threads: MailThreadSummary[] }) => r.threads.map((t) => t.subject);
const seed = async (box: Awaited<ReturnType<typeof connected>>["box"]) => {
  await box.deliver({ from: "ann@example.org", subject: "Contract", text: "Please sign.", date: ago(48), messageId: "<c1@example.org>" });
  await box.deliver({ from: "bob@example.org", subject: "Lunch", text: "Friday?", date: ago(2) });
};

describe("Mail: Remind me", () => {
  it("blendet bis zur Zeit aus, zählt nicht mit und steht danach oben", async () => {
    const { service, account, box } = track(await connected({}, seed));
    const contract = (await service.threads()).threads.find((t) => t.subject === "Contract")!;
    const at = Date.now() + 250;
    await service.mark([contract.id], { remind: { at, kind: "later" } });

    expect(subjects(await service.threads())).toEqual(["Lunch"]);
    const waiting = await service.threads({ folder: "reminders" });
    expect(waiting.threads[0]).toMatchObject({ subject: "Contract", messageIds: contract.messageIds, reminder: { kind: "later", at, due: false } });
    expect((await service.accounts())[0]).toMatchObject({ unread: 1, reminders: 1 });
    expect((await service.folders(account.id)).find((f) => f.role === "inbox")!.unread).toBe(1);
    // Die Suche findet sie trotzdem, und auf dem Mailserver hat sich nichts geändert.
    expect(subjects(await service.threads({ q: "contract" }))).toEqual(["Contract"]);
    expect(box.folder("INBOX").messages).toHaveLength(2);

    const seq = service.sequence;
    const changes = await until(async () => { const c = await service.wait(seq, { timeoutSeconds: 1 }); return c.reminders && c; }, "reminder");
    expect(changes.reminders).toEqual([expect.objectContaining({ type: "mail.reminder", threadId: contract.id, subject: "Contract", kind: "later", at })]);
    expect(changes.events).toEqual([]);
    const after = await service.threads();
    expect(subjects(after)).toEqual(["Contract", "Lunch"]);
    expect(after.threads[0]).toMatchObject({ reminder: { due: true }, sortAt: at });
    expect(after.threads[0]!.date).toBe(contract.date);
    // Blättern hinter der fälligen Erinnerung überspringt und verdoppelt nichts.
    const page = await service.threads({ limit: 1 });
    expect(subjects(await service.threads({ limit: 1, before: page.threads[0]!.sortAt!, beforeId: page.threads[0]!.id }))).toEqual(["Lunch"]);
    expect((await service.accounts())[0]).toMatchObject({ unread: 2, reminders: 0 });

    // Archivieren erledigt sie.
    await service.move(contract.messageIds, "archive");
    expect(subjects(await service.threads())).toEqual(["Lunch"]);
    expect(service.store.db.all("SELECT * FROM mail_reminders")).toEqual([]);
  });

  it("eine Antwort holt sie sofort zurück, die eigene nicht", async () => {
    const { service, box } = track(await connected({}, seed));
    const contract = (await service.threads()).threads.find((t) => t.subject === "Contract")!;
    await service.mark([contract.id], { remind: { at: Date.now() + HOUR, kind: "later" } });
    await box.deliver({ from: ME, to: ["ann@example.org"], subject: "Re: Contract", inReplyTo: "<c1@example.org>", messageId: "<c2@example.org>", date: Date.now() + 5 });
    await until(() => service.store.threadMessages(contract.id).length === 2, "own reply");
    expect(subjects(await service.threads())).toEqual(["Lunch"]);
    await box.deliver({ from: "ann@example.org", subject: "Re: Contract", inReplyTo: "<c2@example.org>", date: Date.now() + 10 });
    await until(async () => (await service.threads()).threads.length === 2, "reply");
    expect((await service.threads()).threads[0]).toMatchObject({ id: contract.id, count: 3 });
    expect((await service.accounts())[0]!.reminders).toBe(0);
  });

  it("ohne Antwort kommt eine gesendete Mail in den Posteingang, ohne sie zu verschieben", async () => {
    const { service, box } = track(await connected({}, async (b) => {
      await seed(b);
      await b.deliver({ from: ME, to: ["cy@example.org"], subject: "Offer", date: ago(1), flags: ["\\Seen"] }, "Sent");
    }));
    const offer = (await service.threads({ folder: "sent" })).threads[0]!;
    await service.mark([offer.id], { remind: { at: Date.now() + 150, kind: "no-reply" } });
    expect((await service.threads({ folder: "reminders" })).threads[0]).toMatchObject({ subject: "Offer", messageIds: [] });
    await until(async () => (await service.threads()).threads[0]?.subject === "Offer", "follow-up");
    expect((await service.threads()).threads[0]).toMatchObject({ messageIds: [], reminder: { kind: "no-reply", due: true } });
    await service.mark([offer.id], { remind: null });
    expect(subjects(await service.threads())).not.toContain("Offer");
    expect(box.folder("Sent").messages).toHaveLength(1);
  });

  it("lässt sich aufheben, nimmt keine Zeit in der Vergangenheit und vergisst gelöschte Mails", async () => {
    const { service, box, account } = track(await connected({}, seed));
    const [lunch, contract] = (await service.threads()).threads;
    expect((await rejects(service.mark([contract!.id], { remind: { at: Date.now() - 1, kind: "later" } }))).status).toBe(400);
    expect((await rejects(service.mark(["nope"], { muted: true }))).status).toBe(404);
    await service.mark([contract!.id, lunch!.id], { remind: { at: Date.now() + HOUR, kind: "later" } });
    expect((await service.threads()).threads).toEqual([]);
    await service.mark([lunch!.id], { remind: null });
    expect(subjects(await service.threads())).toEqual(["Lunch"]);
    box.expunge("INBOX", 1);
    await service.syncAccount(account.id);
    expect((await service.accounts())[0]!.reminders).toBe(0);
    await service.removeAccount(account.id);
    expect(service.store.db.all("SELECT * FROM mail_reminders")).toEqual([]);
  });

  it("übersteht einen Neustart; was inzwischen fällig war, kommt gleich", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-mail-marks-"));
    dirs.push(dir);
    const db = () => openNodeDatabase(join(dir, "mail.sqlite"));
    let clock = Date.now();
    const { service } = track(await connected({ db: db(), now: () => clock }, seed));
    const contract = (await service.threads()).threads.find((t) => t.subject === "Contract")!;
    await service.mark([contract.id], { remind: { at: clock + HOUR, kind: "later" } });
    clock += 2 * HOUR;
    await service.close();
    const second = track(makeService({ db: db(), now: () => clock }));
    await until(async () => (await second.service.threads()).threads[0]?.reminder?.due, "due after restart");
  });
});

describe("Mail: stumm, VIP, blockiert", () => {
  it("meldet VIP und stumm am Ereignis und zeigt die Ansicht VIP", async () => {
    const { service, box } = track(await connected({}, seed));
    const contract = (await service.threads()).threads.find((t) => t.subject === "Contract")!;
    expect((await service.threads({ folder: "vip" })).threads).toEqual([]);
    await service.setSender("Ann@Example.org", { vip: true, name: "Ann" });
    await service.mark([contract.id], { muted: true });
    expect((await service.threads({ folder: "vip" })).threads).toEqual([expect.objectContaining({ subject: "Contract", vip: true, muted: true })]);
    const seq = service.sequence;
    await box.deliver({ from: "ann@example.org", subject: "Re: Contract", inReplyTo: "<c1@example.org>" });
    const got = await until(async () => { const c = await service.wait(seq, { timeoutSeconds: 1 }); return c.events[0]; }, "event");
    expect(got).toMatchObject({ vip: true, muted: true });
  });

  it("neue Mail eines blockierten Absenders geht ohne Ereignis in Junk, ältere bleibt liegen", async () => {
    const { service, box } = track(await connected({}, seed));
    const events: unknown[] = [];
    service.onEvent((e) => events.push(e));
    expect((await rejects(service.setSender(ME, { blocked: true }))).status).toBe(400);
    await service.setSender("bob@example.org", { vip: true });
    expect(await service.setSender("bob@example.org", { blocked: true })).toMatchObject({ vip: false, blocked: true });
    await box.deliver({ from: "Bob@example.org", subject: "Again" });
    await until(() => box.folder("Junk").messages.length === 1, "junk");
    expect(box.folder("Junk").messages[0]!.flags.has("$Junk")).toBe(true);
    expect(events).toEqual([]);
    expect(subjects(await service.threads())).toEqual(["Lunch", "Contract"]);
    await service.setSender("bob@example.org", { blocked: false });
    expect(await service.senders()).toEqual([]);
  });
});

const raw = (headers: string[], id = "news-1") => Buffer.from([
  "From: News <news@list.example>", `To: ${ME}`, "Subject: Weekly", "Date: Tue, 01 Dec 2026 09:00:00 +0000", `Message-ID: <${id}@list.example>`, ...headers, "Content-Type: text/plain", "", "Hello",
].join("\r\n"));

describe("Mail: Abbestellen", () => {
  it("liest nur geprüfte Wege aus dem Kopf", () => {
    const h = (o: Record<string, string>) => listInfo(Object.entries(o).map(([key, value]) => ({ key, value })));
    expect(h({})).toBeUndefined();
    expect(h({ "list-unsubscribe": "<javascript:alert(1)>, <file:///etc/passwd>" })).toBeUndefined();
    expect(h({ "list-unsubscribe": "<http://list.example/u?a=1>", "list-unsubscribe-post": "List-Unsubscribe=One-Click" })).toEqual({ id: "list.example", web: "http://list.example/u?a=1" });
    expect(h({ "list-id": "News <News.list.example>", "list-unsubscribe": "<mailto:off@list.example?subject=stop%0D%0ABcc:x@y.z&cc=victim@example.org>, <https://list.example/u>", "list-unsubscribe-post": "List-Unsubscribe=One-Click" }))
      .toEqual({ id: "news.list.example", oneClick: "https://list.example/u", web: "https://list.example/u", mail: { to: "off@list.example", subject: "stop  Bcc:x@y.z", body: "unsubscribe" } });
  });

  it("ruft keine Adressen im eigenen Netz auf", async () => {
    for (const url of ["https://127.0.0.1/u", "https://[::1]/u", "https://192.168.1.4/u", "https://localhost/u", "https://nas.local/u", "http://list.example/u"])
      expect((await rejects(postOneClick(url))).status).toBe(422);
  });

  it("bittet die Liste mit einem Aufruf und merkt es sich für die nächste Ausgabe", async () => {
    const calls: string[] = [];
    const { service, box } = track(await connected({ unsubscribePost: async (url) => { calls.push(url); return 200; } }, async (b) => {
      const list = ["List-Id: <weekly.list.example>", "List-Unsubscribe: <https://list.example/u?t=1>", "List-Unsubscribe-Post: List-Unsubscribe=One-Click"];
      await b.appendRaw("INBOX", raw(list)); await b.appendRaw("INBOX", raw(list, "news-2"));
    }));
    const [a, b] = (await service.threads()).threads;
    const m = await service.message(a!.messageIds[0]!);
    expect(m.unsubscribe).toEqual({ how: "request", to: "list.example" });
    const done = await service.unsubscribe(m.id);
    expect(done.at).toBeGreaterThan(0);
    expect(calls).toEqual(["https://list.example/u?t=1"]);
    expect((await service.message(b!.messageIds[0]!)).unsubscribe).toEqual(done);
    expect(box.sent).toEqual([]);
  });

  it("schreibt der Liste, wenn der Aufruf scheitert, und nennt sonst die Seite", async () => {
    const { service, box } = track(await connected({ unsubscribePost: async () => 500 }, async (b) => {
      await b.appendRaw("INBOX", raw(["List-Unsubscribe: <mailto:off@list.example?subject=stop>, <https://list.example/u>", "List-Unsubscribe-Post: List-Unsubscribe=One-Click"]));
      await b.appendRaw("INBOX", raw(["List-Unsubscribe: <https://list.example/page>"], "news-2"));
    }));
    const { threads } = await service.threads();
    const messages = await Promise.all(threads.map((t) => service.message(t.messageIds[0]!)));
    const web = messages.find((m) => m.unsubscribe?.how === "web")!, other = messages.find((m) => m !== web)!;
    expect(web.unsubscribe).toEqual({ how: "web", to: "list.example", url: "https://list.example/page" });
    expect((await rejects(service.unsubscribe(web.id))).status).toBe(409);
    await service.unsubscribe(other.id);
    expect(box.sent).toEqual([expect.objectContaining({ from: ME, to: ["off@list.example"] })]);
  });
});
