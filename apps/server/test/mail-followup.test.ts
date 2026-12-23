// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Nachfassen (marks.ts) – gesendete Fragen, auf die drei Tage niemand antwortet, stehen wieder im Posteingang.
import { afterEach, describe, expect, it } from "vitest";
import { expectsReply, FOLLOW_UP_AFTER } from "../src/mail/marks.js";
import type { MailService } from "../src/mail/service.js";
import { connected, ME, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });

/** Konto mit Posteingang; `ask` legt eine eigene Mail in „Sent“, deren drei Tage in `left` ms um sind (eine Mail kennt nur ganze Sekunden, es kann bis zu 1 s früher sein). */
async function setup() {
  const x = await connected({}, async (b) => { await b.deliver({ from: "ann@example.org", subject: "Contract", text: "Hello.", date: Date.now() - 3600_000 }); await b.deliver({ from: ME, to: ["old@example.org"], subject: "Old", text: "Any news?", date: Date.now() - FOLLOW_UP_AFTER + 50 }, "Sent"); });
  open.push(x.service);
  const { service, box } = x;
  const sent = async () => (await service.threads({ folder: "sent" })).threads;
  const ask = async (subject: string, text: string, left = 1500, more: { to?: string[]; messageId?: string; inReplyTo?: string } = {}) => {
    await box.deliver({ from: ME, to: ["cy@example.org"], subject, text, date: Date.now() - FOLLOW_UP_AFTER + left, flags: ["\\Seen"], ...more }, "Sent");
    return await until(async () => { await service.syncAccount(x.account.id); return (await sent()).find((t) => t.subject === subject); }, "sent mail");
  };
  await until(async () => (await sent()).length === 1, "first sent mail");
  const inbox = async () => (await service.threads()).threads;
  const waiting = () => service.store.db.all("SELECT thread_id FROM mail_followups").length;
  return { ...x, ask, inbox, waiting };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Mail: Nachfassen", () => {
  it("erkennt eine Frage an Menschen", () => {
    expect(expectsReply("Can you send the offer?", ["a@b.org"])).toBe(true);
    expect(expectsReply("Passt das? Danke!", ["a@b.org"])).toBe(true);
    expect(expectsReply("Here it is: https://x.org/a?b=1", ["a@b.org"])).toBe(false);
    expect(expectsReply("Thanks.", ["a@b.org"])).toBe(false);
    expect(expectsReply("Ok?", [])).toBe(false);
    expect(expectsReply("Ok?", ["no-reply@b.org"])).toBe(false);
    expect(expectsReply("Ok?", ["noreen@b.org"])).toBe(true);
    expect(expectsReply("Ok?", Array.from({ length: 6 }, (_, i) => `p${i}@b.org`))).toBe(false);
  });

  it("holt eine Frage ohne Antwort in den Posteingang, still und nur einmal", async () => {
    const { service, account, ask, inbox, box } = await setup();
    const offer = await ask("Offer", "Did you get the offer?\n\nOn Monday, Cy wrote:\n> hi");
    // Bis dahin ist davon nichts zu sehen.
    expect((await service.accounts())[0]).toMatchObject({ reminders: 0, followUps: true });
    expect((await inbox()).map((t) => t.subject)).toEqual(["Contract"]);
    const seq = service.sequence;
    const top = await until(async () => (await inbox()).find((t) => t.id === offer.id), "follow-up");
    expect(top).toMatchObject({ messageIds: [], recipients: [{ address: "cy@example.org" }], reminder: { kind: "follow-up", due: true } });
    expect((await service.wait(seq, { timeoutSeconds: 0 })).reminders).toBeUndefined();
    expect(box.folder("Sent").messages).toHaveLength(2);

    await service.mark([offer.id], { remind: null });
    await service.syncAccount(account.id);
    expect((await inbox()).map((t) => t.subject)).toEqual(["Contract"]);
  });

  it("schlägt nichts vor ohne Frage, für Älteres und für die Frage im Zitat", async () => {
    const { ask, waiting } = await setup();
    await ask("Thanks", "Thank you!\n\nOn Monday, Cy wrote:\n> Is it ok?");
    await ask("Late", "Still there?", -1000);
    expect(waiting()).toBe(0);
  });

  it("eine Antwort oder eine weitere eigene Mail erledigt es", async () => {
    const { service, account, box, ask, inbox, waiting } = await setup();
    await ask("Offer", "Did you get it?", 2000, { messageId: "<o1@example.org>" });
    await ask("Lunch", "Friday?", 2000, { messageId: "<l1@example.org>" });
    expect(waiting()).toBe(2);
    await box.deliver({ from: "cy@example.org", subject: "Re: Offer", inReplyTo: "<o1@example.org>", text: "Yes." });
    await until(() => waiting() === 1, "reply");
    await box.deliver({ from: ME, to: ["cy@example.org"], subject: "Re: Lunch", inReplyTo: "<l1@example.org>", text: "Never mind.", date: Date.now() }, "Sent");
    await until(async () => { await service.syncAccount(account.id); return waiting() === 0; }, "own mail");
    expect(service.store.db.all("SELECT * FROM mail_reminders")).toEqual([]);
    await pause(2000);
    expect((await inbox()).filter((t) => t.reminder)).toEqual([]);
    expect(service.store.db.all("SELECT * FROM mail_reminders")).toEqual([]);
  });

  it("lässt eigene Erinnerungen und stumme Unterhaltungen in Ruhe", async () => {
    const { service, ask, waiting } = await setup();
    const own = await ask("Offer", "Did you get it?");
    const quiet = await ask("Lunch", "Friday?");
    const at = Date.now() + 3600_000;
    await service.mark([own.id], { remind: { at, kind: "no-reply" } });
    await service.mark([quiet.id], { muted: true });
    await until(() => waiting() === 0, "time");
    expect(service.store.db.all("SELECT thread_id, kind, at FROM mail_reminders")).toEqual([{ thread_id: own.id, kind: "no-reply", at }]);
  });

  it("lässt sich je Konto ausschalten, auch für das, was schon dasteht", async () => {
    const { service, account, ask, inbox, waiting } = await setup();
    const offer = await ask("Offer", "Did you get it?");
    await until(async () => (await inbox()).some((t) => t.id === offer.id), "follow-up");
    await ask("Later", "And this?", 60_000);
    expect(await service.updateAccount(account.id, { followUps: false })).toMatchObject({ followUps: false });
    expect((await inbox()).map((t) => t.subject)).toEqual(["Contract"]);
    expect(waiting()).toBe(0);
    await ask("Off", "Hello?", 60_000);
    expect(waiting()).toBe(0);
    expect(await service.updateAccount(account.id, { followUps: true })).toMatchObject({ followUps: true });
    await ask("On", "Hello?", 60_000);
    expect(waiting()).toBe(1);
  });
});
