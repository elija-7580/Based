// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Termineinladungen beantworten (Karte in der Mail, Antwort an den Einladenden, späterer Stand).
import { afterEach, describe, expect, it } from "vitest";
import { parseMail } from "../src/mail/message.js";
import type { MailService } from "../src/mail/service.js";
import { connected, ME } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });

const mail = (o: { method?: string; sequence?: number; from?: string; subject?: string; extra?: string[] } = {}) => Buffer.from([
  `From: ${o.from ?? "Jonas <jonas@example.org>"}`, `To: ${ME}`, `Subject: ${o.subject ?? "Invitation: Kick-off"}`, `Message-ID: <${o.method ?? "REQUEST"}-${o.sequence ?? 0}@example.org>`, `Date: ${new Date().toUTCString()}`,
  "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="b"', "", "--b", "Content-Type: text/plain; charset=utf-8", "", "You are invited.", "--b",
  `Content-Type: text/calendar; charset=utf-8; method=${o.method ?? "REQUEST"}`, "", "BEGIN:VCALENDAR", "VERSION:2.0", `METHOD:${o.method ?? "REQUEST"}`, "BEGIN:VEVENT", "UID:kick@example.org", `SEQUENCE:${o.sequence ?? 0}`,
  "SUMMARY:Kick-off", "DTSTART:20270112T090000Z", "DTEND:20270112T100000Z", "ORGANIZER;CN=Jonas:mailto:jonas@example.org", ...(o.extra ?? [`ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:${ME}`]), "END:VEVENT", "END:VCALENDAR", "", "--b--", ""].join("\r\n"));

async function start(...mails: Buffer[]) {
  const x = await connected({}, async (box) => { for (const raw of mails) await box.appendRaw("INBOX", raw, []); });
  open.push(x.service);
  const messages = async () => {
    const list = await x.service.threads();
    return (await Promise.all(list.threads.map((t) => x.service.thread(t.id)))).flatMap((t) => t.messages);
  };
  return { ...x, messages };
}

describe("Mail: Termineinladungen", () => {
  it("liest die Einladung und antwortet nur dem Einladenden", async () => {
    const { service, box, messages } = await start(mail());
    const m = (await messages())[0]!;
    expect(m.invite).toMatchObject({ method: "request", title: "Kick-off", canAnswer: true, organizer: { address: "jonas@example.org", name: "Jonas" } });
    expect(m.invite).not.toHaveProperty("echo");
    expect(box.sent).toEqual([]);
    expect(await service.answerInvite(m.id, "accepted")).toMatchObject({ answer: "accepted", canAnswer: true });
    const sent = box.sent.at(-1)!;
    expect(sent.to).toEqual(["jonas@example.org"]);
    const raw = sent.raw.toString("utf8");
    expect(raw).toMatch(/Subject: Accepted: Kick-off/);
    expect(raw).toMatch(/Content-Type: text\/calendar;[^\n]*method=REPLY/i);
    expect((await parseMail(sent.raw)).invite).toMatchObject({ method: "reply", uid: "kick@example.org", people: [{ address: ME, answer: "accepted" }] });
    expect((await service.message(m.id)).invite!.answer).toBe("accepted");
    expect(await service.answerInvite(m.id, "declined")).toMatchObject({ answer: "declined" });
    expect(await service.linkInvite(m.id, "event-1")).toMatchObject({ eventId: "event-1" });
    expect(await service.linkInvite(m.id, null)).not.toHaveProperty("eventId");
  });

  it("eine geänderte Einladung fragt neu, die alte und eine abgesagte nehmen keine Antwort an", async () => {
    const { service, box, messages } = await start(mail(), mail({ sequence: 1, subject: "Changed" }));
    const first = await messages();
    const [old, next] = [first.find((m) => m.subject === "Invitation: Kick-off")!, first.find((m) => m.subject === "Changed")!];
    await service.answerInvite(next.id, "accepted");
    expect((await service.message(old.id)).invite).toMatchObject({ later: "changed", canAnswer: false });
    await expect(service.answerInvite(old.id, "declined")).rejects.toMatchObject({ status: 409 });
    await service.linkInvite(next.id, "event-1");
    await box.appendRaw("INBOX", mail({ method: "CANCEL", sequence: 2, subject: "Cancelled" }), []);
    await service.syncAccount(next.accountId);
    const cancel = (await messages()).find((m) => m.subject === "Cancelled")!;
    expect(cancel.invite).toMatchObject({ method: "cancel", canAnswer: false, eventId: "event-1" });
    expect((await service.message(next.id)).invite).toMatchObject({ later: "cancelled", canAnswer: false });
    expect(box.sent).toHaveLength(1);
  });

  it("die Antwort eines Gasts ist nur eine Auskunft; ohne Einladenden oder bei der eigenen Einladung gibt es nichts zu beantworten", async () => {
    const { service, messages } = await start(mail({ method: "REPLY", from: "Tom <tom@example.org>", extra: ["ATTENDEE;PARTSTAT=DECLINED:mailto:tom@example.org"] }));
    const m = (await messages())[0]!;
    expect(m.invite).toMatchObject({ method: "reply", canAnswer: false, people: [{ address: "tom@example.org", answer: "declined" }] });
    await expect(service.answerInvite(m.id, "accepted")).rejects.toMatchObject({ status: 422 });
  });
});
